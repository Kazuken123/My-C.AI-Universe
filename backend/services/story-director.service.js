import { aiGateway } from '../ai/index.js';
import { relationshipService } from './relationship.service.js';
import { mergeCanonOverrides, formatCanonOverrideLine } from '../ai/prompt/ensemble-prompt.js';

export const STORY_DIRECTOR_SCHEMA = {
  type: 'object',
  properties: {
    beatType: {
      type: 'string',
      enum: ['none', 'npc_entrance', 'npc_interjection', 'canon_event', 'butterfly_twist', 'world_event', 'scene_shift']
    },
    label: { type: 'string' },
    activatedCastIds: { type: 'array', items: { type: 'string' } },
    eventHook: {
      type: ['object', 'null'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        ttlTurns: { type: 'number' }
      }
    },
    directorDirective: { type: 'string' },
    triggeredMilestone: { type: ['string', 'null'] },
    divergenceDelta: { type: 'number' },
    tensionDelta: { type: 'number' }
  },
  required: ['beatType', 'activatedCastIds', 'directorDirective']
};

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'is', 'was', 'were', 'be', 'been',
  'and', 'or', 'by', 'for', 'with', 'from', 'as', 'her', 'his', 'their', 'its', 'into',
  'that', 'this', 's'
]);

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function tokenizeSignificant(str) {
  return normalizeText(str)
    .split(/\s+/)
    .filter(t => t && !STOPWORDS.has(t));
}

function tokensMatch(a, b) {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (`${a}s` === b || `${b}s` === a)) return true;
  if (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5)) return true;
  return false;
}

function clampInt(value, min, max, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function cloneState(state) {
  return structuredClone(state);
}

/**
 * Parse Story Mode slash commands: /event, /summon, /timeskip, /meanwhile, /recap.
 * Leaves /update and normal text as null so 1:1 Character Mode handlers remain unaffected.
 */
export function parseStoryCommand(text) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw) return null;
  const match = raw.match(/^\/(event|summon|timeskip|meanwhile|recap)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return {
    command: match[1].toLowerCase(),
    args: (match[2] || '').trim(),
    raw
  };
}

/**
 * Merge story.canonOverrides with session.storyConfig.sessionOverrides.
 */
export function getEffectiveOverrides(story = {}, storyConfig = {}) {
  return mergeCanonOverrides(story, { storyConfig });
}

/**
 * Determine whether a canon milestone conflicts with any delete_event or alter_event override.
 * Uses normalized substring matching and significant token overlap.
 */
export function isMilestoneErased(milestoneText, overrides = []) {
  const normMilestone = normalizeText(milestoneText);
  if (!normMilestone || !Array.isArray(overrides) || overrides.length === 0) return false;
  const milestoneTokens = tokenizeSignificant(milestoneText);

  for (const ov of overrides) {
    if (!ov) continue;
    const type = String(ov.type || '').toLowerCase();
    if (type !== 'delete_event' && type !== 'alter_event') continue;

    const normTarget = normalizeText(ov.target);
    if (!normTarget) continue;

    if (normMilestone.includes(normTarget) || (normTarget.length >= 4 && normTarget.includes(normMilestone))) {
      return true;
    }

    const targetTokens = tokenizeSignificant(ov.target);
    if (targetTokens.length === 0 || milestoneTokens.length === 0) continue;

    const matchedTarget = targetTokens.filter(tt => milestoneTokens.some(mt => tokensMatch(tt, mt))).length;
    const matchedMilestone = milestoneTokens.filter(mt => targetTokens.some(tt => tokensMatch(tt, mt))).length;

    if (targetTokens.length === 1 && matchedTarget === 1) {
      return true;
    }
    if (matchedTarget >= 2) {
      const targetRatio = matchedTarget / targetTokens.length;
      const milestoneRatio = matchedMilestone / milestoneTokens.length;
      if (targetRatio >= 0.75 || (milestoneTokens.length >= 2 && milestoneRatio >= 0.8)) {
        return true;
      }
    }
  }

  return false;
}

function resolvePlayerCastId(storyConfig = {}) {
  return (storyConfig?.playerRoleType === 'canon' && storyConfig?.canonCastId)
    ? String(storyConfig.canonCastId)
    : null;
}

function getNpcRoster(story = {}, storyConfig = {}) {
  const cast = Array.isArray(story?.cast) ? story.cast : [];
  const playerCastId = resolvePlayerCastId(storyConfig);
  const playerMember = playerCastId ? cast.find(c => String(c.id) === playerCastId) : null;
  const playerNameLower = playerMember?.name ? String(playerMember.name).toLowerCase().trim() : '';

  return cast.filter(c => {
    if (!c || !c.name) return false;
    if (playerCastId && String(c.id) === playerCastId) return false;
    if (playerNameLower && String(c.name).toLowerCase().trim() === playerNameLower) return false;
    return true;
  });
}

function availableEventSeeds(story, storyState, overrides) {
  const activeTitles = new Set((storyState.activeEvents || []).map(event => normalizeText(event?.title || event)));
  return (Array.isArray(story.eventDeck) ? story.eventDeck : []).filter(event =>
    event?.title && !activeTitles.has(normalizeText(event.title)) &&
    (story.originType !== 'wiki' || !isMilestoneErased(event.title, overrides))
  );
}

function resolveStartingArcOrHook(story = {}, storyConfig = {}) {
  const arcs = Array.isArray(story?.arcs) ? story.arcs : [];
  const hooks = Array.isArray(story?.startingHooks) ? story.startingHooks : [];

  if (story?.originType === 'original' && hooks.length > 0) {
    const idx = Math.max(0, Math.min(hooks.length - 1, Number(storyConfig?.openingHookIndex ?? 0) || 0));
    return { kind: 'hook', item: hooks[idx] };
  }

  if (storyConfig?.startingArcId && arcs.length > 0) {
    const target = String(storyConfig.startingArcId);
    const matched = arcs.find(a => String(a?.id) === target || String(a?.title) === target);
    if (matched) return { kind: 'arc', item: matched };
  }

  if (arcs.length > 0) return { kind: 'arc', item: arcs[0] };
  if (hooks.length > 0) return { kind: 'hook', item: hooks[0] };
  return { kind: 'none', item: null };
}

