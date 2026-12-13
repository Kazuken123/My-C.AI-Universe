import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DynamicLorebookResolver,
  dynamicLorebookResolver,
  resolveStoryLorebook,
  matchesKeyword,
  matchesNormalizedText,
  buildDormantCastCandidates
} from '../backend/ai/prompt/dynamic-lorebook.js';
import {
  LOREBOOK_REGISTRY,
  resolveLorebookEntries
} from '../backend/ai/prompt/lorebook.js';

import {
  relationshipService,
  createStreamTailFilter,
  createStreamSanitizer,
  findBalancedJsonEnd,
  findCompleteStateTag,
  stripStateTags
} from '../backend/services/relationship.service.js';

import {
  mergeCanonOverrides,
  compileStorySystemPrompt,
  buildStoryDepth0Anchor
} from '../backend/ai/prompt/ensemble-prompt.js';
import {
  AIGateway,
  resolveProviderForCharacter,
  isKanaArima,
  stripThoughtAndRelTags,
  buildNormalizedTurns,
  buildSystemInstruction,
  buildFullPrompt
} from '../backend/ai/ai-gateway.js';
import { ModalGemmaPort } from '../backend/ai/providers/modalGemma.js';

import {
  parseStoryCommand,
  initStoryState,
  isMilestoneErased,
  getEffectiveOverrides,
  StoryDirectorService
} from '../backend/services/story-director.service.js';

