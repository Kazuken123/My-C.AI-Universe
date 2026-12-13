/**
 * Core LLM state-tag and stream-sanitization parser.
 * Dependency-free ESM module for stripping/extracting <thought>/<subtext> blocks
 * and balanced-brace [[REL_STATE:...]] / [[STORY_STATE:...]] tags.
 */

const STATE_TAG_HEADER_RE = /\[\[\s*(REL_STATE|STORY_STATE)\s*:/gi;

/**
 * End-to-end stream sanitizer that combines:
 * 1. Head buffer: catches and suppresses top-of-message <thought>...</thought> blocks from flashing on UI
 * 2. Tail buffer: catches and suppresses end-of-message [[REL_STATE:...]] / [[STORY_STATE:...]] tags
 *
 * @param {Function} emit - Callback to stream clean prose to client
 * @param {Function} [onThought] - Optional callback receiving extracted thought string
 */
export function createStreamSanitizer(emit, onThought = null) {
  const tailFilter = createStreamTailFilter(emit);
  let thoughtBuffer = '';
  let insideThought = false;
  let thoughtFinished = false;

  return {
    push(incomingChunk) {
      if (!incomingChunk) return;

      if (thoughtFinished) {
        tailFilter.push(incomingChunk);
        return;
      }

      thoughtBuffer += incomingChunk;
      const lower = thoughtBuffer.toLowerCase();
      const trimmed = lower.trimStart();

      if (!insideThought) {
        if (trimmed.startsWith('<thought>') || trimmed.startsWith('<subtext>')) {
          insideThought = true;
        } else if (trimmed.startsWith('<') && ('<thought>'.startsWith(trimmed) || '<subtext>'.startsWith(trimmed))) {
          // Incomplete opening tag, continue buffering
          return;
        } else {
          // No opening thought tag found, release buffer to tailFilter
          thoughtFinished = true;
          tailFilter.push(thoughtBuffer);
          thoughtBuffer = '';
          return;
        }
      }

      // Check for closing </thought> or </subtext>
      const match = thoughtBuffer.match(/<\/(?:thought|subtext)>/i);
      if (match) {
        const closeIndex = match.index + match[0].length;
        const thoughtText = thoughtBuffer.slice(0, closeIndex);
        if (typeof onThought === 'function') {
          onThought(thoughtText);
        }
        const remaining = thoughtBuffer.slice(closeIndex).trimStart();
        thoughtFinished = true;
        thoughtBuffer = '';
        if (remaining) {
          tailFilter.push(remaining);
        }
      }
    },
    flush() {
      if (!thoughtFinished && thoughtBuffer) {
        const clean = thoughtBuffer.replace(/<(?:thought|subtext)>[\s\S]*?(?:<\/(?:thought|subtext)>|$)/gi, '').trimStart();
        if (clean) {
          tailFilter.push(clean);
        }
        thoughtBuffer = '';
      }
      tailFilter.flush();
    }
  };
}

/**
 * Find the matching closing '}' index for a JSON object starting at openBraceIdx,
 * respecting string literals and escape sequences (so nested objects and ']]' inside
 * strings never truncate or prematurely terminate tag parsing).
 * @param {string} text
 * @param {number} openBraceIdx
 * @returns {number} Closing '}' index or -1 if incomplete
 */
export function findBalancedJsonEnd(text, openBraceIdx) {
  if (typeof text !== 'string' || text[openBraceIdx] !== '{') return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }

  return -1;
}

/**
 * Locate the first [[REL_STATE:...]] or [[STORY_STATE:...]] tag at or after startFrom.
 * Returns null if no tag header exists, or { status: 'complete' | 'incomplete', start, end?, tagType, jsonText? }.
 */
export function findCompleteStateTag(text, startFrom = 0) {
  if (typeof text !== 'string' || !text) return null;
  STATE_TAG_HEADER_RE.lastIndex = startFrom;
  const match = STATE_TAG_HEADER_RE.exec(text);
  if (!match) return null;

  const tagType = match[1].toUpperCase();
  const start = match.index;
  let pos = match.index + match[0].length;
  while (pos < text.length && /\s/.test(text[pos])) pos++;

  if (pos >= text.length) {
    return { status: 'incomplete', start, tagType };
  }

  if (text[pos] === '{') {
    const endBrace = findBalancedJsonEnd(text, pos);
    if (endBrace === -1) {
      return { status: 'incomplete', start, tagType };
    }
    const jsonText = text.slice(pos, endBrace + 1);
    let after = endBrace + 1;
    while (after < text.length && /\s/.test(text[after])) after++;

    if (text.slice(after, after + 2) === ']]') {
      return { status: 'complete', start, end: after + 2, tagType, jsonText };
    }
    if (after >= text.length || (after === text.length - 1 && text[after] === ']')) {
      return { status: 'incomplete', start, tagType };
    }
    const closeIdx = text.indexOf(']]', after);
    if (closeIdx !== -1) {
      return { status: 'complete', start, end: closeIdx + 2, tagType, jsonText };
    }
    return { status: 'incomplete', start, tagType };
  }

  const closeIdx = text.indexOf(']]', pos);
  if (closeIdx !== -1) {
    return { status: 'complete', start, end: closeIdx + 2, tagType, jsonText: null };
  }
  return { status: 'incomplete', start, tagType };
}

/**
 * Return the start index of a trailing partial [[REL_STATE: or [[STORY_STATE: prefix
 * (including preceding newlines/spaces or single '[') that must be held back during streaming,
 * or -1 if pendingTail is safe to emit.
 */
export function findTrailingTagPrefixIndex(pendingTail) {
  if (typeof pendingTail !== 'string' || !pendingTail) return -1;

  const doubleBracket = pendingTail.match(/(\s*\[\[\s*([A-Za-z_]*)\s*)$/);
  if (doubleBracket) {
    const partial = (doubleBracket[2] || '').toLowerCase();
    if ('rel_state'.startsWith(partial) || 'story_state'.startsWith(partial)) {
      return doubleBracket.index;
    }
    return -1;
  }

  const singleBracket = pendingTail.match(/(\s*\[)$/);
  if (singleBracket) {
    return singleBracket.index;
  }

  const trailingNewline = pendingTail.match(/(\n\s*)$/);
  if (trailingNewline) {
    return trailingNewline.index;
  }

  return -1;
}

/**
 * Strip <thought>/<subtext> blocks and all [[REL_STATE:...]] / [[STORY_STATE:...]] tags
 * (including nested JSON and unclosed trailing partial tags) using balanced-brace scanning.
 */
export function stripStateTags(rawText = '') {
  const withoutThought = String(rawText || '').replace(/<(?:thought|subtext)>[\s\S]*?<\/(?:thought|subtext)>/gi, '');
  let result = '';
  let cursor = 0;

  while (cursor < withoutThought.length) {
    const tag = findCompleteStateTag(withoutThought, cursor);
    if (!tag) {
      result += withoutThought.slice(cursor);
      break;
    }
    if (tag.start > cursor) {
      result += withoutThought.slice(cursor, tag.start);
    }
    if (tag.status === 'complete') {
      cursor = tag.end;
    } else {
      break;
    }
  }

  return result.trim();
}

/**
 * Stream tail holdback buffer to eliminate [[REL_STATE: ...]] / [[STORY_STATE: ...]] tag flicker during SSE streaming.
 * Holds back potential tag prefixes at chunk boundaries and suppresses the entire tag when detected.
 * @param {Function} emit - Callback receiving safe text chunks to forward to SSE client
 */
export function createStreamTailFilter(emit) {
  let pendingTail = '';
  let insideStateTag = false;

  return {
    push(incomingChunk) {
      if (!incomingChunk) return;
      pendingTail += incomingChunk;

      while (pendingTail.length > 0) {
        const tag = findCompleteStateTag(pendingTail);
        if (!tag) break;

        if (tag.start > 0) {
          const preText = pendingTail.slice(0, tag.start);
          const trimmedPre = preText.replace(/\s+$/, '');
          if (trimmedPre) {
            emit(trimmedPre);
          }
          pendingTail = pendingTail.slice(tag.start);
          continue;
        }

        if (tag.status === 'complete') {
          pendingTail = pendingTail.slice(tag.end);
          insideStateTag = false;
          continue;
        }

        insideStateTag = true;
        return;
      }

      insideStateTag = false;
      const holdIndex = findTrailingTagPrefixIndex(pendingTail);
      if (holdIndex !== -1) {
        if (holdIndex > 0) {
          emit(pendingTail.slice(0, holdIndex));
          pendingTail = pendingTail.slice(holdIndex);
        }
        return;
      }

      if (pendingTail.length > 0) {
        emit(pendingTail);
        pendingTail = '';
      }
    },
    flush() {
      if (!insideStateTag && pendingTail.length > 0) {
        const truncatedTagPrefix = /^\s*\[\[\s*(?:rel_state|story_state|rel_|story_)[A-Za-z_]*\s*$/i.test(pendingTail);
        if (!truncatedTagPrefix) {
          emit(pendingTail);
        }
      }
      pendingTail = '';
      insideStateTag = false;
    }
  };
}

/**
 * Extract and strip hidden [[REL_STATE: {...}]] and [[STORY_STATE: {...}]] tags from raw AI output.
 * Uses balanced-brace JSON scanning to support nested objects (e.g. npcDeltas) and ']]' inside strings.
 * @param {string} rawText - Raw AI response string
 * @returns {{ cleanText: string, llmState: Object|null, storyState: Object|null, thought: string|null }}
 */
export function extractAndStripStateTag(rawText = '') {
  const text = String(rawText || '');
  const thoughtRegex = /<(?:thought|subtext)>([\s\S]*?)<\/(?:thought|subtext)>/i;
  const thoughtMatch = text.match(thoughtRegex);
  const thought = thoughtMatch ? thoughtMatch[1].trim() : null;

  let llmState = null;
  let storyState = null;
  let cursor = 0;

  while (cursor < text.length) {
    const tag = findCompleteStateTag(text, cursor);
    if (!tag) break;

    if (tag.status === 'complete' && tag.jsonText) {
      try {
        const parsed = JSON.parse(tag.jsonText);
        if (parsed && typeof parsed === 'object') {
          if (tag.tagType === 'REL_STATE') {
            llmState = {
              intent: typeof parsed.intent === 'string' ? parsed.intent.trim().toLowerCase() : null,
              userEffort: typeof parsed.userEffort === 'string' ? parsed.userEffort.trim().toLowerCase() : 'low',
              contextStakes: typeof parsed.contextStakes === 'string' ? parsed.contextStakes.trim().toLowerCase() : 'mundane',
              affinityDelta: Number.isFinite(Number(parsed.affinityDelta)) ? Number(parsed.affinityDelta) : null,
              trustDelta: Number.isFinite(Number(parsed.trustDelta)) ? Number(parsed.trustDelta) : null,
              strainDelta: Number.isFinite(Number(parsed.strainDelta)) ? Number(parsed.strainDelta) : null,
              mood: typeof parsed.mood === 'string' && parsed.mood.trim() ? parsed.mood.trim() : null
            };
          } else if (tag.tagType === 'STORY_STATE') {
            storyState = parsed;
          }
        }
      } catch {
        // Ignore malformed JSON and rely on fallback
      }
    }

    cursor = tag.status === 'complete' ? tag.end : text.length;
  }

  const cleanText = stripStateTags(text);

  return { cleanText, llmState, storyState, thought };
}