/**
 * Initialize canonical narrativeState.story matching PROJECT.md §5.2.
 */
export function initStoryState(story = {}, storyConfig = {}) {
  const { kind, item: activeItem } = resolveStartingArcOrHook(story, storyConfig);
  const npcRoster = getNpcRoster(story, storyConfig);

  const requestedNames = new Set(
    (Array.isArray(activeItem?.activeCastNames) ? activeItem.activeCastNames : [])
      .map(n => String(n || '').toLowerCase().trim())
      .filter(Boolean)
  );

  let initialPresent = requestedNames.size > 0
    ? npcRoster.filter(c => requestedNames.has(String(c.name).toLowerCase().trim()))
    : [];

  if (initialPresent.length === 0) {
    initialPresent = npcRoster
      .filter(c => c.roleTier === 'lead' || c.roleTier === 'supporting')
      .slice(0, 2);
    if (initialPresent.length === 0) {
      initialPresent = npcRoster.slice(0, 2);
    }
  }

  const npcRelations = {};
  for (const member of npcRoster) {
    npcRelations[String(member.id)] = {
      name: member.name,
      trust: 0,
      affinity: 0,
      disposition: 'Neutral',
      note: member.canonArcIntro || ''
    };
  }

  return {
    turnIndex: 0,
    turnsSinceLastBeat: 0,
    location: String(activeItem?.startingScene || activeItem?.openingScene || story?.title || 'Opening Scene').slice(0, 120),
    timeLabel: 'Beginning',
    arcId: kind === 'arc' && activeItem?.id ? String(activeItem.id) : null,
    arcTitle: String(activeItem?.title || story?.title || 'Opening'),
    presentCastIds: initialPresent.map(c => String(c.id)),
    presentCastNames: initialPresent.map(c => c.name),
    activeEvents: [],
    npcRelations,
    loreCooldowns: {},
    npcCooldowns: {},
    canonDivergence: 0,
    tensionLevel: story?.originType === 'original' ? 25 : 20,
    triggeredMilestones: [],
    lastBeat: null
  };
}

function buildDeterministicRecap(story = {}, storyState = {}, storySummary = '') {
  const lines = [
    `Story: ${story.title || 'Untitled Story'}`,
    `Current Scene: ${storyState.location || 'Unknown'} (${storyState.timeLabel || 'Now'}) | Arc: ${storyState.arcTitle || 'Opening'}`,
    `Present Cast: ${(storyState.presentCastNames || []).join(', ') || 'None'}`
  ];
  const events = (storyState.activeEvents || []).map(e => (typeof e === 'string' ? e : e?.title)).filter(Boolean);
  if (events.length > 0) lines.push(`Active Events: ${events.join('; ')}`);
  if (story.originType === 'wiki') {
    lines.push(`Canon Divergence: ${storyState.canonDivergence ?? 0}%`);
  } else {
    lines.push(`Scene Tension: ${storyState.tensionLevel ?? 25}/100`);
  }
  if (storySummary && String(storySummary).trim()) {
    lines.push(`Chronicle: ${String(storySummary).trim()}`);
  }
  return lines.join('\n');
}

function findSummonTarget(args, npcRoster, storyState) {
  const presentSet = new Set((storyState?.presentCastIds || []).map(String));
  const npcCooldowns = storyState?.npcCooldowns || {};
  const query = String(args || '').trim().toLowerCase();

  if (query) {
    return (
      npcRoster.find(c => String(c.name).toLowerCase() === query) ||
      npcRoster.find(c => String(c.name).toLowerCase().startsWith(query)) ||
      npcRoster.find(c => String(c.name).toLowerCase().includes(query)) ||
      npcRoster.find(c => Array.isArray(c.keywords) && c.keywords.some(k => String(k).toLowerCase().includes(query))) ||
      null
    );
  }

  return (
    npcRoster.find(c => !presentSet.has(String(c.id)) && !(Number(npcCooldowns[c.id] || 0) > 0)) ||
    npcRoster.find(c => !presentSet.has(String(c.id))) ||
    null
  );
}

