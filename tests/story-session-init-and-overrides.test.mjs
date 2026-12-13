import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Story, StoryCastMember, sanitizeCanonOverrides } from '../backend/models/Story.js';
import { StoryController } from '../backend/controllers/story.controller.js';
import { initStoryState, storyDirectorService } from '../backend/services/story-director.service.js';
import { WikiUniverseService } from '../backend/services/wiki-universe.service.js';
import { ValidationError } from '../backend/core/errors.js';

function createMockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    }
  };
}

function makeWikiStory() {
  return new Story({
    id: 'story_wiki_parity',
    originType: 'wiki',
    title: 'Oshi no Ko Parity Test',
    worldPremise: 'Strawberry Productions prepares for the dome.',
    canonOverrides: [
      { id: 'ov_1', type: 'delete_event', target: 'Tragedy', replacement: 'Prevented' }
    ],
    arcs: [
      {
        id: 'arc_1',
        title: 'Dome Rehearsal',
        summary: 'Pre-concert preparations',
        startingScene: 'Backstage hallway buzzing with stagehands before the show.',
        canonMilestones: ['Soundcheck'],
        activeCastNames: ['kana arima', 'AI HOSHINO']
      }
    ],
    startingHooks: [
      {
        title: 'Backstage Hook',
        openingScene: 'Spotlights warm up on the main stage.',
        activeCastNames: ['Akane Kurokawa']
      }
    ],
    cast: [
      new StoryCastMember({
        id: 'cast_kana',
        storyId: 'story_wiki_parity',
        name: 'Kana Arima',
        roleTier: 'lead',
        canonArcIntro: 'Former child prodigy returning to the spotlight.',
        isPlayableCanon: true
      }),
      new StoryCastMember({
        id: 'cast_ai',
        storyId: 'story_wiki_parity',
        name: 'Ai Hoshino',
        roleTier: 'lead',
        canonArcIntro: 'Radiant center of B-Komachi.',
        isPlayableCanon: true
      }),
      new StoryCastMember({
        id: 'cast_akane',
        storyId: 'story_wiki_parity',
        name: 'Akane Kurokawa',
        roleTier: 'supporting',
        canonArcIntro: 'Method actress from Lalalai.',
        isPlayableCanon: true
      }),
      new StoryCastMember({
        id: 'cast_mem',
        storyId: 'story_wiki_parity',
        name: 'Mem-cho',
        roleTier: 'minor',
        canonArcIntro: 'Streamer and variety performer.',
        isPlayableCanon: false
      })
    ]
  });
}

function makeOriginalStory() {
  return new Story({
    id: 'story_orig_parity',
    originType: 'original',
    title: 'Starlight Ruin',
    worldPremise: 'Magic consumes memories under a fractured sky.',
    arcs: [],
    startingHooks: [
      {
        title: 'The Archive Gate',
        openingScene: 'Snow collects on the iron arch at midnight.',
        activeCastNames: []
      },
      {
        title: 'The Lantern Market',
        openingScene: 'Warm amber lanterns sway above the flooded alley.',
        activeCastNames: []
      }
    ],
    cast: [
      new StoryCastMember({
        id: 'cast_lyra',
        storyId: 'story_orig_parity',
        name: 'Lyra',
        roleTier: 'lead',
        canonArcIntro: 'Archivist searching for her lost brother.'
      }),
      new StoryCastMember({
        id: 'cast_kestrel',
        storyId: 'story_orig_parity',
        name: 'Kestrel',
        roleTier: 'supporting',
        canonArcIntro: 'Smuggler with a cracked compass.'
      }),
      new StoryCastMember({
        id: 'cast_mira',
        storyId: 'story_orig_parity',
        name: 'Mira',
        roleTier: 'supporting',
        canonArcIntro: 'Alchemist of the sunken ward.'
      }),
      new StoryCastMember({
        id: 'cast_bren',
        storyId: 'story_orig_parity',
        name: 'Bren',
        roleTier: 'minor',
        canonArcIntro: 'Gatekeeper of the archive.'
      })
    ]
  });
}

function buildControllerForStory(story, storyDirector) {
  const savedSessions = [];
  const storiesRepo = {
    async findById(id) {
      return id === story.id ? story : null;
    },
    async saveStoryWithAssets(savedStory) {
      return savedStory;
    },
    async incrementInteractions() {}
  };
  const sessionsRepo = {
    async save(session) {
      savedSessions.push(session);
      return session;
    }
  };
  const personasRepo = {
    async findById() {
      return null;
    },
    async findDefault() {
      return { id: 'persona_default', name: 'Default' };
    }
  };
  const wikiUniverse = {};
  const wikiService = {};

  const controller = storyDirector === undefined
    ? new StoryController(storiesRepo, sessionsRepo, personasRepo, wikiUniverse, wikiService)
    : new StoryController(storiesRepo, sessionsRepo, personasRepo, wikiUniverse, wikiService, storyDirector);

  return { controller, savedSessions };
}

