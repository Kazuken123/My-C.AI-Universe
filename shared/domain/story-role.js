/**
 * Older wiki imports omitted playability flags or set the full cast to false.
 * Those stories have historically offered every character in the lobby.
 * @template {Object & {isPlayableCanon?: boolean}} T
 * @param {T[]} cast
 * @returns {T[]}
 */
export function playableStoryCast(cast) {
  const flagged = cast.filter(member => member.isPlayableCanon !== false);
  return flagged.length ? flagged : cast;
}

/** @param {string} lobbyUrl @param {string | null} [selectedCastId] */
export function storySignInUrl(lobbyUrl, selectedCastId = null) {
  const target = new globalThis.URL(String(lobbyUrl || '/stories'), 'https://app.local');
  if (selectedCastId) target.searchParams.set('playAs', selectedCastId);
  return '/auth?mode=signin&return=' + encodeURIComponent(target.pathname + target.search);
}
