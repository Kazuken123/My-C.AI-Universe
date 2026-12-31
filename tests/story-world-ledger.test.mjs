import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import express from 'express';

import {
  STORY_DIRECTOR_SCHEMA,
  initStoryState,
  initWorldLedger,
  applyWorldLedgerUpdates,
  parseStoryCommand,
  StoryDirectorService
} from '../backend/services/story-director.service.js';
import {
  compileStorySystemPrompt,
  buildStoryDepth0Anchor
} from '../backend/ai/prompt/ensemble-prompt.js';
import { buildDormantCastCandidates } from '../backend/ai/prompt/dynamic-lorebook.js';
import { ALLOWED_MEMORY_KINDS, Story } from '../backend/models/Story.js';
import { ChatSession, snapshot } from '../backend/models/ChatSession.js';
import { SemanticMemoryService } from '../backend/services/memory.service.js';
import { executeStoryTurn } from '../backend/services/chat-turn/story-turn-executor.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { ChatController } from '../backend/controllers/chat.controller.js';
import { StoryRepository } from '../backend/repositories/StoryRepository.js';
import { ChatSessionRepository } from '../backend/repositories/ChatSessionRepository.js';
import { getDatabase, closeDatabase } from '../backend/db/database.js';
import { applyStoryChronicleMemoryMigration } from '../backend/db/migrations/20261211-story-chronicle-memory.js';

const tempDirs = [];
if (!process.env.SQLITE_PATH) {
  const dir = mkdtempSync(path.join(tmpdir(), 'story-ledger-test-'));
  tempDirs.push(dir);
  process.env.DATA_DIR = dir;
  process.env.SQLITE_PATH = path.join(dir, 'test.sqlite');
}

