import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileCharacterSystemPrompt,
  generateCharacterPrompt,
  buildStageEvolutionDirective,
  buildVariationNote
} from '../backend/ai/prompt/characterPrompt.js';
import {
  compileStorySystemPrompt,
  buildStoryDepth0Anchor
} from '../backend/ai/prompt/ensemble-prompt.js';
import {
  buildNormalizedTurns,
  buildFullPrompt,
  buildSystemInstruction
} from '../backend/ai/ai-gateway.js';
import { Character } from '../backend/models/Character.js';
import { buildWritingPreferencesNote } from '../backend/ai/prompt/responseLabPromptCodec.js';
import { resolveLorebookEntries } from '../backend/ai/prompt/lorebook.js';
import {
  getCharacterManyShotExemplars, UNIVERSAL_ROLEPLAY_EXEMPLARS, MATH_TEACHER_MANY_SHOT_EXEMPLARS
} from '../backend/ai/prompt/manyShotExemplars.js';
import { ResponsePreferencesService } from '../backend/services/response-preferences.service.js';
import { executeStoryTurn } from '../backend/services/chat-turn/story-turn-executor.js';
import { RELATIONSHIP_PRESETS } from '../shared/domain/relationship-contract.js';

const sampleCharacter = {
  id: 'char_kana',
  name: 'Kana Arima',
  tagline: 'B-Komachi center and former prodigy actress',
  personality: 'Diligent, witty, sharp-tongued when embarrassed, fiercely loyal.',
  speaking_style: 'Crisp, expressive, grounded.'
};

