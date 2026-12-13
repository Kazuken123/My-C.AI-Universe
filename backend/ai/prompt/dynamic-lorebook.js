const DEFAULT_MAX_ENTRIES = 4;
const DEFAULT_MAX_CHARS = 2400;
const LORE_HEADER = '[ACTIVE STORY LOREBOOK & DORMANT CAST CONTEXT]\n';
const KEYWORD_REGEX_CACHE_MAX = 2048;

const keywordRegexCache = new Map();

const ROLE_TIER_PRIORITY = {
  lead: 8,
  antagonist: 7,
  supporting: 6,
  minor: 4
};

/**
 * Return a cached, stateless Unicode boundary RegExp for a normalized (trimmed, lowercased) keyword.
 * Uses bounded LRU eviction so user-authored keywords cannot grow memory unboundedly.
 * @param {string} normalizedKeyword
 * @returns {RegExp}
 */
function getKeywordRegex(normalizedKeyword) {
  const cached = keywordRegexCache.get(normalizedKeyword);
  if (cached) {
    keywordRegexCache.delete(normalizedKeyword);
    keywordRegexCache.set(normalizedKeyword, cached);
    return cached;
  }

  const escaped = normalizedKeyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}_])${escaped}(?:$|[^\\p{L}\\p{M}\\p{N}_])`, 'iu');

  if (keywordRegexCache.size >= KEYWORD_REGEX_CACHE_MAX) {
    const oldestKey = keywordRegexCache.keys().next().value;
    keywordRegexCache.delete(oldestKey);
  }
  keywordRegexCache.set(normalizedKeyword, pattern);
  return pattern;
}

/**
 * Unicode-safe keyword boundary matcher for pre-lowercased text.
 * Rejects non-matching keywords with a fast substring pre-check before touching the cached RegExp.
 * @param {string} lowerText - Text that has already been lowercased by the caller.
 * @param {string} keyword
 * @returns {boolean}
 */
export function matchesNormalizedText(lowerText, keyword) {
  if (typeof lowerText !== 'string' || !lowerText) return false;
  if (typeof keyword !== 'string') return false;
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) return false;
  if (!lowerText.includes(normalized)) return false;
  return getKeywordRegex(normalized).test(lowerText);
}

/**
 * Unicode-safe keyword boundary matcher.
 * Equivalent to \b...\b for ASCII while supporting Vietnamese/CJK/hyphens/dots cleanly.
 * @param {string} text
 * @param {string} keyword
 * @returns {boolean}
 */
export function matchesKeyword(text, keyword) {
  if (typeof text !== 'string' || !text) return false;
  if (typeof keyword !== 'string' || !keyword.trim()) return false;
  return matchesNormalizedText(text.toLowerCase(), keyword);
}

/**
 * Build dynamic lorebook candidates from off-screen (dormant) cast members.
 * Excludes already-present cast and the player's own canon character (if playing as canon).
 */
export function buildDormantCastCandidates(story = {}, storyState = {}, storyConfig = {}) {
  const castList = Array.isArray(story?.cast) ? story.cast : [];
  if (castList.length === 0) return [];

  const presentIdSet = new Set((storyState?.presentCastIds || []).map(String));
  const presentNameSet = new Set(
    (storyState?.presentCastNames || [])
      .map(n => String(n || '').toLowerCase().trim())
      .filter(Boolean)
  );
  const playerCastId = (storyConfig?.playerRoleType === 'canon' && storyConfig?.canonCastId)
    ? String(storyConfig.canonCastId)
    : null;

  const candidates = [];
  for (const member of castList) {
    if (!member || !member.name) continue;
    const id = String(member.id ?? member.name);
    const nameLower = String(member.name).toLowerCase().trim();

    if (playerCastId && id === playerCastId) continue;
    if (presentIdSet.has(id) || presentNameSet.has(nameLower)) continue;

    const rawKeywords = [
      member.name,
      ...(Array.isArray(member.keywords) ? member.keywords : [])
    ];
    const seenKw = new Set();
    const keywords = [];
    for (const kw of rawKeywords) {
      const cleaned = String(kw || '').trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (!seenKw.has(lower)) {
        seenKw.add(lower);
        keywords.push(cleaned);
      }
    }

    const ledgerNpcs = storyState?.worldLedger?.npcs || {};
    const ledgerEntry = ledgerNpcs[id] ||
      Object.values(ledgerNpcs).find(n => n?.name && String(n.name).toLowerCase().trim() === nameLower) ||
      null;

    const details = ledgerEntry
      ? [
          ledgerEntry.location ? `Location: ${ledgerEntry.location}` : '',
          ledgerEntry.status ? `Status: ${ledgerEntry.status}` : '',
          ledgerEntry.agenda ? `Agenda: ${ledgerEntry.agenda}` : (member.motivation ? `Motivation: ${member.motivation}` : ''),
          Array.isArray(ledgerEntry.knownFacts) && ledgerEntry.knownFacts.length > 0
            ? `Known Facts: ${ledgerEntry.knownFacts.slice(-6).join('; ')}`
            : '',
          member.speechStyle ? `Voice: ${member.speechStyle}` : ''
        ].filter(Boolean).join(' | ')
      : [
          member.motivation ? `Motivation: ${member.motivation}` : '',
          member.frictionTrigger ? `Trigger: ${member.frictionTrigger}` : '',
          member.canonArcIntro ? `Arc Intro: ${member.canonArcIntro}` : '',
          member.speechStyle ? `Voice: ${member.speechStyle}` : ''
        ].filter(Boolean).join(' | ');

    const body = details || member.personality || 'Off-screen cast member';
    const content = `Dormant Cast — ${member.name} (${member.roleTier || 'supporting'}): ${body}`.slice(0, 800);

    candidates.push({
      id,
      sourceKind: 'dormant_cast',
      castId: id,
      title: member.name,
      category: 'cast',
      keywords,
      content,
      priority: ROLE_TIER_PRIORITY[member.roleTier] ?? 5,
      cooldownTurns: 2,
      arcScope: ''
    });
  }

  return candidates;
}

function matchesArcScope(entryScope, activeArcId, activeArcTitle) {
  const scope = String(entryScope || '').trim().toLowerCase();
  if (!scope || scope === 'all' || scope === '*') return { matches: true, scoped: false };
  if (!activeArcId && !activeArcTitle) return { matches: true, scoped: true };

  const matches =
    scope === activeArcId ||
    scope === activeArcTitle ||
    (Boolean(activeArcTitle) && activeArcTitle.includes(scope)) ||
    (Boolean(activeArcId) && scope.includes(activeArcId));

  return { matches, scoped: true };
}

export class DynamicLorebookResolver {
  constructor({ maxEntries = DEFAULT_MAX_ENTRIES, maxChars = DEFAULT_MAX_CHARS } = {}) {
    this.defaultMaxEntries = maxEntries;
    this.defaultMaxChars = maxChars;
  }

  resolve({
    entries = [],
    cast = [],
    storyConfig = {},
    storyState = {},
    userMsg = '',
    recentHistory = [],
    pinnedMessages = [],
    maxEntries = this.defaultMaxEntries,
    maxChars = this.defaultMaxChars
  } = {}) {
    const safeMaxEntries = Math.max(1, Number(maxEntries) || DEFAULT_MAX_ENTRIES);
    const safeMaxChars = Math.max(LORE_HEADER.length + 40, Number(maxChars) || DEFAULT_MAX_CHARS);

    const userText = String(userMsg || '').toLowerCase();
    const historySlice = Array.isArray(recentHistory) ? recentHistory.slice(-2) : [];
    const historyText = historySlice
      .map(m => (typeof m === 'string' ? m : (m?.content || m?.text || '')))
      .join(' ')
      .toLowerCase();

    const activeEventText = Array.isArray(storyState?.activeEvents)
      ? storyState.activeEvents.map(e => (typeof e === 'string' ? e : `${e?.title || ''} ${e?.description || ''}`))
      : [];
    const stateText = [storyState?.location, storyState?.arcTitle, ...activeEventText]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    const pinnedText = (Array.isArray(pinnedMessages) ? pinnedMessages : [])
      .map(m => (typeof m === 'string' ? m : (m?.content || m?.text || '')))
      .join(' ')
      .toLowerCase();

    const loreCandidates = (Array.isArray(entries) ? entries : []).map((e, idx) => ({
      ...e,
      id: String(e?.id || e?.title || `lore_${idx}`),
      sourceKind: 'lorebook',
      title: String(e?.title || e?.id || 'Lore'),
      category: String(e?.category || 'lore'),
      keywords: Array.isArray(e?.keywords) ? e.keywords : [],
      content: String(e?.content ?? e?.entry ?? ''),
      priority: Math.max(1, Math.min(10, Number(e?.priority ?? 5))),
      cooldownTurns: e?.cooldownTurns !== undefined ? Number(e.cooldownTurns) : 2,
      arcScope: e?.arcScope || ''
    }));

    const dormantCandidates = buildDormantCastCandidates({ cast }, storyState, storyConfig);
    const allCandidates = [...loreCandidates, ...dormantCandidates];

    const activeArcId = String(storyState?.arcId || '').trim().toLowerCase();
    const activeArcTitle = String(storyState?.arcTitle || '').trim().toLowerCase();
    const loreCooldowns = storyState?.loreCooldowns || {};
    const npcCooldowns = storyState?.npcCooldowns || {};

    const scored = [];
    for (let idx = 0; idx < allCandidates.length; idx++) {
      const candidate = allCandidates[idx];
      const { matches: arcMatches, scoped } = matchesArcScope(candidate.arcScope, activeArcId, activeArcTitle);
      if (!arcMatches) continue;

      const cooldownMap = candidate.sourceKind === 'dormant_cast' ? npcCooldowns : loreCooldowns;
      const remainingCooldown = Number(cooldownMap[candidate.id] ?? cooldownMap[candidate.title] ?? 0);
      if (candidate.cooldownTurns !== 0 && remainingCooldown > 0) continue;

      const keywords = candidate.keywords;
      if (!keywords || keywords.length === 0) continue;

      let keywordScore = 0;
      if (userText && keywords.some(k => matchesNormalizedText(userText, k))) keywordScore += 3;
      if (historyText && keywords.some(k => matchesNormalizedText(historyText, k))) keywordScore += 1.5;
      if (stateText && keywords.some(k => matchesNormalizedText(stateText, k))) keywordScore += 2;
      if (pinnedText && keywords.some(k => matchesNormalizedText(pinnedText, k))) keywordScore += 2;

      if (keywordScore === 0) continue;

      const arcBonus = scoped ? 0.5 : 0;
      const totalScore = keywordScore + (candidate.priority * 0.1) + arcBonus;

      scored.push({
        candidate,
        totalScore,
        priority: candidate.priority,
        idx
      });
    }

    scored.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.idx - b.idx;
    });

    const selected = [];
    const lines = [];
    let usedChars = LORE_HEADER.length;

    for (const item of scored) {
      if (selected.length >= safeMaxEntries) break;
      const c = item.candidate;
      const cat = String(c.category || 'lore').toUpperCase();
      const body = String(c.content || '').trim().slice(0, 800);
      const line = `- [${cat}] ${c.title}: ${body}`;
      const sepLen = lines.length > 0 ? 1 : 0;

      if (usedChars + sepLen + line.length <= safeMaxChars) {
        selected.push(c);
        lines.push(line);
        usedChars += sepLen + line.length;
      }
    }

    return {
      entries: selected,
      lorebookIds: selected.filter(e => e.sourceKind === 'lorebook').map(e => e.id),
      dormantCastIds: selected.filter(e => e.sourceKind === 'dormant_cast').map(e => e.castId),
      totalChars: selected.length > 0 ? usedChars : 0,
      block: selected.length > 0 ? `${LORE_HEADER}${lines.join('\n')}` : ''
    };
  }
}

export const dynamicLorebookResolver = new DynamicLorebookResolver();

export function resolveStoryLorebook(params = {}) {
  return dynamicLorebookResolver.resolve(params);
}
