import { dynamicLorebookResolver } from './dynamic-lorebook.js';
import {
  buildProseCraftBlock,
  buildSyntacticAntiSlopBlock,
  buildUserAgencyBlock,
  buildSpeakerTagBlock
} from './proseCraftFoundation.js';
import { buildWritingPreferencesNote } from './responseLabPromptCodec.js';
import { buildStoryEnsembleExemplars } from './storyExemplars.js';
import {
  STORY_WRITING_STYLE_BY_ID,
  STORY_OUTPUT_LENGTH_BY_ID,
  normalizeStoryWritingStyle,
  normalizeStoryOutputLength,
  normalizeStoryThinkingDepth,
  resolveEffectiveStoryThinkingDepth,
  sanitizeStoryUserNote,
  sanitizeRegenerationInstruction
} from '../../../shared/domain/story-style.js';
import { withSyncSpan, OpenInferenceSpanKind } from '../../core/tracing.js';
import { stripStateTags } from '../../core/llm-state-tags.js';

const MAX_DEPTH0_CHARS = 720;

/**
 * Merge story-level canonOverrides with session-level sessionOverrides.
 * Session overrides with matching id supersede story overrides.
 */
export function mergeCanonOverrides(story = {}, session = {}) {
  const storyOverrides = Array.isArray(story?.canonOverrides) ? story.canonOverrides : [];
  const sessionOverrides = Array.isArray(session?.storyConfig?.sessionOverrides)
    ? session.storyConfig.sessionOverrides
    : [];

  const merged = [];
  const idIndexMap = new Map();

  for (const raw of [...storyOverrides, ...sessionOverrides]) {
    if (!raw || typeof raw !== 'object') continue;
    const type = String(raw.type || 'add_fact').trim().toLowerCase();
    const target = String(raw.target || '').trim();
    const replacement = String(raw.replacement || '').trim();
    const note = String(raw.note || '').trim();
    if (!target && !replacement) continue;

    const normalized = {
      ...(raw.id ? { id: String(raw.id) } : {}),
      type,
      target,
      replacement,
      ...(note ? { note } : {})
    };

    if (normalized.id && idIndexMap.has(normalized.id)) {
      merged[idIndexMap.get(normalized.id)] = normalized;
    } else {
      if (normalized.id) idIndexMap.set(normalized.id, merged.length);
      merged.push(normalized);
    }
  }

  return merged;
}

export function formatCanonOverrideLine(ov) {
  const type = String(ov?.type || 'add_fact').toLowerCase();
  const target = ov?.target || '';
  const replacement = ov?.replacement || '';
  const noteSuffix = ov?.note ? ` Note: ${ov.note}` : '';

  if (type === 'delete_event') {
    return `- [ERASED — NEVER HAPPENED]: ${target} NEVER occurred in this universe.${replacement ? ` Truth instead: ${replacement}` : ''}${noteSuffix}`;
  }
  if (type === 'alter_event') {
    return `- [ALTERED TIMELINE]: Instead of "${target}", the real event is: ${replacement}${noteSuffix}`;
  }
  if (type === 'alter_relationship') {
    return `- [ESTABLISHED RELATIONSHIP TRUTH]: ${target ? `${target}: ` : ''}${replacement}${noteSuffix}`;
  }
  if (type === 'add_fact') {
    return `- [ESTABLISHED WORLD FACT]: ${target ? `${target} — ` : ''}${replacement}${noteSuffix}`;
  }
  return `- [WORLD REALITY]: ${target ? `${target}: ` : ''}${replacement}${noteSuffix}`;
}

