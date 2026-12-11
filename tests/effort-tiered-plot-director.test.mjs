import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DIRECTOR_EFFORT_TIERS,
  DIRECTOR_TIMEOUT_MS,
  normalizeDirectorEffort,
  resolveDirectorEffort,
  hasSuddenSceneShift,
  parseStoryCommand,
  initStoryState,
  StoryDirectorService
} from '../backend/services/story-director.service.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { SemanticMemoryService } from '../backend/services/memory.service.js';
import { ChatSession, ChatMessage } from '../backend/models/ChatSession.js';
import { Character } from '../backend/models/Character.js';
import { buildStoryDepth0Anchor } from '../backend/ai/prompt/ensemble-prompt.js';
import { buildNormalizedTurns, buildFullPrompt, formatDirectDirectorNote } from '../backend/ai/ai-gateway.js';
import { backgroundTaskRegistry } from '../backend/core/background-tasks.js';
import { ValidationError } from '../backend/core/errors.js';

const sampleStory = {
  id: 'story_tiered_1',
  originType: 'wiki',
  title: 'Tokyo Blade Backstage',
  worldPremise: 'High-stakes 2.5D theater production in Tokyo.',
  worldRules: 'Grounded drama; no telepathy.',
  toneStyle: 'Sharp and character-driven.',
  canonOverrides: [],
  arcs: [
    {
      id: 'arc_1',
      title: 'Rehearsal Week',
      summary: 'Final dress rehearsals before opening night.',
      startingScene: 'Main Rehearsal Hall',
      canonMilestones: ['Opening night curtain call'],
      activeCastNames: ['Kana Arima']
    }
  ],
  eventDeck: [
    { title: 'Spotlight Malfunction', description: 'Overhead rig flickers out mid-scene.', triggerHint: 'During stage practice.' }
  ],
  cast: [
    {
      id: 'c_kana',
      name: 'Kana Arima',
      roleTier: 'lead',
      personality: 'Sharp-tongued perfectionist',
      motivation: 'Prove she can carry the lead role without being overshadowed',
      frictionTrigger: 'Being patronized or compared to Akane',
      speechStyle: 'Crisp and defensive',
      keywords: ['kana', 'script']
    },
    {
      id: 'c_akane',
      name: 'Akane Kurokawa',
      roleTier: 'antagonist',
      personality: 'Methodical and analytical',
      motivation: 'Decode every nuance of her rival and command the stage',
      frictionTrigger: 'Dismissing Lala Lai training',
      speechStyle: 'Polite yet razor-sharp',
      keywords: ['akane', 'lala lai']
    },
    {
      id: 'c_aqua',
      name: 'Aqua Hoshino',
      roleTier: 'lead',
      personality: 'Guarded strategist',
      motivation: 'Uncover the truth behind the production',
      frictionTrigger: 'Anyone endangering Ruby',
      speechStyle: 'Measured and cool',
      keywords: ['aqua']
    }
  ],
  lorebooks: [],
  toJSON() { return this; }
};

function createCharacter() {
  return new Character({
    id: 'char_kana',
    name: 'Kana Arima',
    tagline: 'Former child prodigy actress',
    personality: 'Proud, witty, secretly earnest.',
    backstory: 'Wants to earn respect on stage through real craft.',
    greeting: '*Kana taps her script against her palm.* "You are late."'
  });
}