describe('Slice A: DynamicLorebookResolver & Backward-Compatible Lorebook', () => {
  it('matchesKeyword enforces Unicode-safe word boundaries without partial-word collisions', () => {
    assert.equal(matchesKeyword('let us rehearse with b-komachi today!', 'b-komachi'), true);
    assert.equal(matchesKeyword('she drank aquamarine water', 'aqua'), false);
    assert.equal(matchesKeyword('have you seen aqua lately?', 'aqua'), true);
    assert.equal(matchesKeyword('gặp gỡ ở công viên tối nay', 'công viên'), true);
    assert.equal(matchesKeyword('đi qua khu côngnghiệp mới', 'công'), false);
    assert.equal(matchesKeyword('hello world', ''), false);
  });

  it('scores userMsg (3) > storyState/pinned (2) > recentHistory.slice(-2) (1.5) and ignores history older than -2', () => {
    const entries = [
      { id: 'e_old_hist', title: 'Old Archive', category: 'rule', keywords: ['ancient'], content: 'Old archive rule.', priority: 10 },
      { id: 'e_recent_hist', title: 'Recent Hall', category: 'location', keywords: ['hallway'], content: 'Dim rehearsal hallway.', priority: 5 },
      { id: 'e_state', title: 'Rooftop Event', category: 'event', keywords: ['rainstorm'], content: 'Sudden rainstorm on set.', priority: 5 },
      { id: 'e_user', title: 'Studio Alpha', category: 'location', keywords: ['studio'], content: 'Main recording studio.', priority: 1 }
    ];

    const res = dynamicLorebookResolver.resolve({
      entries,
      userMsg: 'Let us meet at the studio now.',
      recentHistory: [
        { role: 'user', content: 'Tell me about the ancient legend.' }, // -4 (ignored)
        { role: 'model', content: 'Nothing much.' }, // -3 (ignored)
        { role: 'user', content: 'Wait in the hallway.' }, // -2 (1.5)
        { role: 'model', content: 'Okay.' } // -1
      ],
      storyState: {
        location: 'Outside',
        activeEvents: [{ title: 'Rainstorm Warning', description: 'Heavy rainstorm' }]
      }
    });

    assert.equal(res.lorebookIds.includes('e_old_hist'), false, 'History older than last 2 turns must score 0');
    assert.deepEqual(res.lorebookIds, ['e_user', 'e_state', 'e_recent_hist']);
  });

  it('prevents sticky lorebook lock-in via loreCooldowns and npcCooldowns while preserving cooldownTurns=0', () => {
    const entries = [
      { id: 'e_cooled', title: 'B-Komachi', category: 'faction', keywords: ['idol'], content: 'Idol unit.', priority: 10, cooldownTurns: 2 },
      { id: 'e_always', title: 'Core Rule', category: 'rule', keywords: ['idol'], content: 'Always active rule.', priority: 4, cooldownTurns: 0 }
    ];
    const cast = [
      { id: 'c_mem', name: 'Mem-Cho', roleTier: 'supporting', keywords: ['youtube'], motivation: 'Grow B-Komachi' },
      { id: 'c_akane', name: 'Akane Kurokawa', roleTier: 'antagonist', keywords: ['lala lai'], motivation: 'Surpass Kana' }
    ];

    const res = dynamicLorebookResolver.resolve({
      entries,
      cast,
      userMsg: 'The idol mentioned youtube and lala lai.',
      storyState: {
        presentCastIds: [],
        loreCooldowns: { e_cooled: 1 },
        npcCooldowns: { c_mem: 2 }
      }
    });

    assert.equal(res.lorebookIds.includes('e_cooled'), false, 'Entry on loreCooldown > 0 must be skipped');
    assert.equal(res.lorebookIds.includes('e_always'), true, 'Entry with cooldownTurns=0 must still trigger');
    assert.equal(res.dormantCastIds.includes('c_mem'), false, 'Dormant NPC on npcCooldown > 0 must be skipped');
    assert.equal(res.dormantCastIds.includes('c_akane'), true, 'Off-cooldown dormant NPC must surface on keyword hit');
  });

  it('filters by arcScope, excludes canon player character from dormant cast, and enforces maxEntries=4 & maxChars=2400', () => {
    const entries = [
      { id: 'arc_wrong', title: 'Wrong Arc', category: 'arc', keywords: ['stage'], content: 'Tokyo Blade only.', priority: 10, arcScope: 'Tokyo Blade' },
      { id: 'arc_right', title: 'Right Arc', category: 'arc', keywords: ['stage'], content: 'JIF Idol debut stage.', priority: 5, arcScope: 'First Concert' },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `big_${i}`,
        title: `Lore ${i}`,
        category: 'location',
        keywords: ['stage'],
        content: 'X'.repeat(700),
        priority: 8 - i
      }))
    ];
    const cast = [
      { id: 'c_kana', name: 'Kana Arima', roleTier: 'lead', keywords: ['stage'], motivation: 'Act well' },
      { id: 'c_ruby', name: 'Ruby Hoshino', roleTier: 'lead', keywords: ['stage'], motivation: 'Become an idol' }
    ];

    const res = resolveStoryLorebook({
      entries,
      cast,
      storyConfig: { playerRoleType: 'canon', canonCastId: 'c_kana' },
      storyState: { arcId: 'arc_1', arcTitle: 'First Concert', presentCastIds: [] },
      userMsg: 'Walk onto the stage now.'
    });

    assert.equal(res.lorebookIds.includes('arc_wrong'), false, 'Mismatched arcScope must be filtered out');
    assert.equal(res.dormantCastIds.includes('c_kana'), false, 'Player canon character must never appear as dormant NPC');
    assert.ok(res.entries.length <= 4, `Expected <= 4 entries, got ${res.entries.length}`);
    assert.ok(res.block.length <= 2400, `Expected block <= 2400 chars, got ${res.block.length}`);
    assert.ok(res.block.length > 0);
  });

  it('keeps legacy LOREBOOK_REGISTRY and resolveLorebookEntries intact for 1:1 Character chats', () => {
    assert.ok(LOREBOOK_REGISTRY['kana arima']);
    const kanaLore = resolveLorebookEntries('Kana Arima', 'B-Komachi rehearsal with Aqua');
    assert.ok(kanaLore.includes('[ACTIVE UNIVERSE LOREBOOK'));
    assert.ok(kanaLore.includes('Strawberry Productions'));
    assert.ok(kanaLore.includes('Aqua Hoshino'));
  });

  it('matchesKeyword and matchesNormalizedText handle Unicode, Vietnamese, CJK, mixed-case, punctuation boundaries, and invalid inputs', () => {
    // Mixed case & whitespace-padded keywords
    assert.equal(matchesKeyword('Meet AQUA at the rooftop!', '  aqua  '), true);
    assert.equal(matchesKeyword('Meet aqua at the rooftop!', 'AQUA'), true);
    assert.equal(matchesNormalizedText('meet aqua at the rooftop!', 'AQUA'), true);

    // Vietnamese diacritics and word boundaries
    assert.equal(matchesKeyword('Hẹn gặp ở Công Viên lúc 7 giờ.', 'công viên'), true);
    assert.equal(matchesKeyword('Đường đến côngviên rất xa.', 'công viên'), false);
    assert.equal(matchesKeyword('Ánh sáng rực rỡ trên sân khấu!', 'ánh sáng'), true);

    // CJK boundaries (delimited by start/end/punctuation/spaces vs adjacent CJK letters)
    assert.equal(matchesKeyword('「アクア」と話した。', 'アクア'), true);
    assert.equal(matchesKeyword('アクア、行こう！', 'アクア'), true);
    assert.equal(matchesKeyword('今日はアクアと話す', 'アクア'), false);
    assert.equal(matchesKeyword('去「东京塔」看夜景', '东京塔'), true);
    assert.equal(matchesKeyword('去东京塔看夜景', '东京塔'), false);

    // Punctuation & regex metacharacters
    assert.equal(matchesKeyword('We visited St. Mary (North) today.', 'st. mary'), true);
    assert.equal(matchesKeyword('Rating is [S+] tier!', '[s+]'), true);
    assert.equal(matchesKeyword('Check out c++ guide.', 'c++'), true);
    assert.equal(matchesKeyword('Variable aqua_1 should not match.', 'aqua'), false);

    // Non-string & blank guards
    assert.equal(matchesKeyword(null, 'aqua'), false);
    assert.equal(matchesKeyword('', 'aqua'), false);
    assert.equal(matchesKeyword('aqua', null), false);
    assert.equal(matchesKeyword('aqua', '   '), false);
    assert.equal(matchesNormalizedText(null, 'aqua'), false);
    assert.equal(matchesNormalizedText('aqua', '   '), false);
  });

  it('avoids RegExp compilation on substring pre-check miss and caches across repeated turns with zero recompilations', () => {
    const OriginalRegExp = globalThis.RegExp;
    let compileCount = 0;

    function CountingRegExp(pattern, flags) {
      compileCount += 1;
      return new OriginalRegExp(pattern, flags);
    }
    CountingRegExp.prototype = OriginalRegExp.prototype;
    Object.setPrototypeOf(CountingRegExp, OriginalRegExp);

    globalThis.RegExp = CountingRegExp;
    try {
      // Substring pre-check should reject without compiling any RegExp
      assert.equal(matchesKeyword('completely unrelated dialogue text', '__never_seen_keyword_xyz__'), false);
      assert.equal(compileCount, 0, 'Non-matching keyword must be rejected before RegExp compilation');

      const entries = [
        { id: 'e_cache_1', title: 'Secret Base', category: 'location', keywords: ['__cache_turn_kw_1__', '__cache_turn_miss_1__'], content: 'Hidden hideout.', priority: 7 },
        { id: 'e_cache_2', title: 'Guild Hall', category: 'location', keywords: ['__cache_turn_kw_2__', '__cache_turn_miss_2__'], content: 'Main hall.', priority: 6 }
      ];
      const cast = [
        { id: 'c_cache_npc', name: '__CacheNpc__', roleTier: 'supporting', keywords: ['__cache_npc_kw__'], motivation: 'Help' }
      ];

      // Turn 1: warms cache only for keywords that pass substring pre-check
      const turn1 = dynamicLorebookResolver.resolve({
        entries,
        cast,
        userMsg: 'Heading to __cache_turn_kw_1__ with __cache_npc_kw__.',
        recentHistory: [{ role: 'user', content: 'Remember __cache_turn_kw_2__.' }],
        storyState: { location: '__cache_turn_kw_1__', presentCastIds: [] }
      });
      assert.equal(turn1.lorebookIds.includes('e_cache_1'), true);
      assert.equal(turn1.dormantCastIds.includes('c_cache_npc'), true);
      assert.equal(compileCount, 3, 'Only the 3 matching keywords should compile on turn 1');

      // Turn 1 for static character lorebook
      const staticTurn1 = resolveLorebookEntries('Kana Arima', 'B-Komachi rehearsal with Aqua');
      assert.ok(staticTurn1.includes('Strawberry Productions'));

      // Reset counter and run repeated turns — must have 0 new RegExp compilations
      compileCount = 0;
      for (let i = 0; i < 5; i++) {
        const repeatStory = dynamicLorebookResolver.resolve({
          entries,
          cast,
          userMsg: 'Heading to __cache_turn_kw_1__ with __cache_npc_kw__.',
          recentHistory: [{ role: 'user', content: 'Remember __cache_turn_kw_2__.' }],
          storyState: { location: '__cache_turn_kw_1__', presentCastIds: [] }
        });
        assert.equal(repeatStory.lorebookIds.includes('e_cache_1'), true);

        const repeatStatic = resolveLorebookEntries('Kana Arima', 'B-Komachi rehearsal with Aqua');
        assert.ok(repeatStatic.includes('Strawberry Productions'));
      }
      assert.equal(compileCount, 0, 'Repeated Story Mode and direct chat turns must perform zero RegExp compilations');
    } finally {
      globalThis.RegExp = OriginalRegExp;
    }
  });

  it('evicts least-recently-used keyword regexes when cache exceeds 2,048 entries', () => {
    const OriginalRegExp = globalThis.RegExp;
    let compileCount = 0;

    function CountingRegExp(pattern, flags) {
      compileCount += 1;
      return new OriginalRegExp(pattern, flags);
    }
    CountingRegExp.prototype = OriginalRegExp.prototype;
    Object.setPrototypeOf(CountingRegExp, OriginalRegExp);

    globalThis.RegExp = CountingRegExp;
    try {
      const CACHE_LIMIT = 2048;

      // Fill cache to exact capacity with unique keys so kw_0 is oldest, kw_1 is second-oldest
      for (let i = 0; i < CACHE_LIMIT; i++) {
        const kw = `__lru_kw_${i}__`;
        assert.equal(matchesNormalizedText(kw, kw), true);
      }
      assert.equal(compileCount, CACHE_LIMIT);

      // Touch kw_0 to promote it to most-recently-used (now kw_1 is oldest)
      compileCount = 0;
      assert.equal(matchesNormalizedText('__lru_kw_0__', '__lru_kw_0__'), true);
      assert.equal(compileCount, 0, 'Recently inserted kw_0 must be a cache hit');

      // Insert 1 more unique keyword to trigger eviction of oldest entry (kw_1)
      assert.equal(matchesNormalizedText('__lru_kw_overflow__', '__lru_kw_overflow__'), true);
      assert.equal(compileCount, 1);

      // kw_0 must still be cached (proving LRU promotion, not FIFO)
      compileCount = 0;
      assert.equal(matchesNormalizedText('__lru_kw_0__', '__lru_kw_0__'), true);
      assert.equal(compileCount, 0, 'Promoted kw_0 must remain cached after overflow');

      // kw_1 must have been evicted and require recompilation
      assert.equal(matchesNormalizedText('__lru_kw_1__', '__lru_kw_1__'), true);
      assert.equal(compileCount, 1, 'Least-recently-used kw_1 must be evicted when cache exceeds 2,048');
    } finally {
      globalThis.RegExp = OriginalRegExp;
    }
  });
});