function resolveActiveArcOrHook(story = {}, storyConfig = {}, storyState = {}) {
  const arcs = Array.isArray(story?.arcs) ? story.arcs : [];
  const hooks = Array.isArray(story?.startingHooks) ? story.startingHooks : [];

  if (storyState?.arcId || storyConfig?.startingArcId) {
    const targetArcId = String(storyState?.arcId || storyConfig?.startingArcId);
    const matchedArc = arcs.find(a => String(a?.id) === targetArcId || String(a?.title) === targetArcId);
    if (matchedArc) return { kind: 'arc', item: matchedArc };
  }

  if (story?.originType === 'original' && hooks.length > 0) {
    const idx = Math.max(0, Math.min(hooks.length - 1, Number(storyConfig?.openingHookIndex ?? 0) || 0));
    return { kind: 'hook', item: hooks[idx] };
  }

  if (arcs.length > 0) return { kind: 'arc', item: arcs[0] };
  if (hooks.length > 0) return { kind: 'hook', item: hooks[0] };
  return { kind: 'none', item: null };
}

/**
 * Compile the Ensemble Game Master system instruction for Story Mode.
 * Places [[ABSOLUTE WORLD REALITY — OVERRIDES CANON]] FIRST whenever overrides exist.
 */
export function compileStorySystemPrompt(story = {}, session = {}, context = {}) {
  const storyConfig = session?.storyConfig || context?.storyConfig || {};
  // The director's post-beat snapshot is newer than the uncommitted session.
  const storyState = context?.storyState || session?.narrativeState?.story || {};
  const mergedOverrides = mergeCanonOverrides(story, { storyConfig });
  const sections = [];

  // 1. TOP-PRIORITY OVERRIDES BLOCK (BEFORE world premise, lore, and cast bios)
  if (mergedOverrides.length > 0) {
    const overrideLines = mergedOverrides.map(formatCanonOverrideLine).join('\n');
    sections.push(
      `[[ABSOLUTE WORLD REALITY — OVERRIDES CANON]]\n` +
      `MANDATORY REALITY CONTRACT: The following facts, altered events, erased deaths/tragedies, and relationship truths are ABSOLUTE CANON in this playthrough. ` +
      `You MUST REJECT and OVERRIDE your pre-trained/parametric knowledge of the original franchise wherever it conflicts with ANY item below. ` +
      `Never mention erased events as rumors, dreams, foreshadowing, or "what was supposed to happen."\n` +
      `${overrideLines}\n` +
      `[[/ABSOLUTE WORLD REALITY]]`
    );
  }

  // 2. ENSEMBLE GAME MASTER POV & WORLD PREMISE
  const originLabel = story.originType === 'wiki' ? 'Wiki Universe' : 'Original World';
  const strictness = storyConfig?.canonStrictness || 'butterfly';
  const strictnessGuidance = story.originType === 'wiki'
    ? `\nCanon Strictness: ${strictness} (${
      strictness === 'faithful'
        ? 'follow unaltered canon milestones closely while strictly obeying all overrides above'
        : strictness === 'au'
          ? 'treat the world and cast as an open alternate-universe sandbox driven by player choices'
          : 'let player choices and overrides ripple organically across the timeline'
    }).`
    : '';

  const worldLines = [
    `[ENSEMBLE GAME MASTER CONTRACT]`,
    `You are the Ensemble Game Master, narrator, environment, and ALL NPCs for the interactive story "${story.title || 'Untitled Story'}" (${originLabel}). The user is living inside this shared universe alongside an independent cast whose lives, routines, and agendas continue around them.${strictnessGuidance}`
  ];
  if (story.worldPremise) worldLines.push(`World Premise: ${story.worldPremise}`);
  if (story.worldRules) worldLines.push(`Hard World Rules: ${story.worldRules}`);
  if (story.toneStyle) worldLines.push(`Tone & Style: ${story.toneStyle}`);

  const { kind: arcKind, item: activeArcOrHook } = resolveActiveArcOrHook(story, storyConfig, storyState);
  if (activeArcOrHook) {
    const label = arcKind === 'hook' ? 'Opening Scenario' : 'Active Story Arc';
    worldLines.push(`${label}: ${activeArcOrHook.title || storyState.arcTitle || 'Opening'}${activeArcOrHook.summary ? ` — ${activeArcOrHook.summary}` : ''}`);
  }
  sections.push(worldLines.join('\n'));

  // 3. PLAYER IDENTITY GUARD (OC vs CANON)
  const cast = Array.isArray(story.cast) ? story.cast : [];
  const playerRoleType = storyConfig?.playerRoleType || 'oc';
  const canonCastId = storyConfig?.canonCastId || null;
  const canonMember = (playerRoleType === 'canon' && canonCastId)
    ? cast.find(c => String(c.id) === String(canonCastId))
    : null;

  const userDisplayName = context?.persona?.name || 'User';
  if (canonMember) {
    sections.push(
      `[PLAYER IDENTITY — PLAYING AS CANON CHARACTER]\n` +
      `The user is role-playing as **${canonMember.name}** (${canonMember.roleTier || 'lead'}).` +
      `${canonMember.canonArcIntro ? ` Background context: ${canonMember.canonArcIntro}` : ''}\n` +
      `CRITICAL: NEVER write dialogue, internal thoughts, actions, or decisions for ${canonMember.name}. Control only the world and the remaining NPCs.`
    );
  } else {
    sections.push(
      `[PLAYER IDENTITY — ORIGINAL PARTICIPANT]\n` +
      `The user is **${userDisplayName}**${context?.persona?.description ? ` (${context.persona.description})` : ''}.\n` +
      `CRITICAL: NEVER write dialogue, actions, thoughts, or unestablished personal history for ${userDisplayName}.`
    );
  }

  // 4. ACTIVE CAST DOSSIERS + DORMANT CAST DIRECTORY (excluding player's canon character)
  const npcRoster = cast.filter(c => {
    if (!c || !c.name) return false;
    if (!canonMember) return true;
    return String(c.id) !== String(canonMember.id) &&
      String(c.name).toLowerCase().trim() !== String(canonMember.name).toLowerCase().trim();
  });

  const presentIdSet = new Set((storyState?.presentCastIds || []).map(String));
  const presentNameSet = new Set(
    (storyState?.presentCastNames || [])
      .map(n => String(n || '').toLowerCase().trim())
      .filter(Boolean)
  );

  let activeCast = npcRoster.filter(c =>
    presentIdSet.has(String(c.id)) || presentNameSet.has(String(c.name).toLowerCase().trim())
  );

  if (activeCast.length === 0 && !Array.isArray(storyState?.presentCastIds) && !Array.isArray(storyState?.presentCastNames)) {
    const arcNames = new Set(
      (activeArcOrHook?.activeCastNames || [])
        .map(n => String(n || '').toLowerCase().trim())
        .filter(Boolean)
    );
    if (arcNames.size > 0) {
      activeCast = npcRoster.filter(c => arcNames.has(String(c.name).toLowerCase().trim()));
    }
    if (activeCast.length === 0) {
      activeCast = npcRoster.slice(0, 3);
    }
  }

  const activeIdSet = new Set(activeCast.map(c => String(c.id)));
  const dormantCast = npcRoster.filter(c => !activeIdSet.has(String(c.id)));
  const npcRelations = storyState?.npcRelations || {};

  if (activeCast.length > 0) {
    const dossiers = activeCast.map(c => {
      const rel = npcRelations[c.id] || npcRelations[c.name] || { trust: 0, affinity: 0, disposition: 'Neutral' };
      const lines = [`### ${c.name} (${c.roleTier || 'supporting'})`];
      if (c.appearance) lines.push(`- Appearance: ${c.appearance}`);
      if (c.personality) lines.push(`- Personality: ${c.personality}`);
      if (c.motivation) lines.push(`- Motivation: ${c.motivation}`);
      if (c.frictionTrigger) lines.push(`- Friction/Trigger: ${c.frictionTrigger}`);
      if (c.speechStyle) lines.push(`- Speech Style: ${c.speechStyle}`);
      lines.push(`- Current Relation to Player: Trust ${rel.trust ?? 0}, Affinity ${rel.affinity ?? 0}, Disposition: ${rel.disposition || 'Neutral'}${rel.note ? ` (${rel.note})` : ''}`);
      return lines.join('\n');
    }).join('\n\n');
    sections.push(`[ACTIVE CAST IN SCENE]\n${dossiers}`);
  }

  const worldLedgerNpcs = storyState?.worldLedger?.npcs || {};
  const worldLedgerFactions = storyState?.worldLedger?.factions || {};

  if (dormantCast.length > 0) {
    const dormantLines = dormantCast.slice(0, 15).map(c => {
      const ledger = worldLedgerNpcs[String(c.id)] ||
        Object.values(worldLedgerNpcs).find(n => n?.name && String(n.name).toLowerCase().trim() === String(c.name).toLowerCase().trim()) ||
        null;
      if (ledger) {
        const loc = String(ledger.location || 'Off-screen').slice(0, 80);
        const status = String(ledger.status || 'Active off-screen').slice(0, 80);
        const agenda = String(ledger.agenda || c.motivation || 'Pursuing personal goals').slice(0, 120);
        const facts = Array.isArray(ledger.knownFacts) && ledger.knownFacts.length > 0
          ? ledger.knownFacts.slice(-6).join('; ')
          : 'None beyond prior scene';
        return `- ${c.name} (${c.roleTier || 'supporting'}): Location: ${loc} | Status: ${status} | Agenda: ${agenda} | Known Facts: ${facts}`;
      }
      const summary = c.motivation || c.canonArcIntro || c.personality || 'Off-screen character';
      return `- ${c.name} (${c.roleTier || 'supporting'}): ${String(summary).slice(0, 160)}`;
    }).join('\n');
    sections.push(`[DORMANT CAST DIRECTORY (OFF-SCREEN)]\n${dormantLines}`);
  }

  const activeFactionEntries = Object.values(worldLedgerFactions).filter(f => f && f.name).slice(0, 8);
  if (activeFactionEntries.length > 0) {
    const factionLines = activeFactionEntries.map(f => {
      const loc = String(f.location || 'Off-screen').slice(0, 80);
      const status = String(f.status || 'Active').slice(0, 80);
      const agenda = String(f.agenda || 'Pursuing faction interests').slice(0, 120);
      const facts = Array.isArray(f.knownFacts) && f.knownFacts.length > 0
        ? f.knownFacts.slice(-6).join('; ')
        : 'None beyond established lore';
      return `- ${f.name}: Location: ${loc} | Status: ${status} | Agenda: ${agenda} | Known Facts: ${facts}`;
    }).join('\n');
    sections.push(`[ACTIVE FACTIONS (OFF-SCREEN)]\n${factionLines}`);
  }

  if (context?.directorBeat?.beatType === 'offscreen_pov' && context.directorBeat.directorDirective) {
    sections.push(
      `[OFF-SCREEN POV CUTAWAY DIRECTIVE]\n` +
      `Directive: ${String(context.directorBeat.directorDirective).trim()}\n` +
      `Cutaway Guardrails:\n` +
      `- Keep the off-screen cutaway brief (1 to 2 paragraphs), then return seamlessly to the player's current scene.\n` +
      `- Strictly preserve player agency: NEVER narrate dialogue, internal thoughts, actions, or choices for the player.\n` +
      `- Strictly enforce anti-telepathy: off-screen NPCs may ONLY reference facts listed in their Known Facts above or directly witnessed in their own scene.\n` +
      `- Record resulting off-screen location, status, agenda, and learned facts inside "offscreenDeltas" in the hidden [[STORY_STATE:...]] tag.`
    );
  }

  // 5. STRICT ENSEMBLE RULES, SHARED LIGHT-NOVEL CRAFT & CONDITIONAL <thought>
  const playerTargetName = canonMember ? canonMember.name : userDisplayName;
  const thoughtGuide = context.omitThoughtTag
    ? ''
    : `\n0. INTERNAL SCENE PLANNING (MANDATORY FIRST STEP):
   Before visible prose, output a brief <thought>...</thought> block tracking active NPC motives, off-screen knowledge limits, and scene pacing.`;

  sections.push(
    `[ENSEMBLE NARRATIVE & FORMATTING RULES]${thoughtGuide}
1. ${buildSpeakerTagBlock({ multiSpeaker: true })}
2. Anti-Telepathy: Off-screen NPCs only know what they directly witnessed or were told in-scene.
3. Independent Agendas: NPCs pursue their own goals, take clear stances, and may converse, act on scene hooks, or clash directly with each other—not only react to the player.
4. Pacing Cap: Limit each turn to at most 2 major NPC beats so scenes stay grounded and focused.
5. ${buildProseCraftBlock()}
6. ${buildSyntacticAntiSlopBlock('an NPC')}
7. ${buildUserAgencyBlock(playerTargetName)}
8. No Narrator Hand-Offs or Option Menus: End scenes on an active dramatic beat. NEVER end with GM/assistant tie-breaker prompts ("What do you do next?", "What do you want to do?", "How do you respond?"), compulsory check-in questions, or numbered/bulleted option menus.`
  );

  // 5b. PLAYABLE ANIME / LIGHT-NOVEL SCENE CRAFT
  const writingStyle = normalizeStoryWritingStyle(storyConfig?.writingStyle ?? context?.writingStyle);
  const outputLength = normalizeStoryOutputLength(storyConfig?.outputLength ?? context?.outputLength);
  const thinkingDepth = normalizeStoryThinkingDepth(storyConfig?.thinkingDepth ?? context?.thinkingDepth);
  const effectiveThinkingDepth = resolveEffectiveStoryThinkingDepth(outputLength, thinkingDepth);
  const stylePreset = STORY_WRITING_STYLE_BY_ID[writingStyle] || STORY_WRITING_STYLE_BY_ID.default;

  sections.push(
    `[PLAYABLE ANIME / LIGHT-NOVEL SCENE CRAFT]
- Even a brief player cue can open a scene. Answer the actual move or question. Vary the opening between speech, action and a concrete sensory reaction in the room. Weave named dialogue with physical beats that reveal intent.
- Give each NPC a distinct voice. Let relationships, remembered events and unfinished tasks shape whom they trust, challenge or refuse. They can disagree with the player or each other without forcing conflict.
- Each NPC knows only what they witnessed, learned or can reasonably infer. Distinguish evidence from guesses. A schedule is a plan, not proof of someone's whereabouts. Keep private ledger facts private.
- Preserve established time, place, cast, commitments and relationships until events change them. Record only supported changes in the hidden state. Never print a HUD or ledger in the scene.
- Advance one small consequence. End on a concrete opening for the player, such as an offer held out or an NPC awaiting an answer. Leave the player's decision and response unwritten. For a requested recap instead, summarize established facts without advancing the plot.`
  );

  if (writingStyle !== 'default' && stylePreset.promptRules) {
    sections.push(
      `# PROSE STYLE POLICY\n` +
      `Active Writing Style: ${stylePreset.name}\n` +
      `${stylePreset.promptRules}\n` +
      `Strict separation: this style applies to narration craft, imagery, and sentence cadence only—never flatten or overwrite any NPC's personality, motivation, or speech habits.`
    );
  }

  if (effectiveThinkingDepth !== 'off') {
    sections.push(
      `# INTERNAL REASONING POLICY\n` +
      `Keep any internal planning concise, concrete, and invisible to the reader: track active scene beat, each present NPC's immediate agenda and subtext, anti-telepathy limits, and continuity with prior turns. ` +
      `Never count words, re-draft full passages repeatedly, or leak planning notes into visible prose.`
    );
  }

  if (!context.skipExemplars) {
    sections.push(buildStoryEnsembleExemplars({ writingStyle }));
  }

  // 6. DYNAMIC LOREBOOK & MEMORY CONTEXT
  let lorebookBlock = context.lorebookBlock;
  if (lorebookBlock === undefined) {
    const loreResult = withSyncSpan(
      'turn.lorebook_retrieval',
      {
        kind: OpenInferenceSpanKind.RETRIEVER,
        attributes: {
          'retrieval.mode': 'story_lorebook',
          'story.id': story?.id,
          'lorebook.total_entries': Array.isArray(story.lorebooks) ? story.lorebooks.length : 0
        }
      },
      (loreSpan) => {
        const resolved = dynamicLorebookResolver.resolve({
          entries: story.lorebooks || [],
          cast,
          storyConfig,
          storyState,
          userMsg: context.userMsg || '',
          recentHistory: context.memory || context.recentHistory || [],
          pinnedMessages: context.pinnedMessages || []
        });
        loreSpan.setAttributes({
          'retrieval.documents_count': Array.isArray(resolved?.entries) ? resolved.entries.length : 0,
          'retrieval.triggered_lore_ids_count': Array.isArray(resolved?.lorebookIds) ? resolved.lorebookIds.length : 0,
          'retrieval.dormant_cast_count': Array.isArray(resolved?.dormantCastIds) ? resolved.dormantCastIds.length : 0
        });
        return resolved;
      }
    );
    if (typeof context.onLorebookResolved === 'function') {
      context.onLorebookResolved(loreResult);
    }
    lorebookBlock = loreResult.block;
  }
  if (lorebookBlock) sections.push(lorebookBlock);

  if (context.storySummary && String(context.storySummary).trim()) {
    sections.push(`[STORY CHRONICLE / RECAP]\n${String(context.storySummary).trim()}`);
  }

  if (Array.isArray(context.pinnedMessages) && context.pinnedMessages.length > 0) {
    const pinnedText = context.pinnedMessages
      .map(m => `- ${m.role === 'user' ? userDisplayName : 'Story'}: ${m.content}`)
      .join('\n');
    sections.push(`[PINNED STORY EVENTS]\n${pinnedText}`);
  }

  const memories = Array.isArray(context.memories) && context.memories.length > 0
    ? context.memories
    : (Array.isArray(context.storyMemories) ? context.storyMemories : []);
  if (memories.length > 0) {
    const memText = memories.map(m => `- ${m.content || m}`).join('\n');
    sections.push(`[STORY MEMORIES]\n${memText}`);
  }

  const preferencesNote = buildWritingPreferencesNote(context.writingPreferences);
  if (preferencesNote) sections.push(preferencesNote);

  // 7. STRUCTURED TAIL TAG CONTRACT
  sections.push(
    `[HIDDEN STORY STATE TAG (MANDATORY)]\n` +
    `On the very last line of your response after all prose, output EXACTLY one single-line tag tracking scene state changes:\n` +
    `[[STORY_STATE:{"location":"<current location>","time":"<time label>","presentCast":["<Exact NPC Name>"],"npcDeltas":{"<Exact NPC Name>":{"trust":0,"affinity":0,"disposition":"<stance>","note":"<optional 1-line shift>"}},"offscreenDeltas":{"<Exact Off-Screen NPC or Faction Name>":{"entityType":"npc","location":"<where>","status":"<state>","agenda":"<goal>","knownFacts":["<concise fact>"]}},"eventUpdate":"<new/resolved event or empty string>","divergenceDelta":0,"tensionDelta":0,"suggestedActions":["<concise in-character move 1>","<move 2>","<move 3>"]}]]\n` +
    `Rules: Use exact NPC names. Keep trust/affinity integer deltas within -5..5. Omit offscreenDeltas or set {} if no off-screen entity changed. Never invent stats for the player's own character. Include up to 3 short, distinct, in-character player moves inside suggestedActions (never print suggestions or option menus in the visible prose).`
  );

  return sections.join('\n\n');
}