after(() => {
  try { closeDatabase(); } catch { /* ignore */ }
  for (const dir of tempDirs) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

const SAMPLE_STORY = {
  id: 'story_citadel_1',
  originType: 'original',
  title: 'Iron Citadel',
  worldPremise: 'A besieged mountain fortress full of rival guilds.',
  worldRules: 'Magic leaves an audible hum.',
  toneStyle: 'Grounded dark fantasy',
  startingHooks: [
    {
      title: 'Courtyard Watch',
      openingScene: 'Outer Courtyard',
      activeCastNames: ['Captain Lyra']
    }
  ],
  eventDeck: [
    { title: 'Gatehouse Ambush', description: 'Shadow assassins strike the eastern gate.' }
  ],
  cast: [
    {
      id: 'npc_lyra',
      name: 'Captain Lyra',
      roleTier: 'lead',
      motivation: 'Hold the inner perimeter',
      canonArcIntro: 'STATIC_BLURB_LYRA'
    },
    {
      id: 'npc_bren',
      name: 'Marshal Bren',
      roleTier: 'lead',
      motivation: 'Protect the player and secure the northern bastion',
      canonArcIntro: 'STATIC_BLURB_BREN_SHOULD_NOT_SHOW',
      keywords: ['bastion', 'marshal']
    },
    {
      id: 'npc_vex',
      name: 'Vex the Broker',
      roleTier: 'antagonist',
      motivation: 'Smuggle the vault key out of the citadel',
      canonArcIntro: 'STATIC_BLURB_VEX_SHOULD_NOT_SHOW',
      keywords: ['vault', 'smuggler']
    },
    {
      id: 'npc_pc',
      name: 'Warden Kael',
      roleTier: 'lead',
      motivation: 'Unite the defenders',
      canonArcIntro: 'Playable canon warden'
    }
  ],
  lorebooks: [
    {
      id: 'lore_f1',
      title: 'Iron Watch',
      category: 'faction',
      keywords: ['watch'],
      content: 'Fortress garrison defending the inner wall.'
    },
    {
      id: 'lore_f2',
      title: 'Obsidian Syndicate',
      category: 'faction',
      keywords: ['syndicate'],
      content: 'Smugglers plotting to open the sewers.'
    }
  ]
};

describe('World Ledger initialization, bounds, and rewind snapshots', () => {
  it('populates worldLedger.npcs for every non-player cast member and seeds factions', () => {
    const storyConfig = {
      openingHookIndex: 0,
      playerRoleType: 'canon',
      canonCastId: 'npc_pc'
    };
    const state = initStoryState(SAMPLE_STORY, storyConfig);

    assert.ok(state.worldLedger, 'worldLedger must be initialized');
    assert.equal(state.worldLedger.npcs.npc_pc, undefined, 'Canon PC must be excluded from worldLedger.npcs');

    for (const id of ['npc_lyra', 'npc_bren', 'npc_vex']) {
      const entry = state.worldLedger.npcs[id];
      assert.ok(entry, `Expected worldLedger.npcs.${id}`);
      assert.equal(typeof entry.location, 'string');
      assert.equal(typeof entry.status, 'string');
      assert.equal(typeof entry.agenda, 'string');
      assert.ok(Array.isArray(entry.knownFacts));
      assert.equal(entry.lastUpdatedTurn, 0);
    }

    assert.equal(state.worldLedger.npcs.npc_lyra.location, 'Outer Courtyard');
    assert.equal(state.worldLedger.npcs.npc_lyra.status, 'In current scene');
    assert.equal(state.worldLedger.npcs.npc_bren.location, 'Off-screen');
    assert.equal(state.worldLedger.npcs.npc_bren.status, 'Active off-screen');

    assert.ok(state.worldLedger.factions['iron watch']);
    assert.ok(state.worldLedger.factions['obsidian syndicate']);
  });

  it('enforces knownFacts cap (<= 6) and active factions cap (<= 8)', () => {
    const ledger = initWorldLedger(SAMPLE_STORY, {}, { presentCastIds: ['npc_lyra'], location: 'Courtyard', turnIndex: 0 });
    const npcRoster = SAMPLE_STORY.cast;

    applyWorldLedgerUpdates(ledger, [{
      entityType: 'npc',
      target: 'npc_bren',
      location: 'Northern Bastion',
      status: 'Pinned down',
      agenda: 'Hold the gate',
      knownFacts: ['Fact 1', 'Fact 2', 'Fact 3', 'Fact 4', 'Fact 5', 'Fact 6', 'Fact 7', 'Fact 8']
    }], { npcRoster, story: SAMPLE_STORY, turnIndex: 3 });

    assert.equal(ledger.npcs.npc_bren.knownFacts.length, 6);
    assert.deepEqual(ledger.npcs.npc_bren.knownFacts, ['Fact 3', 'Fact 4', 'Fact 5', 'Fact 6', 'Fact 7', 'Fact 8']);
    assert.equal(ledger.npcs.npc_bren.lastUpdatedTurn, 3);

    for (let i = 1; i <= 10; i++) {
      applyWorldLedgerUpdates(ledger, [{
        entityType: 'faction',
        target: `Guild ${i}`,
        location: `District ${i}`,
        status: 'Mobilizing',
        agenda: `Agenda ${i}`
      }], { npcRoster, story: SAMPLE_STORY, turnIndex: i });
    }

    assert.equal(Object.keys(ledger.factions).length, 8, 'Factions must be capped at 8 active entries');
    assert.ok(ledger.factions['guild 10'], 'Newest faction must be retained');
    assert.equal(ledger.factions['iron watch'], undefined, 'Oldest stale faction must be evicted');
  });

  it('rejects prototype-polluting faction keys in initWorldLedger, /meanwhile, and [[STORY_STATE]] offscreenDeltas', async () => {
    const storyWithDangerousLore = {
      ...SAMPLE_STORY,
      lorebooks: [
        ...SAMPLE_STORY.lorebooks,
        { id: 'lore_proto', title: '__proto__', category: 'faction', keywords: ['proto'], content: 'Should be ignored' },
        { id: 'lore_ctor', title: 'constructor', category: 'faction', keywords: ['ctor'], content: 'Should be ignored' }
      ]
    };

    const ledger = initWorldLedger(storyWithDangerousLore, {}, { presentCastIds: ['npc_lyra'], location: 'Courtyard', turnIndex: 0 });
    assert.equal(Object.hasOwn(ledger.factions, '__proto__'), false);
    assert.equal(Object.hasOwn(ledger.factions, 'constructor'), false);

    try {
      const applied = applyWorldLedgerUpdates(ledger, [
        { entityType: 'faction', target: '__proto__', location: 'Polluted', status: 'Polluted', agenda: 'Polluted' },
        { entityType: 'faction', target: 'constructor', location: 'Polluted', status: 'Polluted', agenda: 'Polluted' },
        { entityType: 'faction', target: 'prototype', location: 'Polluted', status: 'Polluted', agenda: 'Polluted' }
      ], { npcRoster: SAMPLE_STORY.cast, story: SAMPLE_STORY, turnIndex: 1 });

      assert.deepEqual(applied, []);
      assert.equal(({}).status, undefined, 'Object.prototype.status must never be polluted');
      assert.equal(({}).location, undefined, 'Object.prototype.location must never be polluted');
      assert.equal(({}).agenda, undefined, 'Object.prototype.agenda must never be polluted');
      assert.equal(({}).knownFacts, undefined, 'Object.prototype.knownFacts must never be polluted');
      assert.equal(({}).lastUpdatedTurn, undefined, 'Object.prototype.lastUpdatedTurn must never be polluted');
      assert.equal(Object.status, undefined, 'Object.status must never be polluted');

      const director = new StoryDirectorService({
        ai: { async generateStructured() { return null; } }
      });
      const storyConfig = { openingHookIndex: 0, playerRoleType: 'canon', canonCastId: 'npc_pc' };
      const state = initStoryState(SAMPLE_STORY, storyConfig);
      const protoCmd = parseStoryCommand('/meanwhile __proto__');

      const evalRes = await director.evaluateStoryBeat({
        story: SAMPLE_STORY,
        session: { storyConfig },
        storyState: state,
        slashCommand: protoCmd
      });
      assert.equal(({}).status, undefined, '/meanwhile __proto__ must not pollute Object.prototype during evaluateStoryBeat');

      const craftedReply = '*Shadows shift in the citadel.*\n\n[[STORY_STATE:{"location":"Courtyard","time":"Night","offscreenDeltas":{"__proto__":{"entityType":"faction","status":"Poisoned","location":"Poisoned","agenda":"Poisoned"},"constructor":{"entityType":"faction","status":"Poisoned"}}}]]';
      await director.applyStoryTurnState({
        story: SAMPLE_STORY,
        session: { id: 'sess_proto_guard', storyConfig },
        storyState: evalRes.storyState,
        rawReply: craftedReply,
        directorBeat: evalRes.directorBeat,
        slashCommand: protoCmd
      });

      assert.equal(({}).status, undefined, 'applyStoryTurnState must never pollute Object.prototype');
      assert.equal(({}).location, undefined, 'applyStoryTurnState must never pollute Object.prototype.location');
      assert.equal(Object.status, undefined, 'applyStoryTurnState must never mutate Object.status');
    } finally {
      delete Object.prototype.status;
      delete Object.prototype.location;
      delete Object.prototype.agenda;
      delete Object.prototype.knownFacts;
      delete Object.prototype.lastUpdatedTurn;
      delete Object.status;
      delete Object.location;
      delete Object.agenda;
      delete Object.knownFacts;
      delete Object.lastUpdatedTurn;
    }
  });

  it('preserves worldLedger inside narrativeState.story snapshots for rewind compatibility', () => {
    const state0 = initStoryState(SAMPLE_STORY, { openingHookIndex: 0 });
    const session = new ChatSession({
      mode: 'story',
      storyId: SAMPLE_STORY.id,
      title: SAMPLE_STORY.title,
      narrativeState: { story: state0 }
    });
    const snapBefore = snapshot(session);

    session.narrativeState.story.worldLedger.npcs.npc_bren.location = 'Collapsed Bridge';
    session.narrativeState.story.worldLedger.npcs.npc_bren.status = 'Trapped';
    assert.equal(snapBefore.narrativeState.story.worldLedger.npcs.npc_bren.location, 'Off-screen');
    assert.equal(snapBefore.narrativeState.story.worldLedger.npcs.npc_bren.status, 'Active off-screen');
  });
});

describe('Director offscreen_pov beats, Tier-1 eligibility, and /meanwhile', () => {
  it('STORY_DIRECTOR_SCHEMA includes offscreen_pov and worldUpdates', () => {
    assert.ok(STORY_DIRECTOR_SCHEMA.properties.beatType.enum.includes('offscreen_pov'));
    assert.equal(STORY_DIRECTOR_SCHEMA.properties.worldUpdates.type, 'array');
  });

  it('runTier1Pacing signals offscreenEligible for high tension, active threat with absent key ally, or stale >= 4 turns', () => {
    const director = new StoryDirectorService();
    const base = initStoryState(SAMPLE_STORY, { openingHookIndex: 0, playerRoleType: 'canon', canonCastId: 'npc_pc' });

    // 1. Calm turn 2, not stale -> not eligible
    const calm = director.runTier1Pacing(SAMPLE_STORY, { ...base, turnIndex: 2, turnsSinceLastBeat: 0, tensionLevel: 25 });
    assert.equal(calm.offscreenEligible, false);

    // 2. Active threat event while lead ally Bren is off-screen
    const threat = director.runTier1Pacing(SAMPLE_STORY, {
      ...base,
      turnIndex: 2,
      turnsSinceLastBeat: 0,
      tensionLevel: 35,
      activeEvents: [{ title: 'Gatehouse Ambush', description: 'Assassins attack the eastern gate', ttlTurns: 3 }]
    });
    assert.equal(threat.offscreenEligible, true);
    assert.equal(threat.needsDirector, true);
    assert.ok(threat.offscreenCandidates.some(c => c.id === 'npc_bren' && c.reasons.includes('absent_key_ally_during_threat')));

    // 3. High tension with absent NPCs
    const highTension = director.runTier1Pacing(SAMPLE_STORY, {
      ...base,
      turnIndex: 2,
      turnsSinceLastBeat: 0,
      tensionLevel: 72
    });
    assert.equal(highTension.offscreenEligible, true);
    assert.equal(highTension.needsDirector, true);

    // 4. Stale important off-screen NPC (>= 4 turns since lastUpdatedTurn)
    const stale = director.runTier1Pacing(SAMPLE_STORY, {
      ...base,
      turnIndex: 3, // increments to 4 -> 4 - 0 = 4 >= 4
      turnsSinceLastBeat: 0,
      tensionLevel: 20
    });
    assert.equal(stale.offscreenEligible, true);
    assert.ok(stale.offscreenCandidates.some(c => c.reasons.includes('stale_offscreen_npc')));
  });

  it('evaluateStoryBeat emits offscreen_pov on high-tension threat, updates worldLedger, and injects cutaway directive', async () => {
    let capturedPrompt = '';
    const director = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt }) {
          capturedPrompt = prompt;
          return {
            beatType: 'offscreen_pov',
            label: 'Bren Delayed at the Bridge',
            activatedCastIds: ['npc_bren'], // must be cleared for offscreen_pov so Bren stays off-screen
            eventHook: null,
            directorDirective: 'Cut briefly to Marshal Bren holding the collapsed northern bridge against saboteurs, then return to the courtyard.',
            worldUpdates: [
              {
                entityType: 'npc',
                target: 'npc_bren',
                location: 'Northern Bridge',
                status: 'Holding off saboteurs',
                agenda: 'Clear the barricade and reach the player',
                learnedFact: 'The bridge ropes were cut from inside'
              }
            ]
          };
        }
      }
    });

    const storyConfig = { openingHookIndex: 0, playerRoleType: 'canon', canonCastId: 'npc_pc' };
    const state = {
      ...initStoryState(SAMPLE_STORY, storyConfig),
      turnIndex: 2,
      tensionLevel: 75,
      activeEvents: [{ title: 'Sudden Ambush', description: 'Hostiles attack the courtyard', ttlTurns: 3 }]
    };

    const res = await director.evaluateStoryBeat({
      story: SAMPLE_STORY,
      session: { storyConfig },
      storyState: state,
      userText: 'Where is Marshal Bren? Hold the gate!',
      storySummary: 'Earlier, the Iron Watch allied with the player against the Obsidian Syndicate.'
    });

    assert.ok(capturedPrompt.includes('[OFF-SCREEN BEAT ELIGIBLE]'));
    assert.ok(capturedPrompt.includes('Chronicle Recap:'));
    assert.equal(res.directorBeat.beatType, 'offscreen_pov');
    assert.deepEqual(res.directorBeat.activatedCastIds, [], 'offscreen_pov must not teleport absent NPC into presentCastIds');
    assert.equal(res.storyState.presentCastIds.includes('npc_bren'), false);
    assert.equal(res.storyState.worldLedger.npcs.npc_bren.location, 'Northern Bridge');
    assert.equal(res.storyState.worldLedger.npcs.npc_bren.status, 'Holding off saboteurs');
    assert.deepEqual(res.storyState.worldLedger.npcs.npc_bren.knownFacts, ['The bridge ropes were cut from inside']);

    const sysPrompt = compileStorySystemPrompt(
      SAMPLE_STORY,
      { storyConfig, narrativeState: { story: res.storyState } },
      { directorBeat: res.directorBeat, storySummary: 'Earlier, the Iron Watch allied with the player.' }
    );
    assert.ok(sysPrompt.includes('[OFF-SCREEN POV CUTAWAY DIRECTIVE]'));
    assert.ok(sysPrompt.includes('NEVER narrate dialogue, internal thoughts, actions, or choices for the player'));
    assert.ok(sysPrompt.includes('anti-telepathy'));
    assert.ok(sysPrompt.includes('Location: Northern Bridge | Status: Holding off saboteurs'));
    assert.equal(sysPrompt.includes('STATIC_BLURB_BREN_SHOULD_NOT_SHOW'), false, 'Dynamic worldLedger must replace static canonArcIntro');
    assert.ok(sysPrompt.includes('"offscreenDeltas"'));

    const anchor = buildStoryDepth0Anchor(SAMPLE_STORY, res.storyState, res.directorBeat, null, { storyConfig });
    assert.ok(anchor.length <= 720, `Depth-0 anchor exceeded 720 chars (${anchor.length})`);
    assert.ok(anchor.includes('[DIRECTOR (offscreen_pov)]:'));
  });

  it('/meanwhile emits offscreen_pov and applyStoryTurnState persists offscreenDeltas into worldLedger', async () => {
    const director = new StoryDirectorService({
      ai: { async generateStructured() { return null; } } // exercise deterministic /meanwhile fallback
    });
    const storyConfig = { openingHookIndex: 0, playerRoleType: 'canon', canonCastId: 'npc_pc' };
    const state = initStoryState(SAMPLE_STORY, storyConfig);
    const cmd = parseStoryCommand('/meanwhile Vex sneaking into the vault');

    const evalRes = await director.evaluateStoryBeat({
      story: SAMPLE_STORY,
      session: { storyConfig },
      storyState: state,
      slashCommand: cmd
    });

    assert.equal(evalRes.directorBeat.beatType, 'offscreen_pov');
    assert.equal(evalRes.storyState.worldLedger.npcs.npc_vex.lastUpdatedTurn, 1);

    const narratorReply = `*Elsewhere beneath the fortress, Vex pries open the rusted grate.*\n\n[[STORY_STATE:{"location":"Outer Courtyard","time":"Night","presentCast":["Captain Lyra"],"offscreenDeltas":{"Vex the Broker":{"entityType":"npc","location":"Sub-Vault Tunnel","status":"Picking the vault lock","agenda":"Steal the ledger before dawn","knownFacts":["Guards rotated early"]},"Obsidian Syndicate":{"entityType":"faction","location":"Lower Sewers","status":"Staging boats","agenda":"Extract Vex at midnight"}},"eventUpdate":"","divergenceDelta":0,"tensionDelta":4}]]`;

    const reduced = await director.applyStoryTurnState({
      story: SAMPLE_STORY,
      session: { id: 'sess_mw', storyConfig },
      storyState: evalRes.storyState,
      rawReply: narratorReply,
      directorBeat: evalRes.directorBeat,
      slashCommand: cmd
    });

    const vexLedger = reduced.nextState.worldLedger.npcs.npc_vex;
    assert.equal(vexLedger.location, 'Sub-Vault Tunnel');
    assert.equal(vexLedger.status, 'Picking the vault lock');
    assert.equal(vexLedger.agenda, 'Steal the ledger before dawn');
    assert.deepEqual(vexLedger.knownFacts, ['Guards rotated early']);

    const syndicateLedger = reduced.nextState.worldLedger.factions['obsidian syndicate'];
    assert.equal(syndicateLedger.location, 'Lower Sewers');
    assert.equal(syndicateLedger.status, 'Staging boats');
    assert.equal(syndicateLedger.agenda, 'Extract Vex at midnight');
  });

  it('buildDormantCastCandidates renders live worldLedger fields instead of static canonArcIntro', () => {
    const state = initStoryState(SAMPLE_STORY, { openingHookIndex: 0, playerRoleType: 'canon', canonCastId: 'npc_pc' });
    state.worldLedger.npcs.npc_bren = {
      name: 'Marshal Bren',
      location: 'Northern Watchtower',
      status: 'Signaling reinforcements',
      agenda: 'Break the siege',
      knownFacts: ['Eastern gate is compromised'],
      lastUpdatedTurn: 4
    };

    const candidates = buildDormantCastCandidates(SAMPLE_STORY, state, { playerRoleType: 'canon', canonCastId: 'npc_pc' });
    const bren = candidates.find(c => c.castId === 'npc_bren');
    assert.ok(bren);
    assert.ok(bren.content.includes('Location: Northern Watchtower'));
    assert.ok(bren.content.includes('Status: Signaling reinforcements'));
    assert.ok(bren.content.includes('Agenda: Break the siege'));
    assert.ok(bren.content.includes('Known Facts: Eastern gate is compromised'));
    assert.equal(bren.content.includes('STATIC_BLURB_BREN_SHOULD_NOT_SHOW'), false);
  });
});