describe('StoryController.createStorySession delegates to initStoryState', () => {
  it('defaults storyDirector dependency to storyDirectorService and supports constructor injection', async () => {
    const defaultController = new StoryController();
    assert.equal(defaultController.storyDirector, storyDirectorService);

    const story = makeWikiStory();
    let capturedArgs = null;
    const stubState = {
      turnIndex: 0,
      turnsSinceLastBeat: 0,
      location: 'Injected Location',
      timeLabel: 'Beginning',
      arcId: 'arc_1',
      arcTitle: 'Dome Rehearsal',
      presentCastIds: ['cast_kana'],
      presentCastNames: ['Kana Arima'],
      activeEvents: [],
      npcRelations: {},
      loreCooldowns: {},
      npcCooldowns: {},
      canonDivergence: 0,
      tensionLevel: 20,
      triggeredMilestones: [],
      lastBeat: null
    };
    const mockDirector = {
      initStoryState(s, cfg) {
        capturedArgs = { story: s, storyConfig: cfg };
        return stubState;
      }
    };

    const { controller } = buildControllerForStory(story, mockDirector);
    const res = createMockRes();
    await controller.createStorySession(
      {
        user: { id: 'u1', username: 'player', role: 'user' },
        params: { id: story.id },
        body: { startingArcId: 'arc_1', playerRoleType: 'oc' }
      },
      res
    );

    assert.equal(res.statusCode, 201);
    assert.ok(capturedArgs, 'Expected injected storyDirector.initStoryState to be called');
    assert.equal(capturedArgs.story.id, story.id);
    assert.equal(capturedArgs.storyConfig.startingArcId, 'arc_1');
    assert.deepEqual(res.payload.session.narrativeState.story, stubState);
  });

  it('produces identical narrativeState.story to initStoryState for wiki stories', async () => {
    const story = makeWikiStory();
    const { controller } = buildControllerForStory(story);
    const res = createMockRes();

    await controller.createStorySession(
      {
        user: { id: 'u1', username: 'player', role: 'user' },
        params: { id: story.id },
        body: {
          startingArcId: 'arc_1',
          playerRoleType: 'canon',
          canonCastId: 'cast_ai',
          canonStrictness: 'butterfly',
          openingHookIndex: 0,
          sessionOverrides: [
            { id: 's_1', type: 'add_fact', target: 'Studio', replacement: 'Extra rehearsal added.' }
          ]
        }
      },
      res
    );

    assert.equal(res.statusCode, 201);
    const expectedStoryConfig = {
      startingArcId: 'arc_1',
      playerRoleType: 'canon',
      canonCastId: 'cast_ai',
      canonStrictness: 'butterfly',
      openingHookIndex: 0,
      sessionOverrides: [
        { id: 's_1', type: 'add_fact', target: 'Studio', replacement: 'Extra rehearsal added.', note: '' }
      ]
    };
    const expected = initStoryState(story.toJSON(), expectedStoryConfig);

    assert.deepEqual(res.payload.session.narrativeState.story, expected);
    assert.equal(res.payload.session.narrativeState.story.timeLabel, 'Beginning');
    assert.equal(res.payload.session.narrativeState.story.canonDivergence, 0);
    assert.equal(res.payload.session.narrativeState.story.tensionLevel, 20);
    assert.equal(
      res.payload.session.narrativeState.story.location,
      'Backstage hallway buzzing with stagehands before the show.'
    );
    assert.deepEqual(res.payload.session.narrativeState.story.presentCastIds, ['cast_kana']);
    assert.equal(
      res.payload.session.narrativeState.story.npcRelations.cast_kana.note,
      'Former child prodigy returning to the spotlight.'
    );
  });

  it('produces identical narrativeState.story to initStoryState for original stories with fallback cast selection', async () => {
    const story = makeOriginalStory();
    const { controller } = buildControllerForStory(story);
    const res = createMockRes();

    await controller.createStorySession(
      {
        user: { id: 'u1', username: 'player', role: 'user' },
        params: { id: story.id },
        body: {
          playerRoleType: 'oc',
          openingHookIndex: 1
        }
      },
      res
    );

    assert.equal(res.statusCode, 201);
    const expectedStoryConfig = {
      startingArcId: null,
      playerRoleType: 'oc',
      canonCastId: null,
      canonStrictness: 'butterfly',
      openingHookIndex: 1,
      sessionOverrides: []
    };
    const expected = initStoryState(story.toJSON(), expectedStoryConfig);

    assert.deepEqual(res.payload.session.narrativeState.story, expected);
    assert.equal(res.payload.session.narrativeState.story.timeLabel, 'Beginning');
    assert.equal(res.payload.session.narrativeState.story.tensionLevel, 25);
    assert.equal(
      res.payload.session.narrativeState.story.location,
      'Warm amber lanterns sway above the flooded alley.'
    );
    assert.deepEqual(res.payload.session.narrativeState.story.presentCastIds, ['cast_lyra', 'cast_kestrel']);
    assert.deepEqual(res.payload.session.narrativeState.story.presentCastNames, ['Lyra', 'Kestrel']);
    assert.equal(
      res.payload.session.narrativeState.story.npcRelations.cast_lyra.note,
      'Archivist searching for her lost brother.'
    );
  });
});

