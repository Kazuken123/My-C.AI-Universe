/**
 * Strips complete [[REL_STATE: ...]] and [[STORY_STATE: ...]] tags AND any partial trailing tag
 * currently being streamed (e.g., "[[", "[[REL_", "[[REL_STATE: {...", "[[STORY_STATE: {...").
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function stripStreamingStateTags(text) {
  if (!text) return '';
  return String(text)
    .replace(/\s*\[\[(?:REL|STORY)_STATE:[\s\S]*?\]\]/gi, '')
    .replace(
      /\s*\[\[(?:R(?:E(?:L(?:_(?:S(?:T(?:A(?:T(?:E(?::[\s\S]*)?)?)?)?)?)?)?)?)?|S(?:T(?:O(?:R(?:Y(?:_(?:S(?:T(?:A(?:T(?:E(?::[\s\S]*)?)?)?)?)?)?)?)?)?)?)?)?$/i,
      ''
    )
    .trimEnd();
}

/**
 * Strips complete [[REL_STATE: ...]] / [[STORY_STATE: ...]] tags AND any partial trailing tag
 * currently being streamed.
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function stripStreamingRelState(text) {
  return stripStreamingStateTags(text);
}

/**
 * Extracts clean spoken dialogue for browser TTS playback, aligned with VoiceService.extractSpokenDialogue.
 * Unwraps bold emphasis before stripping italic stage actions so emphasized spoken words are preserved.
 * @param {string | null | undefined} rawText
 * @returns {string}
 */
export function sanitizeTextForSpeech(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  return rawText
    .replace(/\[\[(?:REL|STORY)_STATE:[\s\S]*?\]\]/gi, '')
    .replace(/\[(?:REL|STORY)_STATE:[^\]]*\]/gi, '')
    .replace(/\[Scene[^\]]*\]/gi, '')
    .replace(/\[Directive[^\]]*\]/gi, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*[^*]+\*/g, '')
    .replace(/(^|[\s"“”«»(])_[^_]+_(?=$|[\s"“”«»).,!?])/g, '$1')
    .replace(/^[^:\n]{1,40}:\s*/gm, '')
    .replace(/["“”«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
