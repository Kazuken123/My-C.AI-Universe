import { aiGateway, resolveStageRoute } from '../ai/index.js';
import { ValidationError } from '../core/errors.js';
import { extractAndStripStateTag } from '../core/llm-state-tags.js';
import { mergeCanonOverrides, formatCanonOverrideLine } from '../ai/prompt/ensemble-prompt.js';
import { sanitizeSuggestedActions } from '../../shared/domain/story-style.js';
import { withSpan, withSyncSpan, OpenInferenceSpanKind, SemanticConventions } from '../core/tracing.js';

export const DIRECTOR_EFFORT_TIERS = ['off', 'low', 'medium', 'high'];
export const ALLOWED_DIRECTOR_EFFORTS = new Set(DIRECTOR_EFFORT_TIERS);
export const DIRECTOR_TIMEOUT_MS = Object.freeze({
  off: 0,
  low: 0,
  medium: 1200,
  high: 2200
});

export function defaultDirectorEffortForMode(mode = 'story') {
  return mode === 'story' ? 'medium' : 'low';
}

export function normalizeDirectorEffort(value, { defaultValue = 'medium', strict = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  if (ALLOWED_DIRECTOR_EFFORTS.has(normalized)) {
    return normalized;
  }
  if (strict) {
    throw new ValidationError(
      `Invalid directorEffort: ${value}. Must be one of: ${DIRECTOR_EFFORT_TIERS.join(', ')}`,
      'directorEffort'
    );
  }
  return defaultValue;
}

export function resolveDirectorEffort(inputEffort, session = null, { mode = 'story', strict = false } = {}) {
  const fallback = defaultDirectorEffortForMode(mode);
  if (inputEffort !== undefined && inputEffort !== null && inputEffort !== '') {
    return normalizeDirectorEffort(inputEffort, { defaultValue: fallback, strict });
  }
  const persisted = session?.storyConfig?.directorEffort;
  if (persisted !== undefined && persisted !== null && persisted !== '') {
    return normalizeDirectorEffort(persisted, { defaultValue: fallback, strict: false });
  }
  return fallback;
}

const SCENE_SHIFT_RE = /\b(timeskip|time\s+skip|meanwhile|next\s+(?:day|morning|week|month|night)|hours?\s+later|days?\s+later|flashback|cut\s+to|scene\s+change|teleport(?:s|ed|ing)?|suddenly\s+in|leave\s+the\s+\w+\s+and\s+go)\b/i;

export function hasSuddenSceneShift(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (/^\/(timeskip|meanwhile|event|summon|recap)\b/i.test(raw)) return true;
  return SCENE_SHIFT_RE.test(raw);
}

export const STORY_DIRECTOR_SCHEMA = {
  type: 'object',
  properties: {
    beatType: {
      type: 'string',
      enum: ['none', 'npc_entrance', 'npc_interjection', 'canon_event', 'butterfly_twist', 'world_event', 'scene_shift', 'offscreen_pov']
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
    tensionDelta: { type: 'number' },
    worldUpdates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          entityType: { type: 'string', enum: ['npc', 'faction'] },
          target: { type: 'string' },
          location: { type: 'string' },
          status: { type: 'string' },
          agenda: { type: 'string' },
          learnedFact: { type: 'string' },
          knownFacts: { type: 'array', items: { type: 'string' } }
        },
        required: ['entityType', 'target']
      }
    }
  },
  required: ['beatType', 'activatedCastIds', 'directorDirective']
};

const MAX_KNOWN_FACTS = 6;
const MAX_ACTIVE_FACTIONS = 8;
const OFFSCREEN_STALE_TURNS = 4;
const HIGH_TENSION_THRESHOLD = 65;
const THREAT_EVENT_RE = /\b(attack|ambush|threat|danger|crisis|assault|siege|raid|breach|emergency|intruder|assassin|fire|explosion|monster|enemy|hostile|trap|sabotage|blackout|kidnap|battle|fight|clash|betrayal)\b/i;

export const STORY_DIRECTOR_HIGH_SCHEMA = {
  ...STORY_DIRECTOR_SCHEMA,
  properties: {
    ...STORY_DIRECTOR_SCHEMA.properties,
    characterAgendas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          castId: { type: 'string' },
          name: { type: 'string' },
          directive: { type: 'string' }
        },
        required: ['name', 'directive']
      }
    }
  }
};

export const DIRECT_DIRECTOR_SCHEMA = {
  type: 'object',
  properties: {
    beatType: {
      type: 'string',
      enum: ['none', 'agenda_push', 'emotional_shift', 'scene_beat', 'tension_hook', 'callback']
    },
    label: { type: 'string' },
    directorDirective: { type: 'string' },
    characterAgenda: { type: 'string' },
    tensionDelta: { type: 'number' }
  },
  required: ['beatType', 'directorDirective']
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

const FORBIDDEN_LEDGER_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isSafeLedgerKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_LEDGER_KEYS.has(key);
}

function normalizeFactionKey(name) {
  const normalized = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
  return isSafeLedgerKey(normalized) ? normalized : '';
}

function mergeKnownFacts(existing = [], additions = []) {
  const result = [];
  const seen = new Set();
  for (const raw of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(additions) ? additions : [])]) {
    const cleaned = String(raw || '').trim().slice(0, 160);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result.slice(-MAX_KNOWN_FACTS);
}

function pruneFactions(factions = {}) {
  const entries = Object.entries(factions).filter(([key]) => isSafeLedgerKey(key));
  if (entries.length <= MAX_ACTIVE_FACTIONS) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => Number(b[1]?.lastUpdatedTurn ?? 0) - Number(a[1]?.lastUpdatedTurn ?? 0));
  return Object.fromEntries(entries.slice(0, MAX_ACTIVE_FACTIONS));
}

/**
 * Initialize compact off-screen worldLedger for all non-player cast members and story factions.
 */
export function initWorldLedger(
  story = {},
  storyConfig = {},
  { presentCastIds = [], location = 'Opening Scene', turnIndex = 0 } = {}
) {
  const npcRoster = getNpcRoster(story, storyConfig);
  const presentSet = new Set((presentCastIds || []).map(String));
  const safeTurn = Number.isFinite(Number(turnIndex)) ? Number(turnIndex) : 0;
  const sceneLocation = String(location || 'Opening Scene').trim().slice(0, 120) || 'Opening Scene';

  const npcs = {};
  for (const member of npcRoster) {
    const cid = String(member.id);
    if (!isSafeLedgerKey(cid)) continue;
    const isPresent = presentSet.has(cid);
    const agendaSource = member.motivation || member.canonArcIntro || member.personality || 'Pursuing personal goals';
    npcs[cid] = {
      name: member.name,
      location: isPresent ? sceneLocation : 'Off-screen',
      status: isPresent ? 'In current scene' : 'Active off-screen',
      agenda: String(agendaSource).trim().slice(0, 180),
      knownFacts: [],
      lastUpdatedTurn: safeTurn
    };
  }

  const factions = {};
  const factionLore = (Array.isArray(story?.lorebooks) ? story.lorebooks : [])
    .filter(l => l && String(l.category || '').toLowerCase() === 'faction' && l.title);

  for (const entry of factionLore.slice(0, MAX_ACTIVE_FACTIONS)) {
    const key = normalizeFactionKey(entry.title);
    if (!isSafeLedgerKey(key) || Object.hasOwn(factions, key)) continue;
    factions[key] = {
      name: String(entry.title).trim().slice(0, 80),
      location: 'Off-screen',
      status: 'Active',
      agenda: String(entry.content || 'Pursuing faction interests').trim().slice(0, 180),
      knownFacts: [],
      lastUpdatedTurn: safeTurn
    };
  }

  return { npcs, factions };
}