describe('Effort-Tiered Plot Director: Validation, Tiers, Timeouts, Prompts & Direct Chat', () => {
  it('validates directorEffort enum values and resolves mode defaults', () => {
    assert.deepEqual(DIRECTOR_EFFORT_TIERS, ['off', 'low', 'medium', 'high']);
    assert.equal(DIRECTOR_TIMEOUT_MS.off, 0);
    assert.equal(DIRECTOR_TIMEOUT_MS.low, 0);
    assert.equal(DIRECTOR_TIMEOUT_MS.medium, 1200);
    assert.equal(DIRECTOR_TIMEOUT_MS.high, 2200);

    for (const tier of DIRECTOR_EFFORT_TIERS) {
      assert.equal(normalizeDirectorEffort(tier.toUpperCase(), { strict: true }), tier);
    }
    assert.throws(
      () => normalizeDirectorEffort('ultra', { strict: true }),
      (err) => err instanceof ValidationError && err.field === 'directorEffort'
    );

    assert.equal(resolveDirectorEffort(undefined, null, { mode: 'story' }), 'medium');
    assert.equal(resolveDirectorEffort(undefined, null, { mode: 'character' }), 'low');
    assert.equal(resolveDirectorEffort(undefined, { storyConfig: { directorEffort: 'high' } }, { mode: 'character' }), 'high');
    assert.equal(resolveDirectorEffort('off', { storyConfig: { directorEffort: 'high' } }, { mode: 'story' }), 'off');
  });

  it('off tier skips all LLM director calls while keeping 0ms deterministic Story slash commands', async () => {
    let aiCalls = 0;
    const director = new StoryDirectorService({
      ai: {
        async generateStructured() {
          aiCalls += 1;
          return { beatType: 'npc_interjection', activatedCastIds: [], directorDirective: 'Should never run.' };
        }
      }
    });

    const session = { id: 'sess_off', storyConfig: { directorEffort: 'off', startingArcId: 'arc_1' } };
    const state = initStoryState(sampleStory, session.storyConfig);

    // Normal turn in off mode: zero LLM calls, null beat
    const normalRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      userText: 'Let us rehearse Act 2.'
    });
    assert.equal(aiCalls, 0);
    assert.equal(normalRes.directorEffort, 'off');
    assert.equal(normalRes.directorBeat, null);

    // All 5 deterministic slash commands work with 0 LLM calls
    const recapRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      slashCommand: parseStoryCommand('/recap')
    });
    assert.equal(recapRes.directorBeat.beatType, 'recap');

    const summonRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      slashCommand: parseStoryCommand('/summon Akane')
    });
    assert.equal(summonRes.directorBeat.beatType, 'npc_entrance');
    assert.deepEqual(summonRes.directorBeat.activatedCastIds, ['c_akane']);

    const skipRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      slashCommand: parseStoryCommand('/timeskip Opening night')
    });
    assert.equal(skipRes.directorBeat.beatType, 'scene_shift');

    const meanwhileRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      slashCommand: parseStoryCommand('/meanwhile Akane studies her notes')
    });
    assert.equal(meanwhileRes.directorBeat.beatType, 'scene_shift');

    const eventRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session,
      storyState: state,
      slashCommand: parseStoryCommand('/event Spotlight Malfunction')
    });
    assert.equal(eventRes.directorBeat.beatType, 'world_event');
    assert.equal(aiCalls, 0, 'off tier must produce zero generateStructured calls across all slash commands');

    // Direct Chat off tier: zero LLM calls
    const directRes = await director.evaluateDirectBeat({
      character: createCharacter().toJSON(),
      session: { storyConfig: { directorEffort: 'off' }, narrativeState: {} },
      userText: 'Ready for rehearsal?'
    });
    assert.equal(directRes.directorBeat, null);
    assert.equal(directRes.directorEffort, 'off');
    assert.equal(aiCalls, 0);
  });

  it('upgrades #buildDirectorPrompt with active/dormant motivation, frictionTrigger, npcRelations, storySummary, and 6x400 history', async () => {
    let capturedPrompt = '';
    let capturedSchema = null;
    const director = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt, schema }) {
          capturedPrompt = prompt;
          capturedSchema = schema;
          return {
            beatType: 'npc_interjection',
            label: 'Backstage Friction',
            activatedCastIds: ['c_akane'],
            directorDirective: 'Akane steps into the wings and critiques Kana timing.',
            characterAgendas: [
              { castId: 'c_kana', name: 'Kana Arima', directive: 'Defend her interpretation of the monologue.' },
              { castId: 'c_aqua', name: 'Aqua Hoshino', directive: 'Should be filtered out because Aqua is canon PC.' }
            ]
          };
        }
      }
    });

    const storyConfig = {
      startingArcId: 'arc_1',
      playerRoleType: 'canon',
      canonCastId: 'c_aqua',
      directorEffort: 'high'
    };
    const state = initStoryState(sampleStory, storyConfig);
    state.npcRelations.c_kana = {
      name: 'Kana Arima',
      trust: 35,
      affinity: 42,
      disposition: 'Guarded Warmth',
      note: 'Still remembers the rooftop promise.'
    };
    state.npcRelations.c_akane = {
      name: 'Akane Kurokawa',
      trust: 10,
      affinity: -5,
      disposition: 'Watchful Rival',
      note: 'Watching Kana closely.'
    };

    const longBody = 'X'.repeat(450);
    const recentHistory = Array.from({ length: 8 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'user' : 'model',
      content: `Turn-${idx + 1} ${longBody}`
    }));

    const res = await director.evaluateStoryBeat({
      story: sampleStory,
      session: { storyConfig },
      storyState: state,
      userText: 'Let us run the confrontation scene once more.',
      recentHistory,
      storySummary: 'Earlier, Kana nailed Act 1 while Akane watched silently from the balcony.'
    });

    assert.equal(res.directorEffort, 'high');
    assert.ok(capturedSchema.properties.characterAgendas, 'high tier must request characterAgendas');
    assert.ok(capturedPrompt.includes('Prove she can carry the lead role without being overshadowed'), 'Prompt must include active cast motivation');
    assert.ok(capturedPrompt.includes('Being patronized or compared to Akane'), 'Prompt must include active cast frictionTrigger');
    assert.ok(capturedPrompt.includes('trust=35, affinity=42, disposition=Guarded Warmth, note=Still remembers the rooftop promise.'), 'Prompt must include active npcRelations');
    assert.ok(capturedPrompt.includes('Decode every nuance of her rival and command the stage'), 'Prompt must include dormant cast motivation');
    assert.ok(capturedPrompt.includes('Dismissing Lala Lai training'), 'Prompt must include dormant cast frictionTrigger');
    assert.ok(capturedPrompt.includes('Earlier, Kana nailed Act 1 while Akane watched silently from the balcony.'), 'Prompt must include rolling storySummary');
    assert.ok(capturedPrompt.includes('Turn-3 ') && capturedPrompt.includes('Turn-8 '), 'Prompt must include last 6 messages');
    assert.equal(capturedPrompt.includes('Turn-2 '), false, 'Prompt must slice to last 6 messages');
    assert.ok(capturedPrompt.includes('X'.repeat(350)), 'Messages should be kept up to 400 chars (not truncated to 160)');
    assert.ok(capturedPrompt.includes("NEVER write dialogue, actions, or decisions for the user's character"));

    // High-tier characterAgendas post-validation strips canon PC (c_aqua) and keeps NPC (c_kana)
    assert.equal(res.directorBeat.characterAgendas.length, 1);
    assert.equal(res.directorBeat.characterAgendas[0].name, 'Kana Arima');

    // Depth-0 anchor includes agendas and stays <= 720 chars
    const anchor = buildStoryDepth0Anchor(sampleStory, res.storyState, res.directorBeat, null, { storyConfig });
    assert.ok(anchor.includes('Agendas: Kana Arima:'));
    assert.ok(anchor.length <= 720);
  });

  it('enforces bounded timeouts with AbortSignal and falls back to cached/deterministic beat without failing', async () => {
    let observedSignalAborted = false;
    const slowDirector = new StoryDirectorService({
      ai: {
        async generateStructured({ signal }) {
          return await new Promise((resolve) => {
            signal?.addEventListener('abort', () => {
              observedSignalAborted = true;
              resolve(null);
            });
            const t = setTimeout(() => resolve({ beatType: 'world_event', activatedCastIds: [], directorDirective: 'Too late' }), 5000);
            t.unref?.();
          });
        }
      }
    });

    const state = initStoryState(sampleStory, { startingArcId: 'arc_1', directorEffort: 'medium' });
    state.preplannedBeat = {
      mode: 'story',
      forTurnIndex: 1,
      location: state.location,
      beat: {
        beatType: 'npc_interjection',
        label: 'Cached Preplan Fallback',
        activatedCastIds: [],
        directorDirective: 'Kana clears her throat and adjusts the blocking mark.'
      }
    };

    const start = Date.now();
    const res = await slowDirector.evaluateStoryBeat({
      story: sampleStory,
      session: { storyConfig: { startingArcId: 'arc_1', directorEffort: 'medium' } },
      storyState: state,
      userText: 'Start from line twelve.',
      timeoutMs: 60
    });
    const elapsed = Date.now() - start;

    assert.ok(elapsed < 600, `Expected bounded timeout fallback, took ${elapsed}ms`);
    assert.equal(observedSignalAborted, true, 'Stale director call must be aborted cleanly');
    assert.equal(res.fellBack, true);
    assert.equal(res.directorBeat.label, 'Cached Preplan Fallback');
  });

  it('invalidates low-tier cached pre-plans on slash commands, sudden scene shifts, rewind, and message edits', async () => {
    const director = new StoryDirectorService({
      ai: { async generateStructured() { throw new Error('Should never call LLM synchronously in low tier'); } }
    });
    const baseState = initStoryState(sampleStory, { startingArcId: 'arc_1', directorEffort: 'low' });
    const preplan = {
      mode: 'story',
      forTurnIndex: 1,
      location: baseState.location,
      beat: {
        beatType: 'npc_interjection',
        label: 'Preplanned Beat',
        activatedCastIds: [],
        directorDirective: 'Kana taps her foot impatiently.'
      }
    };

    // 1. Valid low-tier turn consumes cached pre-plan in 0ms
    const hitState = { ...structuredClone(baseState), preplannedBeat: structuredClone(preplan) };
    const hitRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session: { storyConfig: { startingArcId: 'arc_1', directorEffort: 'low' } },
      storyState: hitState,
      userText: 'Let us keep going.'
    });
    assert.equal(hitRes.usedPreplan, true);
    assert.equal(hitRes.directorBeat.label, 'Preplanned Beat');
    assert.equal(hitRes.storyState.preplannedBeat, undefined);

    // 2. Slash command invalidates pre-plan
    const slashState = { ...structuredClone(baseState), preplannedBeat: structuredClone(preplan) };
    const slashRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session: { storyConfig: { startingArcId: 'arc_1', directorEffort: 'low' } },
      storyState: slashState,
      slashCommand: parseStoryCommand('/timeskip Next morning')
    });
    assert.equal(slashRes.usedPreplan, false);
    assert.equal(slashRes.directorBeat.beatType, 'scene_shift');

    // 3. Sudden scene shift invalidates pre-plan
    assert.equal(hasSuddenSceneShift('Hours later, we arrive at the rooftop.'), true);
    const shiftState = { ...structuredClone(baseState), preplannedBeat: structuredClone(preplan) };
    const shiftRes = await director.evaluateStoryBeat({
      story: sampleStory,
      session: { storyConfig: { startingArcId: 'arc_1', directorEffort: 'low' } },
      storyState: shiftState,
      userText: 'Hours later, we arrive at the rooftop.'
    });
    assert.equal(shiftRes.usedPreplan, false);
    assert.equal(shiftRes.directorBeat, null);

    // 4. Rewind & message edit invalidate cached pre-plan in ChatTurnPipeline
    const session = new ChatSession({
      id: 'sess_inv',
      userId: 'u1',
      characterId: 'char_kana',
      narrativeState: {
        directorPreplan: { mode: 'character', baseMessageCount: 2, beat: { beatType: 'scene_beat', directorDirective: 'Stale' } },
        story: { preplannedBeat: structuredClone(preplan) }
      },
      messages: [
        new ChatMessage({ id: 'm1', role: 'model', content: 'Greeting' }),
        new ChatMessage({ id: 'm2', role: 'user', content: 'Hello' }),
        new ChatMessage({ id: 'm3', role: 'model', content: 'Reply' })
      ]
    });
    const fakeRepo = {
      async findById() { return session; },
      async restoreStateAt(s) { return { invalidateEventsFrom: s.messages.length }; },
      async save() { return session; },
      async updateMessageFields() { return true; }
    };
    const pipeline = new ChatTurnPipeline({ sessionsRepo: fakeRepo });

    const edited = await pipeline.updateMessage({ userId: 'u1', sessionId: 'sess_inv', messageId: 'm2', content: 'Edited hello' });
    assert.equal(edited.session.narrativeState.directorPreplan, undefined);
    assert.equal(edited.session.narrativeState.story.preplannedBeat, undefined);

    session.narrativeState.directorPreplan = { mode: 'character', baseMessageCount: 3, beat: { beatType: 'scene_beat', directorDirective: 'Stale2' } };
    const rewound = await pipeline.rewindSession({ userId: 'u1', sessionId: 'sess_inv', messageId: 'm1' });
    assert.equal(rewound.narrativeState.directorPreplan, undefined);
  });

  it('Direct Chat executes director concurrently with appraisal, injects Depth-0 beat, emits onDirector, and runs low-tier background lookahead', async () => {
    const character = createCharacter();
    const savedPreplans = [];
    const session = new ChatSession({
      id: 'sess_direct_1',
      userId: 'u1',
      characterId: character.id,
      storyConfig: { directorEffort: 'medium' },
      revision: 1,
      messages: [new ChatMessage({ id: 'm0', role: 'model', content: character.greeting })]
    });

    let capturedAiOptions = null;
    let appraisalStartedAt = 0;
    let directorStartedAt = 0;
    const directorEvents = [];

    const directDirector = new StoryDirectorService({
      ai: {
        async generateStructured() {
          directorStartedAt = Date.now();
          await new Promise(r => setTimeout(r, 40));
          return {
            beatType: 'agenda_push',
            label: 'Script Challenge',
            directorDirective: 'Kana challenges the user to run lines immediately.',
            characterAgenda: 'Prove she does not need help.'
          };
        }
      }
    });

    const pipeline = new ChatTurnPipeline({
      sessionsRepo: {
        async findById() { return session; },
        async findAll() { return [session]; },
        async appendMessages() { session.revision += 1; return session; },
        async saveDirectorPreplan(sid, rev, preplan) {
          savedPreplans.push({ sid, rev, preplan });
          return true;
        }
      },
      charsRepo: {
        async findById() { return character; },
        async incrementInteractions() {}
      },
      personasRepo: {
        async findDefault() { return { id: 'p1', name: 'Aqua', toJSON() { return this; } }; },
        async findById() { return null; }
      },
      storyDirector: directDirector,
      memoryService: {
        async retrieveRelevantMemories() { return []; },
        async getSessionStorySummary() { return 'They argued about pacing yesterday.'; },
        async detectAndStoreFromTurn() {},
        async updateRollingStorySummary() {}
      },
      appraiser: {
        async appraise() {
          appraisalStartedAt = Date.now();
          await new Promise(r => setTimeout(r, 40));
          return { mood: 'Focused', intensity: 0.6, reason: 'Rehearsal focus', memories: [] };
        }
      },
      ai: {
        async chat(_char, _msg, _hist, opts) {
          capturedAiOptions = opts;
          return '*Kana flips open her script.* Kana Arima: "Stop stalling and read your cue."';
        }
      },
      scheduleBackground: (fn) => fn()
    });

    const result = await pipeline.executeTurn(
      {
        userId: 'u1',
        charId: character.id,
        sessionId: session.id,
        message: 'Ready to practice?',
        directorEffort: 'medium'
      },
      {
        onDirector: (ev) => directorEvents.push(ev)
      }
    );

    assert.equal(result.directorEffort, 'medium');
    assert.equal(directorEvents.length, 1);
    assert.equal(directorEvents[0].beatType, 'agenda_push');
    assert.equal(directorEvents[0].characterAgenda, 'Prove she does not need help.');
    assert.ok(Math.abs(appraisalStartedAt - directorStartedAt) < 35, 'Direct director and appraisal must run concurrently');
    assert.equal(capturedAiOptions.directorBeat.beatType, 'agenda_push');

    // Verify Depth-0 stage note injection in buildNormalizedTurns and buildFullPrompt
    const note = formatDirectDirectorNote(capturedAiOptions.directorBeat);
    assert.ok(note.includes('[DIRECTOR (agenda_push)]:'));
    assert.ok(note.includes('Agenda: Prove she does not need help.'));
    const turns = buildNormalizedTurns({
      character: character.toJSON(),
      userMsg: 'Ready to practice?',
      memory: [],
      options: capturedAiOptions
    });
    assert.ok(turns.at(-1).text.includes('[DIRECTOR (agenda_push)]:'));
    const fullPrompt = buildFullPrompt(character.toJSON(), 'Ready to practice?', [], capturedAiOptions);
    assert.ok(fullPrompt.includes('[DIRECTOR (agenda_push)]:'));

    // Now test `low` tier: 0ms synchronous, schedules background lookahead pre-plan via backgroundTaskRegistry
    const lowResult = await pipeline.executeTurn({
      userId: 'u1',
      charId: character.id,
      sessionId: session.id,
      message: 'Okay, page 4.',
      directorEffort: 'low'
    });
    assert.equal(lowResult.directorEffort, 'low');
    assert.equal(session.storyConfig.directorEffort, 'low', 'Explicit directorEffort must persist on session');
    await backgroundTaskRegistry.drain(2000);
    assert.equal(savedPreplans.length, 1, 'low tier must persist background pre-planned beat');
    assert.equal(savedPreplans[0].preplan.mode, 'character');
    assert.equal(savedPreplans[0].preplan.beat.beatType, 'agenda_push');
  });

  it('computes and persists rolling storySummary for Story Mode and passes it to director & prompt', async () => {
    let persistedNarrativeState = null;
    const storySession = new ChatSession({
      id: 'sess_story_sum',
      userId: 'u1',
      mode: 'story',
      storyId: sampleStory.id,
      storyConfig: { directorEffort: 'medium', startingArcId: 'arc_1' },
      revision: 3,
      narrativeState: { story: initStoryState(sampleStory, { startingArcId: 'arc_1' }) },
      messages: Array.from({ length: 14 }, (_, i) =>
        new ChatMessage({
          id: `sm_${i}`,
          role: i % 2 === 0 ? 'model' : 'user',
          content: `Scene line ${i}: Kana and Akane trade sharp remarks onstage.`
        })
      )
    });

    const fakeDb = {
      prepare(sql) {
        if (sql.startsWith('SELECT narrative_state')) {
          return { get: async () => ({ narrative_state: JSON.stringify(storySession.narrativeState) }) };
        }
        if (sql.startsWith('UPDATE chat_sessions SET narrative_state')) {
          return {
            run: async (json) => {
              persistedNarrativeState = JSON.parse(json);
              return { changes: 1 };
            }
          };
        }
        return { get: async () => null, run: async () => ({ changes: 1 }) };
      }
    };

    const memService = new SemanticMemoryService(
      { findStorySummary: async () => null },
      null,
      {
        getSummaryCheckpoint: async () => null,
        commitSummaryCheckpoint: async (_sid, _count, _rev, upsertFn) => await upsertFn(fakeDb),
        findStorySummaryFromNarrativeState: async () => persistedNarrativeState?.story?.rollingSummary || ''
      }
    );

    const saved = await memService.updateRollingStorySummary(
      storySession,
      { ...sampleStory, name: sampleStory.title, mode: 'story' },
      null,
      async (prompt) => {
        assert.ok(prompt.includes('multi-cast interactive story'));
        return 'Kana and Akane clashed during Act 1 dress rehearsal while tension built backstage.';
      }
    );

    assert.ok(saved);
    assert.equal(
      persistedNarrativeState.story.rollingSummary,
      'Kana and Akane clashed during Act 1 dress rehearsal while tension built backstage.'
    );
    const loadedSummary = await memService.getSessionStorySummary(storySession.id);
    assert.equal(loadedSummary, 'Kana and Akane clashed during Act 1 dress rehearsal while tension built backstage.');

    // Verify Story Mode executeTurn passes rolling storySummary (not '') into director prompt & aiOptions,
    // and rejects invalid directorEffort values with ValidationError.
    let directorPromptSeen = '';
    let aiOptionsSeen = null;
    const storyDirector = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt }) {
          directorPromptSeen = prompt;
          return {
            beatType: 'npc_interjection',
            label: 'Backstage Cue',
            activatedCastIds: [],
            directorDirective: 'Kana glances toward the stage manager.'
          };
        }
      }
    });
    const pipeline = new ChatTurnPipeline({
      sessionsRepo: {
        async findById() { return storySession; },
        async appendMessages() { return storySession; }
      },
      storiesRepo: {
        async findById() { return sampleStory; },
        async findMemoriesBySession() { return []; },
        async incrementInteractions() {}
      },
      personasRepo: {
        async findDefault() { return { id: 'p1', name: 'Aqua', toJSON() { return this; } }; },
        async findById() { return null; }
      },
      storyDirector,
      memoryService: memService,
      ai: {
        async chat(_subject, _msg, _hist, opts) {
          aiOptionsSeen = opts;
          return '**Kana Arima**: "Keep up!"\n\n[[STORY_STATE:{"location":"Main Rehearsal Hall","time":"Evening","presentCast":["Kana Arima"],"npcDeltas":{},"eventUpdate":"","divergenceDelta":0,"tensionDelta":0}]]';
        }
      },
      scheduleBackground: () => {}
    });

    await assert.rejects(
      () => pipeline.executeTurn({
        userId: 'u1',
        storyId: sampleStory.id,
        sessionId: storySession.id,
        message: 'Check the lighting cues.',
        directorEffort: 'invalid_tier'
      }),
      (err) => err instanceof ValidationError && err.field === 'directorEffort'
    );

    const turnRes = await pipeline.executeTurn({
      userId: 'u1',
      storyId: sampleStory.id,
      sessionId: storySession.id,
      message: 'Check the lighting cues.',
      directorEffort: 'high'
    });
    assert.equal(turnRes.directorEffort, 'high');
    assert.equal(storySession.storyConfig.directorEffort, 'high');
    assert.ok(directorPromptSeen.includes('Kana and Akane clashed during Act 1 dress rehearsal'));
    assert.equal(aiOptionsSeen.storySummary, 'Kana and Akane clashed during Act 1 dress rehearsal while tension built backstage.');
  });
});
