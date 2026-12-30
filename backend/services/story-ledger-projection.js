import { ALLOWED_MEMORY_KINDS, ALLOWED_OVERRIDE_TYPES } from '../models/Story.js';

export const STORY_LEDGER_BOUNDS = Object.freeze({
  overrides: 24, milestones: 24, npcs: 24, factions: 8, events: 8, knownFacts: 6,
  memories: 30, text: 320, key: 128, scan: 256, parentJsonBytes: 262144, sessionJsonBytes: 262144,
  stateMemoryText: 4096, forgottenKeys: 2048
});

const bounds = STORY_LEDGER_BOUNDS;
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const list = value => Array.isArray(value) ? value : [];
const index = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const score = value => Number.isInteger(value) && value >= -100 && value <= 100 && value !== 0 ? value : null;
const provenance = items => items.length ? 'inferred' : 'unavailable';

export function isLedgerId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= bounds.key &&
    value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value) && !forbiddenKeys.has(value);
}

export function ledgerStoryState(session) {
  return record(session.narrativeState?.story);
}

// Validate a bounded view before invoking the existing forgotten-memory filter and stable ID mapping.
export function readLedgerStateMemories(session, read) {
  const state = record(session.narrativeState);
  const all = list(state?.memories);
  if (!all.length) return { rows: [], truncated: false };
  const forgotten = state.forgottenMemoryKeys ?? [];
  if (!Array.isArray(forgotten) || forgotten.length > bounds.forgottenKeys ||
      forgotten.some(key => typeof key !== 'string' || key.length > bounds.key)) {
    return { rows: [], truncated: true };
  }
  let truncated = all.length > bounds.scan;
  const memories = all.slice(-bounds.scan).filter(item => {
    if (!record(item) || typeof item.kind !== 'string' || item.kind.length > bounds.key ||
        typeof item.content !== 'string') return false;
    if (item.content.length <= bounds.stateMemoryText) return true;
    truncated = true;
    return false;
  }).map(({ kind, content, createdAt }) => ({ kind, content, createdAt }));
  return { rows: read({ id: session.id, narrativeState: { memories, forgottenMemoryKeys: forgotten } }), truncated };
}

