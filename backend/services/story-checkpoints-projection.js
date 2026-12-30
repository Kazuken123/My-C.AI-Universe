import { isLedgerId } from './story-ledger-projection.js';

export const STORY_CHECKPOINT_BOUNDS = Object.freeze({
  checkpoints: 24,
  siblings: 12,
  text: 160,
  stateJsonBytes: 262144
});

const bounds = STORY_CHECKPOINT_BOUNDS;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const index = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const id = value => isLedgerId(value) ? value : null;
const score = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
const kinds = new Set(['initial', 'turn', 'autoplay']);

function timestamp(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const date = new Date(value);
  const canonical = value.length === 20 ? value.replace('Z', '.000Z') : value;
  return Number.isFinite(date.valueOf()) && date.toISOString() === canonical ? value : null;
}

function readRecordedState(row) {
  if (row.state_oversize) return { stateStatus: 'oversized', story: null };
  if (row.state_type === 'null' || row.after_state === '') return { stateStatus: 'unavailable', story: null };
  if (typeof row.after_state !== 'string') return { stateStatus: 'malformed', story: null };
  try {
    const snapshot = JSON.parse(row.after_state);
    if (!record(snapshot)) return { stateStatus: 'malformed', story: null };
    const narrative = snapshot.narrativeState;
    if (narrative != null && !record(narrative)) return { stateStatus: 'malformed', story: null };
    const story = narrative?.story;
    if (story == null) return { stateStatus: 'unavailable', story: null };
    if (record(story) && index(story.turnIndex) !== null) return { stateStatus: 'recorded', story };
  } catch {
    // Unparseable historical storage is still a recorded event row.
  }
  return { stateStatus: 'malformed', story: null };
}

export function projectStoryCheckpoints({
  session, legacyStoryMode = false, storyAvailable = false, events = [], cursor = null, siblings = []
}) {
  const truncation = {
    checkpoints: storyAvailable && events.length > bounds.checkpoints,
    siblings: storyAvailable && siblings.length > bounds.siblings,
    text: false,
    stateJson: false
  };

  function text(value) {
    if (typeof value !== 'string') return null;
    if (value.length > bounds.text) truncation.text = true;
    return value.slice(0, bounds.text).replace(/[\uD800-\uDBFF]$/u, '')
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() || null;
  }

  const checkpoints = storyAvailable ? events.slice(0, bounds.checkpoints).map(row => {
    const { stateStatus, story } = readRecordedState(row);
    if (stateStatus === 'oversized') truncation.stateJson = true;
    const position = index(row.position);
    return {
      id: id(row.id),
      position,
      kind: kinds.has(row.kind) ? row.kind : null,
      messageId: position === null ? null : id(row.message_id),
      createdAt: timestamp(row.created_at),
      stateStatus,
      state: story ? {
        turnIndex: story.turnIndex,
        location: text(story.location),
        arcId: id(story.arcId),
        arcTitle: text(story.arcTitle),
        beatType: text(story.lastBeat?.beatType),
        beatLabel: text(story.lastBeat?.label),
        canonDivergence: score(story.canonDivergence),
        tensionLevel: score(story.tensionLevel),
        activeEventCount: Array.isArray(story.activeEvents) && story.activeEvents.every(event => {
          const title = typeof event === 'string' ? event : event?.title;
          return typeof title === 'string' && title.trim().length > 0;
        }) ? story.activeEvents.length : null
      } : null
    };
  }) : [];

  const revision = index(session.revision);
  const cursorRevision = index(cursor?.revision);
  const summarizedCount = index(cursor?.summarized_count);
  return {
    meta: {
      sessionId: session.id,
      storyId: storyAvailable ? session.story_id : null,
      revision,
      storyAvailable,
      legacy: legacyStoryMode || !isLedgerId(session.story_id) || index(session.current_turn_index) === null,
      bounds,
      truncation
    },
    checkpoints,
    chronicleCursor: storyAvailable && cursor ? {
      kind: 'internal_summarization',
      summarizedCount,
      lastMessageId: summarizedCount > 0 && cursorRevision !== null && revision !== null && cursorRevision <= revision
        ? id(cursor.last_message_id) : null,
      revision: cursorRevision,
      updatedAt: timestamp(cursor.updated_at)
    } : null,
    siblings: storyAvailable ? siblings.slice(0, bounds.siblings).filter(row => isLedgerId(row.id)).map(row => ({
      sessionId: row.id,
      title: text(row.title),
      revision: index(row.revision),
      turnIndex: null,
      messageCount: null,
      updatedAt: timestamp(row.updated_at),
      isCurrent: row.id === session.id
    })) : []
  };
}