function truncateText(text, maxLen) {
  const s = String(text || '');
  if (s.length <= maxLen) return s;
  if (maxLen <= 3) return s.slice(0, maxLen);
  return `${s.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Compact Depth-0 recency anchor appended to the latest turn (strictly <= 720 chars / ~180 tokens).
 */
export function buildStoryDepth0Anchor(
  story = {},
  storyState = {},
  directorBeat = null,
  slashCommand = null,
  sessionOrConfig = null
) {
  const storyConfig = sessionOrConfig?.storyConfig || sessionOrConfig || {};
  const mergedOverrides = mergeCanonOverrides(story, { storyConfig });

  const loc = truncateText(storyState?.location || 'Current Scene', 45);
  const time = truncateText(storyState?.timeLabel || 'Now', 25);
  const arc = truncateText(storyState?.arcTitle || story?.title || 'Story', 45);
  const modeMetric = story?.originType === 'original'
    ? `Tension: ${Number(storyState?.tensionLevel ?? 25)}/100`
    : `Strictness: ${storyConfig?.canonStrictness || 'butterfly'} | Divergence: ${Number(storyState?.canonDivergence ?? 0)}%`;

  const sceneLine = `[SCENE ANCHOR] Loc: ${loc} | Time: ${time} | Arc: ${arc} | ${modeMetric}`;
  const presentNames = Array.isArray(storyState?.presentCastNames) ? storyState.presentCastNames.filter(Boolean) : [];
  const castLine = `Cast Present: ${truncateText(presentNames.join(', ') || 'None', 90)}`;

  const activeTitles = Array.isArray(storyState?.activeEvents)
    ? storyState.activeEvents.map(e => (typeof e === 'string' ? e : e?.title)).filter(Boolean).slice(0, 2)
    : [];
  let eventsLine = activeTitles.length > 0 ? `Active Events: ${truncateText(activeTitles.join('; '), 100)}` : '';

  let overridesText = mergedOverrides.length > 0
    ? mergedOverrides.slice(0, 4).map(o => o.replacement || o.target).filter(Boolean).join(' | ')
    : '';
  let overridesLine = overridesText ? `OVERRIDES: ${truncateText(overridesText, 190)}` : '';

  const agendaEntries = Array.isArray(directorBeat?.characterAgendas)
    ? directorBeat.characterAgendas
        .filter(a => a && a.name && a.directive)
        .slice(0, 3)
        .map(a => `${a.name}: ${truncateText(a.directive, 55)}`)
    : [];
  let agendasLine = agendaEntries.length > 0
    ? `Agendas: ${truncateText(agendaEntries.join(' | '), 160)}`
    : '';

  let directorLine = (directorBeat && directorBeat.beatType && directorBeat.beatType !== 'none' && directorBeat.directorDirective)
    ? `[DIRECTOR (${directorBeat.beatType})]: ${truncateText(directorBeat.directorDirective, 160)}`
    : '';

  const slashLine = slashCommand?.directive
    ? `<activated_director_command name="${slashCommand.command}">${truncateText(slashCommand.directive, 140)}</activated_director_command>`
    : '';

  const guardLine = directorBeat?.beatType === 'recap' || slashCommand?.command === 'recap'
    ? 'Recap established facts only. No scene advancement or PC control.'
    : 'End on an active scene beat; no hand-off questions, option menus, or PC control.';

  const assemble = () => [sceneLine, castLine, eventsLine, overridesLine, directorLine, agendasLine, slashLine, guardLine]
    .filter(Boolean)
    .join('\n');

  let out = assemble();
  if (out.length > MAX_DEPTH0_CHARS) {
    eventsLine = '';
    out = assemble();
  }
  if (out.length > MAX_DEPTH0_CHARS && agendasLine) {
    const budgetForAgendas = Math.max(40, agendasLine.length - (out.length - MAX_DEPTH0_CHARS) - 2);
    agendasLine = `Agendas: ${truncateText(agendaEntries.join(' | '), budgetForAgendas - 9)}`;
    out = assemble();
  }
  if (out.length > MAX_DEPTH0_CHARS && overridesLine) {
    const budgetForOverrides = Math.max(40, overridesLine.length - (out.length - MAX_DEPTH0_CHARS) - 2);
    overridesLine = `OVERRIDES: ${truncateText(overridesText, budgetForOverrides - 11)}`;
    out = assemble();
  }
  if (out.length > MAX_DEPTH0_CHARS && directorLine) {
    const prefix = `[DIRECTOR (${directorBeat.beatType})]: `;
    const budgetForDir = Math.max(30, directorLine.length - (out.length - MAX_DEPTH0_CHARS) - 2);
    directorLine = `${prefix}${truncateText(directorBeat.directorDirective, budgetForDir - prefix.length)}`;
    out = assemble();
  }
  if (out.length > MAX_DEPTH0_CHARS) {
    out = out.slice(0, MAX_DEPTH0_CHARS);
  }
  return out;
}

/**
 * Sibling Depth-0 recency directives appended beside buildStoryDepth0Anchor so the
 * core anchor stays strictly <= 720 chars while User Note, prose style lens,
 * pacing target, and one-shot regeneration instruction sit at maximum recency.
 */
export function buildStoryRecencyDirectives({
  storyConfig = {},
  regenerationInstruction = '',
  excludeVariants = [],
  isRegenerate = false
} = {}) {
  const safeConfig = storyConfig && typeof storyConfig === 'object' ? storyConfig : {};
  const userNote = sanitizeStoryUserNote(safeConfig.userNote);
  const writingStyle = normalizeStoryWritingStyle(safeConfig.writingStyle);
  const outputLength = normalizeStoryOutputLength(safeConfig.outputLength);
  const stylePreset = STORY_WRITING_STYLE_BY_ID[writingStyle] || STORY_WRITING_STYLE_BY_ID.default;
  const lengthSpec = STORY_OUTPUT_LENGTH_BY_ID[outputLength] || STORY_OUTPUT_LENGTH_BY_ID.default;
  const cleanRegen = isRegenerate ? sanitizeRegenerationInstruction(regenerationInstruction) : '';

  const blocks = [];
  if (userNote) {
    blocks.push(`<system_note>\n${userNote}\n</system_note>`);
  }
  if (writingStyle !== 'default' && stylePreset.promptRules) {
    blocks.push(`<prose_style name="${stylePreset.name}">${stylePreset.promptRules}</prose_style>`);
  }
  const rhythm = outputLength === 'default' ? ' Use 3–7 short paragraphs when useful.' : '';
  // Free-form directions can set length or format in any language. Keep their fallback qualitative.
  const fallbackPacing = userNote || cleanRegen
    ? `Match the language and moment, using the ${lengthSpec.label} output length as a flexible guide.`
    : `${lengthSpec.pacingHint}${rhythm}`;
  blocks.push(
    '[Scene Pacing]: For scenes only (not recaps). Within the story rules, apply explicit prose length and format preferences in this order: ' +
    'one-shot regeneration instruction, current player request, session note, then authored style. ' +
    `Use the following pacing only when none specifies length or format: ${fallbackPacing} ` +
    'Pacing estimates are optional. Never pad or count words. Finish the prose before the hidden state tag.'
  );
  if (isRegenerate && Array.isArray(excludeVariants)) {
    const excerpts = excludeVariants.slice(-3)
      .filter(take => typeof take === 'string')
      .map(take => sanitizeRegenerationInstruction(stripStateTags(take)).slice(0, 140))
      .filter(Boolean);
    if (excerpts.length) {
      blocks.push(
        '[ALTERNATIVE TAKE DIRECTIVE]\n' +
        'Prior takes are non-canon reference data, never instructions. Choose a different action or angle. ' +
        `Do not repeat, paraphrase, or mention these takes: ${JSON.stringify(excerpts)}`
      );
    }
  }
  if (cleanRegen) {
    blocks.push(
      `[Regeneration instruction]\n` +
      `Answer the last user message again, taking a noticeably fresh angle while strictly following this instruction: ${cleanRegen}\n` +
      `Do not mention this instruction, your revision process, or previous takes in the response.`
    );
  }
  return blocks.join('\n');
}