export function projectStoryLedger({
  session, state, parent = null, legacyStoryMode = false,
  storyMemories = [], stateMemories = { rows: [], truncated: false }
}) {
  const story = parent?.story ?? null;
  const runtime = story ? state : null;
  const config = story ? record(session.storyConfig) : null;
  const truncation = {
    overrides: Boolean(parent?.overridesOversize), milestones: Boolean(parent?.arcsOversize),
    npcs: false, factions: false, events: false, knownFacts: false, memories: stateMemories.truncated, text: false,
    sessionJson: Boolean(story && session.ledgerJsonTruncated)
  };

  function text(value) {
    if (typeof value !== 'string') return '';
    if (value.length > bounds.text) truncation.text = true;
    return value.slice(0, bounds.text).replace(/[\uD800-\uDBFF]$/u, '')
      .replace(/\p{Cc}/gu, char => char === '\n' || char === '\t' ? char : '').trim();
  }

  function take(values, section, project, { tail = false } = {}) {
    const source = list(values);
    if (source.length > bounds[section]) truncation[section] = true;
    const window = tail ? source.slice(-bounds[section]) : source.slice(0, bounds[section]);
    return window.map(project).filter(Boolean);
  }

  const overrides = [];
  for (const [source, values] of [['story', story?.canonOverrides], ['session', config?.sessionOverrides]]) {
    const remaining = bounds.overrides - overrides.length;
    if (list(values).length > remaining) truncation.overrides = true;
    for (const item of list(values).slice(0, remaining)) {
      if (!record(item) || !ALLOWED_OVERRIDE_TYPES.has(item.type)) continue;
      const target = text(item.target);
      const replacement = text(item.replacement);
      if (!target && !replacement) continue;
      overrides.push({
        id: isLedgerId(item.id) ? item.id : null, type: item.type, target, replacement,
        note: text(item.note), source, provenance: 'authored'
      });
    }
  }

  const milestones = take(runtime?.triggeredMilestones, 'milestones', value => {
    const content = text(value);
    return content && { arcId: null, content, provenance: 'inferred' };
  }, { tail: true });
  const arcs = list(story?.arcs);
  if (arcs.length > bounds.scan) truncation.milestones = true;
  for (const arc of arcs.slice(0, bounds.scan)) {
    if (!record(arc)) continue;
    const values = list(arc.canonMilestones);
    const remaining = bounds.milestones - milestones.length;
    if (values.length > remaining) truncation.milestones = true;
    for (const value of values.slice(0, remaining)) {
      const content = text(value);
      if (content) milestones.push({ arcId: isLedgerId(arc.id) ? arc.id : null, content, provenance: 'authored' });
    }
  }

  const selectedNpcs = new Set();
  function entries(source, section, project) {
    const items = [];
    const values = record(source);
    if (!values) return items;
    let scanned = 0;
    for (const id in values) {
      if (!Object.hasOwn(values, id)) continue;
      if (++scanned > bounds.scan) {
        truncation[section] = true;
        break;
      }
      if (!isLedgerId(id) || !record(values[id])) continue;
      if (section === 'npcs') {
        if (!selectedNpcs.has(id) && selectedNpcs.size >= bounds.npcs) {
          truncation.npcs = true;
          continue;
        }
        selectedNpcs.add(id);
      } else if (items.length >= bounds[section]) {
        truncation[section] = true;
        break;
      }
      items.push(project(id, values[id]));
    }
    return items;
  }

  const relations = entries(runtime?.npcRelations, 'npcs', (id, entry) => {
    // Zero has ambiguous provenance: it may be the seed or a later return to neutral.
    const trust = score(entry.trust);
    const affinity = score(entry.affinity);
    return {
      id, name: text(entry.name), trust, affinity, disposition: text(entry.disposition), note: text(entry.note),
      provenance: trust !== null || affinity !== null ? 'inferred' : 'unavailable'
    };
  });
  const worldEntry = (id, entry) => ({
    id, name: text(entry.name), location: text(entry.location), status: text(entry.status), agenda: text(entry.agenda),
    knownFacts: take(entry.knownFacts, 'knownFacts', text, { tail: true }), lastUpdatedTurn: index(entry.lastUpdatedTurn)
  });
  const worldNpcs = entries(runtime?.worldLedger?.npcs, 'npcs', worldEntry);
  const factions = entries(runtime?.worldLedger?.factions, 'factions', worldEntry);
  const events = take(runtime?.activeEvents, 'events', item => {
    const entry = record(item);
    const title = text(entry ? entry.title : item);
    return title && { title, description: text(entry?.description), ttlTurns: index(entry?.ttlTurns) };
  }, { tail: true });

  function memory(item, source) {
    const id = source === 'session_state' ? item.id.slice(-64) : item.id;
    if (!isLedgerId(id) || !isLedgerId(item.kind)) return null;
    if (source === 'story_memory' && !ALLOWED_MEMORY_KINDS.has(item.kind)) return null;
    const content = text(item.content);
    return content && { id, source, kind: item.kind, content, createdAt: text(item.createdAt) || null, provenance: 'inferred' };
  }

  const candidates = [
    ...storyMemories.map(item => memory(item, 'story_memory')),
    ...stateMemories.rows.slice().reverse().map(item => memory(item, 'session_state'))
  ].filter(Boolean);
  candidates.sort((a, b) => {
    const left = a.createdAt ?? '';
    const right = b.createdAt ?? '';
    return left === right ? 0 : left < right ? 1 : -1;
  });
  if (candidates.length > bounds.memories || storyMemories.length > bounds.memories) truncation.memories = true;
  const memories = candidates.slice(0, bounds.memories);
  const userNote = text(config?.userNote);

  return {
    meta: {
      sessionId: session.id, storyId: story?.id ?? null, revision: index(session.revision),
      turnIndex: index(runtime?.turnIndex), storyAvailable: Boolean(story),
      legacy: legacyStoryMode || !session.storyId || index(state?.turnIndex) === null,
      bounds, truncation
    },
    canon: {
      baseline: story ? {
        title: text(story.title), worldPremise: text(story.worldPremise), worldRules: text(story.worldRules),
        provenance: 'authored'
      } : null,
      userNote: userNote ? { content: userNote, provenance: 'authored' } : null,
      overrides, milestones
    },
    relationships: { npcs: relations, sessionAppraisal: { provenance: 'unavailable' } },
    worldLedger: { provenance: provenance(worldNpcs.length ? worldNpcs : factions), npcs: worldNpcs, factions },
    events: { provenance: provenance(events), items: events },
    memories: { provenance: provenance(memories), items: memories }
  };
}