describe('Slice B: Balanced-Brace Stream Sanitizer & [[STORY_STATE:...]] Extraction', () => {
  it('findBalancedJsonEnd handles nested npcDeltas objects and escaped quotes/brackets inside strings', () => {
    const sample = '{"location":"Cafe","npcDeltas":{"Kana":{"trust":2,"note":"see [[Tokyo]] \\"quote\\" }"}},"eventUpdate":"ok"}]]';
    const endIdx = findBalancedJsonEnd(sample, 0);
    assert.equal(sample[endIdx], '}');
    assert.equal(sample.slice(endIdx), '}]]');
    const parsed = JSON.parse(sample.slice(0, endIdx + 1));
    assert.equal(parsed.npcDeltas.Kana.trust, 2);
    assert.equal(parsed.npcDeltas.Kana.note, 'see [[Tokyo]] "quote" }');
  });

  it('createStreamTailFilter suppresses [[STORY_STATE:...]] across char-by-char and worst-case chunk boundaries without corrupting prose brackets', () => {
    const payload = '**Kana Arima**: "Take this [Apple Pie] and check [[Sidebar Note]]."\n\n[[STORY_STATE:{"location":"Dome","time":"Evening","presentCast":["Kana Arima"],"npcDeltas":{"Kana Arima":{"trust":2,"affinity":1,"disposition":"Warm","note":"see [[kept]]"}},"eventUpdate":"","divergenceDelta":1,"tensionDelta":0}]]';

    // 1. Char-by-char streaming
    const charOut = [];
    const charSanitizer = createStreamSanitizer(c => charOut.push(c));
    for (const ch of payload) {
      charSanitizer.push(ch);
    }
    charSanitizer.flush();
    const fullCharOut = charOut.join('');
    assert.equal(fullCharOut, '**Kana Arima**: "Take this [Apple Pie] and check [[Sidebar Note]]."');
    assert.equal(fullCharOut.includes('STORY_STATE'), false);

    // 2. Strategic multi-char chunk splits
    const chunkOut = [];
    const filter = createStreamTailFilter(c => chunkOut.push(c));
    const chunks = [
      'Hello!\n\n',
      '[',
      '[',
      'STORY_',
      'STATE: {"loc":"Cafe",',
      '"npcDeltas":{"kana":{"trust":1,"note":"[[ok]]"}}',
      '}]',
      ']'
    ];
    for (const c of chunks) filter.push(c);
    filter.flush();
    assert.equal(chunkOut.join(''), 'Hello!');
  });

  it('extractAndStripStateTag parses nested [[STORY_STATE:...]] and preserves backward-compatible [[REL_STATE:...]]', () => {
    const storyRaw = '<thought>Plan</thought>\n\n**Ruby Hoshino**: "Let us go!"\n\n[[STORY_STATE:{"location":"B-Komachi Studio","time":"Night","presentCast":["Ruby Hoshino","Kana Arima"],"npcDeltas":{"Ruby Hoshino":{"trust":2,"affinity":1,"disposition":"Excited","note":"[[Rehearsal]]"}},"eventUpdate":"Prep","divergenceDelta":3,"tensionDelta":2}]]';
    const storyRes = relationshipService.extractAndStripStateTag(storyRaw);
    assert.equal(storyRes.thought, 'Plan');
    assert.equal(storyRes.cleanText, '**Ruby Hoshino**: "Let us go!"');
    assert.equal(storyRes.llmState, null);
    assert.equal(storyRes.storyState.location, 'B-Komachi Studio');
    assert.equal(storyRes.storyState.npcDeltas['Ruby Hoshino'].note, '[[Rehearsal]]');

    const relRaw = 'Kana Arima: "Fine."\n\n[[REL_STATE:{"intent":"affection_or_support","userEffort":"low","contextStakes":"mundane","affinityDelta":1,"mood":"Warm"}]]';
    const relRes = relationshipService.extractAndStripStateTag(relRaw);
    assert.equal(relRes.cleanText, 'Kana Arima: "Fine."');
    assert.equal(relRes.llmState.intent, 'affection_or_support');
    assert.equal(relRes.storyState, null);

    // Unclosed partial tail stripped cleanly
    assert.equal(stripStateTags('Scene prose.\n\n[[STORY_STATE:{"location":"Broken'), 'Scene prose.');
  });
});

