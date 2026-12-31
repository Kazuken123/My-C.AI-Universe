import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'cai-token-budget-'));
const createdTempDir = !process.env.DATA_DIR;
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tempDir;
if (!process.env.SQLITE_PATH) {
  process.env.SQLITE_PATH = path.join(tempDir, 'token-budget.sqlite');
}

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const db = getDatabase();
await db.ready;

const { config } = await import('../backend/config/index.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { Character } = await import('../backend/models/Character.js');
const { Story } = await import('../backend/models/Story.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { MemoryRepository } = await import('../backend/repositories/MemoryRepository.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const { ChatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
const {
  estimateTokens,
  capPinnedMessages,
  buildTurnContextWindow
} = await import('../backend/ai/prompt/context-budget.js');
const { generateCharacterPrompt } = await import('../backend/ai/prompt/characterPrompt.js');
const { compileStorySystemPrompt } = await import('../backend/ai/prompt/ensemble-prompt.js');

const sessionsRepo = new ChatSessionRepository();
const memoryRepo = new MemoryRepository();

let fixtureCounter = 0;

async function createUserAndCharacter() {
  fixtureCounter += 1;
  const userId = `u_tb_${fixtureCounter}`;
  const charId = `c_tb_${fixtureCounter}`;
  const now = new Date().toISOString();
  await db.prepare(
    'INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, userId, 'hash', 'Tester', now, now);
  await db.prepare(
    'INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(charId, 'Kana', 'You are Kana.', now, now);
  return { userId, charId };
}

async function createUserAndStory() {
  fixtureCounter += 1;
  const userId = `u_st_${fixtureCounter}`;
  const storyId = `st_tb_${fixtureCounter}`;
  const now = new Date().toISOString();
  await db.prepare(
    'INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, userId, 'hash', 'Player', now, now);
  await db.prepare(
    "INSERT INTO stories (id, origin_type, title, visibility, world_premise, created_at, updated_at) VALUES (?, 'original', ?, 'public', ?, ?, ?)"
  ).run(storyId, 'Starlight Stage', 'A dramatic theater story.', now, now);
  return { userId, storyId };
}

test.after(async () => {
  await closeDatabase();
  if (createdTempDir) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
});

test('updateRollingStorySummary advances from previous checkpoint cursor and retains turns past message 50 when earlier turns exceed 15,000 chars', async () => {
  const { userId, charId } = await createUserAndCharacter();
  const session = new ChatSession({ userId, characterId: charId, provider: 'gemini' });
  const service = new SemanticMemoryService(memoryRepo, {}, sessionsRepo);
  const character = { id: charId, name: 'Kana' };

  // Build 26 messages (~360 chars each) so initial checkpoint summarizes [0..15]
  for (let i = 0; i < 26; i++) {
    const role = i % 2 === 0 ? 'model' : 'user';
    session.addMessage({
      role,
      content: `MSG_${i}_EARLY_MARKER ` + 'A'.repeat(340)
    });
  }
  await sessionsRepo.save(session);

  const prompts = [];
  const firstResult = await service.updateRollingStorySummary(session, character, null, async (prompt) => {
    prompts.push(prompt);
    return { text: 'CHECKPOINT_ONE_RECAP: They met at the rehearsal hall.' };
  });
  assert.ok(firstResult, 'First rolling summary should commit');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /MSG_0_EARLY_MARKER/);

  const cp1 = await sessionsRepo.getSummaryCheckpoint(session.id);
  assert.equal(cp1.message_count, 26);
  assert.equal(cp1.summarized_count, 16);
  assert.equal(cp1.summary_text, 'CHECKPOINT_ONE_RECAP: They met at the rehearsal hall.');

  // Add messages 26..63 (earlier messages 0..49 easily exceed 15,000 chars total)
  for (let i = 26; i < 64; i++) {
    const role = i % 2 === 0 ? 'model' : 'user';
    const marker = i === 52 ? 'MIDDLE_ARC_EVENT_AFTER_50_CONFESSION' : `MSG_${i}_LATER`;
    session.addMessage({
      role,
      content: `${marker} ` + 'B'.repeat(340)
    });
  }
  await sessionsRepo.save(session);

  const secondResult = await service.updateRollingStorySummary(session, character, null, async (prompt) => {
    prompts.push(prompt);
    return { text: 'CHECKPOINT_TWO_RECAP: They rehearsed and shared the confession after message 50.' };
  });
  assert.ok(secondResult, 'Second incremental rolling summary should commit');
  assert.equal(prompts.length, 2);

  // Must merge with previous summary, omit already-summarized message 0, and include message 52!
  assert.match(prompts[1], /Previous Story Arc Summary:/);
  assert.match(prompts[1], /CHECKPOINT_ONE_RECAP/);
  assert.doesNotMatch(prompts[1], /MSG_0_EARLY_MARKER/, 'Already-summarized turns must not be re-sent');
  assert.match(prompts[1], /MIDDLE_ARC_EVENT_AFTER_50_CONFESSION/, 'Turns past message 50 must be included');

  const cp2 = await sessionsRepo.getSummaryCheckpoint(session.id);
  assert.equal(cp2.message_count, 64);
  assert.equal(cp2.summarized_count, 54);
  assert.equal(await service.getSessionStorySummary(session.id), 'CHECKPOINT_TWO_RECAP: They rehearsed and shared the confession after message 50.');
});

test('updateRollingStorySummary caps oversized single delta from the newest end', async () => {
  const { userId, charId } = await createUserAndCharacter();
  const session = new ChatSession({ userId, characterId: charId, provider: 'gemini' });
  const service = new SemanticMemoryService(memoryRepo, {}, sessionsRepo);
  const character = { id: charId, name: 'Kana' };

  // 70 messages * ~360 chars = >25,000 chars in a single initial delta (>15,000 char cap)
  for (let i = 0; i < 70; i++) {
    const marker = i === 0
      ? 'VERY_OLD_DROPPED_TURN'
      : (i === 59 ? 'NEWEST_DELTA_TURN_KEPT' : `TURN_${i}`);
    session.addMessage({
      role: i % 2 === 0 ? 'model' : 'user',
      content: `${marker} ` + 'X'.repeat(340)
    });
  }
  await sessionsRepo.save(session);

  let capturedPrompt = '';
  const result = await service.updateRollingStorySummary(session, character, null, async (prompt) => {
    capturedPrompt = prompt;
    return 'Capped summary text.';
  });
  assert.ok(result);
  assert.match(capturedPrompt, /NEWEST_DELTA_TURN_KEPT/, 'Newest end of oversized delta must be kept');
  assert.doesNotMatch(capturedPrompt, /VERY_OLD_DROPPED_TURN/, 'Oldest end of oversized delta should be trimmed');
});

test('updateRollingStorySummary invokes aiGateway.generateText with active non-Gemini provider when GEMINI_API_KEY is unset', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const { userId, charId } = await createUserAndCharacter();
    const session = new ChatSession({ userId, characterId: charId, provider: 'ollama' });
    for (let i = 0; i < 26; i++) {
      session.addMessage({ role: i % 2 === 0 ? 'model' : 'user', content: `Ollama turn ${i}` });
    }
    await sessionsRepo.save(session);

    const gatewayCalls = [];
    const mockGateway = {
      async generateText(args) {
        gatewayCalls.push(args);
        return 'Ollama generated rolling summary.';
      }
    };

    const service = new SemanticMemoryService(memoryRepo, {}, sessionsRepo, mockGateway);
    const saved = await service.updateRollingStorySummary(session, { id: charId, name: 'Kana' });
    assert.ok(saved, 'Summary should succeed on ollama without GEMINI_API_KEY');
    assert.equal(gatewayCalls.length, 1);
    assert.equal(gatewayCalls[0].provider, 'ollama');
    assert.equal(gatewayCalls[0].task, 'summary');
    assert.equal(await service.getSessionStorySummary(session.id), 'Ollama generated rolling summary.');
  } finally {
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('shared context budget builder omits summarized turns, caps pinned messages, enforces history token budget, and preserves latest exchange', () => {
  const messages = [];
  for (let i = 0; i < 40; i++) {
    messages.push({
      role: i % 2 === 0 ? 'user' : 'model',
      content: `Turn ${i}: ` + 'word '.repeat(50) // ~260 chars (~65 tokens each)
    });
  }

  const pinnedMessages = [];
  for (let i = 0; i < 12; i++) {
    pinnedMessages.push({
      role: i % 2 === 0 ? 'user' : 'model',
      content: `PIN_${i}: ` + 'Z'.repeat(500)
    });
  }

  const result = buildTurnContextWindow({
    messages,
    pinnedMessages,
    storySummary: 'A'.repeat(4000),
    summaryCheckpoint: { message_count: 30, summarized_count: 20, revision: 5 },
    historyTokenBudget: 400,
    summaryTokenBudget: 100,
    pinTokenBudget: 200,
    maxPinnedCount: 4,
    maxPinChars: 120
  });

  // Summarized turns 0..19 must be omitted
  assert.ok(result.history.length > 0);
  for (const msg of result.history) {
    assert.doesNotMatch(msg.content, /^Turn (?:[0-9]|1[0-9]):/, 'Summarized turns must not appear in raw history');
  }
  assert.match(result.history[result.history.length - 1].content, /^Turn 39:/);

  // History token budget respected
  assert.ok(result.stats.historyTokens <= 400, `Expected historyTokens <= 400, got ${result.stats.historyTokens}`);

  // Pinned messages capped newest-first by count, per-pin length, and token budget
  assert.ok(result.pinnedMessages.length <= 4, 'Pinned count must be <= 4');
  assert.ok(result.pinnedMessages.length >= 1);
  assert.match(result.pinnedMessages[result.pinnedMessages.length - 1].content, /^PIN_11:/, 'Newest pin must be retained');
  assert.ok(result.pinnedMessages.every(p => p.content.length <= 120), 'Each pin must respect maxPinChars');
  assert.ok(result.stats.pinnedTokens <= 200, `Expected pinnedTokens <= 200, got ${result.stats.pinnedTokens}`);

  // Summary capped by summaryTokenBudget
  assert.ok(estimateTokens(result.storySummary) <= 100);

  // Oversized latest user+model exchange is still preserved
  const hugeMessages = [
    { role: 'user', content: 'OLD_MSG ' + 'q'.repeat(200) },
    { role: 'user', content: 'LATEST_USER ' + 'u'.repeat(3000) },
    { role: 'model', content: 'LATEST_MODEL ' + 'm'.repeat(3000) }
  ];
  const hugeWindow = buildTurnContextWindow({
    messages: hugeMessages,
    historyTokenBudget: 200,
    minRecentMessages: 2
  });
  assert.equal(hugeWindow.history.length, 2, 'Latest user+model exchange must be kept even when oversized');
  assert.match(hugeWindow.history[0].content, /^LATEST_USER/);
  assert.match(hugeWindow.history[1].content, /^LATEST_MODEL/);

  // Direct prompt builders also cap pinned messages
  const cappedDirect = capPinnedMessages(pinnedMessages, { maxCount: 3, maxCharsPerPin: 100, maxTokens: 150 });
  assert.ok(cappedDirect.length <= 3);
  const charPrompt = generateCharacterPrompt({ name: 'Kana', systemPrompt: 'Base.' }, { pinnedMessages });
  assert.match(charPrompt, /PIN_11:/);
  assert.doesNotMatch(charPrompt, /PIN_0:/);

  const storyPrompt = compileStorySystemPrompt({ title: 'Stage', cast: [] }, {}, { pinnedMessages, storySummary: 'Chronicle line.' });
  assert.match(storyPrompt, /\[STORY CHRONICLE \/ RECAP\]\nChronicle line\./);
  assert.match(storyPrompt, /PIN_11:/);
  assert.doesNotMatch(storyPrompt, /PIN_0:/);
});

test('Story Mode persists rolling summaries, passes non-empty storySummary to evaluateStoryBeat and ensemble-prompt, caps history tokens, and schedules background summary', async () => {
  const { userId, storyId } = await createUserAndStory();
  const story = new Story({
    id: storyId,
    originType: 'original',
    title: 'Starlight Stage',
    visibility: 'public',
    worldPremise: 'A dramatic theater story.',
    cast: [{ id: 'cast_1', name: 'Kana', roleTier: 'lead', personality: 'Focused' }]
  });

  const session = new ChatSession({
    userId,
    characterId: null,
    mode: 'story',
    storyId,
    title: story.title,
    provider: 'ollama',
    narrativeState: { story: { turnIndex: 12, presentCastNames: ['Kana'], location: 'Stage', timeLabel: 'Evening' } }
  });

  for (let i = 0; i < 30; i++) {
    const msg = session.addMessage({
      role: i % 2 === 0 ? 'model' : 'user',
      content: `STORY_TURN_${i} ` + 'drama '.repeat(80) // ~490 chars (~123 tokens)
    });
    if (i < 10) msg.isPinned = true;
  }
  await sessionsRepo.save(session);

  // 1. Persist rolling summary for Story Mode (character_id IS NULL) without character_memories
  const memService = new SemanticMemoryService(memoryRepo, {}, sessionsRepo, {
    async generateText() {
      return 'STORY_CHRONICLE: Kana and the player uncovered the backstage rivalry.';
    }
  });
  const committed = await memService.updateRollingStorySummary(session, story.toJSON());
  assert.ok(committed, 'Story Mode rolling summary must commit');
  assert.equal(await memService.getSessionStorySummary(session.id), 'STORY_CHRONICLE: Kana and the player uncovered the backstage rivalry.');

  // 2. Execute Story turn via ChatTurnPipeline and inspect inputs to director, AI, and background scheduler
  let beatSummaryArg = null;
  let capturedAiHistory = null;
  let capturedAiOptions = null;
  let compiledPrompt = '';
  const backgroundJobs = [];

  const pipeline = new ChatTurnPipeline({
    sessionsRepo,
    storiesRepo: {
      findById: async () => story,
      findMemoriesBySession: async () => [],
      incrementInteractions: async () => {}
    },
    personasRepo: { findDefault: async () => null, findById: async () => null },
    memoryService: memService,
    storyDirector: {
      initStoryState: () => ({ turnIndex: 12, presentCastNames: ['Kana'] }),
      parseStoryCommand: () => null,
      evaluateStoryBeat: async (args) => {
        beatSummaryArg = args.storySummary;
        return { storyState: args.storyState, directorBeat: { beatType: 'none' }, deterministicRecap: null };
      },
      applyStoryTurnState: async ({ storyState, rawReply }) => ({
        cleanText: rawReply,
        nextState: { ...storyState, turnIndex: (storyState.turnIndex || 0) + 1 },
        messageMetadata: { speakers: ['Kana'] }
      })
    },
    ai: {
      chat: async (subject, _userMsg, history, options) => {
        capturedAiHistory = history;
        capturedAiOptions = options;
        compiledPrompt = compileStorySystemPrompt(options.story, options.session, options);
        return '*Kana nods firmly.* **Kana**: "Let us begin Act Two."';
      }
    },
    scheduleBackground: (fn) => { backgroundJobs.push(fn); }
  });

  const turnRes = await pipeline.executeTurn({
    userId,
    storyId,
    sessionId: session.id,
    message: 'I step onto the stage.',
    stream: false
  });

  assert.match(turnRes.response, /Act Two/);
  assert.equal(beatSummaryArg, 'STORY_CHRONICLE: Kana and the player uncovered the backstage rivalry.');
  assert.equal(capturedAiOptions.storySummary, 'STORY_CHRONICLE: Kana and the player uncovered the backstage rivalry.');
  assert.match(compiledPrompt, /\[STORY CHRONICLE \/ RECAP\]/);
  assert.match(compiledPrompt, /backstage rivalry/);

  // Summarized turns (0..19) must not be duplicated in raw history, and history tokens must stay within budget
  assert.ok(capturedAiHistory.length > 0);
  for (const msg of capturedAiHistory) {
    assert.doesNotMatch(msg.content, /^STORY_TURN_(?:[0-9]|1[0-9]) /);
  }
  const historyTokenTotal = capturedAiHistory.reduce((s, m) => s + estimateTokens(m.content), 0);
  assert.ok(historyTokenTotal <= config.CONTEXT_HISTORY_TOKEN_BUDGET, `History tokens ${historyTokenTotal} exceeded budget ${config.CONTEXT_HISTORY_TOKEN_BUDGET}`);

  // Pinned messages were capped (10 pinned in session -> <= CONTEXT_MAX_PINNED_MESSAGES)
  assert.ok(capturedAiOptions.pinnedMessages.length <= config.CONTEXT_MAX_PINNED_MESSAGES);

  // Background rolling summary was scheduled after Story turn
  assert.equal(backgroundJobs.length, 1, 'Background rolling summary job should be scheduled for Story turns');
});

test('rewinding a session past its summary checkpoint clears the checkpoint so stale future events do not leak', async () => {
  const { userId, charId } = await createUserAndCharacter();
  const session = new ChatSession({ userId, characterId: charId, provider: 'gemini' });
  const service = new SemanticMemoryService(memoryRepo, {}, sessionsRepo);
  const character = new Character({ id: charId, name: 'Kana', systemPrompt: 'You are Kana.' });

  for (let i = 0; i < 26; i++) {
    session.addMessage({ role: i % 2 === 0 ? 'model' : 'user', content: `Rewind test turn ${i}` });
  }
  await sessionsRepo.save(session);

  // Commit summary checkpoint containing a future event at message count 26
  const committed = await service.updateRollingStorySummary(session, character, null, async () => (
    'FUTURE_EVENT_LEAK_GUARD: They traveled to Kyoto on turn 20.'
  ));
  assert.ok(committed);
  assert.ok(await sessionsRepo.getSummaryCheckpoint(session.id));
  assert.match(await service.getSessionStorySummary(session.id), /FUTURE_EVENT_LEAK_GUARD/);

  // Rewind via ChatTurnPipeline to message index 4 (before checkpoint message_count 26)
  const pipeline = new ChatTurnPipeline({
    sessionsRepo,
    charsRepo: { findById: async () => character, incrementInteractions: async () => {} },
    personasRepo: { findDefault: async () => null, findById: async () => null },
    memoryService: service
  });

  const rewindTargetId = session.messages[4].id;
  await pipeline.rewindSession({ userId, sessionId: session.id, messageId: rewindTargetId });

  assert.equal(await sessionsRepo.getSummaryCheckpoint(session.id), null, 'Checkpoint must be cleared after rewind');
  assert.equal(await service.getSessionStorySummary(session.id), '', 'Stale summary must not remain after rewind');

  // Also verify defensive pruning when rewinding directly via rewindToMessage + sessionsRepo.save
  const reloaded = await sessionsRepo.findById(session.id, userId);
  while (reloaded.messages.length < 26) {
    reloaded.addMessage({ role: reloaded.messages.length % 2 === 0 ? 'model' : 'user', content: `Branch 2 turn ${reloaded.messages.length}` });
  }
  await sessionsRepo.save(reloaded);
  assert.ok(await service.updateRollingStorySummary(reloaded, character, null, async () => 'BRANCH_2_FUTURE_EVENT'));
  assert.ok(await sessionsRepo.getSummaryCheckpoint(reloaded.id));

  reloaded.rewindToMessage(reloaded.messages[3].id);
  await sessionsRepo.save(reloaded);
  assert.equal(await sessionsRepo.getSummaryCheckpoint(reloaded.id), null, 'Direct save after rewind must prune stale checkpoint');
  assert.equal(await service.getSessionStorySummary(reloaded.id), '', 'Direct save after rewind must not leak stale summary');
});
