import { memoryRepository, chatSessionRepository } from '../repositories/index.js';
import { CharacterMemory } from '../models/CharacterMemory.js';
import { memoryClient } from '../ai/memory/memoryClient.js';
import { aiGateway } from '../ai/index.js';
import { normalizeProviderName } from '../ai/providerSelection.js';
import { capSummaryText, getMessageText } from '../ai/prompt/context-budget.js';
import { config } from '../config/index.js';

/**
 * SemanticMemoryService Class (OOP Service Layer)
 * Encapsulates hybrid TF-IDF / token cosine similarity and Python sentence-transformer memory retrieval.
 */
export class SemanticMemoryService {
  static STOP_WORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
    'by', 'from', 'up', 'about', 'into', 'over', 'after', 'is', 'am', 'are', 'was',
    'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
    'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'it', 'its',
    'they', 'them', 'their', 'this', 'that', 'these', 'those', 'what', 'which', 'who',
    'whom', 'how', 'when', 'where', 'why', 'just', 'very', 'too', 'also', 'so', 'than',
    'và', 'của', 'có', 'cho', 'với', 'trong', 'được', 'các', 'một', 'những', 'để', 'khi',
    'này', 'đó', 'từ', 'về', 'như', 'người', 'thì', 'ở', 'đã', 'sẽ', 'cũng', 'hay', 'nhưng',
    'tôi', 'mình', 'bạn', 'là'
  ]);

  constructor(repository = memoryRepository, pyClient = memoryClient, sessionRepo = chatSessionRepository, gateway = aiGateway) {
    this.repository = repository;
    this.pyClient = pyClient;
    this.sessionRepo = sessionRepo;
    this.gateway = gateway;
    this.activeSummaryLocks = new Set();
  }

  /**
   * Tokenize and normalize text into meaningful terms
   */
  tokenize(text) {
    if (!text || typeof text !== 'string') return [];
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(token => token.length >= 2 && !SemanticMemoryService.STOP_WORDS.has(token));
  }

  /**
   * Compute cosine similarity + partial stem overlap between two strings
   */
  computeSimilarity(query, memoryText) {
    const qTokens = this.tokenize(query);
    const mTokens = this.tokenize(memoryText);
    if (qTokens.length === 0 || mTokens.length === 0) return 0.1;

    const qFreq = new Map();
    const mFreq = new Map();
    for (const t of qTokens) qFreq.set(t, (qFreq.get(t) || 0) + 1);
    for (const t of mTokens) mFreq.set(t, (mFreq.get(t) || 0) + 1);

    let dotProduct = 0;
    let qNorm = 0;
    let mNorm = 0;

    for (const [term, count] of qFreq.entries()) {
      qNorm += count * count;
      if (mFreq.has(term)) {
        dotProduct += count * mFreq.get(term);
      } else {
        for (const [mTerm, mCount] of mFreq.entries()) {
          if (mTerm.startsWith(term) || term.startsWith(mTerm)) {
            dotProduct += 0.6 * count * mCount;
          }
        }
      }
    }

    for (const count of mFreq.values()) {
      mNorm += count * count;
    }

    const denom = Math.sqrt(qNorm) * Math.sqrt(mNorm);
    return denom > 0 ? Math.min(1, dotProduct / denom) : 0;
  }

  /**
   * Get memories (scoped strictly to characterId and verified session context)
   */
  async getMemories(characterId = null, verifiedSessionId = null) {
    if (!characterId) {
      const rows = await this.repository.findAll();
      return rows.map(m => m.toJSON());
    }
    const rows = await this.repository.findForContext(characterId, verifiedSessionId);
    return rows.map(m => m.toJSON());
  }

  /**
   * Add a deduplicated memory to the SQL repository
   */
  async addMemory(content, characterId, source = 'conversation', sessionId = null) {
    if (!content || !content.trim() || !characterId) return null;
    const cleanContent = content.trim();

    // Deduplicate ONLY within the same session (or global canon scope when sessionId is null)
    const scopedMemories = await this.repository.findForContext(characterId, sessionId);
    const isDuplicate = scopedMemories.some(
      m => ((m.sessionId || null) === (sessionId || null)) && (
        m.content.toLowerCase() === cleanContent.toLowerCase() ||
        this.computeSimilarity(cleanContent, m.content) > 0.85
      )
    );
    if (isDuplicate) return null;

    const newMemory = new CharacterMemory({
      characterId,
      sessionId,
      visibility: sessionId ? 'session' : 'global',
      content: cleanContent,
      source
    });

    await this.repository.save(newMemory);
    if (source !== 'story_summary') {
      this.pyClient.addMemory(cleanContent, characterId, {
        id: newMemory.id,
        source,
        sessionId,
        visibility: newMemory.visibility
      }).catch(() => {});
    }

    return newMemory.toJSON();
  }

  /**
   * Delete a memory by ID
   */
  async deleteMemory(memoryId) {
    const deleted = await this.repository.deleteById(memoryId);
    if (deleted) {
      this.pyClient.deleteMemory(memoryId).catch(() => {});
    }
    return deleted;
  }

  /**
   * Retrieve top-K relevant memories scoped to character lore + active session
   */
  async retrieveRelevantMemories(query, characterId, topK = 4, sessionId = null) {
    const pyResults = await this.pyClient.retrieveMemories(query, characterId, topK, 0.25, sessionId);
    // Python is a ranking cache, never an authority for existence, scope, or text.
    // Read SQL after the upstream call so a deletion during retrieval is respected.
    const charMemories = await this.repository.findForContext(characterId, sessionId);
    if (Array.isArray(pyResults) && pyResults.length > 0) {
      const allowed = new Map(charMemories.map(memory => [memory.id, memory]));
      const ranked = [];
      for (const result of pyResults) {
        const memory = allowed.get(result?.id);
        if (!memory) continue;
        allowed.delete(memory.id);
        const json = memory.toJSON();
        if (Number.isFinite(result.similarity)) json.similarity = result.similarity;
        ranked.push(json);
        if (ranked.length >= topK) break;
      }
      if (ranked.length > 0) return ranked;
    }

    if (charMemories.length === 0) return [];

    const scored = charMemories.map((mem, idx) => {
      const sim = this.computeSimilarity(query, mem.content);
      const recencyBoost = ((idx + 1) / charMemories.length) * 0.12;
      const json = mem.toJSON();
      json.similarity = Number((sim + recencyBoost).toFixed(3));
      return json;
    });

    scored.sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, topK);
  }

  /**
   * Automatically detect and store memorable facts from a conversation turn
   */
  async detectAndStoreFromTurn(userMessage, aiResponse, characterId, sessionId = null) {
    try {
      // Extracted conversation facts must never be created as global lore.
      if (!sessionId) return;
      if (!userMessage && !aiResponse) return;

      if (userMessage) {
        const userFactPatterns = [
          /\b(?:my name is|call me|i'm called|tên tôi là|tên mình là|gọi tôi là|gọi mình là)\s+([^.!?\n]{2,50})/i,
          /\b(?:i love|i really like|my favorite .* is|i hate|i am afraid of|i work as|i study|tôi thích|mình thích|tôi ghét|tôi sợ|tôi đang học|tôi làm nghề)\s+([^.!?\n]{3,100})/i,
          /\b(?:remember that|don't forget that|nhớ rằng|đừng quên là)\s+([^.!?\n]{5,140})/i
        ];

        for (const pattern of userFactPatterns) {
          const match = userMessage.match(pattern);
          if (match) {
            await this.addMemory(`User shared: "${match[0].trim()}"`, characterId, 'conversation', sessionId);
          }
        }
      }

      if (aiResponse && aiResponse.length > 60) {
        const memoryKeywords = [
          'remember', 'promise', 'always', 'never', 'favorite', 'secret',
          'childhood', 'past', 'dream', 'swear', 'treasure', 'friend',
          'hứa', 'nhớ', 'kỷ niệm', 'ước mơ', 'bí mật', 'bạn bè'
        ];
        const lowerResp = aiResponse.toLowerCase();
        if (memoryKeywords.some(k => lowerResp.includes(k))) {
          const sentences = aiResponse
            .replace(/\*/g, '')
            .split(/[.!?\n]+/)
            .map(s => s.trim())
            .filter(s => s.length > 25 && s.length < 180);

          const matchingSentence = sentences.find(s =>
            memoryKeywords.some(k => s.toLowerCase().includes(k))
          );

          if (matchingSentence) {
            await this.addMemory(matchingSentence, characterId, 'conversation', sessionId);
          }
        }
      }
    } catch (error) {
      console.warn('[MEMORY SERVICE] Auto-detection warning:', error.message);
    }
  }

  /**
   * Retrieve rolling narrative story summary for a session via O(1) query.
   * Prefers mode-agnostic `chat_summary_checkpoints.summary_text` (works for both Chat and Story modes),
   * falling back to legacy `character_memories` rows for pre-migration Character sessions.
   */
  async getSessionStorySummary(sessionId) {
    if (!sessionId) return '';
    try {
      if (this.sessionRepo && typeof this.sessionRepo.getSummaryCheckpoint === 'function') {
        const checkpoint = await this.sessionRepo.getSummaryCheckpoint(sessionId);
        if (checkpoint && typeof checkpoint.summary_text === 'string' && checkpoint.summary_text.trim()) {
          return checkpoint.summary_text.trim();
        }
      }
      if (this.repository && typeof this.repository.findStorySummary === 'function') {
        const summaryMem = await this.repository.findStorySummary(sessionId);
        return summaryMem ? summaryMem.content : '';
      }
      return '';
    } catch {
      return '';
    }
  }

  /**
   * Automatically generate an incremental rolling story checkpoint summarizing newly eligible turns
   * after the prior checkpoint cursor and merging them with the existing summary.
   * Supports both Chat Mode (character) and Story Mode (mode === 'story', character_id === null)
   * and routes generation through the active session provider via `aiGateway.generateText`.
   */
  async updateRollingStorySummary(session, subject = null, _apiKey = null, generate = null) {
    const minMessages = config.SUMMARY_MIN_MESSAGES || 24;
    const stepMessages = config.SUMMARY_STEP_MESSAGES || 12;
    const tailMessages = config.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES || 10;
    const maxDeltaChars = config.SUMMARY_MAX_DELTA_CHARS || 15000;
    const maxMsgChars = config.SUMMARY_MAX_MSG_CHARS || 350;

    if (!session || !Array.isArray(session.messages) || session.messages.length < minMessages) return null;
    if (this.activeSummaryLocks.has(session.id)) return null;

    const totalMsgs = session.messages.length;
    this.activeSummaryLocks.add(session.id);
    try {
      // Checkpoints work for greeting + paired turns (25, 37, ...) as well as even histories.
      const checkpoint = await this.sessionRepo.getSummaryCheckpoint(session.id);
      const checkpointMsgCount = Number(checkpoint?.message_count ?? 0);
      const checkpointIsStale = Boolean(checkpoint && checkpointMsgCount > totalMsgs);
      const hasValidCheckpoint = Boolean(checkpoint && !checkpointIsStale && checkpointMsgCount > 0);

      if (hasValidCheckpoint && totalMsgs - checkpointMsgCount < stepMessages) return null;

      let startIdx = 0;
      if (hasValidCheckpoint) {
        const storedCursor = Number(checkpoint.summarized_count ?? 0);
        startIdx = Number.isFinite(storedCursor) && storedCursor > 0
          ? Math.min(totalMsgs, Math.floor(storedCursor))
          : Math.max(0, Math.floor(checkpointMsgCount) - tailMessages);
      }

      const endIdx = Math.max(startIdx, totalMsgs - tailMessages);
      const deltaMsgs = session.messages.slice(startIdx, endIdx);
      if (deltaMsgs.length === 0 || (startIdx === 0 && deltaMsgs.length < 8)) return null;

      const existingSummary = hasValidCheckpoint
        ? capSummaryText(
            (typeof checkpoint?.summary_text === 'string' && checkpoint.summary_text.trim())
              ? checkpoint.summary_text
              : await this.getSessionStorySummary(session.id)
          )
        : '';

      const isStoryMode = session.mode === 'story' || (!session.characterId && Boolean(session.storyId));
      const subjectName = isStoryMode
        ? (subject?.title || subject?.name || session.title || 'the story')
        : (subject?.name || 'Character');

      const formattedDelta = deltaMsgs.map(m => {
        const text = getMessageText(m);
        const speaker = isStoryMode
          ? (m.role === 'user' ? 'Player' : 'Narrator / Cast')
          : (m.role === 'user' ? 'User' : subjectName);
        return `${speaker}: ${text.slice(0, maxMsgChars)}`;
      }).join('\n');

      // Cap from the newest end of the delta if a single checkpoint delta exceeds the model input limit
      const conversationSnippet = formattedDelta.length > maxDeltaChars
        ? formattedDelta.slice(-maxDeltaChars)
        : formattedDelta;

      const narrativeScope = isStoryMode
        ? `the interactive story "${subjectName}"`
        : `User and ${subjectName}`;

      const summaryPrompt = `You are a story chronicler for an ongoing roleplay narrative. ${
        existingSummary
          ? `Merge the Previous Story Arc Summary with the Newly Occurred Turns for ${narrativeScope} into a single updated, cohesive narrative recap (4-6 sentences).`
          : `Summarize the following earlier events for ${narrativeScope} into a cohesive narrative recap (3-5 sentences).`
      }
Preserve:
1. Key places visited, plot developments, and major events that occurred
2. Promises, confessions, shared secrets, agreements, and unresolved threads
3. The current dynamic, alliances, and emotional bonds between the characters

${existingSummary ? `Previous Story Arc Summary:\n${existingSummary}\n\n` : ''}Newly Occurred Turns:
${conversationSnippet}

Output ONLY the distilled narrative summary text:`;

      const sessionProvider = normalizeProviderName(session.provider || config.AI_PROVIDER || 'gemini');

      let summaryText = '';
      if (typeof generate === 'function') {
        const res = await generate(summaryPrompt);
        summaryText = (typeof res === 'string' ? res : res?.text || '').trim();
      } else if (sessionProvider === 'gemini') {
        const modelsToTry = [...new Set([
          config.GEMINI_MODEL,
          config.GEMINI_FALLBACK_MODEL,
          'gemini-2.5-flash',
          'gemini-2.0-flash'
        ].filter(Boolean))];

        for (const modelName of modelsToTry) {
          try {
            const res = await this.gateway.generateText({
              provider: 'gemini',
              model: modelName,
              task: 'summary',
              prompt: summaryPrompt
            });
            summaryText = (typeof res === 'string' ? res : res?.text || '').trim();
            if (summaryText) break;
          } catch {
            // Continue to next fallback model
          }
        }
      } else {
        const res = await this.gateway.generateText({
          provider: sessionProvider,
          task: 'summary',
          prompt: summaryPrompt
        });
        summaryText = (typeof res === 'string' ? res : res?.text || '').trim();
      }

      if (!summaryText) return null;

      const cappedSummaryText = capSummaryText(summaryText);
      const characterId = !isStoryMode ? (session.characterId || subject?.id || null) : null;
      const upsertCharacterMemoryFn = (characterId && this.repository && typeof this.repository.upsertStorySummary === 'function')
        ? (db) => this.repository.upsertStorySummary(characterId, session.id, cappedSummaryText, db)
        : null;

      const saved = await this.sessionRepo.commitSummaryCheckpoint(
        session.id,
        totalMsgs,
        session.revision,
        upsertCharacterMemoryFn,
        {
          summarizedCount: endIdx,
          summaryText: cappedSummaryText
        }
      );
      if (!saved) return null;
      return typeof saved.toJSON === 'function' ? saved.toJSON() : saved;
    } catch (err) {
      console.warn('[MEMORY SERVICE] Rolling summary warning:', err.message);
      return null;
    } finally {
      this.activeSummaryLocks.delete(session.id);
    }
  }
}

export const memoryService = new SemanticMemoryService();