it('JSON and SSE recap append messages without changing canonical state or writing memories', async t => {
  const db = getDatabase();
  const sessionsRepo = new ChatSessionRepository();
  const storiesRepo = new StoryRepository();
  const userId = 'recap_fixture';
  const story = new Story({ ...SAMPLE_STORY, id: 'story_recap_fixture' });
  await storiesRepo.save(story);
  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'fixture','Fixture','now','now')").run(userId, userId);

  const storyConfig = { directorEffort: 'low' };
  const state = {
    ...initStoryState(story.toJSON(), storyConfig),
    location: 'Guild hall', timeLabel: 'Morning', turnIndex: 12, turnsSinceLastBeat: 3,
    loreCooldowns: { lore_f1: 2 }, npcCooldowns: { npc_bren: 2 },
    activeEvents: [{ title: 'Rope drill', ttlTurns: 2 }], lastSuggestedActions: ['Check the roster']
  };
  const preplan = { beatType: 'npc_interjection', turnIndex: 13, activatedCastIds: ['npc_lyra'] };
  state.preplannedBeat = preplan;
  state.worldLedger.npcs.npc_bren.knownFacts = ['The duty roster lists Bren at the gate this evening.'];
  state.npcRelations.npc_lyra.trust = 8;
  const narrativeState = { story: state, directorPreplan: preplan, lastChange: 'Rope drill began.' };

  const recap = 'The morning rope drill started at the guild hall.';
  const scene = 'Captain Lyra uncoils the rope at the ferry dock.';
  const tag = `\n[[STORY_STATE:${JSON.stringify({
    location: 'Ferry dock', time: 'Evening', presentCast: ['Marshal Bren'],
    npcDeltas: { 'Captain Lyra': { trust: -5, note: 'Lyra disputes the duty roster.' } },
    offscreenDeltas: { 'Marshal Bren': { location: 'Ferry dock', knownFacts: ['The gate watch was canceled.'] } },
    eventUpdate: 'Ferry watch began', divergenceDelta: 8, tensionDelta: 6, suggestedActions: ['Board the ferry']
  })}]]`;
  let backgroundMemoryWrites = 0;
  const backgroundMemoryWrite = async () => { backgroundMemoryWrites++; };
  const rawReply = message => (message.startsWith('/recap') ? recap : scene) + tag;
  const director = new StoryDirectorService();
  director.planNextStoryBeat = async () => null;
  const controller = new ChatController();
  controller.pipeline = new ChatTurnPipeline({
    sessionsRepo, storiesRepo, storyDirector: director,
    personasRepo: { findById: async () => null, findDefault: async () => null },
    preferencesService: { forUser: async () => null },
    memoryService: {
      getSessionStorySummary: async () => '', updateRollingStorySummary: backgroundMemoryWrite,
      updateRollingStoryChronicle: backgroundMemoryWrite
    },
    scheduleBackground: fn => fn(),
    ai: {
      chat: async (_subject, message) => rawReply(message),
      async *chatStream(_subject, message) {
        const reply = rawReply(message);
        for (let i = 0; i < reply.length; i += 11) yield reply.slice(i, i + 11);
      }
    }
  });
  const app = express();
  app.post('/chat', express.json(), (req, res) => {
    req.user = { id: userId, role: 'user' };
    return controller.sendChatMessage(req, res);
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  for (const stream of [false, true]) {
    const session = new ChatSession({
      userId, mode: 'story', storyId: story.id, storyConfig, title: story.title,
      narrativeState: structuredClone(narrativeState), provider: 'gemini'
    });
    for (let i = 0; i < 23; i++) {
      session.addMessage({ role: i % 2 ? 'user' : 'model', content: `Fixture message ${i}` });
    }
    await sessionsRepo.save(session);
    await storiesRepo.addStoryMemory({ sessionId: session.id, storyId: story.id, kind: 'fact', content: 'Bren is on the roster.' });
    const memories = () => db.prepare('SELECT * FROM story_memories WHERE session_id = ?').all(session.id);
    const beforeMemories = await memories();
    const send = async message => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/chat?stream=${stream}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id, storyId: story.id, message })
      });
      assert.equal(response.status, 200);
      if (!stream) return response.json();
      assert.match(response.headers.get('content-type'), /^text\/event-stream/);
      const frames = (await response.text()).split('\n').filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)));
      const final = frames.at(-1);
      assert.equal(final.done, true);
      assert.equal(frames.map(frame => frame.token).join('').trim(), final.response);
      return final;
    };

    const priorBackgroundWrites = backgroundMemoryWrites;
    const result = await send('/recap');
    const saved = await sessionsRepo.findById(session.id, userId);
    assert.equal(result.response, recap);
    assert.equal(saved.messages.length, 25);
    assert.equal(saved.messages.at(-2).getSelectedText(), '/recap');
    assert.equal(saved.messages.at(-1).getSelectedText(), recap);
    assert.deepEqual(result.storyState, state);
    assert.deepEqual(saved.narrativeState, narrativeState);
    assert.deepEqual(await memories(), beforeMemories);
    assert.equal(backgroundMemoryWrites, priorBackgroundWrites);

    const ordinary = await send('Follow Captain Lyra.');
    const advanced = await sessionsRepo.findById(session.id, userId);
    assert.equal(ordinary.response, scene);
    assert.equal(advanced.narrativeState.story.location, 'Ferry dock');
    assert.equal(advanced.narrativeState.story.timeLabel, 'Evening');
    assert.equal(advanced.narrativeState.story.turnIndex, 13);
    assert.ok((await memories()).length > beforeMemories.length);
    assert.equal(backgroundMemoryWrites, priorBackgroundWrites + 2);
  }
});