function ensureWorldLedger(storyState, story = {}, storyConfig = {}) {
  const initial = initWorldLedger(story, storyConfig, {
    presentCastIds: storyState?.presentCastIds || [],
    location: storyState?.location || 'Opening Scene',
    turnIndex: storyState?.turnIndex ?? 0
  });

  if (!isPlainObject(storyState.worldLedger)) {
    storyState.worldLedger = initial;
    return storyState.worldLedger;
  }

  if (!isPlainObject(storyState.worldLedger.npcs)) {
    storyState.worldLedger.npcs = {};
  } else {
    storyState.worldLedger.npcs = Object.fromEntries(
      Object.entries(storyState.worldLedger.npcs).filter(([key]) => isSafeLedgerKey(key))
    );
  }
  if (!isPlainObject(storyState.worldLedger.factions)) {
    storyState.worldLedger.factions = {};
  } else {
    storyState.worldLedger.factions = Object.fromEntries(
      Object.entries(storyState.worldLedger.factions).filter(([key]) => isSafeLedgerKey(key))
    );
  }

  for (const [cid, entry] of Object.entries(initial.npcs)) {
    if (!isSafeLedgerKey(cid)) continue;
    if (!Object.hasOwn(storyState.worldLedger.npcs, cid) || !isPlainObject(storyState.worldLedger.npcs[cid])) {
      storyState.worldLedger.npcs[cid] = entry;
    } else {
      const existing = storyState.worldLedger.npcs[cid];
      existing.name = existing.name || entry.name;
      existing.location = existing.location || entry.location;
      existing.status = existing.status || entry.status;
      existing.agenda = existing.agenda || entry.agenda;
      existing.knownFacts = mergeKnownFacts(existing.knownFacts, []);
      existing.lastUpdatedTurn = Number.isFinite(Number(existing.lastUpdatedTurn))
        ? Number(existing.lastUpdatedTurn)
        : 0;
    }
  }

  for (const [fkey, entry] of Object.entries(initial.factions)) {
    if (!isSafeLedgerKey(fkey)) continue;
    if (!Object.hasOwn(storyState.worldLedger.factions, fkey) && Object.keys(storyState.worldLedger.factions).length < MAX_ACTIVE_FACTIONS) {
      storyState.worldLedger.factions[fkey] = entry;
    }
  }

  storyState.worldLedger.factions = pruneFactions(storyState.worldLedger.factions);
  return storyState.worldLedger;
}

/**
 * Apply validated off-screen NPC or faction updates into worldLedger with strict bounds.
 */