const sampleStory = {
  id: 'story_tokyo_blade',
  title: 'Tokyo Blade Backstage',
  originType: 'wiki',
  worldPremise: 'A tense 2.5D stage production in modern Tokyo.',
  arcs: [
    {
      id: 'arc_rehearsal',
      title: 'Dress Rehearsal',
      summary: 'Final blocking before opening night.',
      activeCastNames: ['Kana Arima', 'Akane Kurokawa']
    }
  ],
  cast: [
    { id: 'c_kana', name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued actress', motivation: 'Nail the climax scene' },
    { id: 'c_akane', name: 'Akane Kurokawa', roleTier: 'lead', personality: 'Method actress', motivation: 'Outperform expectations' }
  ]
};

test('lore and voice use the same exact legacy aliases and prioritize known IDs over renamed characters', () => {
  for (const name of ['Mathilde Nacre', 'Professor Linden', 'Math', 'Robinson', 'Kanae', 'Holmeswood']) {
    const custom = { id: 'char_quay', name };
    assert.equal(getCharacterManyShotExemplars(custom) === UNIVERSAL_ROLEPLAY_EXEMPLARS, true, name);
    assert.equal(resolveLorebookEntries(custom, 'calculus, Penacony, Aqua, violin'), '', name);
  }
  for (const identity of ['  PROFESSOR   Lin ', 'math teacher', { id: '1766395759555', name: 'Robin' }]) {
    assert.equal(getCharacterManyShotExemplars(identity), MATH_TEACHER_MANY_SHOT_EXEMPLARS);
    const lore = resolveLorebookEntries(identity, 'calculus, Penacony');
    assert.match(lore, /Calculus/);
    assert.doesNotMatch(lore, /Penacony/);
  }
});

test('custom authored dialogue appears once without imported voices, including legacy stored profiles', () => {
  const character = {
    id: 'char_nacre', name: 'Mathilde Nacre', speaking_style: 'Crisp triplets.',
    example_dialogues: 'Mathilde Nacre: "Glass. Wire. Sand."'
  };
  for (const systemPrompt of ['', compileCharacterSystemPrompt(character), 'Keeper of the old foundry.']) {
    const prompt = generateCharacterPrompt({ ...character, systemPrompt }, { userMsg: 'Explain calculus.' });
    assert.equal(prompt.split(character.example_dialogues).length - 1, 1);
    assert.doesNotMatch(prompt, /MANY-SHOT EXEMPLARS|ACTIVE UNIVERSE LOREBOOK/);
    if (systemPrompt) assert.ok(prompt.includes(systemPrompt));
  }
  const noExamples = { ...character, example_dialogues: '' };
  assert.ok(generateCharacterPrompt(noExamples).includes(UNIVERSAL_ROLEPLAY_EXEMPLARS));
  assert.doesNotMatch(generateCharacterPrompt(noExamples, { skipExemplars: true }), /MANY-SHOT EXEMPLARS/);
  const overflow = { ...character, example_dialogues: character.example_dialogues + '\n\n' + 'oversized'.repeat(650) };
  const bounded = generateCharacterPrompt(overflow);
  assert.ok(bounded.includes(character.example_dialogues));
  assert.doesNotMatch(bounded, /oversized|MANY-SHOT EXEMPLARS/);
});

test('legacy database profiles use universal examples only when no whole authored dialogue survives', () => {
  const ordinary = 'Evi Solace: "The tide left a silver line."';
  const atLimit = ordinary.padEnd(5000, 'a');
  const overLimit = ordinary.padEnd(5120, 'b');
  for (const [label, fields, surviving] of [
    ['missing', {}, ''],
    ['empty', { example_dialogues: '' }, ''],
    ['ordinary', { example_dialogues: ordinary }, ordinary],
    ['5000', { example_dialogues: atLimit }, atLimit],
    ['5120', { example_dialogues: overLimit }, ''],
    ['whole prefix', { example_dialogues: ordinary + '\n\n' + 'z'.repeat(5120) }, ordinary]
  ]) {
    const row = { id: 'char_evi', name: 'Evi Solace', ...fields };
    const character = Character.fromDatabaseRow(row).toJSON();
    for (const skipExemplars of [false, true]) {
      const prompt = buildSystemInstruction(character, { skipExemplars });
      const context = `${label}, skipExemplars=${skipExemplars}`;
      assert.equal(prompt.includes(UNIVERSAL_ROLEPLAY_EXEMPLARS), !surviving && !skipExemplars, context);
      assert.equal(prompt.split(ordinary).length - 1, surviving ? 1 : 0, context);
      if (surviving) assert.ok(prompt.includes(surviving), context);
      assert.doesNotMatch(prompt, /b{32}|z{32}/, context);
    }
  }
});

test('appraisalManaged generateCharacterPrompt emits only one consolidated relationship block alongside base profile demeanor rule', () => {
  const prompt = generateCharacterPrompt(sampleCharacter, {
    appraisalManaged: true,
    persona: { name: 'Aqua' },
    relationship: { affinity: 68, trust: 62, strain: 5, stage: 'Crush / Infatuated', mood: 'Warm' },
    appraisal: { mood: 'Warm', intensity: 0.5, evidence: 'Brought coffee for rehearsal.' }
  });

  // Base profile demeanor layer (Layer 1)
  assert.match(prompt, /\[CONTEXTUAL DEMEANOR & SITUATIONAL TRAIT GATING\]/);
  // Single consolidated active-relationship layer (Layer 2)
  assert.match(prompt, /\[ACTIVE RELATIONSHIP & RESPONSE DIRECTION\]/);
  assert.equal((prompt.match(/\[ACTIVE RELATIONSHIP & RESPONSE DIRECTION\]/g) || []).length, 1);

  // Zero duplicate / contradictory walk-back blocks or body-language mandates
  assert.doesNotMatch(prompt, /\[CURRENT RESPONSE DIRECTION\]/);
  assert.doesNotMatch(prompt, /\[CONTEXTUAL EMOTIONAL CONTINUITY\]/);
  assert.doesNotMatch(prompt, /\[ACTIVE RELATIONSHIP STAGE MANDATE/);
  assert.doesNotMatch(prompt, /CRITICAL RELATIONSHIP CONTINUITY RULES/);
  assert.doesNotMatch(prompt, /Dynamic Character Evolution & Contextual Adaptation/);
  assert.doesNotMatch(prompt, /- BODY LANGUAGE:/);
});

test('legacy buildStageEvolutionDirective contains zero compulsory body-language checklists across all stages', () => {
  for (const { stage } of RELATIONSHIP_PRESETS) {
    const directive = buildStageEvolutionDirective(
      { affinity: 50, trust: 50, strain: 0, stage, mood: 'Calm' },
      sampleCharacter,
      'Aqua'
    );
    assert.doesNotMatch(directive, /- BODY LANGUAGE:/, `Stage "${stage}" must not include a BODY LANGUAGE checklist`);
  }
});

test('both Chat and Story prompts share light-novel prose craft, syntactic anti-slop bans, user-agency grounding, and unbolded speaker tags', () => {
  const chatPrompt = generateCharacterPrompt(sampleCharacter, {
    appraisalManaged: true,
    persona: { name: 'Ren' },
    relationship: { affinity: 30, trust: 30, strain: 0, stage: 'Acquaintance / Comrade', mood: 'Calm' }
  });

  const storyPrompt = compileStorySystemPrompt(sampleStory, {}, {
    persona: { name: 'Ren' },
    writingPreferences: {
      version: 'reviewed-examples-v1',
      groups: [{ prompt: 'Hi', accepted: [{ id: 'a1', text: 'Grounded reply.' }], rejected: [] }]
    }
  });

  for (const [label, prompt] of [['Chat', chatPrompt], ['Story', storyPrompt]]) {
    assert.match(prompt, /Light-Novel Prose Craft/i, `${label} must include positive light-novel prose craft rules`);
    assert.match(prompt, /\[adj\], \[adj\] \[noun\]/, `${label} must ban stacked adjective patterns`);
    assert.match(prompt, /X vanishes, replaced by Y/, `${label} must ban emotion-toggle formulas`);
    assert.match(prompt, /compulsory polite closing question/i, `${label} must ban compulsory polite closing questions`);
    assert.match(prompt, /Never write dialogue, thoughts, or actions for Ren/i, `${label} must include detailed user-agency grounding`);
    assert.match(prompt, /Mentioning a possession or problem does not place that object in the scene/i, `${label} must ground possessions`);
    assert.match(prompt, /Do not invent Ren's family details, habits, employment/i, `${label} must forbid inventing user history`);
    assert.match(prompt, /unbolded/i, `${label} must require unbolded speaker tags`);
    assert.doesNotMatch(prompt, /\*\*Character Name\*\*:\s*"Dialogue"/, `${label} must not mandate bolded speaker tags`);
  }

  // Mode-specific framing differentiation
  assert.match(chatPrompt, /side-character cameos/i);
  assert.match(chatPrompt, /Side Character: "Dialogue"/);
  assert.match(storyPrompt, /living inside this shared universe alongside an independent cast/i);
  assert.match(storyPrompt, /Anti-Telepathy/);
  assert.match(storyPrompt, /Independent Agendas/);
  assert.match(storyPrompt, /Pacing Cap/);
  assert.match(storyPrompt, /REVIEWED WRITING EXAMPLES/);
});

test('buildVariationNote filters array of cast names and stays under 360 chars in Story compact mode', () => {
  const history = [
    { role: 'model', content: '*Kana taps the clipboard beside Akane on the catwalk.*\n\nKana Arima: "Lines."' },
    { role: 'user', content: 'Ready.' },
    { role: 'model', content: '*Akane adjusts the clipboard while Kana checks the spotlight.*\n\nAkane Kurokawa: "Ready."' },
    { role: 'user', content: 'Go.' },
    { role: 'model', content: '*Kana taps the clipboard again as Akane steps toward the spotlight.*\n\nKana Arima: "Action."' }
  ];

  const note = buildVariationNote(history, ['Kana Arima', 'Akane Kurokawa'], { maxChars: 350 });
  assert.ok(note.startsWith('[Variety:'), 'Story variation note must start with [Variety:');
  assert.ok(note.endsWith(']'), 'Story variation note must end with ]');
  assert.ok(note.length < 360, `Story variation note must stay under 360 chars, got ${note.length}`);
  assert.match(note, /clipboard/);
  assert.doesNotMatch(note, /Avoid recurring details:.*\b(kana|akane|arima|kurokawa)\b/i);
});

test('buildNormalizedTurns and buildFullPrompt attach Story variation damping alongside Depth-0 anchor', () => {
  const history = [
    { role: 'model', content: '*Kana checks the script binder.*\n\nKana Arima: "Page twelve."' },
    { role: 'user', content: 'Got it.' },
    { role: 'model', content: '*Akane flips the script binder open.*\n\nAkane Kurokawa: "From the top."' }
  ];
  const storyState = {
    location: 'Stage B',
    timeLabel: '8:00 PM',
    arcTitle: 'Dress Rehearsal',
    presentCastNames: ['Kana Arima', 'Akane Kurokawa']
  };
  const options = {
    mode: 'story',
    storyMode: true,
    story: sampleStory,
    storyState,
    persona: { name: 'Ren' }
  };

  const turns = buildNormalizedTurns({ character: sampleStory, userMsg: 'Let us run it.', memory: history, options });
  const lastTurnText = turns.at(-1).text;
  assert.match(lastTurnText, /\[SCENE ANCHOR\]/);
  assert.match(lastTurnText, /\[Variety:/);
  assert.match(lastTurnText, /binder/);

  const fullPrompt = buildFullPrompt(sampleStory, 'Let us run it.', history, options);
  assert.match(fullPrompt, /\[SCENE ANCHOR\]/);
  assert.match(fullPrompt, /\[Variety:/);
  assert.ok(buildStoryDepth0Anchor(sampleStory, storyState).length <= 720);
});

test('executeStoryTurn loads user-scoped writingPreferences and passes them into Story AI options', async () => {
  const stubPrefs = {
    version: 'reviewed-examples-v1',
    fingerprint: 'story-pref-fp',
    groups: [{ prompt: 'Check in', accepted: [{ id: 'a1', text: 'Crisp scene.' }], rejected: [] }]
  };
  const capturedAiOptions = [];
  let prefsQuery = null;

  const mockStoryEntity = {
    visibility: 'public',
    canModify: () => true,
    toJSON: () => ({ ...sampleStory, startingHooks: [{ openingScene: 'Backstage lights flicker.' }] })
  };

  const mockPipeline = {
    storiesRepo: {
      findById: async () => mockStoryEntity,
      findMemoriesBySession: async () => [],
      incrementInteractions: async () => {}
    },
    sessionsRepo: {
      findLatestForStory: async () => null,
      findAllByStory: async () => [],
      appendMessages: async () => {}
    },
    personasRepo: {
      findById: async () => null,
      findDefault: async () => ({ id: 'persona_default', toJSON: () => ({ id: 'persona_default', name: 'Ren' }) })
    },
    storyDirector: {
      initStoryState: () => ({
        location: 'Backstage',
        timeLabel: 'Evening',
        arcTitle: 'Dress Rehearsal',
        presentCastIds: ['c_kana'],
        presentCastNames: ['Kana Arima'],
        turnIndex: 0,
        turnsSinceLastBeat: 0,
        activeEvents: [],
        canonDivergence: 0,
        tensionLevel: 20
      }),
      parseStoryCommand: () => null,
      evaluateStoryBeat: async ({ storyState }) => ({ storyState, directorBeat: { beatType: 'none' }, deterministicRecap: null }),
      applyStoryTurnState: async ({ storyState, rawReply }) => ({
        cleanText: rawReply,
        nextState: storyState,
        messageMetadata: { speakers: ['Kana Arima'], directorBeat: null }
      })
    },
    preferencesService: {
      forUser: async (q) => {
        prefsQuery = q;
        return stubPrefs;
      }
    },
    relationshipService: {
      extractAndStripStateTag: (text) => ({ cleanText: text, llmState: null })
    },
    ai: {
      chat: async (_subject, _msg, _history, opts) => {
        capturedAiOptions.push(opts);
        return 'Kana Arima: "Ready when you are."';
      }
    }
  };

  await executeStoryTurn(mockPipeline, {
    userId: 'user_story_1',
    storyId: sampleStory.id,
    message: 'I step onto the stage.'
  });

  assert.equal(prefsQuery.userId, 'user_story_1');
  assert.equal(capturedAiOptions.length, 1);
  assert.deepEqual(capturedAiOptions[0].writingPreferences, stubPrefs);
});

test('ResponsePreferencesService and buildWritingPreferencesNote enforce 2,400-char payload cap and concise 3-line preamble', async () => {
  const longText = 'A'.repeat(4000);
  const mockRepo = {
    reviewedForPreferences: async () => [
      {
        trialId: 't1',
        batchId: 'b1',
        contextHash: 'ctx1',
        prompt: 'P'.repeat(800),
        setup: 'S'.repeat(800),
        stage: 'Close Friend / Confidant',
        mood: 'Calm',
        feedback: {
          accepted: ['c1', 'c2'],
          rejected: ['c3'],
          favorite: 'c1',
          noneFit: false,
          reviewedAt: '2026-11-02T10:00:00.000Z'
        },
        candidates: [
          { id: 'c1', text: longText, originalLength: 4000 },
          { id: 'c2', text: 'B'.repeat(4000), originalLength: 4000 },
          { id: 'c3', text: 'C'.repeat(4000), originalLength: 4000 }
        ]
      }
    ]
  };

  const service = new ResponsePreferencesService(mockRepo);
  const forCtx = await service.forContext({
    userId: 'u1',
    characterId: 'char1',
    personaId: 'p1',
    stage: 'Close Friend / Confidant',
    mood: 'Calm',
    message: 'Hello',
    setup: 'Scene'
  });
  const forUsr = await service.forUser({ userId: 'u1', message: 'Hello', setup: 'Scene' });

  for (const prefs of [forCtx, forUsr]) {
    assert.ok(prefs && prefs.groups.length === 1);
    const payloadJson = JSON.stringify(prefs.groups);
    assert.ok(payloadJson.length <= 2400, `Serialized preference payload must be <= 2400 chars, got ${payloadJson.length}`);
    const note = buildWritingPreferencesNote(prefs);
    const lines = note.split('\n');
    // Header + 3 framing lines + JSON line + Footer = 6 lines total
    assert.equal(lines.length, 6, `buildWritingPreferencesNote should have header + 3 framing lines + JSON + footer, got ${lines.length}`);
  }
});

test('compileCharacterSystemPrompt keeps one concise demeanor rule block', () => {
  const compiled = compileCharacterSystemPrompt(sampleCharacter);
  assert.match(compiled, /\[CONTEXTUAL DEMEANOR & SITUATIONAL TRAIT GATING\]/);
  assert.doesNotMatch(compiled, /For ~80%/);
});