function extractValidatedSpeakers(cleanText = '', npcRoster = []) {
  if (!cleanText || npcRoster.length === 0) return [];
  const nameByLower = new Map(npcRoster.map(c => [String(c.name).toLowerCase().trim(), c.name]));
  const firstWordMap = new Map();
  for (const c of npcRoster) {
    const first = String(c.name).toLowerCase().trim().split(/\s+/)[0];
    if (first && !firstWordMap.has(first)) firstWordMap.set(first, c.name);
  }

  const speakers = [];
  const seen = new Set();
  const speakerRegex = /(?:^|\n)\s*(?:\*\*([^*\n:]{1,60})\*\*|([\p{L}\p{N}][\p{L}\p{N} .'-]{1,40}))\s*:/gmu;

  let match;
  while ((match = speakerRegex.exec(cleanText)) !== null) {
    const rawName = (match[1] || match[2] || '').trim().toLowerCase();
    const matched = nameByLower.get(rawName) || firstWordMap.get(rawName) || null;
    if (matched && !seen.has(matched)) {
      seen.add(matched);
      speakers.push(matched);
    }
  }
  return speakers;
}

const MAX_CAST_ADDITIONS_PER_TURN = 2;
const MAX_CAST_REMOVALS_PER_TURN = 2;
const MAX_STORY_MEMORIES_PER_TURN = 3;
const STORY_STATE_BOILERPLATE = new Set([
  'none', 'n/a', 'na', 'null', 'undefined', 'unknown', 'unchanged', 'no change',
  'nothing', 'nothing new', 'same', 'same as before', 'neutral', 'normal',
  'still here', 'present', 'watching', 'listening', 'talking', 'continues',
  'relation shifted', '-', '--', '...'
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidStoryText(value, minLength = 2) {
  if (typeof value !== 'string') return false;
  const cleaned = value.trim();
  if (cleaned.length < minLength) return false;
  const normalized = cleaned.toLowerCase().replace(/\s+/g, ' ');
  return !STORY_STATE_BOILERPLATE.has(normalized);
}

function isFiniteNumericInput(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string' && value.trim() !== '') return Number.isFinite(Number(value));
  return false;
}

function normalizeStoryMemoryText(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function storyMemoryTokens(text) {
  return new Set((String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(t => t.length >= 2));
}

function isDuplicateStoryMemory(candidateText, existingNormalizedSet, existingTokenSets) {
  const norm = normalizeStoryMemoryText(candidateText);
  if (!norm) return true;
  if (existingNormalizedSet.has(norm)) return true;
  const candTokens = storyMemoryTokens(norm);
  if (candTokens.size === 0) return false;
  for (const prevTokens of existingTokenSets) {
    if (prevTokens.size === 0) continue;
    let overlap = 0;
    for (const token of candTokens) {
      if (prevTokens.has(token)) overlap++;
    }
    const unionSize = candTokens.size + prevTokens.size - overlap;
    if (unionSize > 0 && overlap / unionSize >= 0.85) return true;
  }
  return false;
}

function isDistinctNonBoilerplateNote(note, prevNote = '') {
  if (!isValidStoryText(note, 8)) return false;
  const norm = normalizeStoryMemoryText(note);
  const prevNorm = normalizeStoryMemoryText(prevNote);
  return norm !== prevNorm;
}

export class StoryDirectorService {
  constructor({ ai = aiGateway, storyRepo = null } = {}) {
    this.ai = ai;
    this.storyRepo = storyRepo;
  }

  initStoryState(story = {}, storyConfig = {}) {
    return initStoryState(story, storyConfig);
  }

  parseStoryCommand(text) {
    return parseStoryCommand(text);
  }

  /**
   * Tier-1 deterministic pacing & cooldown decay (0ms, zero LLM calls).
   */
  runTier1Pacing(story = {}, prevStoryState = null, options = {}) {
    const storyConfig = options?.storyConfig || {};
    const baseState = prevStoryState ? cloneState(prevStoryState) : initStoryState(story, storyConfig);

    if (options?.slashCommand?.command === 'recap') {
      return {
        storyState: baseState,
        needsDirector: false,
        isRecap: true,
        deterministicRecap: buildDeterministicRecap(story, baseState, options?.storySummary)
      };
    }

    const nextState = baseState;
    const prevTurnIndex = Number(nextState.turnIndex ?? 0);

    // Decay loreCooldowns & npcCooldowns by 1, removing <= 0
    const nextLoreCooldowns = {};
    for (const [key, val] of Object.entries(nextState.loreCooldowns || {})) {
      const decayed = Number(val) - 1;
      if (decayed > 0) nextLoreCooldowns[key] = decayed;
    }
    nextState.loreCooldowns = nextLoreCooldowns;

    const nextNpcCooldowns = {};
    for (const [key, val] of Object.entries(nextState.npcCooldowns || {})) {
      const decayed = Number(val) - 1;
      if (decayed > 0) nextNpcCooldowns[key] = decayed;
    }
    nextState.npcCooldowns = nextNpcCooldowns;

    // Decay activeEvents ttlTurns by 1, removing <= 0
    nextState.activeEvents = (Array.isArray(nextState.activeEvents) ? nextState.activeEvents : [])
      .map(ev => {
        if (typeof ev === 'string') return { title: ev, ttlTurns: 2 };
        const ttl = Number.isFinite(Number(ev?.ttlTurns)) ? Number(ev.ttlTurns) - 1 : null;
        return ttl === null ? ev : { ...ev, ttlTurns: ttl };
      })
      .filter(ev => ev && (ev.ttlTurns === undefined || ev.ttlTurns > 0));

    nextState.turnIndex = prevTurnIndex + 1;
    nextState.turnsSinceLastBeat = Number(nextState.turnsSinceLastBeat ?? 0) + 1;

    const mergedOverrides = getEffectiveOverrides(story, storyConfig);
    const activeArc = (Array.isArray(story?.arcs) ? story.arcs : []).find(
      a => String(a?.id) === String(nextState.arcId) || String(a?.title) === String(nextState.arcTitle)
    ) || story?.arcs?.[0] || null;

    const triggeredSet = new Set((nextState.triggeredMilestones || []).map(normalizeText));
    const allowedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
      .filter(m => m && !triggeredSet.has(normalizeText(m)) && !isMilestoneErased(m, mergedOverrides));

    const userLower = normalizeText(options?.userText || '');
    const approachingMilestone = story?.originType === 'wiki' && allowedMilestones.length > 0 && (
      nextState.turnsSinceLastBeat >= 2 ||
      allowedMilestones.some(m => tokenizeSignificant(m).some(tok => tok.length >= 4 && userLower.includes(tok)))
    );

    const needsDirector = Boolean(
      options?.slashCommand ||
      options?.autoPlay ||
      prevTurnIndex === 0 ||
      nextState.turnsSinceLastBeat >= 3 ||
      approachingMilestone
    );

    return {
      storyState: nextState,
      needsDirector,
      isRecap: false,
      allowedMilestones
    };
  }

  #buildDirectorPrompt({
    story,
    storyConfig,
    nextState,
    mergedOverrides,
    allowedMilestones,
    erasedMilestones,
    npcRoster,
    userText,
    recentHistory,
    slashCommand,
    autoPlay
  }) {
    const presentSet = new Set((nextState.presentCastIds || []).map(String));
    const npcCooldowns = nextState.npcCooldowns || {};
    const eligibleDormant = npcRoster.filter(c => {
      const id = String(c.id);
      if (presentSet.has(id)) return false;
      if (slashCommand?.command !== 'summon' && Number(npcCooldowns[id] || 0) > 0) return false;
      return true;
    });

    const lines = [];
    if (mergedOverrides.length > 0) {
      lines.push(
        '[[ABSOLUTE WORLD REALITY — OVERRIDES CANON]]',
        mergedOverrides.map(formatCanonOverrideLine).join('\n'),
        '[[/ABSOLUTE WORLD REALITY]]'
      );
    }

    lines.push(
      `Story: ${story.title || 'Untitled'} (${story.originType === 'wiki' ? 'Wiki Universe' : 'Original World'})`,
      `Current Scene: Location="${nextState.location}", Time="${nextState.timeLabel}", Arc="${nextState.arcTitle}"`,
      `Present Cast: ${(nextState.presentCastNames || []).join(', ') || 'None'}`,
      `Eligible Dormant Cast: ${eligibleDormant.map(c => `${c.id}:${c.name}(${c.roleTier})`).join(', ') || 'None'}`
    );

    if (story.originType === 'wiki') {
      lines.push(`Canon Strictness: ${storyConfig?.canonStrictness || 'butterfly'} | Divergence: ${nextState.canonDivergence ?? 0}%`);
      lines.push(`Allowed Untriggered Milestones: ${allowedMilestones.join(' | ') || 'None'}`);
      if (erasedMilestones.length > 0) {
        lines.push(`FORBIDDEN MILESTONES — NEVER TRIGGER: ${erasedMilestones.join(' | ')}`);
      }
      lines.push('Wiki Rule: Never schedule erased milestones; weave reactions around altered canon truths.');
    } else {
      lines.push(`Tension Level: ${nextState.tensionLevel ?? 25}/100`);
    }

    const unusedDeck = availableEventSeeds(story, nextState, mergedOverrides).map(event => {
      const description = event.description ? `: ${event.description}` : '';
      const cue = event.triggerHint ? ` (Cue: ${event.triggerHint})` : '';
      return `${event.title}${description}${cue}`;
    });
    if (story.originType === 'wiki' && unusedDeck.length) {
      lines.push(`Optional World Event Deck Seeds (use when relevant to the scene): ${unusedDeck.join(' | ')}`);
    } else if (story.originType !== 'wiki') {
      lines.push(`Event Deck Seeds: ${unusedDeck.join(' | ') || 'None'}`);
    }

    if (slashCommand) {
      lines.push(`Slash Command Triggered: /${slashCommand.command}${slashCommand.args ? ` ${slashCommand.args}` : ''}`);
    } else if (autoPlay) {
      lines.push('Trigger: Auto-Play turn (advance plot or introduce a scene beat/NPC naturally).');
    } else {
      lines.push(`Latest User Input: ${String(userText || '').slice(0, 300)}`);
    }

    if (Array.isArray(recentHistory) && recentHistory.length > 0) {
      const tail = recentHistory.slice(-2).map(m => `${m.role}: ${String(m.content || '').slice(0, 160)}`).join('\n');
      lines.push(`Recent Context:\n${tail}`);
    }

    lines.push('Output strict JSON matching schema. Cap activatedCastIds to at most 2 IDs from Eligible Dormant Cast.');
    return lines.join('\n\n');
  }

  #buildDeterministicFallbackBeat({ story, nextState, npcRoster, storyConfig, slashCommand, autoPlay, allowedMilestones, mergedOverrides }) {
    if (slashCommand?.command === 'summon') {
      const playerCastId = resolvePlayerCastId(storyConfig);
      if (playerCastId && slashCommand.args) {
        const playerMember = (story.cast || []).find(c => String(c.id) === playerCastId);
        if (playerMember && String(playerMember.name).toLowerCase().includes(slashCommand.args.toLowerCase())) {
          return {
            beatType: 'none',
            label: 'Player Character Active',
            activatedCastIds: [],
            eventHook: null,
            directorDirective: `${playerMember.name} is controlled directly by the player.`,
            triggeredMilestone: null,
            divergenceDelta: 0,
            tensionDelta: 0
          };
        }
      }

      const target = findSummonTarget(slashCommand.args, npcRoster, nextState);
      if (!target) {
        return {
          beatType: 'npc_interjection',
          label: 'Scene Spotlight',
          activatedCastIds: [],
          eventHook: null,
          directorDirective: slashCommand.args
            ? `Someone matching "${slashCommand.args}" is not in the active roster; keep focus on present cast.`
            : 'No off-screen cast members are currently available to summon.',
          triggeredMilestone: null,
          divergenceDelta: 0,
          tensionDelta: 0
        };
      }
      const alreadyPresent = (nextState.presentCastIds || []).map(String).includes(String(target.id));
      return {
        beatType: alreadyPresent ? 'npc_interjection' : 'npc_entrance',
        label: alreadyPresent ? `${target.name} Spotlight` : `${target.name} Enters`,
        activatedCastIds: alreadyPresent ? [] : [String(target.id)],
        eventHook: null,
        directorDirective: alreadyPresent
          ? `Spotlight ${target.name}'s immediate reaction and agenda in the scene.`
          : `Bring ${target.name} naturally into ${nextState.location || 'the scene'} aligned with their motivation.`,
        triggeredMilestone: null,
        divergenceDelta: 0,
        tensionDelta: 2
      };
    }

    if (slashCommand?.command === 'timeskip') {
      const targetTime = slashCommand.args || 'Later that evening';
      return {
        beatType: 'scene_shift',
        label: `Time Skip: ${targetTime}`,
        activatedCastIds: [],
        eventHook: { title: `Time Skip (${targetTime})`, description: `The scene transitions to ${targetTime}.`, ttlTurns: 2 },
        directorDirective: `Advance time cleanly to "${targetTime}", updating setting details and character positions.`,
        triggeredMilestone: null,
        divergenceDelta: 0,
        tensionDelta: 1
      };
    }

    if (slashCommand?.command === 'meanwhile') {
      const target = slashCommand.args ? findSummonTarget(slashCommand.args, npcRoster, nextState) : null;
      return {
        beatType: 'scene_shift',
        label: 'Meanwhile Elsewhere',
        activatedCastIds: [],
        eventHook: { title: 'Parallel Off-Screen Shift', description: slashCommand.args || 'Off-screen developments unfold.', ttlTurns: 2 },
        directorDirective: `Briefly reveal an off-screen parallel beat${target ? ` involving ${target.name}` : ''}${slashCommand.args ? `: ${slashCommand.args}` : ''} while maintaining anti-telepathy boundaries.`,
        triggeredMilestone: null,
        divergenceDelta: 1,
        tensionDelta: 3
      };
    }

    if (slashCommand?.command === 'event') {
      const seeds = availableEventSeeds(story, nextState, mergedOverrides);
      const seed = slashCommand.args
        ? seeds.find(event => normalizeText(event.title) === normalizeText(slashCommand.args))
        : seeds[0];
      const isWiki = story.originType === 'wiki';
      const eventTitle = seed?.title || slashCommand.args ||
        (isWiki ? allowedMilestones?.[0] : story.eventDeck?.[0]?.title) || 'Unexpected Turning Point';
      const isCanonMilestone = isWiki && allowedMilestones?.includes(eventTitle);
      const isCanonEvent = isWiki && (isCanonMilestone || !seed);
      return {
        beatType: isCanonEvent ? 'canon_event' : 'world_event',
        label: eventTitle,
        activatedCastIds: [],
        eventHook: { title: eventTitle, description: seed?.description || slashCommand.args || `Triggered event: ${eventTitle}`, ttlTurns: 3 },
        directorDirective: `Introduce the event "${eventTitle}" organically into the current scene.`,
        triggeredMilestone: isCanonMilestone ? eventTitle : null,
        divergenceDelta: isCanonEvent ? 2 : 0,
        tensionDelta: 5
      };
    }

    if (autoPlay) {
      return {
        beatType: 'npc_interjection',
        label: 'Scene Progression',
        activatedCastIds: [],
        eventHook: null,
        directorDirective: 'Advance the scene organically through active NPC initiatives and environmental momentum.',
        triggeredMilestone: null,
        divergenceDelta: 0,
        tensionDelta: 2
      };
    }

    return null;
  }

  #postValidateAndApplyBeat({ beat, story, storyConfig, nextState, mergedOverrides, npcRoster, slashCommand }) {
    if (!beat || typeof beat !== 'object' || beat.beatType === 'none') {
      if (beat && beat.beatType === 'none' && beat.directorDirective) {
        return beat;
      }
      return null;
    }

    const playerCastId = resolvePlayerCastId(storyConfig);
    const presentSet = new Set((nextState.presentCastIds || []).map(String));
    const npcCooldowns = nextState.npcCooldowns || {};

    const rosterById = new Map(npcRoster.map(c => [String(c.id), c]));
    const rosterByName = new Map(npcRoster.map(c => [String(c.name).toLowerCase().trim(), c]));

    const validatedCastIds = [];
    const seenIds = new Set();
    for (const rawId of (Array.isArray(beat.activatedCastIds) ? beat.activatedCastIds : [])) {
      if (validatedCastIds.length >= 2) break;
      const key = String(rawId || '').trim();
      if (!key) continue;
      if (playerCastId && key === playerCastId) continue;

      const member = rosterById.get(key) || rosterByName.get(key.toLowerCase());
      if (!member) continue;
      const cid = String(member.id);
      if (seenIds.has(cid) || presentSet.has(cid)) continue;
      if (slashCommand?.command !== 'summon' && Number(npcCooldowns[cid] || 0) > 0) continue;

      seenIds.add(cid);
      validatedCastIds.push(cid);
    }

    let triggeredMilestone = beat.triggeredMilestone ? String(beat.triggeredMilestone).trim() : null;
    let eventHook = beat.eventHook && beat.eventHook.title
      ? {
          title: String(beat.eventHook.title).slice(0, 120),
          description: beat.eventHook.description ? String(beat.eventHook.description).slice(0, 300) : '',
          ttlTurns: clampInt(beat.eventHook.ttlTurns ?? 3, 1, 8, 3)
        }
      : null;
    let beatType = String(beat.beatType || 'none');
    let directorDirective = String(beat.directorDirective || '').trim();

    if (story.originType === 'wiki') {
      if (triggeredMilestone && isMilestoneErased(triggeredMilestone, mergedOverrides)) {
        triggeredMilestone = null;
      }
      if (eventHook && isMilestoneErased(eventHook.title, mergedOverrides)) {
        eventHook = null;
        if (beatType === 'canon_event') {
          beatType = 'butterfly_twist';
          directorDirective = 'Maintain the altered timeline overrides strictly; show NPC reactions to the changed reality without referencing erased events.';
        }
      }
    }

    if (beatType === 'none' || (!directorDirective && validatedCastIds.length === 0 && !eventHook)) {
      return null;
    }

    // Mutate nextState from validated beat
    nextState.turnsSinceLastBeat = 0;

    for (const cid of validatedCastIds) {
      const member = rosterById.get(cid);
      if (member) {
        if (!nextState.presentCastIds.includes(cid)) nextState.presentCastIds.push(cid);
        if (!nextState.presentCastNames.includes(member.name)) nextState.presentCastNames.push(member.name);
        nextState.npcCooldowns[cid] = 3;
      }
    }

    if (eventHook) {
      const existingIdx = nextState.activeEvents.findIndex(
        e => String(e?.title || e || '').toLowerCase() === eventHook.title.toLowerCase()
      );
      if (existingIdx !== -1) {
        nextState.activeEvents[existingIdx] = eventHook;
      } else {
        nextState.activeEvents.push(eventHook);
        if (nextState.activeEvents.length > 4) {
          nextState.activeEvents = nextState.activeEvents.slice(-4);
        }
      }
    }

    if (triggeredMilestone) {
      if (!Array.isArray(nextState.triggeredMilestones)) nextState.triggeredMilestones = [];
      if (!nextState.triggeredMilestones.includes(triggeredMilestone)) {
        nextState.triggeredMilestones.push(triggeredMilestone);
      }
    }

    const divDelta = clampInt(beat.divergenceDelta ?? 0, -10, 20, 0);
    const tensDelta = clampInt(beat.tensionDelta ?? 0, -15, 20, 0);
    nextState.canonDivergence = clampInt((nextState.canonDivergence ?? 0) + divDelta, 0, 100, 0);
    nextState.tensionLevel = clampInt((nextState.tensionLevel ?? 25) + tensDelta, 0, 100, 25);

    const validatedBeat = {
      beatType,
      label: String(beat.label || eventHook?.title || beatType).slice(0, 100),
      activatedCastIds: validatedCastIds,
      eventHook,
      directorDirective,
      triggeredMilestone,
      divergenceDelta: divDelta,
      tensionDelta: tensDelta
    };

    nextState.lastBeat = {
      beatType: validatedBeat.beatType,
      label: validatedBeat.label,
      eventHook: validatedBeat.eventHook
    };

    return validatedBeat;
  }

  /**
   * Evaluate Tier-1 pacing and, when triggered, run Tier-2 structured LLM Director.
   */
  async evaluateStoryBeat({
    story = {},
    session = {},
    storyState = null,
    userText = '',
    recentHistory = [],
    slashCommand = null,
    autoPlay = false,
    provider = 'gemini',
    storySummary = ''
  } = {}) {
    const storyConfig = session?.storyConfig || {};
    const tier1 = this.runTier1Pacing(story, storyState ?? session?.narrativeState?.story ?? null, {
      storyConfig,
      userText,
      slashCommand,
      autoPlay,
      storySummary
    });

    const nextState = tier1.storyState;

    if (tier1.isRecap) {
      const directive = slashCommand?.args
        ? `Answer the user's recap question using only established story facts without advancing the plot: ${slashCommand.args}\n${tier1.deterministicRecap}`
        : tier1.deterministicRecap;
      return {
        storyState: nextState,
        deterministicRecap: tier1.deterministicRecap,
        directorBeat: {
          beatType: 'recap',
          label: 'Story Recap',
          activatedCastIds: [],
          eventHook: null,
          directorDirective: directive,
          mutatePlot: false
        }
      };
    }

    if (!tier1.needsDirector) {
      return { storyState: nextState, directorBeat: null };
    }

    const mergedOverrides = getEffectiveOverrides(story, storyConfig);
    const npcRoster = getNpcRoster(story, storyConfig);

    const activeArc = (Array.isArray(story?.arcs) ? story.arcs : []).find(
      a => String(a?.id) === String(nextState.arcId) || String(a?.title) === String(nextState.arcTitle)
    ) || story?.arcs?.[0] || null;
    const erasedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
      .filter(m => m && isMilestoneErased(m, mergedOverrides));

    const directorProvider = provider === 'ollama' ? 'ollama' : 'gemini';
    let rawBeat = null;

    if (typeof this.ai?.generateStructured === 'function') {
      const prompt = this.#buildDirectorPrompt({
        story,
        storyConfig,
        nextState,
        mergedOverrides,
        allowedMilestones: tier1.allowedMilestones || [],
        erasedMilestones,
        npcRoster,
        userText,
        recentHistory,
        slashCommand,
        autoPlay
      });

      try {
        rawBeat = await this.ai.generateStructured({
          provider: directorProvider,
          task: 'appraisal',
          prompt,
          schema: STORY_DIRECTOR_SCHEMA,
          temperature: 0.3,
          timeout: 6000
        });
      } catch {
        rawBeat = null;
      }
    }

    if (!rawBeat) {
      rawBeat = this.#buildDeterministicFallbackBeat({
        story,
        nextState,
        npcRoster,
        storyConfig,
        slashCommand,
        autoPlay,
        allowedMilestones: tier1.allowedMilestones || [],
        mergedOverrides
      });
    }

    const validatedBeat = this.#postValidateAndApplyBeat({
      beat: rawBeat,
      story,
      storyConfig,
      nextState,
      mergedOverrides,
      npcRoster,
      slashCommand
    });

    return {
      storyState: nextState,
      directorBeat: validatedBeat
    };
  }

  /**
   * Post-turn state reducer: strips/parses [[STORY_STATE:...]], clamps NPC deltas & meters,
   * records loreCooldowns, extracts validated speakers, and records story_memories.
   */
  async applyStoryTurnState({
    story = {},
    session = {},
    storyState = null,
    rawReply = '',
    directorBeat = null,
    slashCommand = null,
    triggeredLoreIds = [],
    storyRepo = null
  } = {}) {
    const storyConfig = session?.storyConfig || {};
    const nextState = cloneState(storyState ?? session?.narrativeState?.story ?? initStoryState(story, storyConfig));
    const npcRoster = getNpcRoster(story, storyConfig);
    const rosterById = new Map(npcRoster.map(c => [String(c.id), c]));
    const rosterByName = new Map(npcRoster.map(c => [String(c.name).toLowerCase().trim(), c]));
    const loreById = new Map((Array.isArray(story?.lorebooks) ? story.lorebooks : []).map(l => [String(l.id), l]));

    const { cleanText, storyState: rawParsedState, thought } = relationshipService.extractAndStripStateTag(rawReply);
    const parsedState = isPlainObject(rawParsedState) ? rawParsedState : null;
    const prevNotesById = new Map();
    const appliedNpcDeltas = new Map();

    if (parsedState) {
      if (isValidStoryText(parsedState.location, 2)) {
        nextState.location = parsedState.location.trim().slice(0, 120);
      }
      if (isValidStoryText(parsedState.time, 2)) {
        nextState.timeLabel = parsedState.time.trim().slice(0, 80);
      }

      if (Array.isArray(parsedState.presentCast) && parsedState.presentCast.length > 0) {
        const prevIds = (Array.isArray(nextState.presentCastIds) ? nextState.presentCastIds : [])
          .map(String)
          .filter(id => rosterById.has(id));
        const prevSet = new Set(prevIds);
        const activatedIds = (Array.isArray(directorBeat?.activatedCastIds) ? directorBeat.activatedCastIds : [])
          .map(String)
          .filter(id => rosterById.has(id));
        const activatedSet = new Set(activatedIds);

        const requestedIds = [];
        const requestedSet = new Set();
        for (const entry of parsedState.presentCast) {
          if (typeof entry !== 'string' && typeof entry !== 'number') continue;
          const key = String(entry).trim();
          if (!key) continue;
          const member = rosterById.get(key) || rosterByName.get(key.toLowerCase());
          if (member && !requestedSet.has(String(member.id))) {
            requestedSet.add(String(member.id));
            requestedIds.push(String(member.id));
          }
        }

        if (requestedIds.length > 0) {
          const resolvedIds = [];
          const seen = new Set();
          let addedCount = 0;

          for (const cid of requestedIds) {
            if (prevSet.has(cid) || activatedSet.has(cid)) {
              if (!seen.has(cid)) {
                seen.add(cid);
                resolvedIds.push(cid);
              }
            } else if (addedCount < MAX_CAST_ADDITIONS_PER_TURN) {
              seen.add(cid);
              resolvedIds.push(cid);
              addedCount++;
            }
          }

          // Cap per-turn removals so a sparse presentCast override cannot empty a populated room at once
          const removedPrev = prevIds.filter(cid => !seen.has(cid) && !activatedSet.has(cid));
          if (removedPrev.length > MAX_CAST_REMOVALS_PER_TURN) {
            for (const keptCid of removedPrev.slice(MAX_CAST_REMOVALS_PER_TURN)) {
              if (!seen.has(keptCid)) {
                seen.add(keptCid);
                resolvedIds.push(keptCid);
              }
            }
          }

          // Preserve newly activated cast from this turn's directorBeat
          for (const cid of activatedIds) {
            if (!seen.has(cid)) {
              seen.add(cid);
              resolvedIds.push(cid);
            }
          }

          if (resolvedIds.length > 0) {
            nextState.presentCastIds = resolvedIds;
            nextState.presentCastNames = resolvedIds.map(cid => rosterById.get(cid).name);
          }
        }
      }

      if (isPlainObject(parsedState.npcDeltas)) {
        if (!isPlainObject(nextState.npcRelations)) {
          nextState.npcRelations = {};
        }
        for (const [key, delta] of Object.entries(parsedState.npcDeltas)) {
          if (!isPlainObject(delta)) continue;
          const member = rosterById.get(String(key)) || rosterByName.get(String(key).toLowerCase().trim());
          if (!member) continue;
          const cid = String(member.id);
          const existing = nextState.npcRelations[cid] || {
            name: member.name,
            trust: 0,
            affinity: 0,
            disposition: 'Neutral',
            note: ''
          };
          prevNotesById.set(cid, existing.note || '');
          const trustDelta = isFiniteNumericInput(delta.trust) ? clampInt(delta.trust, -10, 10, 0) : 0;
          const affDelta = isFiniteNumericInput(delta.affinity) ? clampInt(delta.affinity, -10, 10, 0) : 0;
          existing.trust = clampInt((existing.trust ?? 0) + trustDelta, -100, 100, 0);
          existing.affinity = clampInt((existing.affinity ?? 0) + affDelta, -100, 100, 0);
          if (isValidStoryText(delta.disposition, 2)) {
            existing.disposition = delta.disposition.trim().slice(0, 60);
          }
          if (isValidStoryText(delta.note, 2)) {
            existing.note = delta.note.trim().slice(0, 240);
          }
          nextState.npcRelations[cid] = existing;
          appliedNpcDeltas.set(cid, {
            member,
            trustDelta,
            affDelta,
            disposition: isValidStoryText(delta.disposition, 2) ? delta.disposition.trim().slice(0, 60) : '',
            note: typeof delta.note === 'string' ? delta.note.trim().slice(0, 240) : ''
          });
        }
      }

      if (isValidStoryText(parsedState.eventUpdate, 3)) {
        const title = parsedState.eventUpdate.trim().slice(0, 120);
        if (!Array.isArray(nextState.activeEvents)) nextState.activeEvents = [];
        if (!nextState.activeEvents.some(e => String(e?.title || e || '').toLowerCase() === title.toLowerCase())) {
          nextState.activeEvents.push({ title, description: title, ttlTurns: 3 });
          if (nextState.activeEvents.length > 4) {
            nextState.activeEvents = nextState.activeEvents.slice(-4);
          }
        }
      }

      if (isFiniteNumericInput(parsedState.divergenceDelta)) {
        const dDelta = clampInt(parsedState.divergenceDelta, -10, 15, 0);
        nextState.canonDivergence = clampInt((nextState.canonDivergence ?? 0) + dDelta, 0, 100, 0);
      }
      if (isFiniteNumericInput(parsedState.tensionDelta)) {
        const tDelta = clampInt(parsedState.tensionDelta, -10, 15, 0);
        nextState.tensionLevel = clampInt((nextState.tensionLevel ?? 25) + tDelta, 0, 100, 25);
      }
    }

    // Record triggered lorebook cooldowns (skip cooldownTurns === 0)
    if (Array.isArray(triggeredLoreIds) && triggeredLoreIds.length > 0) {
      if (!nextState.loreCooldowns || typeof nextState.loreCooldowns !== 'object') {
        nextState.loreCooldowns = {};
      }
      for (const loreId of triggeredLoreIds) {
        const id = String(loreId || '');
        if (!id) continue;
        const entry = loreById.get(id);
        const cd = entry && entry.cooldownTurns !== undefined ? Number(entry.cooldownTurns) : 2;
        if (cd > 0) {
          nextState.loreCooldowns[id] = cd;
        }
      }
    }

    const speakers = extractValidatedSpeakers(cleanText, npcRoster);

    const candidateMemories = [];
    if (directorBeat?.eventHook?.title) {
      candidateMemories.push({
        storyId: story.id,
        sessionId: session?.id || null,
        kind: directorBeat.beatType === 'butterfly_twist' ? 'divergence' : 'event',
        content: `${directorBeat.eventHook.title}${directorBeat.eventHook.description ? `: ${directorBeat.eventHook.description}` : ''}`
      });
    } else if (directorBeat?.beatType === 'butterfly_twist' && (directorBeat.directorDirective || directorBeat.label)) {
      candidateMemories.push({
        storyId: story.id,
        sessionId: session?.id || null,
        kind: 'divergence',
        content: String(directorBeat.directorDirective || directorBeat.label).slice(0, 240)
      });
    } else if (parsedState && isFiniteNumericInput(parsedState.divergenceDelta) && Math.abs(clampInt(parsedState.divergenceDelta, -10, 15, 0)) >= 5) {
      const divergenceContent = isValidStoryText(parsedState.eventUpdate, 3)
        ? parsedState.eventUpdate.trim()
        : `Canon divergence shifted to ${nextState.canonDivergence}%`;
      candidateMemories.push({
        storyId: story.id,
        sessionId: session?.id || null,
        kind: 'divergence',
        content: String(divergenceContent).slice(0, 240)
      });
    }

    if (parsedState && isValidStoryText(parsedState.eventUpdate, 3)) {
      candidateMemories.push({
        storyId: story.id,
        sessionId: session?.id || null,
        kind: 'event',
        content: parsedState.eventUpdate.trim().slice(0, 240)
      });
    }

    for (const [cid, info] of appliedNpcDeltas.entries()) {
      const prevNote = prevNotesById.get(cid) || '';
      const hasMeaningfulDelta = Math.abs(info.trustDelta) >= 3 || Math.abs(info.affDelta) >= 3;
      const hasDistinctNote = isDistinctNonBoilerplateNote(info.note, prevNote);
      if (hasMeaningfulDelta || hasDistinctNote) {
        const detail = hasDistinctNote
          ? info.note
          : `${info.disposition || 'Relation shifted'} (trust ${info.trustDelta}, affinity ${info.affDelta})`;
        candidateMemories.push({
          storyId: story.id,
          sessionId: session?.id || null,
          kind: 'npc_update',
          content: `${info.member.name}: ${detail}`.slice(0, 240)
        });
      }
    }

    const repo = storyRepo || this.storyRepo;
    const existingNormalized = new Set();
    const existingTokenSets = [];
    if (repo && session?.id && candidateMemories.length > 0) {
      try {
        const recent = typeof repo.findMemoriesBySession === 'function'
          ? await repo.findMemoriesBySession(session.id, 20)
          : (typeof repo.getStoryMemories === 'function' ? await repo.getStoryMemories(session.id, { limit: 20 }) : []);
        for (const row of (Array.isArray(recent) ? recent : [])) {
          const norm = normalizeStoryMemoryText(row?.content);
          if (norm) {
            existingNormalized.add(norm);
            existingTokenSets.push(storyMemoryTokens(norm));
          }
        }
      } catch {
        // Non-fatal recent memory lookup
      }
    }

    const memoriesToRecord = [];
    for (const mem of candidateMemories) {
      if (memoriesToRecord.length >= MAX_STORY_MEMORIES_PER_TURN) break;
      if (isDuplicateStoryMemory(mem.content, existingNormalized, existingTokenSets)) continue;
      const norm = normalizeStoryMemoryText(mem.content);
      existingNormalized.add(norm);
      existingTokenSets.push(storyMemoryTokens(norm));
      memoriesToRecord.push(mem);
    }

    if (repo && memoriesToRecord.length > 0 && story?.id && session?.id) {
      const saveFn = repo.addMemory?.bind(repo) || repo.saveStoryMemory?.bind(repo);
      if (typeof saveFn === 'function') {
        for (const mem of memoriesToRecord) {
          try {
            await saveFn(mem);
          } catch {
            // Non-fatal story memory logging
          }
        }
      }
    }

    const messageMetadata = {
      ...(thought ? { internalThought: thought } : {}),
      speakers,
      directorBeat: directorBeat && directorBeat.beatType !== 'none'
        ? {
            beatType: directorBeat.beatType,
            label: directorBeat.label || directorBeat.beatType,
            eventHook: directorBeat.eventHook || null
          }
        : null,
      ...(slashCommand ? { slashCommand: slashCommand.command } : {}),
      storySnapshot: {
        location: nextState.location,
        timeLabel: nextState.timeLabel,
        arcTitle: nextState.arcTitle,
        presentCastNames: [...(nextState.presentCastNames || [])],
        canonDivergence: nextState.canonDivergence,
        tensionLevel: nextState.tensionLevel
      }
    };

    return {
      nextState,
      cleanText,
      thought,
      parsedState,
      speakers,
      messageMetadata,
      memoriesToRecord
    };
  }
}

export const storyDirectorService = new StoryDirectorService();