export function applyWorldLedgerUpdates(
  worldLedger,
  rawUpdates,
  { npcRoster = [], story = {}, storyConfig = {}, turnIndex = 0 } = {}
) {
  if (!isPlainObject(worldLedger) || !rawUpdates) return [];
  if (!isPlainObject(worldLedger.npcs)) worldLedger.npcs = {};
  if (!isPlainObject(worldLedger.factions)) worldLedger.factions = {};

  const playerCastId = resolvePlayerCastId(storyConfig);
  const playerMember = playerCastId
    ? (Array.isArray(story?.cast) ? story.cast : []).find(c => String(c.id) === playerCastId)
    : null;
  const playerNameLower = playerMember?.name ? String(playerMember.name).toLowerCase().trim() : '';

  const rosterById = new Map(npcRoster.map(c => [String(c.id), c]));
  const rosterByName = new Map(npcRoster.map(c => [String(c.name).toLowerCase().trim(), c]));
  const safeTurn = Number.isFinite(Number(turnIndex)) ? Number(turnIndex) : 0;

  let items = [];
  if (Array.isArray(rawUpdates)) {
    items = rawUpdates;
  } else if (typeof rawUpdates === 'object') {
    items = Object.entries(rawUpdates).map(([target, delta]) => ({
      ...(delta && typeof delta === 'object' ? delta : {}),
      target: delta?.target || target
    }));
  }

  const applied = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const targetRaw = String(raw.target || raw.name || raw.id || '').trim();
    if (!targetRaw) continue;
    const targetLower = targetRaw.toLowerCase();

    if ((playerCastId && targetRaw === playerCastId) || (playerNameLower && targetLower === playerNameLower)) {
      continue;
    }

    const matchedNpc = rosterById.get(targetRaw) || rosterByName.get(targetLower) || null;
    const explicitType = String(raw.entityType || '').trim().toLowerCase();
    const isNpc = explicitType === 'npc' ? Boolean(matchedNpc) : (explicitType !== 'faction' && Boolean(matchedNpc));

    const extraFacts = [];
    if (typeof raw.learnedFact === 'string' && raw.learnedFact.trim()) {
      extraFacts.push(raw.learnedFact.trim());
    }
    if (Array.isArray(raw.knownFacts)) {
      extraFacts.push(...raw.knownFacts);
    }

    if (isNpc && matchedNpc) {
      const cid = String(matchedNpc.id);
      if (!isSafeLedgerKey(cid)) continue;
      const existing = (Object.hasOwn(worldLedger.npcs, cid) && isPlainObject(worldLedger.npcs[cid]))
        ? worldLedger.npcs[cid]
        : {
            name: matchedNpc.name,
            location: 'Off-screen',
            status: 'Active off-screen',
            agenda: String(matchedNpc.motivation || matchedNpc.canonArcIntro || 'Pursuing personal goals').slice(0, 180),
            knownFacts: [],
            lastUpdatedTurn: safeTurn
          };

      if (typeof raw.location === 'string' && raw.location.trim()) {
        existing.location = raw.location.trim().slice(0, 120);
      }
      if (typeof raw.status === 'string' && raw.status.trim()) {
        existing.status = raw.status.trim().slice(0, 120);
      }
      if (typeof raw.agenda === 'string' && raw.agenda.trim()) {
        existing.agenda = raw.agenda.trim().slice(0, 180);
      }
      existing.knownFacts = mergeKnownFacts(existing.knownFacts, extraFacts);
      existing.lastUpdatedTurn = safeTurn;
      worldLedger.npcs[cid] = existing;

      applied.push({
        entityType: 'npc',
        id: cid,
        name: matchedNpc.name,
        location: existing.location,
        status: existing.status,
        agenda: existing.agenda,
        knownFacts: [...existing.knownFacts],
        lastUpdatedTurn: safeTurn
      });
    } else if (explicitType !== 'npc') {
      const fkey = normalizeFactionKey(targetRaw);
      if (!isSafeLedgerKey(fkey)) continue;
      const existing = (Object.hasOwn(worldLedger.factions, fkey) && isPlainObject(worldLedger.factions[fkey]))
        ? worldLedger.factions[fkey]
        : {
            name: targetRaw.slice(0, 80),
            location: 'Off-screen',
            status: 'Active',
            agenda: 'Pursuing faction interests',
            knownFacts: [],
            lastUpdatedTurn: safeTurn
          };

      if (typeof raw.location === 'string' && raw.location.trim()) {
        existing.location = raw.location.trim().slice(0, 120);
      }
      if (typeof raw.status === 'string' && raw.status.trim()) {
        existing.status = raw.status.trim().slice(0, 120);
      }
      if (typeof raw.agenda === 'string' && raw.agenda.trim()) {
        existing.agenda = raw.agenda.trim().slice(0, 180);
      }
      existing.knownFacts = mergeKnownFacts(existing.knownFacts, extraFacts);
      existing.lastUpdatedTurn = safeTurn;
      worldLedger.factions[fkey] = existing;
      worldLedger.factions = pruneFactions(worldLedger.factions);

      applied.push({
        entityType: 'faction',
        key: fkey,
        name: existing.name,
        location: existing.location,
        status: existing.status,
        agenda: existing.agenda,
        knownFacts: [...existing.knownFacts],
        lastUpdatedTurn: safeTurn
      });
    }
  }

  return applied;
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
    const cid = String(member.id);
    if (!isSafeLedgerKey(cid)) continue;
    npcRelations[cid] = {
      name: member.name,
      trust: 0,
      affinity: 0,
      disposition: 'Neutral',
      note: member.canonArcIntro || ''
    };
  }

  const initialLocation = String(activeItem?.startingScene || activeItem?.openingScene || story?.title || 'Opening Scene').slice(0, 120);
  const presentCastIds = initialPresent.map(c => String(c.id));
  const worldLedger = initWorldLedger(story, storyConfig, {
    presentCastIds,
    location: initialLocation,
    turnIndex: 0
  });

  return {
    turnIndex: 0,
    turnsSinceLastBeat: 0,
    location: initialLocation,
    timeLabel: 'Beginning',
    arcId: kind === 'arc' && activeItem?.id ? String(activeItem.id) : null,
    arcTitle: String(activeItem?.title || story?.title || 'Opening'),
    presentCastIds,
    presentCastNames: initialPresent.map(c => c.name),
    activeEvents: [],
    npcRelations,
    worldLedger,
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
    const queryTokens = new Set(normalizeText(query).split(/\s+/).filter(Boolean));
    return (
      npcRoster.find(c => String(c.name).toLowerCase() === query) ||
      npcRoster.find(c => String(c.name).toLowerCase().startsWith(query)) ||
      npcRoster.find(c => String(c.name).toLowerCase().includes(query)) ||
      npcRoster.find(c => query.includes(String(c.name).toLowerCase())) ||
      npcRoster.find(c => {
        const firstToken = normalizeText(c.name).split(/\s+/)[0];
        return Boolean(firstToken && firstToken.length >= 3 && queryTokens.has(firstToken));
      }) ||
      npcRoster.find(c => Array.isArray(c.keywords) && c.keywords.some(k => {
        const kl = String(k || '').trim().toLowerCase();
        return Boolean(kl && (kl.includes(query) || query.includes(kl)));
      })) ||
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
      if (!isSafeLedgerKey(key)) continue;
      const decayed = Number(val) - 1;
      if (decayed > 0) nextLoreCooldowns[key] = decayed;
    }
    nextState.loreCooldowns = nextLoreCooldowns;

    const nextNpcCooldowns = {};
    for (const [key, val] of Object.entries(nextState.npcCooldowns || {})) {
      if (!isSafeLedgerKey(key)) continue;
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

    const worldLedger = ensureWorldLedger(nextState, story, storyConfig);
    const npcRoster = getNpcRoster(story, storyConfig);
    const presentIdSet = new Set((nextState.presentCastIds || []).map(String));
    const presentNameSet = new Set(
      (nextState.presentCastNames || [])
        .map(n => String(n || '').toLowerCase().trim())
        .filter(Boolean)
    );
    const absentNpcs = npcRoster.filter(c =>
      !presentIdSet.has(String(c.id)) && !presentNameSet.has(String(c.name).toLowerCase().trim())
    );

    const npcRelations = nextState.npcRelations || {};
    const hasHighTension = Number(nextState.tensionLevel ?? 25) >= HIGH_TENSION_THRESHOLD;
    const hasActiveThreatEvent = (nextState.activeEvents || []).some(ev => {
      const text = typeof ev === 'string' ? ev : `${ev?.title || ''} ${ev?.description || ''}`;
      return THREAT_EVENT_RE.test(text);
    });

    const offscreenCandidates = [];
    for (const member of absentNpcs) {
      const cid = String(member.id);
      const ledgerEntry = Object.hasOwn(worldLedger.npcs, cid) ? worldLedger.npcs[cid] : null;
      const rel = Object.hasOwn(npcRelations, cid) ? npcRelations[cid] : {};
      const isImportant = member.roleTier === 'lead' || member.roleTier === 'antagonist' ||
        Number(rel.trust ?? 0) >= 10 || Number(rel.affinity ?? 0) >= 10;
      const isKeyAlly = member.roleTier !== 'antagonist' && (
        member.roleTier === 'lead' || Number(rel.trust ?? 0) >= 5 || Number(rel.affinity ?? 0) >= 5
      );
      const staleTurns = Math.max(0, nextState.turnIndex - Number(ledgerEntry?.lastUpdatedTurn ?? 0));

      const reasons = [];
      if (hasActiveThreatEvent && isKeyAlly) reasons.push('absent_key_ally_during_threat');
      if (hasHighTension && isImportant) reasons.push('high_tension');
      if (isImportant && staleTurns >= OFFSCREEN_STALE_TURNS) reasons.push('stale_offscreen_npc');

      if (reasons.length > 0) {
        offscreenCandidates.push({
          id: cid,
          name: member.name,
          roleTier: member.roleTier || 'supporting',
          staleTurns,
          reasons
        });
      }
    }

    const highTensionWithAbsent = hasHighTension && absentNpcs.length > 0;
    const recentlyRanOffscreen = nextState.lastBeat?.beatType === 'offscreen_pov' && nextState.turnsSinceLastBeat < 2;
    const offscreenEligible = !recentlyRanOffscreen && (
      offscreenCandidates.length > 0 || highTensionWithAbsent
    );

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
      approachingMilestone ||
      offscreenEligible
    );

    return {
      storyState: nextState,
      needsDirector,
      isRecap: false,
      allowedMilestones,
      offscreenEligible,
      offscreenCandidates
    };
  }

  async #runBoundedStructuredCall({
    provider = 'gemini',
    task = 'appraisal',
    profile,
    model,
    prompt,
    schema,
    temperature = 0.3,
    maxOutputTokens,
    reasoningLevel,
    timeoutMs = 1200
  }) {
    if (typeof this.ai?.generateStructured !== 'function') return null;
    const boundedMs = Number(timeoutMs);
    if (!Number.isFinite(boundedMs) || boundedMs <= 0) return null;

    const controller = new AbortController();
    let timer = null;
    try {
      const timeoutPromise = new Promise(resolve => {
        timer = setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // Ignore abort errors
          }
          resolve(null);
        }, boundedMs);
      });

      const callPromise = Promise.resolve(
        this.ai.generateStructured({
          provider,
          task,
          ...(profile ? { profile } : {}),
          ...(model ? { model } : {}),
          prompt,
          schema,
          temperature,
          ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
          ...(reasoningLevel !== undefined ? { reasoningLevel } : {}),
          timeout: boundedMs,
          signal: controller.signal
        })
      ).catch(() => null);

      return await Promise.race([callPromise, timeoutPromise]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #formatCastDirectorEntry(member, npcRelations = {}, { includeId = false } = {}) {
    const id = String(member.id || '');
    const rel = npcRelations[id] || npcRelations[member.name] || null;
    const parts = [includeId ? `${id}:${member.name}(${member.roleTier || 'supporting'})` : `${member.name}(${member.roleTier || 'supporting'})`];
    if (member.motivation) parts.push(`Motivation: ${String(member.motivation).slice(0, 140)}`);
    if (member.frictionTrigger) parts.push(`FrictionTrigger: ${String(member.frictionTrigger).slice(0, 140)}`);
    if (rel && typeof rel === 'object') {
      const relStr = `Relation[trust=${rel.trust ?? 0}, affinity=${rel.affinity ?? 0}, disposition=${rel.disposition || 'Neutral'}${rel.note ? `, note=${String(rel.note).slice(0, 120)}` : ''}]`;
      parts.push(relStr);
    }
    return parts.join(' | ');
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
    autoPlay,
    storySummary = '',
    offscreenEligible = false,
    offscreenCandidates = [],
    effort = 'medium',
    lookahead = false
  }) {
    const presentSet = new Set((nextState.presentCastIds || []).map(String));
    const presentNameSet = new Set((nextState.presentCastNames || []).map(n => String(n || '').toLowerCase().trim()));
    const npcCooldowns = nextState.npcCooldowns || {};
    const npcRelations = nextState.npcRelations || {};

    const activeCast = npcRoster.filter(c =>
      presentSet.has(String(c.id)) || presentNameSet.has(String(c.name).toLowerCase().trim())
    );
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
      `Present Cast: ${(nextState.presentCastNames || []).join(', ') || 'None'}`
    );

    if (activeCast.length > 0) {
      lines.push(
        `Active Cast Agendas & Relations:\n${activeCast.map(c => `- ${this.#formatCastDirectorEntry(c, npcRelations)}`).join('\n')}`
      );
    }

    lines.push(
      eligibleDormant.length > 0
        ? `Eligible Dormant Cast:\n${eligibleDormant.slice(0, 10).map(c => `- ${this.#formatCastDirectorEntry(c, npcRelations, { includeId: true })}`).join('\n')}`
        : 'Eligible Dormant Cast: None'
    );

    const worldLedger = nextState.worldLedger || { npcs: {}, factions: {} };
    const absentLedgerLines = npcRoster
      .filter(c => !presentSet.has(String(c.id)))
      .slice(0, 8)
      .map(c => {
        const entry = worldLedger.npcs?.[String(c.id)];
        if (!entry) return null;
        return `- ${c.name} (${c.id}): loc="${entry.location}", status="${entry.status}", agenda="${entry.agenda}", updatedTurn=${entry.lastUpdatedTurn ?? 0}`;
      })
      .filter(Boolean);
    const factionLines = Object.values(worldLedger.factions || {})
      .slice(0, MAX_ACTIVE_FACTIONS)
      .map(f => `- ${f.name}: loc="${f.location}", status="${f.status}", agenda="${f.agenda}", updatedTurn=${f.lastUpdatedTurn ?? 0}`);
    if (absentLedgerLines.length > 0 || factionLines.length > 0) {
      const ledgerBlock = ['[OFF-SCREEN WORLD LEDGER]'];
      if (absentLedgerLines.length > 0) ledgerBlock.push('Absent NPCs:', ...absentLedgerLines);
      if (factionLines.length > 0) ledgerBlock.push('Factions:', ...factionLines);
      lines.push(ledgerBlock.join('\n'));
    }

    if (storySummary && String(storySummary).trim()) {
      lines.push(`Chronicle Recap:\n${String(storySummary).trim().slice(0, 1200)}`);
    }

    if (offscreenEligible || slashCommand?.command === 'meanwhile') {
      const candSummary = offscreenCandidates.length > 0
        ? offscreenCandidates.map(c => `${c.name}(${c.reasons.join('+')})`).join(', ')
        : 'Absent cast or active factions';
      lines.push(
        `[OFF-SCREEN BEAT ELIGIBLE]: ${candSummary}. ` +
        `You may emit beatType="offscreen_pov" for a brief 1-2 paragraph cutaway that explains off-screen absences/threats, returns cleanly to the player's scene, preserves player agency (never narrates player actions/dialogue), and enforces anti-telepathy. ` +
        `For offscreen_pov, keep activatedCastIds empty [] and include worldUpdates for off-screen NPC/faction transitions.`
      );
    }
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

    if (lookahead) {
      lines.push('Trigger: Background lookahead pre-plan for the upcoming turn (prepare one lightweight, natural scene beat or NPC initiative).');
    } else if (slashCommand) {
      lines.push(`Slash Command Triggered: /${slashCommand.command}${slashCommand.args ? ` ${slashCommand.args}` : ''}`);
    } else if (autoPlay) {
      lines.push('Trigger: Auto-Play turn (advance plot or introduce a scene beat/NPC naturally).');
    } else {
      lines.push(`Latest User Input: ${String(userText || '').slice(0, 400)}`);
    }

    if (Array.isArray(recentHistory) && recentHistory.length > 0) {
      const tail = recentHistory.slice(-6).map(m => `${m.role}: ${String(m.content || '').slice(0, 400)}`).join('\n');
      lines.push(`Recent Context:\n${tail}`);
    }

    const highGuidance = effort === 'high'
      ? ' Also populate characterAgendas (up to 3 active NPCs) with concrete per-character initiatives grounded in their motivation, frictionTrigger, and current relation.'
      : '';

    lines.push(
      `Prioritize dramatic friction between present NPCs (grounded in Motivation and FrictionTrigger), tangible room/staging shifts, and physical subtext that complicates spoken dialogue over passive check-ins.\n` +
      `Output strict JSON matching schema. Cap activatedCastIds to at most 2 IDs from Eligible Dormant Cast (and [] for offscreen_pov). Optionally emit worldUpdates for off-screen NPC/faction state transitions.${highGuidance} NEVER write dialogue, actions, or decisions for the user's character or canon player character.`
    );
    return lines.join('\n\n');
  }

  #buildDeterministicFallbackBeat({
    story,
    nextState,
    npcRoster,
    storyConfig,
    slashCommand,
    autoPlay,
    allowedMilestones,
    mergedOverrides,
    offscreenEligible = false,
    offscreenCandidates = []
  }) {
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
      const targetNpc = slashCommand.args ? findSummonTarget(slashCommand.args, npcRoster, nextState) : findSummonTarget('', npcRoster, nextState);
      const ledgerFactions = Object.values(nextState?.worldLedger?.factions || {});
      const queryLower = String(slashCommand.args || '').trim().toLowerCase();
      const safeFactionKey = normalizeFactionKey(slashCommand.args);
      const targetFaction = !targetNpc && queryLower && safeFactionKey
        ? ledgerFactions.find(f => f.name.toLowerCase().includes(queryLower) || queryLower.includes(f.name.toLowerCase())) || { name: slashCommand.args.slice(0, 80) }
        : null;

      const worldUpdates = [];
      if (targetNpc) {
        const existingNpc = nextState?.worldLedger?.npcs?.[String(targetNpc.id)];
        worldUpdates.push({
          entityType: 'npc',
          target: String(targetNpc.id),
          location: existingNpc?.location || 'Off-screen',
          status: slashCommand.args ? `Off-screen focus: ${slashCommand.args.slice(0, 80)}` : 'Pursuing off-screen agenda',
          agenda: existingNpc?.agenda || targetNpc.motivation || 'Pursuing personal goals'
        });
      } else if (targetFaction) {
        worldUpdates.push({
          entityType: 'faction',
          target: targetFaction.name,
          location: targetFaction.location || 'Off-screen',
          status: 'Active off-screen',
          agenda: slashCommand.args ? slashCommand.args.slice(0, 160) : (targetFaction.agenda || 'Pursuing faction agenda')
        });
      }

      const focusLabel = targetNpc?.name || targetFaction?.name || 'Elsewhere';
      return {
        beatType: 'offscreen_pov',
        label: `Meanwhile: ${focusLabel}`,
        activatedCastIds: [],
        eventHook: { title: `Meanwhile (${focusLabel})`, description: slashCommand.args || 'Off-screen developments unfold.', ttlTurns: 2 },
        directorDirective: `Write a brief 1-2 paragraph off-screen POV cutaway focusing on ${focusLabel}${slashCommand.args ? ` (${slashCommand.args})` : ''}, strictly respecting anti-telepathy boundaries (only knownFacts or directly witnessed events), then return seamlessly to the player's scene without taking actions for the player.`,
        triggeredMilestone: null,
        divergenceDelta: 1,
        tensionDelta: 3,
        worldUpdates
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
      const presentSet = new Set((nextState.presentCastIds || []).map(String));
      const presentNameSet = new Set((nextState.presentCastNames || []).map(n => String(n || '').toLowerCase().trim()));
      const presentNpcs = npcRoster.filter(c =>
        presentSet.has(String(c.id)) || presentNameSet.has(String(c.name).toLowerCase().trim())
      );
      const lead = presentNpcs[0] || npcRoster[0] || null;
      const foil = presentNpcs[1] || null;
      let directorDirective = 'Advance the scene organically through active NPC initiatives and environmental momentum.';
      if (lead) {
        const cue = lead.motivation || lead.frictionTrigger || '';
        const foilCue = foil
          ? ` while ${foil.name} pushes back or reacts${foil.frictionTrigger ? ` around "${String(foil.frictionTrigger).slice(0, 70)}"` : ''}`
          : '';
        directorDirective = cue
          ? `Drive the beat through ${lead.name} acting on "${String(cue).slice(0, 90)}"${foilCue}, keeping a concrete environmental shift in play.`
          : `Drive the beat through ${lead.name}'s immediate in-scene initiative${foil ? ` in friction with ${foil.name}` : ''} and environmental momentum.`;
      }
      return {
        beatType: 'npc_interjection',
        label: 'Scene Progression',
        activatedCastIds: [],
        eventHook: null,
        directorDirective,
        triggeredMilestone: null,
        divergenceDelta: 0,
        tensionDelta: 2
      };
    }

    if (offscreenEligible) {
      const leadCandidate = offscreenCandidates[0] || null;
      const targetNpc = leadCandidate
        ? npcRoster.find(c => String(c.id) === String(leadCandidate.id))
        : findSummonTarget('', npcRoster, nextState);
      if (targetNpc) {
        const existingNpc = nextState?.worldLedger?.npcs?.[String(targetNpc.id)];
        return {
          beatType: 'offscreen_pov',
          label: `Off-Screen: ${targetNpc.name}`,
          activatedCastIds: [],
          eventHook: null,
          directorDirective: `Render a brief 1-2 paragraph off-screen POV cutaway showing why ${targetNpc.name} is tied up elsewhere (${existingNpc?.agenda || targetNpc.motivation || 'handling an off-screen complication'}), respecting strict anti-telepathy boundaries, then return seamlessly to the player's scene without taking actions for the player.`,
          triggeredMilestone: null,
          divergenceDelta: 0,
          tensionDelta: 1,
          worldUpdates: [{
            entityType: 'npc',
            target: String(targetNpc.id),
            location: existingNpc?.location || 'Off-screen',
            status: 'Occupied off-screen',
            agenda: existingNpc?.agenda || targetNpc.motivation || 'Pursuing personal goals'
          }]
        };
      }
    }

    if (nextState.turnIndex === 1) {
      return {
        beatType: 'npc_interjection',
        label: nextState.arcTitle ? `${nextState.arcTitle} Opening` : 'Opening Beat',
        activatedCastIds: [],
        eventHook: null,
        directorDirective: 'Establish the opening scene momentum and let present characters react organically.',
        triggeredMilestone: null,
        divergenceDelta: 0,
        tensionDelta: 1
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

    if (beatType === 'offscreen_pov') {
      validatedCastIds.length = 0;
    }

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

    const worldLedger = ensureWorldLedger(nextState, story, storyConfig);
    const appliedWorldUpdates = Array.isArray(beat.worldUpdates) && beat.worldUpdates.length > 0
      ? applyWorldLedgerUpdates(worldLedger, beat.worldUpdates, {
          npcRoster,
          story,
          storyConfig,
          turnIndex: nextState.turnIndex
        })
      : [];

    if (beatType === 'none' || (!directorDirective && validatedCastIds.length === 0 && !eventHook && appliedWorldUpdates.length === 0)) {
      return null;
    }

    // Mutate nextState from validated beat
    nextState.turnsSinceLastBeat = 0;

    for (const cid of validatedCastIds) {
      const member = rosterById.get(cid);
      if (member) {
        if (!nextState.presentCastIds.includes(cid)) nextState.presentCastIds.push(cid);
        if (!nextState.presentCastNames.includes(member.name)) nextState.presentCastNames.push(member.name);
        if (isSafeLedgerKey(cid)) {
          nextState.npcCooldowns[cid] = 3;
          if (Object.hasOwn(worldLedger.npcs, cid) && isPlainObject(worldLedger.npcs[cid])) {
            worldLedger.npcs[cid].location = nextState.location || worldLedger.npcs[cid].location;
            worldLedger.npcs[cid].status = 'In current scene';
            worldLedger.npcs[cid].lastUpdatedTurn = nextState.turnIndex;
          }
        }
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

    const validatedAgendas = [];
    if (Array.isArray(beat.characterAgendas)) {
      const seenAgendaIds = new Set();
      for (const item of beat.characterAgendas) {
        if (validatedAgendas.length >= 3) break;
        if (!item || typeof item !== 'object') continue;
        const directive = String(item.directive || '').trim().slice(0, 180);
        if (!directive) continue;
        const rawKey = String(item.castId || item.name || '').trim();
        if (!rawKey) continue;
        if (playerCastId && rawKey === playerCastId) continue;
        const member = rosterById.get(rawKey) || rosterByName.get(rawKey.toLowerCase());
        if (!member) continue;
        const cid = String(member.id);
        if (seenAgendaIds.has(cid)) continue;
        seenAgendaIds.add(cid);
        validatedAgendas.push({ castId: cid, name: member.name, directive });
      }
    }

    const validatedBeat = {
      beatType,
      label: String(beat.label || eventHook?.title || beatType).slice(0, 100),
      activatedCastIds: validatedCastIds,
      eventHook,
      directorDirective,
      ...(validatedAgendas.length > 0 ? { characterAgendas: validatedAgendas } : {}),
      triggeredMilestone,
      divergenceDelta: divDelta,
      tensionDelta: tensDelta,
      ...(appliedWorldUpdates.length > 0 ? { worldUpdates: appliedWorldUpdates } : {})
    };

    nextState.lastBeat = {
      beatType: validatedBeat.beatType,
      label: validatedBeat.label,
      eventHook: validatedBeat.eventHook
    };

    return validatedBeat;
  }

  #extractValidStoryPreplan(nextState, session, { slashCommand = null, userText = '' } = {}) {
    const candidate = nextState?.preplannedBeat || session?.narrativeState?.directorPreplan || null;
    if (nextState && 'preplannedBeat' in nextState) {
      delete nextState.preplannedBeat;
    }
    if (!candidate || typeof candidate !== 'object' || !candidate.beat) return null;
    if (candidate.mode && candidate.mode !== 'story') return null;
    if (slashCommand) return null;
    if (hasSuddenSceneShift(userText)) return null;
    if (
      Number.isInteger(candidate.forTurnIndex) &&
      Number.isInteger(nextState?.turnIndex) &&
      candidate.forTurnIndex !== nextState.turnIndex
    ) {
      return null;
    }
    if (
      candidate.location &&
      nextState?.location &&
      normalizeText(candidate.location) !== normalizeText(nextState.location)
    ) {
      return null;
    }
    return candidate.beat;
  }

  /**
   * Validate a pre-computed lookahead beat against current turn state and user input.
   * Rejects immediately on slash commands, revision/message-count mismatch, or state drift.
   */
  #validateLookaheadBeat({ lookahead, nextState, session, slashCommand }) {
    if (!lookahead || !lookahead.beat || typeof lookahead.beat !== 'object') return null;
    if (slashCommand) return null;
    if (Number(lookahead.forTurnIndex) !== Number(nextState.turnIndex)) return null;
    if (lookahead.arcId !== undefined && String(lookahead.arcId || '') !== String(nextState.arcId || '')) return null;
    if (lookahead.location !== undefined && String(lookahead.location || '') !== String(nextState.location || '')) return null;
    if (
      lookahead.sourceRevision !== undefined &&
      session?.revision !== undefined &&
      Number(lookahead.sourceRevision) !== Number(session.revision)
    ) {
      return null;
    }
    const msgCount = Array.isArray(session?.messages) ? session.messages.length : null;
    if (
      lookahead.sourceMessageCount !== undefined &&
      msgCount !== null &&
      Number(lookahead.sourceMessageCount) !== msgCount
    ) {
      return null;
    }
    return lookahead.beat;
  }

  /**
   * Synchronous (0ms) live-turn beat resolver:
   * Runs Tier-1 pacing, consumes a validated pre-computed lookahead beat when available,
   * or falls back immediately to deterministic Tier-1 beat generation without blocking prose.
   */
  resolveTurnBeat({
    story = {},
    session = {},
    storyState = null,
    userText = '',
    slashCommand = null,
    autoPlay = false,
    storySummary = ''
  } = {}) {
    return withSyncSpan(
      'turn.plot_director',
      {
        kind: OpenInferenceSpanKind.CHAIN,
        attributes: {
          'story.id': story?.id,
          'story.origin_type': story?.originType || 'original',
          [SemanticConventions.SESSION_ID]: session?.id,
          'director.auto_play': Boolean(autoPlay),
          'director.slash_command': slashCommand?.command || undefined,
          'director.mode': 'lookahead'
        }
      },
      (dirSpan) => {
        const storyConfig = session?.storyConfig || {};
        const tier1 = this.runTier1Pacing(story, storyState ?? session?.narrativeState?.story ?? null, {
          storyConfig,
          userText,
          slashCommand,
          autoPlay,
          storySummary
        });

        const nextState = tier1.storyState;
        dirSpan.setAttributes({
          'director.needs_director': Boolean(tier1.needsDirector),
          'director.is_recap': Boolean(tier1.isRecap)
        });

        if (tier1.isRecap) {
          dirSpan.setAttributes({
            'director.beat_type': 'recap',
            'director.used_llm': false,
            'director.used_lookahead': false,
            'director.fallback_used': false,
            'director.activated_cast_count': 0
          });
          const directive = slashCommand?.args
            ? `Answer the user's recap question using only established story facts without advancing the plot: ${slashCommand.args}\n${tier1.deterministicRecap}`
            : tier1.deterministicRecap;
          return {
            storyState: nextState,
            deterministicRecap: tier1.deterministicRecap,
            usedLookahead: false,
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
          dirSpan.setAttributes({
            'director.beat_type': 'none',
            'director.used_llm': false,
            'director.used_lookahead': false,
            'director.fallback_used': false,
            'director.activated_cast_count': 0
          });
          return { storyState: nextState, directorBeat: null, usedLookahead: false };
        }

        const mergedOverrides = getEffectiveOverrides(story, storyConfig);
        const npcRoster = getNpcRoster(story, storyConfig);
        const lookahead = session?.narrativeState?.lookaheadDirectorBeat || null;
        const validLookaheadBeat = this.#validateLookaheadBeat({
          lookahead,
          nextState,
          session,
          slashCommand
        });

        const usedLookahead = Boolean(validLookaheadBeat);
        const rawBeat = validLookaheadBeat || this.#buildDeterministicFallbackBeat({
          story,
          nextState,
          npcRoster,
          storyConfig,
          slashCommand,
          autoPlay,
          allowedMilestones: tier1.allowedMilestones || [],
          mergedOverrides,
          offscreenEligible: tier1.offscreenEligible,
          offscreenCandidates: tier1.offscreenCandidates || []
        });

        const validatedBeat = this.#postValidateAndApplyBeat({
          beat: rawBeat,
          story,
          storyConfig,
          nextState,
          mergedOverrides,
          npcRoster,
          slashCommand
        });

        dirSpan.setAttributes({
          'director.beat_type': validatedBeat?.beatType || 'none',
          'director.used_llm': false,
          'director.used_lookahead': usedLookahead,
          'director.fallback_used': !usedLookahead,
          'director.activated_cast_count': Array.isArray(validatedBeat?.activatedCastIds)
            ? validatedBeat.activatedCastIds.length
            : 0
        });

        return {
          storyState: nextState,
          directorBeat: validatedBeat,
          usedLookahead
        };
      }
    );
  }

  /**
   * Post-turn asynchronous lookahead: pre-computes the next turn's Plot Director beat
   * off the live turn critical path.
   */
  async computeLookaheadBeat({
    story = {},
    session = {},
    storyState = null,
    recentHistory = [],
    provider = 'gemini',
    signal = null
  } = {}) {
    if (typeof this.ai?.generateStructured !== 'function') return null;

    return await withSpan(
      'turn.plot_director.lookahead',
      {
        kind: OpenInferenceSpanKind.CHAIN,
        attributes: {
          'story.id': story?.id,
          'story.origin_type': story?.originType || 'original',
          [SemanticConventions.SESSION_ID]: session?.id,
          'director.mode': 'post_turn_lookahead'
        }
      },
      async (dirSpan) => {
        const storyConfig = session?.storyConfig || {};
        const currentState = storyState ?? session?.narrativeState?.story ?? initStoryState(story, storyConfig);
        const projectedTier1 = this.runTier1Pacing(story, currentState, {
          storyConfig,
          userText: '',
          slashCommand: null,
          autoPlay: false
        });

        const projectedState = projectedTier1.storyState;
        const mergedOverrides = getEffectiveOverrides(story, storyConfig);
        const npcRoster = getNpcRoster(story, storyConfig);

        const activeArc = (Array.isArray(story?.arcs) ? story.arcs : []).find(
          a => String(a?.id) === String(projectedState.arcId) || String(a?.title) === String(projectedState.arcTitle)
        ) || story?.arcs?.[0] || null;
        const erasedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
          .filter(m => m && isMilestoneErased(m, mergedOverrides));

        const prompt = this.#buildDirectorPrompt({
          story,
          storyConfig,
          nextState: projectedState,
          mergedOverrides,
          allowedMilestones: projectedTier1.allowedMilestones || [],
          erasedMilestones,
          npcRoster,
          userText: '',
          recentHistory,
          slashCommand: null,
          autoPlay: false
        });

        const directorProvider = provider === 'ollama' ? 'ollama' : 'gemini';
        try {
          const rawBeat = await this.ai.generateStructured({
            provider: directorProvider,
            task: 'appraisal',
            prompt,
            schema: STORY_DIRECTOR_SCHEMA,
            temperature: 0.3,
            timeout: 6000,
            ...(signal ? { signal } : {})
          });
          if (!rawBeat || typeof rawBeat !== 'object') return null;
          dirSpan.setAttributes({
            'director.used_llm': true,
            'director.beat_type': rawBeat.beatType || 'none',
            'director.activated_cast_count': Array.isArray(rawBeat.activatedCastIds)
              ? rawBeat.activatedCastIds.length
              : 0
          });
          return {
            forTurnIndex: projectedState.turnIndex,
            arcId: projectedState.arcId || null,
            location: projectedState.location || '',
            sourceRevision: session?.revision,
            sourceMessageCount: Array.isArray(session?.messages) ? session.messages.length : undefined,
            sourceMessageId: Array.isArray(session?.messages) ? (session.messages.at(-1)?.id || null) : null,
            beat: rawBeat,
            createdAt: new Date().toISOString()
          };
        } catch {
          return null;
        }
      }
    );
  }

  /**
   * Evaluate Tier-1 pacing and dispatch Plot Director by effort tier (`off`, `low`, `medium`, `high`).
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
    storySummary = '',
    directorEffort = undefined,
    timeoutMs = undefined
  } = {}) {
    return await withSpan(
      'turn.plot_director',
      {
        kind: OpenInferenceSpanKind.CHAIN,
        attributes: {
          'story.id': story?.id,
          'story.origin_type': story?.originType || 'original',
          [SemanticConventions.SESSION_ID]: session?.id,
          'director.auto_play': Boolean(autoPlay),
          'director.slash_command': slashCommand?.command || undefined
        }
      },
      async (dirSpan) => {
    const storyConfig = session?.storyConfig || {};
    const effort = resolveDirectorEffort(directorEffort, session, { mode: 'story' });
    const tier1 = this.runTier1Pacing(story, storyState ?? session?.narrativeState?.story ?? null, {
      storyConfig,
      userText,
      slashCommand,
      autoPlay,
      storySummary
    });

    const nextState = tier1.storyState;
    dirSpan.setAttributes({
      'director.effort': effort,
      'director.needs_director': Boolean(tier1.needsDirector),
      'director.is_recap': Boolean(tier1.isRecap)
    });

    if (tier1.isRecap) {
      dirSpan.setAttributes({
        'director.beat_type': 'recap',
        'director.used_llm': false,
        'director.fallback_used': false,
        'director.activated_cast_count': 0
      });
      const directive = slashCommand?.args
        ? `Answer the user's recap question using only established story facts without advancing the plot: ${slashCommand.args}\n${tier1.deterministicRecap}`
        : tier1.deterministicRecap;
      return {
        storyState: nextState,
        deterministicRecap: tier1.deterministicRecap,
        directorEffort: effort,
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

    const mergedOverrides = getEffectiveOverrides(story, storyConfig);
    const npcRoster = getNpcRoster(story, storyConfig);
    const cachedPreplanBeat = this.#extractValidStoryPreplan(nextState, session, { slashCommand, userText });

    // `off` tier: 0ms, zero LLM director calls, deterministic slash commands & autoPlay only
    if (effort === 'off') {
      const detBeat = (slashCommand || autoPlay)
        ? this.#buildDeterministicFallbackBeat({
            story,
            nextState,
            npcRoster,
            storyConfig,
            slashCommand,
            autoPlay,
            allowedMilestones: tier1.allowedMilestones || [],
            mergedOverrides
          })
        : null;
      const validated = this.#postValidateAndApplyBeat({
        beat: detBeat,
        story,
        storyConfig,
        nextState,
        mergedOverrides,
        npcRoster,
        slashCommand
      });
      dirSpan.setAttributes({
        'director.beat_type': validated?.beatType || 'none',
        'director.used_llm': false,
        'director.fallback_used': false,
        'director.activated_cast_count': Array.isArray(validated?.activatedCastIds) ? validated.activatedCastIds.length : 0
      });
      return { storyState: nextState, directorBeat: validated, directorEffort: 'off' };
    }

    // `low` tier: 0ms synchronous (cached pre-plan or deterministic fallback; lookahead runs post-turn)
    if (effort === 'low') {
      let rawBeat = null;
      if (slashCommand) {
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
      } else if (cachedPreplanBeat) {
        rawBeat = cachedPreplanBeat;
      } else if (autoPlay) {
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

      const validated = this.#postValidateAndApplyBeat({
        beat: rawBeat,
        story,
        storyConfig,
        nextState,
        mergedOverrides,
        npcRoster,
        slashCommand
      });
      dirSpan.setAttributes({
        'director.beat_type': validated?.beatType || 'none',
        'director.used_llm': false,
        'director.fallback_used': false,
        'director.activated_cast_count': Array.isArray(validated?.activatedCastIds) ? validated.activatedCastIds.length : 0
      });
      return {
        storyState: nextState,
        directorBeat: validated,
        directorEffort: 'low',
        usedPreplan: Boolean(cachedPreplanBeat && !slashCommand && validated)
      };
    }

    // `medium` tier respects Tier-1 pacing gate; `high` tier runs agenda-aware director every turn
    if (effort === 'medium' && !tier1.needsDirector) {
      dirSpan.setAttributes({
        'director.beat_type': 'none',
        'director.used_llm': false,
        'director.fallback_used': false,
        'director.activated_cast_count': 0
      });
      return { storyState: nextState, directorBeat: null, directorEffort: 'medium' };
    }

    const activeArc = (Array.isArray(story?.arcs) ? story.arcs : []).find(
      a => String(a?.id) === String(nextState.arcId) || String(a?.title) === String(nextState.arcTitle)
    ) || story?.arcs?.[0] || null;
    const erasedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
      .filter(m => m && isMilestoneErased(m, mergedOverrides));

    const directorRoute = resolveStageRoute('director_json', { sessionProvider: provider });
    const effectiveTimeout = timeoutMs !== undefined
      ? Number(timeoutMs)
      : (directorRoute.provider === 'cloud_oss' ? directorRoute.timeout : DIRECTOR_TIMEOUT_MS[effort]);
    const usedLlm = typeof this.ai?.generateStructured === 'function';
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
      autoPlay,
      storySummary,
      offscreenEligible: Boolean(tier1.offscreenEligible),
      offscreenCandidates: tier1.offscreenCandidates || [],
      effort
    });

    const rawBeatCall = await this.#runBoundedStructuredCall({
      provider: directorRoute.provider,
      task: 'director',
      profile: 'director_json',
      model: directorRoute.model,
      prompt,
      schema: effort === 'high' ? STORY_DIRECTOR_HIGH_SCHEMA : STORY_DIRECTOR_SCHEMA,
      temperature: effort === 'high' ? 0.35 : 0.3,
      maxOutputTokens: 600,
      reasoningLevel: storyConfig?.directorReasoningLevel || 'low',
      timeoutMs: effectiveTimeout
    });

    let rawBeat = rawBeatCall;
    let fellBack = false;
    if (!rawBeat) {
      fellBack = true;
      rawBeat = (!slashCommand && cachedPreplanBeat)
        ? cachedPreplanBeat
        : this.#buildDeterministicFallbackBeat({
            story,
            nextState,
            npcRoster,
            storyConfig,
            slashCommand,
            autoPlay,
            allowedMilestones: tier1.allowedMilestones || [],
            mergedOverrides,
            offscreenEligible: Boolean(tier1.offscreenEligible),
            offscreenCandidates: tier1.offscreenCandidates || []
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

    dirSpan.setAttributes({
      'director.provider': directorRoute.provider,
      'director.used_llm': usedLlm,
      'director.fallback_used': fellBack,
      'director.beat_type': validatedBeat?.beatType || 'none',
      'director.activated_cast_count': Array.isArray(validatedBeat?.activatedCastIds) ? validatedBeat.activatedCastIds.length : 0
    });

    return {
      storyState: nextState,
      directorBeat: validatedBeat,
      directorEffort: effort,
      fellBack
    };
      }
    );
  }

  /**
   * Asynchronous post-turn lookahead job for `low` tier Story Mode.
   */
  async planNextStoryBeat({
    story = {},
    session = {},
    storyState = null,
    recentHistory = [],
    storySummary = '',
    provider = 'gemini',
    timeoutMs = 2200
  } = {}) {
    const storyConfig = session?.storyConfig || {};
    const state = cloneState(storyState ?? session?.narrativeState?.story ?? initStoryState(story, storyConfig));
    const mergedOverrides = getEffectiveOverrides(story, storyConfig);
    const npcRoster = getNpcRoster(story, storyConfig);

    const activeArc = (Array.isArray(story?.arcs) ? story.arcs : []).find(
      a => String(a?.id) === String(state.arcId) || String(a?.title) === String(state.arcTitle)
    ) || story?.arcs?.[0] || null;
    const triggeredSet = new Set((state.triggeredMilestones || []).map(normalizeText));
    const allowedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
      .filter(m => m && !triggeredSet.has(normalizeText(m)) && !isMilestoneErased(m, mergedOverrides));
    const erasedMilestones = (Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [])
      .filter(m => m && isMilestoneErased(m, mergedOverrides));

    const prompt = this.#buildDirectorPrompt({
      story,
      storyConfig,
      nextState: state,
      mergedOverrides,
      allowedMilestones,
      erasedMilestones,
      npcRoster,
      userText: '',
      recentHistory,
      slashCommand: null,
      autoPlay: false,
      storySummary,
      effort: 'low',
      lookahead: true
    });

    const directorProvider = provider === 'ollama' ? 'ollama' : 'gemini';
    const rawBeat = await this.#runBoundedStructuredCall({
      provider: directorProvider,
      task: 'appraisal',
      prompt,
      schema: STORY_DIRECTOR_SCHEMA,
      temperature: 0.3,
      timeoutMs
    });

    if (!rawBeat || typeof rawBeat !== 'object' || rawBeat.beatType === 'none') {
      return null;
    }

    return {
      mode: 'story',
      forTurnIndex: Number(state.turnIndex ?? 0) + 1,
      baseMessageCount: Array.isArray(session?.messages) ? session.messages.length : 0,
      location: state.location || '',
      createdAt: new Date().toISOString(),
      beat: rawBeat
    };
  }

  #buildDirectDirectorPrompt({
    character = {},
    session = {},
    userText = '',
    recentHistory = [],
    storySummary = '',
    relationship = null,
    effort = 'medium',
    lookahead = false
  }) {
    const rel = relationship || {
      affinity: session?.affinity ?? 0,
      trust: session?.trust ?? 0,
      strain: session?.strain ?? 0,
      stage: session?.relationshipStage || 'Stranger / Neutral',
      mood: session?.relationshipMood || 'Calm'
    };
    const scene = session?.narrativeState?.scene || null;
    const directorState = session?.narrativeState?.director || {};
    const lines = [
      `Character: ${character.name || 'Character'}`,
      character.tagline ? `Tagline: ${String(character.tagline).slice(0, 160)}` : '',
      character.personality ? `Personality: ${String(character.personality).slice(0, 260)}` : '',
      character.backstory ? `Motivation/Backstory: ${String(character.backstory).slice(0, 260)}` : '',
      `Relationship State: Stage="${rel.stage || rel.relationshipStage || 'Stranger / Neutral'}", Affinity=${rel.affinity ?? 0}, Trust=${rel.trust ?? 0}, Strain=${rel.strain ?? 0}, Mood="${rel.mood || rel.relationshipMood || 'Calm'}"`,
      scene ? `Current Scene: ${JSON.stringify(scene).slice(0, 220)}` : '',
      directorState.activeAgenda ? `Previous Character Agenda: ${String(directorState.activeAgenda).slice(0, 180)}` : '',
      storySummary && String(storySummary).trim() ? `Rolling Story Summary:\n${String(storySummary).trim().slice(0, 1000)}` : ''
    ].filter(Boolean);

    if (lookahead) {
      lines.push('Trigger: Background lookahead pre-plan for the next turn (suggest one subtle, grounded proactive beat or character agenda).');
    } else {
      lines.push(`Latest User Input: ${String(userText || '').slice(0, 400)}`);
    }

    if (Array.isArray(recentHistory) && recentHistory.length > 0) {
      const tail = recentHistory.slice(-6).map(m => `${m.role}: ${String(m.content || '').slice(0, 400)}`).join('\n');
      lines.push(`Recent Context:\n${tail}`);
    }

    const depthNote = effort === 'high'
      ? 'Craft a nuanced beat and concrete characterAgenda reflecting emotional subtext, unresolved tension, or personal goals.'
      : 'Keep the beat concise and grounded in the immediate moment.';

    lines.push(
      `Output strict JSON matching schema. ${depthNote} NEVER write dialogue, actions, or decisions for the user's character.`
    );
    return lines.join('\n\n');
  }

  #normalizeDirectBeat(rawBeat) {
    if (!rawBeat || typeof rawBeat !== 'object') return null;
    const beatType = String(rawBeat.beatType || 'none').trim();
    const directorDirective = String(rawBeat.directorDirective || '').trim().slice(0, 260);
    const characterAgenda = String(rawBeat.characterAgenda || '').trim().slice(0, 180);
    if (beatType === 'none' || (!directorDirective && !characterAgenda)) return null;
    return {
      beatType,
      label: String(rawBeat.label || beatType).slice(0, 100),
      directorDirective,
      ...(characterAgenda ? { characterAgenda } : {}),
      tensionDelta: clampInt(rawBeat.tensionDelta ?? 0, -10, 15, 0)
    };
  }

  #extractValidDirectPreplan(session, { userText = '', messageCount = null } = {}) {
    const candidate = session?.narrativeState?.directorPreplan || null;
    if (!candidate || typeof candidate !== 'object' || !candidate.beat) return null;
    if (candidate.mode && candidate.mode !== 'character') return null;
    if (hasSuddenSceneShift(userText)) return null;
    if (
      Number.isInteger(candidate.baseMessageCount) &&
      Number.isInteger(messageCount) &&
      candidate.baseMessageCount !== messageCount
    ) {
      return null;
    }
    return candidate.beat;
  }

  /**
   * Lightweight effort-tiered Plot Director for Direct Character Chat.
   */
  async evaluateDirectBeat({
    character = {},
    session = {},
    userText = '',
    recentHistory = [],
    storySummary = '',
    relationship = null,
    provider = 'gemini',
    directorEffort = undefined,
    isContinue = false,
    timeoutMs = undefined
  } = {}) {
    const effort = resolveDirectorEffort(directorEffort, session, { mode: 'character' });
    const prevDirector = session?.narrativeState?.director || {};
    const nextDirectorState = {
      turnIndex: Number(prevDirector.turnIndex ?? 0) + 1,
      turnsSinceLastBeat: Number(prevDirector.turnsSinceLastBeat ?? 0) + 1,
      lastBeat: prevDirector.lastBeat || null,
      activeAgenda: prevDirector.activeAgenda || ''
    };

    const messageCount = Array.isArray(session?.messages) ? session.messages.length : recentHistory.length;
    const cachedBeat = this.#extractValidDirectPreplan(session, { userText, messageCount });

    const buildDeterministicDirectFallback = () => {
      if (isContinue) {
        return {
          beatType: 'scene_beat',
          label: 'Scene Momentum',
          directorDirective: `Advance the moment naturally through ${character.name || 'the character'}'s own initiative without speaking or acting for the user.`,
          characterAgenda: nextDirectorState.activeAgenda || `Follow through on ${character.name || 'the character'}'s immediate goal.`,
          tensionDelta: 0
        };
      }
      return null;
    };

    if (effort === 'off') {
      return { directorBeat: null, directorState: nextDirectorState, directorEffort: 'off' };
    }

    if (effort === 'low') {
      const rawBeat = cachedBeat || buildDeterministicDirectFallback();
      const validated = this.#normalizeDirectBeat(rawBeat);
      if (validated) {
        nextDirectorState.turnsSinceLastBeat = 0;
        nextDirectorState.lastBeat = { beatType: validated.beatType, label: validated.label };
        if (validated.characterAgenda) nextDirectorState.activeAgenda = validated.characterAgenda;
      }
      return {
        directorBeat: validated,
        directorState: nextDirectorState,
        directorEffort: 'low',
        usedPreplan: Boolean(cachedBeat && validated)
      };
    }

    const directorProvider = provider === 'ollama' ? 'ollama' : 'gemini';
    const effectiveTimeout = timeoutMs !== undefined ? Number(timeoutMs) : DIRECTOR_TIMEOUT_MS[effort];
    const prompt = this.#buildDirectDirectorPrompt({
      character,
      session,
      userText,
      recentHistory,
      storySummary,
      relationship,
      effort
    });

    let rawBeat = await this.#runBoundedStructuredCall({
      provider: directorProvider,
      task: 'appraisal',
      prompt,
      schema: DIRECT_DIRECTOR_SCHEMA,
      temperature: effort === 'high' ? 0.35 : 0.3,
      timeoutMs: effectiveTimeout
    });

    let fellBack = false;
    if (!rawBeat) {
      fellBack = true;
      rawBeat = cachedBeat || buildDeterministicDirectFallback();
    }

    const validated = this.#normalizeDirectBeat(rawBeat);
    if (validated) {
      nextDirectorState.turnsSinceLastBeat = 0;
      nextDirectorState.lastBeat = { beatType: validated.beatType, label: validated.label };
      if (validated.characterAgenda) nextDirectorState.activeAgenda = validated.characterAgenda;
    }

    return {
      directorBeat: validated,
      directorState: nextDirectorState,
      directorEffort: effort,
      fellBack
    };
  }

  /**
   * Asynchronous post-turn lookahead job for `low` tier Direct Character Chat.
   */
  async planNextDirectBeat({
    character = {},
    session = {},
    recentHistory = [],
    storySummary = '',
    relationship = null,
    provider = 'gemini',
    timeoutMs = 2200
  } = {}) {
    const prompt = this.#buildDirectDirectorPrompt({
      character,
      session,
      userText: '',
      recentHistory,
      storySummary,
      relationship,
      effort: 'low',
      lookahead: true
    });

    const directorProvider = provider === 'ollama' ? 'ollama' : 'gemini';
    const rawBeat = await this.#runBoundedStructuredCall({
      provider: directorProvider,
      task: 'appraisal',
      prompt,
      schema: DIRECT_DIRECTOR_SCHEMA,
      temperature: 0.3,
      timeoutMs
    });

    const validated = this.#normalizeDirectBeat(rawBeat);
    if (!validated) return null;

    return {
      mode: 'character',
      baseMessageCount: Array.isArray(session?.messages) ? session.messages.length : recentHistory.length,
      createdAt: new Date().toISOString(),
      beat: validated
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

    const { cleanText, storyState: rawParsedState, thought } = extractAndStripStateTag(rawReply);
    const parsedState = isPlainObject(rawParsedState) ? rawParsedState : null;
    const prevNotesById = new Map();
    const appliedNpcDeltas = new Map();
    const worldLedger = ensureWorldLedger(nextState, story, storyConfig);
    const prevPresentSet = new Set((nextState.presentCastIds || []).map(String));
    let appliedOffscreenDeltas = [];

    if (Array.isArray(directorBeat?.worldUpdates) && directorBeat.worldUpdates.length > 0) {
      appliedOffscreenDeltas.push(...applyWorldLedgerUpdates(worldLedger, directorBeat.worldUpdates, {
        npcRoster,
        story,
        storyConfig,
        turnIndex: nextState.turnIndex
      }));
    }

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
          if (!isSafeLedgerKey(cid)) continue;
          const existing = (Object.hasOwn(nextState.npcRelations, cid) && isPlainObject(nextState.npcRelations[cid]))
            ? nextState.npcRelations[cid]
            : {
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

      if (parsedState.offscreenDeltas && typeof parsedState.offscreenDeltas === 'object') {
        const narratorUpdates = applyWorldLedgerUpdates(worldLedger, parsedState.offscreenDeltas, {
          npcRoster,
          story,
          storyConfig,
          turnIndex: nextState.turnIndex
        });
        appliedOffscreenDeltas = [...appliedOffscreenDeltas, ...narratorUpdates];
      }
    }

    // Keep present cast ledger locations/statuses in sync with current scene
    const nextPresentSet = new Set((nextState.presentCastIds || []).map(String));
    for (const cid of nextPresentSet) {
      if (isSafeLedgerKey(cid) && Object.hasOwn(worldLedger.npcs, cid) && isPlainObject(worldLedger.npcs[cid])) {
        worldLedger.npcs[cid].location = nextState.location || worldLedger.npcs[cid].location;
        worldLedger.npcs[cid].status = 'In current scene';
        worldLedger.npcs[cid].lastUpdatedTurn = nextState.turnIndex;
      }
    }
    for (const cid of prevPresentSet) {
      if (!nextPresentSet.has(cid) && isSafeLedgerKey(cid) && Object.hasOwn(worldLedger.npcs, cid) && isPlainObject(worldLedger.npcs[cid]) && worldLedger.npcs[cid].status === 'In current scene') {
        worldLedger.npcs[cid].status = 'Left current scene';
        worldLedger.npcs[cid].lastUpdatedTurn = nextState.turnIndex;
      }
    }

    // Ensure /meanwhile off-screen updates persist even if narrator omitted offscreenDeltas
    if (slashCommand?.command === 'meanwhile' && appliedOffscreenDeltas.length === 0) {
      const targetNpc = slashCommand.args ? findSummonTarget(slashCommand.args, npcRoster, nextState) : findSummonTarget('', npcRoster, nextState);
      if (targetNpc) {
        appliedOffscreenDeltas.push(...applyWorldLedgerUpdates(worldLedger, [{
          entityType: 'npc',
          target: String(targetNpc.id),
          status: slashCommand.args ? `Off-screen focus: ${slashCommand.args.slice(0, 80)}` : 'Active off-screen'
        }], { npcRoster, story, storyConfig, turnIndex: nextState.turnIndex }));
      } else if (slashCommand.args) {
        appliedOffscreenDeltas.push(...applyWorldLedgerUpdates(worldLedger, [{
          entityType: 'faction',
          target: slashCommand.args.slice(0, 80),
          status: 'Active off-screen'
        }], { npcRoster, story, storyConfig, turnIndex: nextState.turnIndex }));
      }
    }

    // Record triggered lorebook cooldowns (skip cooldownTurns === 0)
    if (Array.isArray(triggeredLoreIds) && triggeredLoreIds.length > 0) {
      if (!nextState.loreCooldowns || typeof nextState.loreCooldowns !== 'object') {
        nextState.loreCooldowns = {};
      }
      for (const loreId of triggeredLoreIds) {
        const id = String(loreId || '');
        if (!isSafeLedgerKey(id)) continue;
        const entry = loreById.get(id);
        const cd = entry && entry.cooldownTurns !== undefined ? Number(entry.cooldownTurns) : 2;
        if (cd > 0) {
          nextState.loreCooldowns[id] = cd;
        }
      }
    }

    const speakers = extractValidatedSpeakers(cleanText, npcRoster);
    const suggestedActions = sanitizeSuggestedActions(parsedState?.suggestedActions);
    if (suggestedActions.length > 0) {
      nextState.lastSuggestedActions = suggestedActions;
    }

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

    if (appliedOffscreenDeltas.length > 0) {
      const seenOffscreenKeys = new Set();
      for (const upd of appliedOffscreenDeltas) {
        const dedupeKey = `${upd.entityType}:${upd.id || upd.key}`;
        if (seenOffscreenKeys.has(dedupeKey)) continue;
        seenOffscreenKeys.add(dedupeKey);
        candidateMemories.push({
          storyId: story.id,
          sessionId: session?.id || null,
          kind: upd.entityType === 'npc' ? 'npc_update' : 'fact',
          content: `[Off-screen] ${upd.name} @ ${upd.location}: ${upd.status}${upd.agenda ? ` — ${upd.agenda}` : ''}`.slice(0, 240)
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
        await Promise.allSettled(
          memoriesToRecord.map(mem => Promise.resolve().then(() => saveFn(mem)))
        );
      }
    }

    const messageMetadata = {
      ...(thought ? { internalThought: thought } : {}),
      speakers,
      ...(suggestedActions.length > 0 ? { suggestedActions } : {}),
      directorBeat: directorBeat && directorBeat.beatType !== 'none'
        ? {
            beatType: directorBeat.beatType,
            label: directorBeat.label || directorBeat.beatType,
            eventHook: directorBeat.eventHook || null,
            ...(directorBeat.directorDirective
              ? { directorDirective: String(directorBeat.directorDirective).trim().slice(0, 220) }
              : {}),
            ...(Array.isArray(directorBeat.characterAgendas) && directorBeat.characterAgendas.length > 0
              ? { characterAgendas: directorBeat.characterAgendas.slice(0, 3) }
              : {})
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
