import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH ||
    path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { validateAppraisal } = await import('../backend/services/appraisal.service.js');
const { ChatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
const { executeStoryTurn } = await import('../backend/services/chat-turn/story-turn-executor.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const { MemoryRepository } = await import('../backend/repositories/MemoryRepository.js');
const { chatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { storyRepository } = await import('../backend/repositories/StoryRepository.js');
const { StoryDirectorService, initStoryState } = await import('../backend/services/story-director.service.js');
const { compileStorySystemPrompt } = await import('../backend/ai/prompt/ensemble-prompt.js');
const { relationshipService } = await import('../backend/services/relationship.service.js');
const { Character } = await import('../backend/models/Character.js');
const { CharacterMemory } = await import('../backend/models/CharacterMemory.js');
const { Story } = await import('../backend/models/Story.js');

const db = getDatabase();
const memoryRepo = new MemoryRepository();
after(closeDatabase);

const baseAppraisal = {
  intent: 'affection_or_support',
  userEffort: 'meaningful',
  contextStakes: 'shared_moment',
  reason: 'Shared a personal detail and moved the scene.',
  mood: 'Warm',
  intensity: 0.4,
  affinityDelta: 2,
  trustDelta: 2,
  strainDelta: 0
};

test('Req 1: validateAppraisal retains exact-quote memories on 400+ char user messages without promoting paraphrases', () => {
  const quotedFact = 'I grew up near the lighthouse in Hokkaido and still keep my grandfather\'s brass compass.';
  const longUserText = `${'We walked quietly along the harbor pier while the evening mist rolled across the docks. '.repeat(4)}${quotedFact} After pausing by the railing, I looked out over the dark water and wondered whether the ferry would make it back before midnight.`;
  assert.ok(longUserText.length > 400, `Expected > 400 chars, got ${longUserText.length}`);

  const res = validateAppraisal({
    ...baseAppraisal,
    evidence: quotedFact,
    memories: [{
      kind: 'fact',
      content: 'The user owns an heirloom compass from Hokkaido.', // paraphrase must not replace quote
      evidence: quotedFact
    }]
  }, longUserText);

  assert.ok(res, 'Long-message appraisal must validate');
  assert.equal(res.memories.length, 1, 'Memory must not be wiped when userText.length > 250');
  assert.equal(res.memories[0].content, quotedFact, 'Stored memory content must be the exact evidence quote');
  assert.equal(res.memories[0].evidence, quotedFact);
  assert.ok(res.memories[0].content.length <= 250);

  // Short-turn modality safeguard preserved
  const shortText = 'I might visit the lighthouse next week.';
  const shortRes = validateAppraisal({
    ...baseAppraisal,
    evidence: 'visit the lighthouse',
    memories: [{
      kind: 'episode',
      content: 'The user visited the lighthouse.',
      evidence: 'visit the lighthouse'
    }]
  }, shortText);
  assert.equal(shortRes.memories[0].content, shortText);
  assert.equal(shortRes.memories[0].evidence, shortText);
});

test('Req 2: validateAppraisal preserves normalized grounded scene updates and rejects hallucinated scenes', () => {
  const userText = 'Let us head up to the rooftop observatory so we can watch the meteor shower before the storm rolls in.';
  const evidence = 'head up to the rooftop observatory so we can watch the meteor shower';

  const grounded = validateAppraisal({
    ...baseAppraisal,
    evidence,
    scene: {
      location: 'Rooftop Observatory',
      goal: 'Watch meteor shower',
      unresolved: 'Incoming storm',
      evidence
    }
  }, userText);

  assert.ok(grounded?.scene, 'Grounded normalized scene must be preserved');
  assert.equal(grounded.scene.location, 'Rooftop Observatory');
  assert.equal(grounded.scene.goal, 'Watch meteor shower');
  assert.equal(grounded.scene.unresolved, 'Incoming storm');

  const hallucinated = validateAppraisal({
    ...baseAppraisal,
    evidence,
    scene: {
      location: 'Underground Subway Station',
      goal: 'Escape the police',
      unresolved: 'Missing briefcase',
      evidence
    }
  }, userText);

  assert.equal(hallucinated.scene, null, 'Ungrounded hallucinated scene must be rejected');
});

test('Req 3: scheduleCharacterPostTurn runs detectAndStoreFromTurn on turns 1, 2, and 3 even when narrativeState.version === 1 and skips appraisal duplicates', async () => {
  const userId = 'u_req3';
  const charId = 'c_req3';
  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'x','Req3','now','now')").run(userId, userId);
  await db.prepare("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES (?,'Liora','Liora','now','now')").run(charId);

  const character = new Character({ id: charId, name: 'Liora', personality: 'Warm and observant.' });
  const realMemoryService = new SemanticMemoryService(memoryRepo, {
    retrieveMemories: async () => [],
    addMemory: async () => null,
    deleteMemory: async () => false
  }, chatSessionRepository);

  const detectCalls = [];
  const wrappedMemoryService = {
    retrieveRelevantMemories: async () => [],
    getSessionStorySummary: async () => '',
    updateRollingStorySummary: async () => null,
    detectAndStoreFromTurn: async (userText, aiText, cId, sId, opts) => {
      detectCalls.push({ userText, aiText, cId, sId, opts });
      return realMemoryService.detectAndStoreFromTurn(userText, aiText, cId, sId, opts);
    }
  };

  let turnIdx = 0;
  const pipeline = new ChatTurnPipeline({
    sessionsRepo: chatSessionRepository,
    charsRepo: { findById: async () => character, incrementInteractions: async () => {} },
    personasRepo: { findDefault: async () => null, findById: async () => null },
    memoryService: wrappedMemoryService,
    ai: { chat: async () => 'I hear you clearly and will keep that in mind for our next rehearsal.' },
    relationshipService,
    appraiser: {
      appraise: async ({ userText }) => {
        turnIdx++;
        if (turnIdx === 1) {
          // Turn 1 appraisal already captures the user fact
          return validateAppraisal({
            ...baseAppraisal,
            evidence: userText,
            memories: [{ kind: 'fact', content: userText, evidence: userText }]
          }, userText);
        }
        // Turns 2 & 3 appraisal returns no memories -> RAG extraction must still capture them
        return validateAppraisal({ ...baseAppraisal, evidence: userText, memories: [] }, userText);
      }
    },
    scheduleBackground: (fn) => { fn(); }
  });

  const t1 = await pipeline.executeTurn({ userId, charId, message: 'My name is Haru.' });
  await pipeline.executeTurn({ userId, charId, sessionId: t1.sessionId, message: 'I love classical piano.' });
  const t3 = await pipeline.executeTurn({ userId, charId, sessionId: t1.sessionId, message: 'Remember that my birthday is in October.' });

  // Wait for background tasks to flush
  await new Promise(resolve => setTimeout(resolve, 50));

  const savedSession = await chatSessionRepository.findById(t1.sessionId, userId);
  assert.equal(savedSession.narrativeState.version, 1);
  assert.equal(detectCalls.length, 3, 'detectAndStoreFromTurn must run on turns 1, 2, and 3');
  assert.equal(t3.sessionId, t1.sessionId);

  const storedRows = await memoryRepo.findForContext(charId, t1.sessionId);
  const contents = storedRows.map(m => m.content);
  assert.equal(contents.some(c => c.includes('My name is Haru')), false, 'Turn 1 fact already captured by appraisal must be skipped');
  assert.equal(contents.some(c => c.includes('I love classical piano')), true, 'Turn 2 fact must be captured by post-turn RAG');
  assert.equal(contents.some(c => c.includes('my birthday is in October')), true, 'Turn 3 fact must be captured by post-turn RAG');
});

test('Req 4: Story Mode executeStoryTurn records loreCooldowns from res.lorebookIds and suppresses re-injection on cooldown', async () => {
  const userId = 'u_req4';
  const storyId = 'story_req4';
  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'x','Req4','now','now')").run(userId, userId);
  await db.prepare(`INSERT INTO stories (id,title,origin_type,visibility,world_premise,created_at,updated_at)
    VALUES (?,'Observatory Chronicle','original','public','An orbital archive.','now','now')`).run(storyId);

  const storyObj = new Story({
    id: storyId,
    title: 'Observatory Chronicle',
    originType: 'original',
    visibility: 'public',
    worldPremise: 'An orbital archive.',
    arcs: [{ id: 'arc_1', title: 'Opening', startingScene: 'Deck A', activeCastNames: ['Kana Arima'] }],
    cast: [{ id: 'c_kana', name: 'Kana Arima', roleTier: 'lead', keywords: ['kana'] }],
    lorebooks: [
      { id: 'lore_star', title: 'Starlight Protocol', category: 'rule', keywords: ['starlight'], content: 'Starlight protocol lore text.', priority: 8, cooldownTurns: 2 }
    ]
  });

  const injectedLorePerTurn = [];
  const director = new StoryDirectorService({
    ai: { generateStructured: async () => null },
    storyRepo: { findMemoriesBySession: async () => [], addMemory: async () => null }
  });

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: chatSessionRepository,
    storiesRepo: {
      findById: async () => storyObj,
      findMemoriesBySession: async () => [],
      addMemory: async () => null,
      incrementInteractions: async () => {}
    },
    personasRepo: { findDefault: async () => null, findById: async () => null },
    storyDirector: director,
    relationshipService,
    ai: {
      chat: async (_subject, userInput, _history, options) => {
        let resolved = null;
        compileStorySystemPrompt(options.story, options.session, {
          ...options,
          userMsg: userInput,
          onLorebookResolved: (res) => {
            resolved = res;
            options.onLorebookResolved?.(res);
          }
        });
        injectedLorePerTurn.push(resolved?.lorebookIds || []);
        return '**Kana Arima**: "Checking the starlight instruments."';
      }
    },
    scheduleBackground: () => {}
  });

  // Turn 1: triggers lore_star (cooldownTurns: 2) -> sets loreCooldowns.lore_star = 2
  const turn1 = await executeStoryTurn(pipeline, { userId, storyId, message: 'Tell me about the starlight protocol.' });
  assert.deepEqual(injectedLorePerTurn[0], ['lore_star']);
  assert.equal(turn1.storyState.loreCooldowns.lore_star, 2);

  // Turn 2: suppressed while on cooldown (2 -> 1)
  const sessionAfterT1 = await chatSessionRepository.findById(turn1.sessionId, userId);
  const turn2 = await executeStoryTurn(pipeline, { userId, storyId, sessionId: turn1.sessionId, message: 'Explain starlight again.' }, sessionAfterT1);
  assert.deepEqual(injectedLorePerTurn[1], [], 'lore_star must be suppressed on turn +1 while post-beat cooldown > 0');
  assert.equal(turn2.storyState.loreCooldowns.lore_star, 1);

  // Turn 3: post-beat decay reaches 0 (1 -> 0) -> eligible again and re-armed to 2
  const sessionAfterT2 = await chatSessionRepository.findById(turn1.sessionId, userId);
  const turn3 = await executeStoryTurn(pipeline, { userId, storyId, sessionId: turn1.sessionId, message: 'Starlight check.' }, sessionAfterT2);
  assert.deepEqual(injectedLorePerTurn[2], ['lore_star'], 'lore_star must re-activate once post-beat cooldown decays to 0');
  assert.equal(turn3.storyState.loreCooldowns.lore_star, 2);

  // Turn 4: re-armed cooldown suppresses again on the following turn (2 -> 1)
  const sessionAfterT3 = await chatSessionRepository.findById(turn1.sessionId, userId);
  const turn4 = await executeStoryTurn(pipeline, { userId, storyId, sessionId: turn1.sessionId, message: 'Starlight status.' }, sessionAfterT3);
  assert.deepEqual(injectedLorePerTurn[3], [], 're-armed lore_star must be suppressed again on turn +3');
  assert.equal(turn4.storyState.loreCooldowns.lore_star, 1);
});