describe('Shared sanitizeCanonOverrides validation across Story, StoryController, and WikiUniverseService', () => {
  const invalidPayloads = [
    { label: 'non-array value', value: 'not-an-array' },
    { label: 'array item', value: [[]] },
    { label: 'null item', value: [null] },
    { label: 'unknown override type', value: [{ type: 'erase_universe', target: 'A', replacement: 'B' }] },
    { label: 'empty target and replacement', value: [{ type: 'add_fact', target: '   ', replacement: '' }] }
  ];

  it('sanitizeCanonOverrides rejects malformed payloads with ValidationError and normalizes valid items', () => {
    for (const { label, value } of invalidPayloads) {
      assert.throws(
        () => sanitizeCanonOverrides(value),
        (err) => err instanceof ValidationError,
        `Expected ValidationError for ${label}`
      );
    }

    assert.throws(() => sanitizeCanonOverrides(undefined), ValidationError);
    assert.deepEqual(sanitizeCanonOverrides(undefined, { allowUndefined: true }), []);

    const normalized = sanitizeCanonOverrides([
      { type: 'delete_event', target: '  Canon tragedy  ', replacement: '  Prevented  ', note: '  Keep tone light  ' }
    ]);
    assert.deepEqual(normalized, [
      {
        id: 'ov_1',
        type: 'delete_event',
        target: 'Canon tragedy',
        replacement: 'Prevented',
        note: 'Keep tone light'
      }
    ]);
  });

  it('Story.validate rejects array items, unknown override types, and empty target/replacement with ValidationError', () => {
    for (const { label, value } of invalidPayloads.filter(p => Array.isArray(p.value))) {
      const story = new Story({
        title: 'Validation Test Story',
        canonOverrides: value
      });
      assert.throws(
        () => story.validate(),
        (err) => err instanceof ValidationError,
        `Expected Story.validate to throw ValidationError for ${label}`
      );
    }
  });

  it('StoryController createStory, updateStory, and createStorySession reject invalid overrides with 400', async () => {
    const existingStory = makeWikiStory();
    existingStory.ownerUserId = 'u1';
    const { controller } = buildControllerForStory(existingStory);
    const user = { id: 'u1', username: 'owner', role: 'user' };

    for (const { label, value } of invalidPayloads) {
      const createRes = createMockRes();
      await controller.createStory(
        { user, body: { title: 'Bad Story', canonOverrides: value } },
        createRes
      );
      assert.equal(createRes.statusCode, 400, `createStory should reject ${label} with 400`);

      const updateRes = createMockRes();
      await controller.updateStory(
        { user, params: { id: existingStory.id }, body: { canonOverrides: value } },
        updateRes
      );
      assert.equal(updateRes.statusCode, 400, `updateStory should reject ${label} with 400`);

      const sessionRes = createMockRes();
      await controller.createStorySession(
        { user, params: { id: existingStory.id }, body: { sessionOverrides: value } },
        sessionRes
      );
      assert.equal(sessionRes.statusCode, 400, `createStorySession should reject ${label} with 400`);
    }
  });

  it('WikiUniverseService.applyCanonOverrides rejects invalid overrides with ValidationError', async () => {
    const svc = new WikiUniverseService({ aiGateway: { async generateStructured() { return {}; } } });
    const draft = { title: 'Test Draft', arcs: [], cast: [], lorebooks: [] };

    for (const { label, value } of invalidPayloads) {
      await assert.rejects(
        () => svc.applyCanonOverrides({ draft, canonOverrides: value }),
        (err) => err instanceof ValidationError,
        `applyCanonOverrides should reject ${label} with ValidationError`
      );
    }
  });
});
