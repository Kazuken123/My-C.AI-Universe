import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestEnvironment } from '../scripts/run-tests.js';

const baseTempDir = process.env.DATA_DIR || tmpdir();
const directory = mkdtempSync(path.join(baseTempDir, 'p1-story-chronicle-cross-'));
Object.assign(process.env, createTestEnvironment(directory));
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { closeDatabase, getDatabase } = await import('../backend/db/database.js');
const { backgroundTaskRegistry } = await import('../backend/core/background-tasks.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { StoryRepository } = await import('../backend/repositories/StoryRepository.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { StoryDirectorService } = await import('../backend/services/story-director.service.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const { executeStoryTurn } = await import('../backend/services/chat-turn/story-turn-executor.js');
const db = getDatabase();

after(async (t) => {
  await backgroundTaskRegistry.drain();
  await closeDatabase();
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
    t.diagnostic(`Temporary SQLite file still locked during teardown: ${directory}`);
  }
});

function deferred() {
  let resolve;
  const promise = new Promise(res => { resolve = res; });
  return { promise, resolve };
}

test('cross-lane: atomic Story episode commit vs competing rollback + two-batch Chronicle cursor with fresh reader', async (t) => {
  const storiesRepo = new StoryRepository();
  const sessionsRepo = new ChatSessionRepository({ storyRepository: storiesRepo });
  const memoryService = new SemanticMemoryService(undefined, undefined, sessionsRepo);

  const story = await storiesRepo.saveStoryWithAssets({
    title: 'Harbor Signal',
    worldPremise: 'Opening harbor scene.',
    cast: [{ id: 'cast_mara', name: 'Mara', roleTier: 'lead' }]
  });

  // Seed 22 committed baseline messages (positions 0..21) so 1 winning turn (+2 msgs = 24)
  // reaches the Chronicle threshold cleanly with WINNING_MARKER inside the first summarized window [0..14)
  // wait: positions 0..11 are earlier turns, so let's seed 10 baseline messages first (0..9),
  // run the competing turn barrier at positions 10..11 so WINNING_MARKER lands inside window [0..14),
  // then commit 12 more messages to reach 24 total before Chronicle batch 1!
  const initialSession = new ChatSession({
    mode: 'story',
    storyId: story.id,
    title: story.title,
    storyConfig: { directorEffort: 'off' },
    narrativeState: { story: { location: 'Pier 4' } }
  });
  for (let i = 0; i < 10; i++) {
    initialSession.addMessage({
      role: i % 2 === 0 ? 'model' : 'user',
      content: `BASE_TURN_${String(i).padStart(2, '0')}`
    });
  }
  await sessionsRepo.save(initialSession);

  // Two independent fresh readers load the same committed revision R
  const winnerReader = await sessionsRepo.findByIdAdmin(initialSession.id);
  const loserReader = await sessionsRepo.findByIdAdmin(initialSession.id);
  assert.equal(winnerReader.revision, loserReader.revision);

  const WIN_MARKER = 'WINNING_MARKER_ALPHA';
  const WIN_FACT = 'WINNING_FACT_ALPHA_VAULT_KEY';
  const LOSE_MARKER = 'LOSING_MARKER_BETA';
  const LOSE_FACT = 'LOSING_FACT_BETA_DECOY';
  const ROLLBACK_MARKER = 'ROLLED_BACK_MARKER_GAMMA';
  const ROLLBACK_FACT = 'ROLLED_BACK_FACT_GAMMA_FAULT';

  const bothGenerated = deferred();
  const winnerCommitted = deferred();
  let generatedCount = 0;

  const ai = {
    async chat(_subject, userInput) {
      if (userInput.includes(WIN_MARKER)) {
        generatedCount++;
        if (generatedCount === 2) bothGenerated.resolve();
        await bothGenerated.promise;
        return `Mara hands over ${WIN_MARKER}.\n[[STORY_STATE:{"eventUpdate":"${WIN_FACT}","location":"Signal Vault"}]]`;
      }
      if (userInput.includes(LOSE_MARKER)) {
        generatedCount++;
        if (generatedCount === 2) bothGenerated.resolve();
        await bothGenerated.promise;
        // Hold loser commit until winner commits so revision conflict is deterministic
        await winnerCommitted.promise;
        return `Decoy reply ${LOSE_MARKER}.\n[[STORY_STATE:{"eventUpdate":"${LOSE_FACT}","location":"False Pier"}]]`;
      }
      if (userInput.includes(ROLLBACK_MARKER)) {
        return `Fault reply ${ROLLBACK_MARKER}.\n[[STORY_STATE:{"eventUpdate":"${ROLLBACK_FACT}","location":"Fault Pier"}]]`;
      }
      return `Committed reply for ${userInput}.`;
    }
  };

  const pipeline = {
    storiesRepo,
    sessionsRepo,
    storyDirector: new StoryDirectorService({ ai, storyRepo: storiesRepo }),
    personasRepo: { findDefault: async () => null, findById: async () => null },
    memoryService,
    ai
  };

  // Race winner and competing loser against the exact same revision with controlled barriers
  const winnerPromise = executeStoryTurn(
    pipeline,
    { storyId: story.id, message: `User action ${WIN_MARKER}`, directorEffort: 'off' },
    winnerReader
  ).then((res) => {
    winnerCommitted.resolve();
    return res;
  });

  const loserPromise = executeStoryTurn(
    pipeline,
    { storyId: story.id, message: `Competing action ${LOSE_MARKER}`, directorEffort: 'off' },
    loserReader
  );

  const [winOutcome, loseOutcome] = await Promise.allSettled([winnerPromise, loserPromise]);
  assert.equal(winOutcome.status, 'fulfilled', 'Winning Story turn must commit cleanly');
  assert.equal(loseOutcome.status, 'rejected', 'Competing stale-revision Story turn must be rejected');
  assert.equal(loseOutcome.reason?.name, 'ConflictError');

  // Also run a fault-injected episode write that fails on story_memories insert and rolls back completely
  const rollbackReader = await sessionsRepo.findByIdAdmin(initialSession.id);
  const revisionBeforeRollback = rollbackReader.revision;
  await db.exec(`
    CREATE TRIGGER p1_cross_fail_memory BEFORE INSERT ON story_memories
    WHEN NEW.content = '${ROLLBACK_FACT}'
    BEGIN SELECT RAISE(ABORT, 'injected cross-lane rollback'); END;
  `);
  t.after(() => db.exec('DROP TRIGGER IF EXISTS p1_cross_fail_memory'));
  await assert.rejects(
    executeStoryTurn(
      pipeline,
      { storyId: story.id, message: `Fault action ${ROLLBACK_MARKER}`, directorEffort: 'off' },
      rollbackReader
    ),
    /injected cross-lane rollback/
  );
  await db.exec('DROP TRIGGER IF EXISTS p1_cross_fail_memory');

  // Verify via fresh reader + direct SQL that ONLY winner persisted and neither loser nor rolled-back marker exists
  const afterRaceSession = await sessionsRepo.findByIdAdmin(initialSession.id);
  assert.equal(afterRaceSession.revision, revisionBeforeRollback);
  assert.equal(afterRaceSession.messages.length, 12);

  const allPersistedMessages = await db.prepare('SELECT content FROM chat_messages WHERE session_id = ?').all(initialSession.id);
  const allPersistedVariants = await db.prepare(
    'SELECT text FROM message_variants WHERE message_id IN (SELECT id FROM chat_messages WHERE session_id = ?)'
  ).all(initialSession.id);
  const allPersistedMemories = await db.prepare('SELECT kind, content FROM story_memories WHERE session_id = ?').all(initialSession.id);

  const persistedBlob = JSON.stringify({ allPersistedMessages, allPersistedVariants, allPersistedMemories });
  assert.ok(persistedBlob.includes(WIN_MARKER), 'Winning marker must be persisted');
  assert.ok(persistedBlob.includes(WIN_FACT), 'Winning story memory fact must be persisted');
  assert.equal(persistedBlob.includes(LOSE_MARKER), false, 'Competing loser marker must be absent');
  assert.equal(persistedBlob.includes(LOSE_FACT), false, 'Competing loser fact must be absent');
  assert.equal(persistedBlob.includes(ROLLBACK_MARKER), false, 'Rolled-back marker must be absent');
  assert.equal(persistedBlob.includes(ROLLBACK_FACT), false, 'Rolled-back fact must be absent');

  // Advance committed history to 24 messages (positions 12..23) so WIN_MARKER (pos 10,11) is inside Batch 1 [0..14)
  for (let i = 12; i < 24; i++) {
    afterRaceSession.addMessage({
      role: i % 2 === 0 ? 'user' : 'model',
      content: `BATCH1_PAD_${String(i).padStart(2, '0')}`
    });
  }
  await sessionsRepo.save(afterRaceSession);

  // Fresh reader before Chronicle run 1
  const freshBatch1 = await sessionsRepo.findByIdAdmin(initialSession.id);
  const chroniclePrompts = [];
  const fakeChronicleGenerate = async (prompt) => {
    chroniclePrompts.push(prompt);
    return `Chronicle summary #${chroniclePrompts.length}`;
  };

  const batch1 = await memoryService.updateRollingStoryChronicle(freshBatch1, story, {
    storyRepo: storiesRepo,
    generate: fakeChronicleGenerate
  });
  assert.equal(batch1?.content, 'Chronicle summary #1');
  assert.equal(chroniclePrompts.length, 1);
  assert.ok(chroniclePrompts[0].includes(WIN_MARKER), 'Chronicle batch 1 must include winning marker');
  assert.equal(chroniclePrompts[0].includes(LOSE_MARKER), false, 'Chronicle batch 1 must never see losing marker');
  assert.equal(chroniclePrompts[0].includes(ROLLBACK_MARKER), false, 'Chronicle batch 1 must never see rolled-back marker');
  assert.equal(chroniclePrompts[0].includes('BATCH1_PAD_14'), false, 'Chronicle batch 1 must preserve recent tail [14..23]');

  const cp1 = await sessionsRepo.getChronicleCheckpoint(initialSession.id);
  assert.equal(cp1.summarized_count, 14);
  assert.equal(cp1.last_message_id, freshBatch1.messages[13].id);
  assert.equal(cp1.revision, freshBatch1.revision);

  // Immediate retry with no new committed turns must neither skip nor replay
  assert.equal(
    await memoryService.updateRollingStoryChronicle(freshBatch1, story, {
      storyRepo: storiesRepo,
      generate: fakeChronicleGenerate
    }),
    null
  );
  assert.equal(chroniclePrompts.length, 1);

  // Commit 12 more messages (total 36, positions 24..35), reload fresh reader, run Chronicle batch 2
  for (let i = 24; i < 36; i++) {
    freshBatch1.addMessage({
      role: i % 2 === 0 ? 'user' : 'model',
      content: `BATCH2_MSG_${String(i).padStart(2, '0')}`
    });
  }
  await sessionsRepo.save(freshBatch1);
  const freshBatch2 = await sessionsRepo.findByIdAdmin(initialSession.id);

  const batch2 = await memoryService.updateRollingStoryChronicle(freshBatch2, story, {
    storyRepo: storiesRepo,
    generate: fakeChronicleGenerate
  });
  assert.equal(batch2?.content, 'Chronicle summary #2');
  assert.equal(chroniclePrompts.length, 2);

  // Winning fact was summarized once in batch 1 and MUST NOT be replayed in batch 2 input;
  // batch 2 consumes ONLY committed unseen messages [14..25] and preserves tail [26..35]
  assert.equal(chroniclePrompts[1].includes(WIN_MARKER), false, 'Winning turn must not replay in Chronicle batch 2');
  assert.equal(chroniclePrompts[1].includes(LOSE_MARKER), false, 'Loser marker must remain absent in Chronicle batch 2');
  assert.equal(chroniclePrompts[1].includes(ROLLBACK_MARKER), false, 'Rolled-back marker must remain absent in Chronicle batch 2');
  assert.match(chroniclePrompts[1], /Previous Chronicle:\nChronicle summary #1/);
  assert.ok(chroniclePrompts[1].includes('BATCH1_PAD_14'), 'Batch 2 must start at cursor 14 without skipping');
  assert.ok(chroniclePrompts[1].includes('BATCH2_MSG_25'), 'Batch 2 must consume through index 25');
  assert.equal(chroniclePrompts[1].includes('BATCH2_MSG_26'), false, 'Batch 2 must preserve recent tail [26..35]');

  const cp2 = await sessionsRepo.getChronicleCheckpoint(initialSession.id);
  assert.equal(cp2.summarized_count, 26);
  assert.equal(cp2.last_message_id, freshBatch2.messages[25].id);
  assert.equal(cp2.revision, freshBatch2.revision);

  // Retry after batch 2 must be a clean no-op
  assert.equal(
    await memoryService.updateRollingStoryChronicle(freshBatch2, story, {
      storyRepo: storiesRepo,
      generate: fakeChronicleGenerate
    }),
    null
  );
  assert.equal(chroniclePrompts.length, 2);
  await backgroundTaskRegistry.drain();
});