test('Req 5: SemanticMemoryService Node fallback returns 0 on empty tokens and [] on unrelated queries', async () => {
  const userId = 'u_req5';
  const charId = 'c_req5';
  const sessionId = 's_req5';
  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'x','Req5','now','now')").run(userId, userId);
  await db.prepare("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES (?,'Tester','Tester','now','now')").run(charId);
  await db.prepare("INSERT INTO chat_sessions (id,user_id,character_id,title,created_at,updated_at) VALUES (?,?,?,'S','now','now')").run(sessionId, userId, charId);

  await memoryRepo.save(new CharacterMemory({
    characterId: charId,
    sessionId,
    visibility: 'session',
    content: 'User loves climbing snowy mountains in Hokkaido.',
    source: 'conversation'
  }));

  const service = new SemanticMemoryService(memoryRepo, {
    retrieveMemories: async () => [],
    addMemory: async () => null,
    deleteMemory: async () => false
  }, chatSessionRepository);

  assert.equal(service.computeSimilarity('', 'snowy mountains'), 0);
  assert.equal(service.computeSimilarity('the and or', 'snowy mountains'), 0);
  assert.equal(service.computeSimilarity('snowy mountains', ''), 0);

  const unrelated = await service.retrieveRelevantMemories('quantum semiconductor lithography', charId, 4, sessionId);
  assert.deepEqual(unrelated, [], 'Unrelated query must return [] when Python fallback is empty');

  const related = await service.retrieveRelevantMemories('Hokkaido snowy mountains', charId, 4, sessionId);
  assert.equal(related.length, 1, 'Related query with sim >= 0.2 must be returned');
});