describe('Chronicle migration, rolling chronicle summarizer, and hybrid memory retrieval', () => {
  it('ALLOWED_MEMORY_KINDS includes chronicle and migration upgrades legacy story_memories table', async () => {
    assert.equal(ALLOWED_MEMORY_KINDS.has('chronicle'), true);

    const dir = mkdtempSync(path.join(tmpdir(), 'chronicle-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy.sqlite');
    const client = createClient({ url: `file:${dbPath}` });

    try {
      await client.executeMultiple(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
        CREATE TABLE stories (id TEXT PRIMARY KEY, title TEXT NOT NULL);
        CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, story_id TEXT);
        CREATE TABLE story_memories (
          id TEXT PRIMARY KEY,
          story_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'fact', 'npc_update', 'divergence')),
          content TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
          FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
        );
        CREATE TRIGGER story_memories_delete_session
          BEFORE DELETE ON chat_sessions BEGIN
            DELETE FROM story_memories WHERE session_id = OLD.id;
          END;
        INSERT INTO stories (id, title) VALUES ('st_1', 'Legacy Story');
        INSERT INTO chat_sessions (id, story_id) VALUES ('sess_1', 'st_1');
        INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at)
          VALUES ('sm_1', 'st_1', 'sess_1', 'event', 'Existing event', '2026-01-01T00:00:00.000Z');
      `);

      // Legacy table rejects 'chronicle' before migration
      await assert.rejects(
        () => client.execute("INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_c', 'st_1', 'sess_1', 'chronicle', 'Summary', '2026-01-02T00:00:00.000Z')")
      );

      await applyStoryChronicleMemoryMigration(client);

      // After migration, 'chronicle' succeeds, existing row is intact, and invalid kinds still fail
      await client.execute("INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_c', 'st_1', 'sess_1', 'chronicle', 'Rolling chronicle recap', '2026-01-02T00:00:00.000Z')");
      const rows = (await client.execute('SELECT id, kind FROM story_memories ORDER BY id')).rows;
      assert.equal(rows.length, 2);
      assert.equal(rows.some(r => r.id === 'sm_c' && r.kind === 'chronicle'), true);

      await assert.rejects(
        () => client.execute("INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_bad', 'st_1', 'sess_1', 'bogus', 'Bad', '2026-01-03T00:00:00.000Z')")
      );

      // Trigger preserved: deleting session cleans up story_memories
      const triggers = (await client.execute("SELECT name FROM sqlite_master WHERE type = 'trigger'")).rows.map(r => r.name);
      assert.ok(triggers.includes('story_memories_delete_session'));
    } finally {
      client.close();
    }
  });

  it('retrieves 4 newest + top 6 semantically relevant older memories across 25+ rows, and runs rolling chronicle at 24+ messages', async () => {
    const db = getDatabase();
    await db.ensureReady?.();

    const storiesRepo = new StoryRepository();
    const sessionsRepo = new ChatSessionRepository();
    const memService = new SemanticMemoryService(undefined, { retrieveMemories: async () => null }, sessionsRepo);

    const story = new Story(SAMPLE_STORY);
    await storiesRepo.save(story);

    const initialState = initStoryState(SAMPLE_STORY, { openingHookIndex: 0 });
    const session = new ChatSession({
      mode: 'story',
      storyId: story.id,
      title: story.title,
      narrativeState: { story: initialState }
    });

    // Populate 24 messages (12 exchanges)
    for (let i = 0; i < 24; i++) {
      session.addMessage({
        role: i % 2 === 0 ? 'user' : 'model',
        content: i === 2
          ? 'We swore a blood oath with Captain Lyra beneath the Sapphire Bell.'
          : `Story turn message ${i + 1} patrolling the outer ramparts.`,
        position: i
      });
    }
    await sessionsRepo.save(session);

    // Insert 26 story_memories rows with turn-2 memory about the Sapphire Bell oath
    const baseTime = Date.parse('2026-05-01T00:00:00.000Z');
    for (let i = 1; i <= 26; i++) {
      const content = i === 2
        ? 'Turn 2: Player forged the Sapphire Bell blood oath alliance with Captain Lyra.'
        : `Turn ${i}: Routine watch report at gate sector ${i}.`;
      await storiesRepo.addStoryMemory({
        storyId: story.id,
        sessionId: session.id,
        kind: 'event',
        content,
        createdAt: new Date(baseTime + i * 1000).toISOString()
      });
    }

    // 1. Hybrid retrieval finds turn-2 Sapphire Bell memory alongside the 4 newest (26, 25, 24, 23)
    const hybrid = await memService.retrieveHybridStoryMemories({
      query: 'Remember our Sapphire Bell blood oath alliance?',
      storyId: story.id,
      sessionId: session.id,
      recentLimit: 4,
      semanticLimit: 6,
      storyRepo: storiesRepo
    });

    assert.equal(hybrid.length, 5, 'Hybrid retrieval must return 4 newest + 1 relevant older row and omit zero-relevance filler');
    assert.ok(hybrid.slice(0, 4).every((m, idx) => m.content.includes(`Turn ${26 - idx}:`)), 'First 4 rows must be the 4 newest');
    assert.ok(hybrid.some(m => m.content.includes('Sapphire Bell blood oath alliance')), 'Older turn-2 memory must be retrieved semantically');
    assert.equal(hybrid.slice(4).some(m => m.content.includes('Routine watch report')), false, 'Zero-relevance older watch reports must be omitted');

    // 2. Rolling chronicle triggers at 24 messages and writes a kind='chronicle' row
    let generateCalls = 0;
    const savedChronicle = await memService.updateRollingStoryChronicle(session, story, {
      storyRepo: storiesRepo,
      generate: async () => {
        generateCalls++;
        return 'The defenders swore the Sapphire Bell oath and fortified the Iron Citadel against the Obsidian Syndicate.';
      }
    });
    assert.equal(generateCalls, 1);
    assert.equal(savedChronicle.kind, 'chronicle');
    assert.ok(savedChronicle.content.includes('Sapphire Bell oath'));

    // Calling again before +12 messages skips due to checkpoint
    const skipped = await memService.updateRollingStoryChronicle(session, story, {
      storyRepo: storiesRepo,
      generate: async () => {
        generateCalls++;
        return 'Should not run yet';
      }
    });
    assert.equal(skipped, null);
    assert.equal(generateCalls, 1);

    // 3. executeStoryTurn passes the chronicle as storySummary to BOTH evaluateStoryBeat and AI prompt,
    //    passes hybrid memories, and schedules background chronicle task
    let directorReceivedSummary = '';
    let aiReceivedSummary = '';
    let aiReceivedMemories = [];
    let scheduledBgCount = 0;

    const fakeDirector = {
      initStoryState,
      parseStoryCommand,
      async evaluateStoryBeat(args) {
        directorReceivedSummary = args.storySummary;
        return { storyState: args.storyState, directorBeat: null };
      },
      async applyStoryTurnState(args) {
        return {
          nextState: args.storyState,
          cleanText: 'Captain Lyra recalls the Sapphire Bell oath.',
          messageMetadata: { speakers: ['Captain Lyra'], directorBeat: null }
        };
      }
    };

    const fakePipeline = {
      storiesRepo,
      sessionsRepo,
      personasRepo: { findById: async () => null, findDefault: async () => null },
      storyDirector: fakeDirector,
      memoryService: memService,
      relationshipService: { extractAndStripStateTag: (t) => ({ cleanText: t }) },
      scheduleBackground: (fn) => {
        scheduledBgCount++;
        // Execute synchronously in test to verify it tracks without throwing
        fn();
      },
      ai: {
        async chat(_subject, _msg, _hist, opts) {
          aiReceivedSummary = opts.storySummary;
          aiReceivedMemories = opts.storyMemories;
          // Verify compileStorySystemPrompt renders [STORY CHRONICLE / RECAP]
          const compiled = compileStorySystemPrompt(opts.story, opts.session, opts);
          assert.ok(compiled.includes('[STORY CHRONICLE / RECAP]'));
          assert.ok(compiled.includes('Sapphire Bell oath'));
          return 'Captain Lyra recalls the Sapphire Bell oath.';
        }
      }
    };

    await executeStoryTurn(fakePipeline, {
      storyId: story.id,
      message: 'Do you remember the Sapphire Bell blood oath?',
      provider: 'gemini'
    }, session);

    assert.ok(directorReceivedSummary.includes('Sapphire Bell oath'), 'evaluateStoryBeat must receive rolling chronicle as storySummary');
    assert.ok(aiReceivedSummary.includes('Sapphire Bell oath'), 'compileStorySystemPrompt must receive rolling chronicle as storySummary');
    assert.equal(aiReceivedMemories.length, 5);
    assert.ok(aiReceivedMemories.some(m => m.content.includes('Sapphire Bell blood oath alliance')));
    assert.equal(scheduledBgCount, 1, 'Background chronicle task must be scheduled when session.messages.length >= 24');
  });
});
