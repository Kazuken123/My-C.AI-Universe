import { memoryRepository, chatSessionRepository } from '../repositories/index.js';
import { CharacterMemory } from '../models/CharacterMemory.js';
import { memoryClient } from '../ai/memory/memoryClient.js';
import { aiGateway } from '../ai/index.js';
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

  constructor(repository = memoryRepository, pyClient = memoryClient, sessionRepo = chatSessionRepository) {
    this.repository = repository;
    this.pyClient = pyClient;
    this.sessionRepo = sessionRepo;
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
    if (qTokens.length === 0 || mTokens.length === 0) return 0;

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

    const MIN_FALLBACK_SIMILARITY = 0.2;
    const scored = [];
    for (let idx = 0; idx < charMemories.length; idx++) {
      const mem = charMemories[idx];
      const sim = this.computeSimilarity(query, mem.content);
      if (sim < MIN_FALLBACK_SIMILARITY) continue;
      const recencyBoost = ((idx + 1) / charMemories.length) * 0.12;
      const json = mem.toJSON();
      json.similarity = Number((sim + recencyBoost).toFixed(3));
      scored.push(json);
    }

    if (scored.length === 0) return [];
    scored.sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, topK);
  }

  /**
   * Automatically detect and store memorable facts from a conversation turn
   */
  async detectAndStoreFromTurn(userMessage, aiResponse, characterId, sessionId = null, options = {}) {
    try {
      // Extracted conversation facts must never be created as global lore.
      if (!sessionId) return;
      if (!userMessage && !aiResponse) return;

      const existingTexts = [];
      if (Array.isArray(options?.existingMemories)) {
        for (const item of options.existingMemories) {
          if (typeof item === 'string' && item.trim()) {
            existingTexts.push(item.trim());
          } else if (item && typeof item === 'object') {
            if (typeof item.content === 'string' && item.content.trim()) existingTexts.push(item.content.trim());
            if (typeof item.evidence === 'string' && item.evidence.trim() && item.evidence.trim() !== item.content?.trim()) {
              existingTexts.push(item.evidence.trim());
            }
          }
        }
      }

      const isAlreadyCaptured = (rawText, formattedText = rawText) => {
        if (existingTexts.length === 0) return false;
        const rawLower = String(rawText || '').trim().toLowerCase();
        const formattedLower = String(formattedText || '').trim().toLowerCase();
        if (!rawLower) return true;
        return existingTexts.some(existing => {
          const existingLower = existing.toLowerCase();
          if (existingLower === rawLower || existingLower === formattedLower) return true;
          if (rawLower.length >= 6 && existingLower.includes(rawLower)) return true;
          if (existingLower.length >= 6 && rawLower.includes(existingLower)) return true;
          return this.computeSimilarity(rawText, existing) > 0.85;
        });
      };

      if (userMessage) {
        const userFactPatterns = [
          /\b(?:my name is|call me|i'm called|tên tôi là|tên mình là|gọi tôi là|gọi mình là)\s+([^.!?\n]{2,50})/i,
          /\b(?:i love|i really like|my favorite .* is|i hate|i am afraid of|i work as|i study|tôi thích|mình thích|tôi ghét|tôi sợ|tôi đang học|tôi làm nghề)\s+([^.!?\n]{3,100})/i,
          /\b(?:remember that|don't forget that|nhớ rằng|đừng quên là)\s+([^.!?\n]{5,140})/i
        ];

        for (const pattern of userFactPatterns) {
          const match = userMessage.match(pattern);
          if (match) {
            const rawFact = match[0].trim();
            const formatted = `User shared: "${rawFact}"`;
            if (!isAlreadyCaptured(rawFact, formatted)) {
              await this.addMemory(formatted, characterId, 'conversation', sessionId);
              existingTexts.push(rawFact);
            }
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

          if (matchingSentence && !isAlreadyCaptured(matchingSentence)) {
            await this.addMemory(matchingSentence, characterId, 'conversation', sessionId);
          }
        }
      }
    } catch (error) {
      console.warn('[MEMORY SERVICE] Auto-detection warning:', error.message);
    }
  }

  /**
   * Retrieve rolling narrative story summary for a session via O(1) query
   */
  async getSessionStorySummary(sessionId) {
    if (!sessionId) return '';
    try {
      const summaryMem = await this.repository.findStorySummary(sessionId);
      return summaryMem ? summaryMem.content : '';
    } catch {
      return '';
    }
  }

  /**
   * Automatically generate a rolling story checkpoint summarizing earlier conversation turns
   */
  async updateRollingStorySummary(session, character, apiKey = process.env.GEMINI_API_KEY, generate = null) {
    if (!session || !session.messages || session.messages.length < 24) return null;
    if (this.activeSummaryLocks.has(session.id)) return null;

    const totalMsgs = session.messages.length;
    this.activeSummaryLocks.add(session.id);
    try {
      // Checkpoints work for greeting + paired turns (25, 37, ...) as well as even histories.
      const checkpoint = await this.sessionRepo.getSummaryCheckpoint(session.id);
      if (checkpoint && totalMsgs - Number(checkpoint.message_count) < 12) return null;

      const existingSummary = await this.getSessionStorySummary(session.id);
      const olderMsgs = session.messages.slice(0, totalMsgs - 10);
      if (olderMsgs.length < 8) return null;

      const conversationSnippet = olderMsgs.map(m => {
        const text = (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content;
        const speaker = m.role === 'user' ? 'User' : character.name;
        return `${speaker}: ${text.slice(0, 300)}`;
      }).join('\n');

      if (!apiKey && !generate) return null;

      const summaryPrompt = `You are a story chronicler for an ongoing roleplay narrative. Summarize the following earlier events between User and ${character.name} into a cohesive narrative recap (3-5 sentences).
Preserve:
1. Key places visited and battles/events that occurred
2. Promises, confessions, shared secrets, and agreements
3. The current dynamic and emotional bond between the characters

Earlier Conversation:
${conversationSnippet.slice(0, 15000)}

${existingSummary ? `Previous Story Arc Summary:\n${existingSummary}\n` : ''}

Output ONLY the distilled narrative summary text:`;

      const modelsToTry = [...new Set([
        config.GEMINI_MODEL,
        config.GEMINI_FALLBACK_MODEL,
        'gemini-2.5-flash',
        'gemini-2.0-flash'
      ].filter(Boolean))];

      let summaryText = '';
      for (const modelName of modelsToTry) {
        try {
          const res = generate
            ? await generate(summaryPrompt)
            : await aiGateway.generateText({ provider: 'gemini', model: modelName, prompt: summaryPrompt });
          summaryText = (typeof res === 'string' ? res : res?.text || '').trim();
          if (summaryText) break;
        } catch {
          // Continue to next fallback model
        }
      }

      if (!summaryText) return null;
      const saved = await this.sessionRepo.commitSummaryCheckpoint(
        session.id,
        totalMsgs,
        session.revision,
        (db) => this.repository.upsertStorySummary(character.id, session.id, summaryText, db)
      );
      return saved ? saved.toJSON() : null;
    } catch (err) {
      console.warn('[MEMORY SERVICE] Rolling summary warning:', err.message);
      return null;
    } finally {
      this.activeSummaryLocks.delete(session.id);
    }
  }
}

export const memoryService = new SemanticMemoryService();