test('Req 6: applyStoryTurnState and StoryRepository.addStoryMemory reject malformed overrides, cap cast churn, enforce NPC thresholds, deduplicate, and cap at 3 writes per turn', async () => {
  const userId = 'u_req6';
  const storyId = 'story_req6';
  const sessionId = 'sess_req6';
  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'x','Req6','now','now')").run(userId, userId);
  await db.prepare(`INSERT INTO stories (id,title,origin_type,visibility,world_premise,created_at,updated_at)
    VALUES (?,'Hardened Story','original','public','Premise','now','now')`).run(storyId);
  await db.prepare(`INSERT INTO chat_sessions (id,user_id,character_id,mode,story_id,title,created_at,updated_at)
    VALUES (?,?,NULL,'story',?,'Story Session','now','now')`).run(sessionId, userId, storyId);

  const story = {
    id: storyId,
    originType: 'original',
    title: 'Hardened Story',
    arcs: [{ id: 'arc_1', title: 'Act 1', startingScene: 'Main Hall', activeCastNames: ['NPC One'] }],
    cast: [
      { id: 'c1', name: 'NPC One', roleTier: 'lead' },
      { id: 'c2', name: 'NPC Two', roleTier: 'supporting' },
      { id: 'c3', name: 'NPC Three', roleTier: 'supporting' },
      { id: 'c4', name: 'NPC Four', roleTier: 'supporting' },
      { id: 'c5', name: 'NPC Five', roleTier: 'minor' }
    ]
  };

  const director = new StoryDirectorService({ storyRepo: storyRepository });
  const baseState = initStoryState(story, { startingArcId: 'arc_1' });

  // 1. Malformed/boilerplate overrides must be rejected; presentCast churn capped at +2 additions
  const reply1 = `**NPC One**: "Let us begin."\n\n[[STORY_STATE:{"location":"none","time":"N/A","presentCast":["NPC One","NPC Two","NPC Three","NPC Four","NPC Five"],"npcDeltas":{"NPC One":{"trust":1,"affinity":1,"note":"watching"},"NPC Two":{"trust":0,"affinity":0,"note":"N/A"}},"eventUpdate":"no change","divergenceDelta":"bad","tensionDelta":null}]]`;
  const r1 = await director.applyStoryTurnState({
    story,
    session: { id: sessionId, storyConfig: { startingArcId: 'arc_1' } },
    storyState: baseState,
    rawReply: reply1,
    storyRepo: storyRepository
  });

  assert.equal(r1.nextState.location, 'Main Hall', 'Boilerplate location "none" must be rejected');
  assert.equal(r1.nextState.timeLabel, baseState.timeLabel, 'Boilerplate time "N/A" must be rejected');
  assert.deepEqual(r1.nextState.presentCastIds, ['c1', 'c2', 'c3'], 'presentCast additions must be capped at 2 per turn');
  assert.equal(r1.memoriesToRecord.length, 0, 'Boilerplate eventUpdate and low-delta/boilerplate npc notes must not be logged');

  // 2. Cap writes to 3 rows per turn even when 5 valid memories are generated
  const reply2 = `**NPC One**: "Everything changed!"\n\n[[STORY_STATE:{"location":"Courtyard","eventUpdate":"Alarm bells rang across the courtyard","npcDeltas":{"NPC One":{"trust":5,"affinity":4,"note":"Swore to protect the northern gate"},"NPC Two":{"trust":-4,"affinity":0,"note":"Suspects a traitor inside the council"},"NPC Three":{"trust":0,"affinity":5,"note":"Handed over the encrypted archive key"},"NPC Four":{"trust":4,"affinity":4,"note":"Agreed to scout the eastern wall"}}}]]`;
  const r2 = await director.applyStoryTurnState({
    story,
    session: { id: sessionId, storyConfig: { startingArcId: 'arc_1' } },
    storyState: r1.nextState,
    rawReply: reply2,
    storyRepo: storyRepository
  });

  assert.equal(r2.memoriesToRecord.length, 3, 'New story_memories writes must be capped at 3 per turn');
  const storedAfterR2 = await storyRepository.findMemoriesBySession(sessionId, 20);
  assert.equal(storedAfterR2.length, 3);

  // 3. Repeating the exact same eventUpdate and NPC note on the next turn must be deduplicated
  const r3 = await director.applyStoryTurnState({
    story,
    session: { id: sessionId, storyConfig: { startingArcId: 'arc_1' } },
    storyState: r2.nextState,
    rawReply: `**NPC One**: "Still on guard."\n\n[[STORY_STATE:{"eventUpdate":"Alarm bells rang across the courtyard","npcDeltas":{"NPC One":{"trust":1,"affinity":0,"note":"Swore to protect the northern gate"}}}]]`,
    storyRepo: storyRepository
  });

  assert.equal(r3.memoriesToRecord.length, 0, 'Duplicate eventUpdate and repeated NPC note must be rejected');
  const storedAfterR3 = await storyRepository.findMemoriesBySession(sessionId, 20);
  assert.equal(storedAfterR3.length, 3);

  // 4. Direct StoryRepository.addStoryMemory deduplicates identical content in same session
  const dupInsert = await storyRepository.addStoryMemory({
    storyId,
    sessionId,
    kind: 'event',
    content: '  alarm bells rang across the courtyard  '
  });
  assert.equal(dupInsert, null, 'addStoryMemory must skip duplicate normalized content in the same session');
  assert.equal((await storyRepository.findMemoriesBySession(sessionId, 20)).length, 3);
});
