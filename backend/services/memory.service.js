import { memoryRepository, chatSessionRepository, storyRepository } from '../repositories/index.js';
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
   * Precompute query token frequencies, norm, and strict-prefix weights once per query
   */
  prepareQuery(query) {
    const qTokens = this.tokenize(query);
    if (qTokens.length === 0) {
      return {
        empty: true,
        qFreq: null,
        qNormSqrt: 0,
        maxTermLength: 0,
        strictPrefixWeights: null,
        qFirstChars: null,
        qTermLengths: null
      };
    }

    const qFreq = new Map();
    for (const t of qTokens) qFreq.set(t, (qFreq.get(t) || 0) + 1);

    let qNorm = 0;
    let maxTermLength = 0;
    const strictPrefixWeights = new Map();
    const qFirstChars = new Set();
    const lengthSet = new Set();

    for (const [term, count] of qFreq.entries()) {
      qNorm += count * count;
      const len = term.length;
      if (len > maxTermLength) maxTermLength = len;
      qFirstChars.add(term.charCodeAt(0));
      lengthSet.add(len);
      for (let i = 1; i < len; i++) {
        const prefix = term.slice(0, i);
        strictPrefixWeights.set(prefix, (strictPrefixWeights.get(prefix) || 0) + count);
      }
    }

    const qTermLengths = [...lengthSet].sort((a, b) => a - b);

    return {
      empty: false,
      qFreq,
      qNormSqrt: Math.sqrt(qNorm),
      maxTermLength,
      strictPrefixWeights,
      qFirstChars,
      qTermLengths
    };
  }

  /**
   * Compute cosine similarity + partial stem overlap against a prepared query in one pass over memory terms
   */
  computeSimilarityPrepared(preparedQuery, memoryText) {
    if (!preparedQuery || preparedQuery.empty) return 0;

    const mTokens = this.tokenize(memoryText);
    if (mTokens.length === 0) return 0;

    const mFreq = new Map();
    for (const t of mTokens) mFreq.set(t, (mFreq.get(t) || 0) + 1);

    const { qFreq, qNormSqrt, strictPrefixWeights, qFirstChars, qTermLengths } = preparedQuery;

    let exactSum = 0;
    let prefixSum = 0;
    let mNorm = 0;

    for (const [mTerm, mCount] of mFreq.entries()) {
      mNorm += mCount * mCount;

      if (!qFirstChars.has(mTerm.charCodeAt(0))) continue;

      const qExact = qFreq.get(mTerm);
      if (qExact !== undefined) {
        exactSum += qExact * mCount;
        // Cancel strict-prefix weights contributed by this exact-matched query term
        for (let len = 1; len < mTerm.length; len++) {
          const prefixMCount = mFreq.get(mTerm.slice(0, len));
          if (prefixMCount !== undefined) {
            prefixSum -= qExact * prefixMCount;
          }
        }
      }

      const qSuperWeight = strictPrefixWeights.get(mTerm);
      if (qSuperWeight !== undefined) {
        prefixSum += qSuperWeight * mCount;
      }

      for (let i = 0; i < qTermLengths.length; i++) {
        const len = qTermLengths[i];
        if (len >= mTerm.length) break;
        const prefix = mTerm.slice(0, len);
        const qPrefixCount = qFreq.get(prefix);
        if (qPrefixCount !== undefined && !mFreq.has(prefix)) {
          prefixSum += qPrefixCount * mCount;
        }
      }
    }

    const denom = qNormSqrt * Math.sqrt(mNorm);
    const dotProduct = exactSum + 0.6 * prefixSum;
    return denom > 0 ? Math.min(1, dotProduct / denom) : 0;
  }

  /**
   * Compute cosine similarity + partial stem overlap between two strings
   */
  computeSimilarity(query, memoryText) {
    return this.computeSimilarityPrepared(this.prepareQuery(query), memoryText);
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
    const cleanLower = cleanContent.toLowerCase();
    const preparedQuery = this.prepareQuery(cleanContent);
    const isDuplicate = scopedMemories.some(
      m => ((m.sessionId || null) === (sessionId || null)) && (
        m.content.toLowerCase() === cleanLower ||
        this.computeSimilarityPrepared(preparedQuery, m.content) > 0.85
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
   * Preload authoritative SQL memory rows for a character + session context.
   */
  async preloadContextMemories(characterId, sessionId = null) {
    if (!characterId) return [];
    return await this.repository.findForContext(characterId, sessionId);
  }

  /**
   * Retrieve top-K relevant memories scoped to character lore + active session
   */
  async retrieveRelevantMemories(query, characterId, topK = 4, sessionId = null, { preloadedRows = null } = {}) {
    const pyResults = await this.pyClient.retrieveMemories(query, characterId, topK, 0.25, sessionId);
    // Python is a ranking cache, never an authority for existence, scope, or text.
    // Read SQL after the upstream call whenever Python retrieval ran so a deletion during retrieval is respected.
    const charMemories = (pyResults === null && Array.isArray(preloadedRows))
      ? preloadedRows
      : await this.repository.findForContext(characterId, sessionId);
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
    const preparedQuery = this.prepareQuery(query);
    const scored = [];
    for (let idx = 0; idx < charMemories.length; idx++) {
      const mem = charMemories[idx];
      const sim = this.computeSimilarityPrepared(preparedQuery, mem.content);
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
   * Retrieve rolling narrative story summary for a session via O(1) query.
   * Prefers mode-agnostic `chat_summary_checkpoints.summary_text` (works for both Chat and Story modes),
   * falling back to legacy `character_memories` rows for pre-migration Character sessions.
   */
  async getSessionStorySummary(sessionId) {
    if (!sessionId) return '';
    try {
      const [checkpoint, summaryMem, narrativeSummary] = await Promise.all([
        (this.sessionRepo && typeof this.sessionRepo.getSummaryCheckpoint === 'function')
          ? this.sessionRepo.getSummaryCheckpoint(sessionId).catch(() => null)
          : Promise.resolve(null),
        (this.repository && typeof this.repository.findStorySummary === 'function')
          ? this.repository.findStorySummary(sessionId).catch(() => null)
          : Promise.resolve(null),
        (typeof this.sessionRepo?.findStorySummaryFromNarrativeState === 'function')
          ? this.sessionRepo.findStorySummaryFromNarrativeState(sessionId).catch(() => '')
          : Promise.resolve('')
      ]);
      if (checkpoint && typeof checkpoint.summary_text === 'string' && checkpoint.summary_text.trim()) {
        return checkpoint.summary_text.trim();
      }
      if (summaryMem?.content) return summaryMem.content;
      return typeof narrativeSummary === 'string' ? narrativeSummary : '';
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
  async updateRollingStorySummary(session, subject = null, _apiKey = null, generate = null, options = {}) {
    const isStoryMode = Boolean(
      session?.mode === 'story' ||
      subject?.mode === 'story' ||
      (!session?.characterId && session?.storyId)
    );
    const minMessages = Number.isFinite(Number(options?.minMessages))
      ? Number(options.minMessages)
      : (isStoryMode ? 12 : (config.SUMMARY_MIN_MESSAGES || 24));
    const stepMessages = Number.isFinite(Number(options?.checkpointInterval))
      ? Number(options.checkpointInterval)
      : (isStoryMode ? 6 : (config.SUMMARY_STEP_MESSAGES || 12));
    const configuredTail = config.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES || 10;
    const maxDeltaChars = config.SUMMARY_MAX_DELTA_CHARS || 15000;
    const maxMsgChars = config.SUMMARY_MAX_MSG_CHARS || 350;
    const minOlder = isStoryMode ? 4 : 8;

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

      const tailMessages = isStoryMode
        ? Math.min(configuredTail, Math.max(6, totalMsgs - minOlder))
        : configuredTail;

      let startIdx = 0;
      if (hasValidCheckpoint) {
        const storedCursor = Number(checkpoint.summarized_count ?? 0);
        startIdx = Number.isFinite(storedCursor) && storedCursor > 0
          ? Math.min(totalMsgs, Math.floor(storedCursor))
          : Math.max(0, Math.floor(checkpointMsgCount) - tailMessages);
      }

      const endIdx = Math.max(startIdx, totalMsgs - tailMessages);
      const deltaMsgs = session.messages.slice(startIdx, endIdx);
      if (deltaMsgs.length === 0 || (startIdx === 0 && deltaMsgs.length < minOlder)) return null;

      const existingSummary = hasValidCheckpoint
        ? capSummaryText(
            (typeof checkpoint?.summary_text === 'string' && checkpoint.summary_text.trim())
              ? checkpoint.summary_text
              : ((isStoryMode && session?.narrativeState?.story?.rollingSummary)
                  ? String(session.narrativeState.story.rollingSummary).trim()
                  : await this.getSessionStorySummary(session.id))
          )
        : '';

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
        ? `the multi-cast interactive story "${subjectName}"`
        : `User and ${subjectName}`;

      const summaryPrompt = `You are a story chronicler for an ongoing ${isStoryMode ? 'multi-cast interactive story' : 'roleplay narrative'}. ${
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

      const upsertSummaryFn = isStoryMode
        ? async (db) => {
            const row = await db.prepare('SELECT narrative_state FROM chat_sessions WHERE id = ?').get(session.id);
            let state;
            try {
              state = row?.narrative_state ? JSON.parse(row.narrative_state) : {};
            } catch {
              state = {};
            }
            state.storySummary = cappedSummaryText;
            if (!state.story || typeof state.story !== 'object') state.story = {};
            state.story.rollingSummary = cappedSummaryText;
            await db.prepare('UPDATE chat_sessions SET narrative_state = ? WHERE id = ?')
              .run(JSON.stringify(state), session.id);
            if (session.narrativeState && typeof session.narrativeState === 'object') {
              session.narrativeState.storySummary = cappedSummaryText;
              if (session.narrativeState.story && typeof session.narrativeState.story === 'object') {
                session.narrativeState.story.rollingSummary = cappedSummaryText;
              }
            }
            return { sessionId: session.id, content: cappedSummaryText, source: 'story_summary' };
          }
        : upsertCharacterMemoryFn;

      const saved = await this.sessionRepo.commitSummaryCheckpoint(
        session.id,
        totalMsgs,
        session.revision,
        upsertSummaryFn,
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

  /**
   * Retrieve the latest rolling chronicle summary for a Story Mode session.
   */
  async getStoryChronicle(sessionId, storyRepo = storyRepository) {
    if (!sessionId || typeof storyRepo?.findChronicleSummary !== 'function') return '';
    try {
      const chronicle = await storyRepo.findChronicleSummary(sessionId);
      return chronicle ? chronicle.content : '';
    } catch {
      return '';
    }
  }

  /**
   * Hybrid Story Mode memory retrieval: combines the 4 newest episodic story_memories rows
   * with the top 6 semantically relevant older rows scored via computeSimilarity + optional memoryClient.
   */
  async retrieveHybridStoryMemories({
    query = '',
    storyId = null,
    sessionId = null,
    recentLimit = 4,
    semanticLimit = 6,
    storyRepo = storyRepository,
    preloadedMemories = null
  } = {}) {
    if (!sessionId || !storyRepo) return [];
    const safeRecent = Math.max(0, Number(recentLimit) || 4);
    const safeSemantic = Math.max(0, Number(semanticLimit) || 6);

    let allRows = [];
    if (Array.isArray(preloadedMemories)) {
      allRows = preloadedMemories.filter(m => String(m?.kind || '') !== 'chronicle');
    } else if (typeof storyRepo.getStoryMemories === 'function') {
      allRows = await storyRepo.getStoryMemories(sessionId, {
        excludeKinds: ['chronicle'],
        limit: 200
      });
    } else if (typeof storyRepo.findMemoriesBySession === 'function') {
      allRows = await storyRepo.findMemoriesBySession(sessionId, 200);
      allRows = allRows.filter(m => String(m?.kind || '') !== 'chronicle');
    }

    if (!Array.isArray(allRows) || allRows.length === 0) return [];

    const recent = allRows.slice(0, safeRecent);
    const older = allRows.slice(safeRecent);
    if (older.length === 0 || safeSemantic === 0) {
      return recent;
    }

    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      return [...recent, ...older.slice(0, safeSemantic)];
    }

    const pyScoreById = new Map();
    if (storyId && this.pyClient && typeof this.pyClient.retrieveMemories === 'function') {
      try {
        const pyResults = await this.pyClient.retrieveMemories(
          cleanQuery,
          `story:${storyId}`,
          Math.min(20, safeSemantic * 2),
          0.2,
          sessionId
        );
        if (Array.isArray(pyResults)) {
          for (const item of pyResults) {
            if (item?.id && Number.isFinite(Number(item.similarity))) {
              pyScoreById.set(String(item.id), Number(item.similarity));
            }
          }
        }
      } catch {
        // Optional embedding sidecar failure degrades cleanly to token cosine similarity
      }
    }

    const scoredOlder = older.map((mem, idx) => {
      const lexicalSim = this.computeSimilarity(cleanQuery, mem.content || '');
      const pySim = pyScoreById.get(String(mem.id));
      const combinedScore = Number.isFinite(pySim)
        ? Math.max(lexicalSim, (0.65 * pySim) + (0.35 * lexicalSim))
        : lexicalSim;
      return { mem, score: combinedScore, idx };
    });

    scoredOlder.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.idx - b.idx;
    });

    const topSemantic = scoredOlder.slice(0, safeSemantic).map(entry => entry.mem);
    return [...recent, ...topSemantic];
  }

  /**
   * Fold bounded batches of older, unseen messages into the rolling Story Mode chronicle.
   */
  async updateRollingStoryChronicle(
    session,
    story,
    {
      storyRepo = storyRepository,
      apiKey = process.env.GEMINI_API_KEY,
      generate = null,
      minMessages = 24,
      tailKeep = 10,
      checkpointInterval = 12,
      maxBatchMessages = 24
    } = {}
  ) {
    if (!session || !story?.id || !Array.isArray(session.messages) || (!apiKey && !generate)) return null;
    if (typeof storyRepo?.upsertChronicleSummary !== 'function') return null;

    const lockKey = `story_chronicle:${session.id}`;
    if (this.activeSummaryLocks.has(lockKey)) return null;

    const totalMsgs = session.messages.length;
    const eligibleEnd = totalMsgs - tailKeep;
    const expectedRevision = session.revision;
    this.activeSummaryLocks.add(lockKey);
    try {
      const checkpoint = await this.sessionRepo.getChronicleCheckpoint(session.id);
      const cursorStart = checkpoint ? Math.max(0, Number(checkpoint.summarized_count) || 0) : 0;
      if (cursorStart >= eligibleEnd) return null;

      const anchorId = session.messages[cursorStart - 1]?.id;
      if (cursorStart > 0 && checkpoint.last_message_id && anchorId && anchorId !== checkpoint.last_message_id) return null;

      const unseenCount = eligibleEnd - cursorStart;
      if (cursorStart === 0 ? totalMsgs < minMessages || unseenCount < 8 : unseenCount < checkpointInterval) return null;

      const batchEnd = Math.min(eligibleEnd, cursorStart + Math.max(1, maxBatchMessages));
      const unseenMsgs = session.messages.slice(cursorStart, batchEnd);
      const lastMessageId = unseenMsgs.at(-1)?.id || null;
      const existingChronicle = cursorStart > 0 ? await this.getStoryChronicle(session.id, storyRepo) : '';

      const conversationSnippet = unseenMsgs.map(m => {
        const text = (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content;
        const speaker = m.role === 'user' ? 'Player' : 'Narrator';
        return `${speaker}: ${String(text || '').slice(0, 320)}`;
      }).join('\n');

      const worldLedger = session?.narrativeState?.story?.worldLedger || {};
      const factionSnap = Object.values(worldLedger.factions || {})
        .slice(0, 6)
        .map(f => `${f.name} (${f.status} @ ${f.location}: ${f.agenda})`)
        .join('; ');

      const chroniclePrompt = `You are a campaign chronicler for the interactive story "${story.title || 'Story'}". Distill the earlier turns into a cohesive rolling chronicle (4-6 sentences).
Preserve:
1. Major plot events, turning points, and timeline divergences
2. Alliances, promises, betrayals, and key faction/NPC developments
3. Unresolved threats and active off-screen agendas

Earlier Story Turns:
${conversationSnippet}

${factionSnap ? `Active Factions:\n${factionSnap}\n` : ''}${existingChronicle ? `Previous Chronicle:\n${existingChronicle}\n` : ''}
Output ONLY the distilled rolling chronicle text:`;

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
            ? await generate(chroniclePrompt)
            : await aiGateway.generateText({ provider: 'gemini', model: modelName, prompt: chroniclePrompt });
          summaryText = (typeof res === 'string' ? res : res?.text || '').trim();
          if (summaryText) break;
        } catch {
          // Continue to next fallback model
        }
      }

      if (!summaryText) return null;
      const saved = await this.sessionRepo.commitChronicleCheckpoint(
        session.id,
        { expectedCursor: cursorStart, nextCursor: batchEnd, lastMessageId, expectedRevision },
        (db) => storyRepo.upsertChronicleSummary(story.id, session.id, summaryText, db)
      );
      return saved ? (typeof saved.toJSON === 'function' ? saved.toJSON() : saved) : null;
    } catch (err) {
      console.warn('[MEMORY SERVICE] Rolling story chronicle warning:', err.message);
      return null;
    } finally {
      this.activeSummaryLocks.delete(lockKey);
    }
  }
}

export const memoryService = new SemanticMemoryService();