describe('Slice C: EnsemblePromptCodec, AIGateway & ModalGemma Story/Lore Fixes', () => {
  const sampleStory = {
    id: 'story_onk_au',
    mode: 'story',
    originType: 'wiki',
    title: 'Oshi no Ko: Kana Husband AU',
    worldPremise: 'Modern Tokyo entertainment industry.',
    worldRules: 'No supernatural resurrection beyond established canon.',
    toneStyle: 'Grounded drama and sharp comedy.',
    canonOverrides: [
      { id: 'ov1', type: 'delete_event', target: 'Ai Hoshino death', replacement: 'Ai Hoshino survived and remained active.' },
      { id: 'ov2', type: 'alter_event', target: 'Kana joins B-Komachi', replacement: 'Kana refused to become an idol and stayed strictly an actress.' },
      { id: 'ov3', type: 'add_fact', target: 'B-Komachi', replacement: 'Mem-Cho debuted as a solo streamer instead.' }
    ],
    arcs: [
      { id: 'arc_blade', title: 'Tokyo Blade', summary: '2.5D stage adaptation', startingScene: 'Backstage', canonMilestones: ['Ai Hoshino death', 'Tokyo Blade opening night'], activeCastNames: ['Kana Arima', 'Aqua Hoshino'] }
    ],
    cast: [
      { id: 'c_kana', name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued actress', motivation: 'Shine on stage', frictionTrigger: 'Being underestimated', speechStyle: 'Witty and crisp', keywords: ['actress', 'tokyo blade'] },
      { id: 'c_aqua', name: 'Aqua Hoshino', roleTier: 'lead', personality: 'Guarded strategist', motivation: 'Protect his family', frictionTrigger: 'Recklessness', speechStyle: 'Cool and concise', keywords: ['aqua', 'doctor'] },
      { id: 'c_akane', name: 'Akane Kurokawa', roleTier: 'antagonist', personality: 'Method actress', motivation: 'Master Tsurugi', frictionTrigger: 'Rivalry with Kana', speechStyle: 'Polite and analytical', keywords: ['lala lai', 'akane'] }
    ],
    lorebooks: [
      { id: 'l_blade', title: 'Tokyo Blade Stage', category: 'location', keywords: ['tokyo blade', 'stage'], content: 'The 2.5D theater stage with revolving sets.', priority: 8, cooldownTurns: 2 },
      { id: 'l_bkomachi', title: 'B-Komachi', category: 'faction', keywords: ['b-komachi'], content: 'Idol group.', priority: 6, cooldownTurns: 2 }
    ]
  };

  it('mergeCanonOverrides merges story + sessionOverrides and compileStorySystemPrompt places [[ABSOLUTE WORLD REALITY]] first', () => {
    const session = {
      storyConfig: {
        startingArcId: 'arc_blade',
        playerRoleType: 'canon',
        canonCastId: 'c_aqua',
        canonStrictness: 'butterfly',
        sessionOverrides: [
          { id: 'ov4', type: 'alter_relationship', target: 'Kana Arima & Aqua Hoshino', replacement: 'User (Aqua) is Kana Arima husband.' }
        ]
      },
      narrativeState: {
        story: {
          location: 'Rehearsal Hall',
          timeLabel: 'Evening',
          arcId: 'arc_blade',
          arcTitle: 'Tokyo Blade',
          presentCastIds: ['c_kana'],
          presentCastNames: ['Kana Arima'],
          npcRelations: {
            c_kana: { name: 'Kana Arima', trust: 40, affinity: 55, disposition: 'Affectionate' }
          }
        }
      }
    };

    const merged = mergeCanonOverrides(sampleStory, session);
    assert.equal(merged.length, 4);

    let resolvedLore = null;
    const prompt = compileStorySystemPrompt(sampleStory, session, {
      userMsg: 'How is the Tokyo Blade stage rehearsal going?',
      omitThoughtTag: true,
      onLorebookResolved: (res) => { resolvedLore = res; }
    });

    const overrideIdx = prompt.indexOf('[[ABSOLUTE WORLD REALITY — OVERRIDES CANON]]');
    const premiseIdx = prompt.indexOf('Modern Tokyo entertainment industry.');
    const castIdx = prompt.indexOf('### Kana Arima');
    const loreIdx = prompt.indexOf('Tokyo Blade Stage');
    const stateIdx = prompt.indexOf('[[STORY_STATE:');

    assert.ok(overrideIdx !== -1 && overrideIdx < premiseIdx, 'Overrides block MUST appear before world premise');
    assert.ok(premiseIdx < castIdx, 'World premise must precede cast dossiers');
    assert.ok(loreIdx !== -1 && stateIdx !== -1 && loreIdx < stateIdx);
    assert.ok(prompt.includes('ERASED — NEVER HAPPENED'));
    assert.ok(prompt.includes('ALTERED TIMELINE'));
    assert.ok(prompt.includes('ESTABLISHED WORLD FACT'));
    assert.ok(prompt.includes('ESTABLISHED RELATIONSHIP TRUTH'));
    assert.ok(!prompt.includes('<thought>'), 'omitThoughtTag: true must omit <thought> instructions');
    assert.equal(prompt.includes('### Aqua Hoshino'), false, 'Canon PC must be excluded from NPC active dossiers');
    assert.equal(prompt.includes('- Aqua Hoshino ('), false, 'Canon PC must be excluded from NPC dormant directory');
    assert.ok(prompt.includes('NEVER write dialogue, internal thoughts, actions, or decisions for Aqua Hoshino'));
    assert.ok(resolvedLore && resolvedLore.lorebookIds.includes('l_blade'));
  });

  it('buildStoryDepth0Anchor stays <= 720 chars and carries overrides, director beat, and slash command', () => {
    const story = {
      ...sampleStory,
      canonOverrides: [
        { id: 'o1', type: 'delete_event', target: 'Ai Hoshino death', replacement: 'Ai is alive and well' },
        { id: 'o2', type: 'alter_event', target: 'Kana idol', replacement: 'Kana stayed strictly an actress' },
        { id: 'o3', type: 'add_fact', target: 'Marriage', replacement: 'User is Kana husband' },
        { id: 'o4', type: 'add_fact', target: 'Long extra note', replacement: 'Z'.repeat(400) }
      ]
    };
    const storyState = {
      location: 'Backstage Green Room',
      timeLabel: '7:45 PM',
      arcTitle: 'Tokyo Blade',
      canonDivergence: 35,
      presentCastNames: ['Kana Arima', 'Akane Kurokawa'],
      activeEvents: [{ title: 'Script Rewrite Crisis' }]
    };
    const directorBeat = {
      beatType: 'butterfly_twist',
      directorDirective: 'Akane confronts Kana about the revised scene blocking.'
    };
    const slashCommand = {
      command: 'summon',
      directive: 'Bring Akane Kurokawa into the room immediately.'
    };

    const anchor = buildStoryDepth0Anchor(story, storyState, directorBeat, slashCommand);
    assert.ok(anchor.length <= 720, `Depth-0 anchor must be <= 720 chars, got ${anchor.length}`);
    assert.ok(anchor.includes('OVERRIDES:'));
    assert.ok(anchor.includes('[DIRECTOR (butterfly_twist)]:'));
    assert.ok(anchor.includes('<activated_director_command name="summon">'));
  });

  it('guards isKanaArima & resolveProviderForCharacter when mode === "story"', () => {
    const prev = process.env.MODAL_GEMMA_ENDPOINT;
    process.env.MODAL_GEMMA_ENDPOINT = 'https://cai-universe--gemma4-fastapi.modal.run';
    try {
      const kanaStoryTarget = { id: 'story_1', name: 'Oshi no Ko: Kana Husband Route', mode: 'story' };
      assert.equal(isKanaArima(kanaStoryTarget), false);
      assert.equal(resolveProviderForCharacter(kanaStoryTarget), 'gemini');
      assert.equal(resolveProviderForCharacter({ id: '1766394139616', name: 'Kana Arima' }), 'modal_gemma');
    } finally {
      if (prev === undefined) delete process.env.MODAL_GEMMA_ENDPOINT;
      else process.env.MODAL_GEMMA_ENDPOINT = prev;
    }
  });

  it('stripThoughtAndRelTags strips nested [[STORY_STATE:...]] and unclosed tails', () => {
    const raw = '<thought>Secret</thought>\n\n**Kana Arima**: "Ready."\n\n[[STORY_STATE:{"location":"Stage","npcDeltas":{"Kana Arima":{"trust":2,"note":"[[cue]]"}}}]]';
    assert.equal(stripThoughtAndRelTags(raw), '**Kana Arima**: "Ready."');
    assert.equal(stripThoughtAndRelTags('Line 1\n\n[[STORY_STATE:{"location":"Partial'), 'Line 1');
  });

  it('forwards userMsg & memory to lorebook in buildFullPrompt and ModalGemmaPort.buildMessages, and branches Story Mode in buildNormalizedTurns & buildSystemInstruction', () => {
    // 1:1 ModalGemmaPort lorebook forwarding from userMsg & memory
    const gemma = new ModalGemmaPort();
    const messages = gemma.buildMessages(
      { name: 'Kana Arima', personality: 'Actress' },
      'Let us talk about B-Komachi',
      [{ role: 'user', content: 'Remember Aqua?' }]
    );
    assert.equal(messages[0].role, 'system');
    assert.ok(messages[0].content.includes('Strawberry Productions'), 'ModalGemmaPort must forward userMsg for lorebook');
    assert.ok(messages[0].content.includes('Aqua Hoshino'), 'ModalGemmaPort must forward memory for lorebook');

    // 1:1 buildFullPrompt forwarding + Gojo: suffix preservation
    const ollama1to1 = buildFullPrompt(
      { name: 'Kana Arima', personality: 'Actress' },
      'Tell me about baking soda',
      [{ role: 'user', content: 'Hi' }]
    );
    assert.ok(ollama1to1.includes('Baking Soda: The notorious childhood moniker'), 'buildFullPrompt must forward userMsg for lorebook');
    assert.ok(ollama1to1.endsWith('Kana Arima:'));

    // Story Mode buildSystemInstruction + buildNormalizedTurns
    const storyOpts = {
      storyMode: true,
      story: sampleStory,
      session: {
        storyConfig: { startingArcId: 'arc_blade', playerRoleType: 'oc', canonStrictness: 'butterfly' },
        narrativeState: { story: { location: 'Stage', timeLabel: '8 PM', arcTitle: 'Tokyo Blade', presentCastIds: ['c_kana'], presentCastNames: ['Kana Arima'], canonDivergence: 15 } }
      },
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      autoPlay: true
    };
    const storySys = buildSystemInstruction({ name: sampleStory.title, mode: 'story' }, storyOpts);
    assert.ok(storySys.includes('[[ABSOLUTE WORLD REALITY — OVERRIDES CANON]]'));
    assert.ok(!storySys.includes('You are role-playing as Oshi no Ko'));

    const storyTurns = buildNormalizedTurns({
      character: { name: sampleStory.title, mode: 'story' },
      userMsg: '',
      memory: [
        { role: 'model', content: '**Kana Arima**: "Check the lights."\n\n[[STORY_STATE:{"location":"Stage","npcDeltas":{"Kana Arima":{"trust":1}}}]]' }
      ],
      options: storyOpts
    });
    assert.ok(!JSON.stringify(storyTurns).includes('STORY_STATE'), 'Historical STORY_STATE must be stripped from turns');
    assert.ok(!JSON.stringify(storyTurns).includes('as Oshi no Ko'), 'Story auto-play must not force 1:1 character POV');
    assert.ok(JSON.stringify(storyTurns).includes('[SCENE ANCHOR]'), 'Story turns must append Story Depth-0 anchor');
    assert.ok(!JSON.stringify(storyTurns).includes('[Director\'s Note:'), 'Story turns must not inject 1:1 romance note');
  });

  it('AIGateway.generateStructured extracts JSON wrapped in brief prose or markdown fences', async () => {
    const gw = new AIGateway({
      ports: {
        gemini: {
          async generateRaw() {
            return 'Here is the JSON result:\n```json\n{"beatType":"npc_entrance","meta":{"note":"[[ok]]"}}\n```\nHope that helps.';
          }
        }
      }
    });
    const out = await gw.generateStructured({ provider: 'gemini', task: 'appraisal', prompt: 'Go' });
    assert.equal(out.beatType, 'npc_entrance');
    assert.equal(out.meta.note, '[[ok]]');
  });
});

describe('Slice D: StoryDirectorService (Slash Commands, Cooldowns, Tier-1/Tier-2, Overrides & State Reducer)', () => {
  const wikiStory = {
    id: 'story_wiki_1',
    originType: 'wiki',
    title: 'Oshi no Ko Universe',
    canonOverrides: [
      { id: 'ov_del', type: 'delete_event', target: 'Ai Hoshino death', replacement: 'Ai survived.' },
      { id: 'ov_alt', type: 'alter_event', target: 'Kana joins B-Komachi', replacement: 'Kana remained strictly an actress.' }
    ],
    arcs: [
      {
        id: 'arc_1',
        title: 'First Stage',
        startingScene: 'Ichigo Production Office',
        canonMilestones: ['Ai Hoshino death', 'Kana joins B-Komachi', 'Tokyo Blade Rehearsal'],
        activeCastNames: ['Kana Arima']
      }
    ],
    cast: [
      { id: 'c_kana', name: 'Kana Arima', roleTier: 'lead', keywords: ['actress'] },
      { id: 'c_aqua', name: 'Aqua Hoshino', roleTier: 'lead', keywords: ['aqua'] },
      { id: 'c_ruby', name: 'Ruby Hoshino', roleTier: 'supporting', keywords: ['ruby'] },
      { id: 'c_mem', name: 'Mem-Cho', roleTier: 'supporting', keywords: ['mem'] }
    ],
    lorebooks: [
      { id: 'l_cd2', title: 'Rehearsal Room', category: 'location', keywords: ['rehearsal'], content: 'Studio B.', priority: 7, cooldownTurns: 2 },
      { id: 'l_cd1', title: 'Always Hint', category: 'rule', keywords: ['always'], content: 'Every turn rule.', priority: 5, cooldownTurns: 1 },
      { id: 'l_cd3', title: 'Long Cooldown', category: 'item', keywords: ['script'], content: 'Annotated script.', priority: 6, cooldownTurns: 3 }
    ]
  };

  it('parseStoryCommand handles all 5 slash commands and ignores /update and normal prose', () => {
    assert.deepEqual(parseStoryCommand('/event Unexpected rainstorm'), { command: 'event', args: 'Unexpected rainstorm', raw: '/event Unexpected rainstorm' });
    assert.deepEqual(parseStoryCommand('  /SUMMON  Ruby Hoshino  '), { command: 'summon', args: 'Ruby Hoshino', raw: '/SUMMON  Ruby Hoshino' });
    assert.deepEqual(parseStoryCommand('/timeskip next morning'), { command: 'timeskip', args: 'next morning', raw: '/timeskip next morning' });
    assert.deepEqual(parseStoryCommand('/meanwhile Aqua checks his phone'), { command: 'meanwhile', args: 'Aqua checks his phone', raw: '/meanwhile Aqua checks his phone' });
    assert.deepEqual(parseStoryCommand('/recap'), { command: 'recap', args: '', raw: '/recap' });
    assert.equal(parseStoryCommand('/update Kana is happy'), null);
    assert.equal(parseStoryCommand('/unknown command'), null);
    assert.equal(parseStoryCommand('Hello everyone!'), null);
  });

  it('isMilestoneErased matches normalized substrings & key tokens without false-positive collisions', () => {
    const overrides = getEffectiveOverrides(wikiStory, {
      sessionOverrides: [{ id: 'ov_sess', type: 'delete_event', target: 'B-Komachi disbands' }]
    });
    assert.equal(overrides.length, 3);
    assert.equal(isMilestoneErased("Ai Hoshino's death", overrides), true);
    assert.equal(isMilestoneErased('Death of Ai Hoshino', overrides), true);
    assert.equal(isMilestoneErased('Kana joins B-Komachi', overrides), true);
    assert.equal(isMilestoneErased("Ai Hoshino's Birthday", overrides), false, 'Must not falsely erase unrelated milestone sharing character name');
    assert.equal(isMilestoneErased('Tokyo Blade Rehearsal', overrides), false);
  });

  it('enforces exact loreCooldowns decay semantics across Turn 1 -> Turn 2 -> Turn 3 -> Turn 4', async () => {
    const director = new StoryDirectorService({ ai: { generateStructured: async () => null } });
    const session = { id: 's_cd', storyConfig: { startingArcId: 'arc_1', playerRoleType: 'oc' } };
    let state = initStoryState(wikiStory, session.storyConfig);

    // Turn 1: trigger l_cd2 (cooldownTurns=2), l_cd1 (cooldownTurns=1), l_cd3 (cooldownTurns=3)
    const loreT1 = dynamicLorebookResolver.resolve({ entries: wikiStory.lorebooks, storyState: state, userMsg: 'rehearsal always script' });
    assert.deepEqual(loreT1.lorebookIds.sort(), ['l_cd1', 'l_cd2', 'l_cd3']);
    const applied1 = await director.applyStoryTurnState({
      story: wikiStory,
      session,
      storyState: state,
      rawReply: '**Kana Arima**: "Start."',
      triggeredLoreIds: loreT1.lorebookIds
    });
    state = applied1.nextState;
    assert.deepEqual(state.loreCooldowns, { l_cd2: 2, l_cd1: 1, l_cd3: 3 });

    // Turn 2: Tier-1 decays 2->1 (skipped), 1->0 (eligible!), 3->2 (skipped)
    const t2 = director.runTier1Pacing(wikiStory, state, { storyConfig: session.storyConfig });
    state = t2.storyState;
    assert.deepEqual(state.loreCooldowns, { l_cd2: 1, l_cd3: 2 });
    const loreT2 = dynamicLorebookResolver.resolve({ entries: wikiStory.lorebooks, storyState: state, userMsg: 'rehearsal always script' });
    assert.deepEqual(loreT2.lorebookIds, ['l_cd1'], 'cooldownTurns=1 eligible every turn; cooldown 2 & 3 skipped on Turn 2');

    // Turn 3: Tier-1 decays 1->0 (l_cd2 eligible again!), 2->1 (l_cd3 still skipped)
    const t3 = director.runTier1Pacing(wikiStory, state, { storyConfig: session.storyConfig });
    state = t3.storyState;
    assert.deepEqual(state.loreCooldowns, { l_cd3: 1 });
    const loreT3 = dynamicLorebookResolver.resolve({ entries: wikiStory.lorebooks, storyState: state, userMsg: 'rehearsal always script' });
    assert.deepEqual(loreT3.lorebookIds.sort(), ['l_cd1', 'l_cd2']);

    // Turn 4: Tier-1 decays 1->0 (l_cd3 eligible again!)
    const t4 = director.runTier1Pacing(wikiStory, state, { storyConfig: session.storyConfig });
    state = t4.storyState;
    assert.deepEqual(state.loreCooldowns, {});
    const loreT4 = dynamicLorebookResolver.resolve({ entries: wikiStory.lorebooks, storyState: state, userMsg: 'rehearsal always script' });
    assert.deepEqual(loreT4.lorebookIds.sort(), ['l_cd1', 'l_cd2', 'l_cd3']);
  });

  it('/recap with empty args does not mutate turnIndex, turnsSinceLastBeat, activeEvents, or meters', async () => {
    let aiCalled = false;
    const director = new StoryDirectorService({
      ai: { generateStructured: async () => { aiCalled = true; return null; } }
    });
    const initial = {
      ...initStoryState(wikiStory, { startingArcId: 'arc_1' }),
      turnIndex: 4,
      turnsSinceLastBeat: 2,
      activeEvents: [{ title: 'Stage Prep', ttlTurns: 2 }],
      canonDivergence: 18,
      tensionLevel: 42
    };

    const res = await director.evaluateStoryBeat({
      story: wikiStory,
      session: { storyConfig: { startingArcId: 'arc_1' } },
      storyState: initial,
      slashCommand: parseStoryCommand('/recap')
    });

    assert.equal(aiCalled, false);
    assert.equal(res.directorBeat.beatType, 'recap');
    assert.equal(res.storyState.turnIndex, 4);
    assert.equal(res.storyState.turnsSinceLastBeat, 2);
    assert.equal(res.storyState.activeEvents.length, 1);
    assert.equal(res.storyState.activeEvents[0].ttlTurns, 2);
    assert.equal(res.storyState.canonDivergence, 18);
    assert.equal(res.storyState.tensionLevel, 42);
  });

  it('Tier-1 skips AI when !needsDirector, while Tier-2 Wiki enforces erased milestone rejection & <=2 cast cap', async () => {
    let aiCalls = 0;
    let capturedPrompt = '';
    const director = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt }) {
          aiCalls++;
          capturedPrompt = prompt;
          // Simulate an LLM attempting to schedule an erased milestone and 3 NPCs including canon PC
          return {
            beatType: 'canon_event',
            label: 'Erased Tragedy',
            activatedCastIds: ['c_aqua', 'c_ruby', 'c_mem', 'c_kana'],
            eventHook: { title: "Ai Hoshino's death", description: 'Forbidden event', ttlTurns: 3 },
            directorDirective: 'Trigger the forbidden event.',
            triggeredMilestone: 'Ai Hoshino death',
            divergenceDelta: 5,
            tensionDelta: 4
          };
        }
      }
    });

    const session = {
      storyConfig: {
        startingArcId: 'arc_1',
        playerRoleType: 'canon',
        canonCastId: 'c_aqua',
        canonStrictness: 'butterfly',
        sessionOverrides: [{ id: 's1', type: 'add_fact', target: 'Marriage', replacement: 'Aqua and Kana are married.' }]
      }
    };

    // Fast path when turnIndex > 0 and turnsSinceLastBeat === 0 (and non-approaching turn)
    const fastState = { ...initStoryState(wikiStory, session.storyConfig), turnIndex: 2, turnsSinceLastBeat: 0 };
    const fastStory = { ...wikiStory, arcs: [{ ...wikiStory.arcs[0], canonMilestones: [] }] };
    const fastRes = await director.evaluateStoryBeat({ story: fastStory, session, storyState: fastState, userText: 'Good morning.' });
    assert.equal(aiCalls, 0, 'Tier-1 fast path must skip Tier-2 LLM call when !needsDirector');
    assert.equal(fastRes.directorBeat, null);

    // Tier-2 path (turnIndex === 0)
    const t1State = initStoryState(wikiStory, session.storyConfig);
    const t2Res = await director.evaluateStoryBeat({ story: wikiStory, session, storyState: t1State, userText: 'Let us review the script.' });
    assert.equal(aiCalls, 1);
    assert.ok(capturedPrompt.includes('FORBIDDEN MILESTONES — NEVER TRIGGER: Ai Hoshino death | Kana joins B-Komachi'));
    assert.ok(capturedPrompt.includes('Aqua and Kana are married.'));

    assert.equal(t2Res.directorBeat.triggeredMilestone, null, 'Erased milestone must be stripped in post-validation');
    assert.equal(t2Res.directorBeat.eventHook, null, 'Erased eventHook must be stripped in post-validation');
    assert.equal(t2Res.directorBeat.beatType, 'butterfly_twist', 'Erased canon_event must downgrade to butterfly_twist');
    assert.ok(t2Res.directorBeat.activatedCastIds.length <= 2, 'Activated cast must be capped at <= 2');
    assert.equal(t2Res.directorBeat.activatedCastIds.includes('c_aqua'), false, 'Canon player character must never be activated as NPC');
    assert.deepEqual(t2Res.directorBeat.activatedCastIds, ['c_ruby', 'c_mem']);
  });

  it('offers available Wiki deck seeds and can launch one locally as a world event', async () => {
    let capturedPrompt = '';
    const director = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt }) {
          capturedPrompt = prompt;
          return null;
        }
      }
    });
    const story = {
      ...wikiStory,
      eventDeck: [
        { title: 'Camera Check', description: 'Review the first take.' },
        { title: 'Playback Cue Mismatch', description: 'The edit starts on a different count.', triggerHint: 'After choosing a section.' },
        { title: 'Delayed Interview', description: 'The press arrives late.' }
      ]
    };
    const storyConfig = {
      startingArcId: 'arc_1',
      sessionOverrides: [{ type: 'delete_event', target: 'Delayed Interview', replacement: 'The interview is cancelled.' }]
    };
    const storyState = initStoryState(story, storyConfig);
    storyState.activeEvents = [{ title: 'Camera Check', ttlTurns: 3 }];

    const result = await director.evaluateStoryBeat({
      story,
      storyState,
      session: { storyConfig },
      slashCommand: parseStoryCommand('/event')
    });

    const seedLine = capturedPrompt.split('\n').find(line => line.startsWith('Optional World Event Deck Seeds'));
    assert.match(seedLine, /Playback Cue Mismatch.*After choosing a section/);
    assert.doesNotMatch(seedLine, /Camera Check|Delayed Interview/);
    assert.equal(result.directorBeat.beatType, 'world_event');
    assert.equal(result.directorBeat.label, 'Playback Cue Mismatch');
    assert.equal(result.directorBeat.triggeredMilestone, null);
    assert.equal(result.storyState.canonDivergence, storyState.canonDivergence);
    assert.equal(result.storyState.activeEvents[1].description, 'The edit starts on a different count.');
  });

  it('Original mode uses eventDeck & tensionLevel, and degrades gracefully when AI fails', async () => {
    let capturedPrompt = '';
    const directorWithAI = new StoryDirectorService({
      ai: {
        async generateStructured({ prompt }) {
          capturedPrompt = prompt;
          return {
            beatType: 'world_event',
            label: 'Blackout',
            activatedCastIds: ['npc_2'],
            eventHook: { title: 'Reactor Blackout', description: 'Power drops across Sector 4.', ttlTurns: 3 },
            directorDirective: 'Emergency lights flicker on.',
            tensionDelta: 12
          };
        }
      }
    });

    const originalStory = {
      id: 'story_orig_1',
      originType: 'original',
      title: 'Orbital Station 9',
      worldPremise: 'Isolated research station.',
      worldRules: 'Airlocks require dual keys.',
      eventDeck: [{ title: 'Reactor Blackout', description: 'Power outage on deck 4.' }],
      startingHooks: [{ title: 'Docking Bay Arrival', openingScene: 'Docking Bay 2', activeCastNames: ['Commander Rei'] }],
      cast: [
        { id: 'npc_1', name: 'Commander Rei', roleTier: 'lead' },
        { id: 'npc_2', name: 'Dr. Vance', roleTier: 'supporting', keywords: ['reactor'] }
      ]
    };

    const s0 = initStoryState(originalStory, { openingHookIndex: 0 });
    assert.equal(s0.tensionLevel, 25);
    const beatRes = await directorWithAI.evaluateStoryBeat({ story: originalStory, session: { storyConfig: {} }, storyState: s0, userText: 'Check the gauges.' });
    assert.ok(capturedPrompt.includes('Tension Level: 25/100'));
    assert.ok(capturedPrompt.includes('Reactor Blackout'));
    assert.equal(beatRes.storyState.tensionLevel, 37);
    assert.equal(beatRes.storyState.activeEvents[0].title, 'Reactor Blackout');

    // Graceful deterministic fallback on AI failure for /summon
    const failingDirector = new StoryDirectorService({
      ai: { async generateStructured() { throw new Error('GEMINI_API_KEY missing'); } }
    });
    const summonRes = await failingDirector.evaluateStoryBeat({
      story: originalStory,
      session: { storyConfig: {} },
      storyState: s0,
      slashCommand: parseStoryCommand('/summon Vance')
    });
    assert.equal(summonRes.directorBeat.beatType, 'npc_entrance');
    assert.deepEqual(summonRes.directorBeat.activatedCastIds, ['npc_2']);
  });

  it('applyStoryTurnState clamps npcDeltas, extracts speakers, records story_memories non-fatally', async () => {
    const savedMemories = [];
    const director = new StoryDirectorService({
      storyRepo: {
        async addMemory(mem) {
          savedMemories.push(mem);
          throw new Error('Transient DB blip'); // must be non-fatal
        }
      }
    });

    const state = initStoryState(wikiStory, { startingArcId: 'arc_1', playerRoleType: 'canon', canonCastId: 'c_aqua' });
    const rawReply = `<thought>Kana is touched.</thought>\n\n**Kana Arima**: "Don't look at me like that."\n**Ruby Hoshino**: "Ooh, busted!"\n\n[[STORY_STATE:{"location":"Dressing Room","time":"8:15 PM","presentCast":["Kana Arima","Ruby Hoshino","Aqua Hoshino"],"npcDeltas":{"Kana Arima":{"trust":25,"affinity":-25,"disposition":"Flustered","note":"Shared quiet reassurance [[backstage]]"},"Aqua Hoshino":{"trust":9,"affinity":9}},"eventUpdate":"Stage Cue Ready","divergenceDelta":99,"tensionDelta":-99}]]`;

    const res = await director.applyStoryTurnState({
      story: wikiStory,
      session: { id: 'sess_1', storyConfig: { startingArcId: 'arc_1', playerRoleType: 'canon', canonCastId: 'c_aqua' } },
      storyState: state,
      rawReply,
      directorBeat: { beatType: 'butterfly_twist', label: 'Quiet Reassurance', eventHook: null },
      slashCommand: { command: 'event' },
      triggeredLoreIds: ['l_cd2']
    });

    assert.equal(res.cleanText, '**Kana Arima**: "Don\'t look at me like that."\n**Ruby Hoshino**: "Ooh, busted!"');
    assert.equal(res.thought, 'Kana is touched.');
    assert.equal(res.nextState.location, 'Dressing Room');
    assert.equal(res.nextState.timeLabel, '8:15 PM');
    assert.equal(res.nextState.npcRelations.c_kana.trust, 10, 'Turn trust delta clamped to +10');
    assert.equal(res.nextState.npcRelations.c_kana.affinity, -10, 'Turn affinity delta clamped to -10');
    assert.equal(res.nextState.npcRelations.c_aqua, undefined, 'Canon PC must never enter npcRelations');
    assert.equal(res.nextState.presentCastIds.includes('c_aqua'), false, 'Canon PC must never enter presentCastIds');
    assert.equal(res.nextState.canonDivergence, 15, 'Turn divergenceDelta clamped to +15');
    assert.equal(res.nextState.tensionLevel, 10, 'Turn tensionDelta clamped to -10 from 20 -> 10');
    assert.deepEqual(res.speakers, ['Kana Arima', 'Ruby Hoshino']);
    assert.equal(res.nextState.loreCooldowns.l_cd2, 2);
    assert.ok(res.memoriesToRecord.some(m => m.kind === 'divergence'));
    assert.ok(res.memoriesToRecord.some(m => m.kind === 'event' && m.content === 'Stage Cue Ready'));
    assert.ok(res.memoriesToRecord.some(m => m.kind === 'npc_update'));
    assert.ok(savedMemories.length >= 3, 'Injected storyRepo.addMemory must be called');
    assert.equal(res.messageMetadata.storySnapshot.location, 'Dressing Room');
  });
});



