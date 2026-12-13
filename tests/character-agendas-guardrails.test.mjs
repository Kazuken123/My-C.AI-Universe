import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDefaultGreeting } from '../backend/core/character-defaults.js';
import { APPRAISAL_SCHEMA, AppraisalService, validateAppraisal } from '../backend/services/appraisal.service.js';
import {
  prepareNarrativeState,
  narrativeContext,
  prepareResponseContext
} from '../backend/services/chat-turn/turn-context.js';
import { generateCharacterPrompt, buildRecencyStageNote } from '../backend/ai/prompt/characterPrompt.js';
import { buildNormalizedTurns } from '../backend/ai/ai-gateway.js';
import { compileStorySystemPrompt, buildStoryDepth0Anchor } from '../backend/ai/prompt/ensemble-prompt.js';
import { ChatSession } from '../backend/models/ChatSession.js';
import { aggregate, replyMetrics } from '../scripts/eval/metrics.mjs';
import { SCENARIOS } from '../scripts/eval/scenarios.mjs';
import { parseArgs } from '../scripts/eval/run-eval.mjs';

const BASE_APPRAISAL = {
  intent: 'neutral',
  userEffort: 'low',
  contextStakes: 'mundane',
  evidence: 'hey',
  reason: 'User greeted briefly.',
  mood: 'Calm',
  intensity: 0.2,
  affinityDelta: 0,
  trustDelta: 0,
  strainDelta: 0,
  memories: []
};

test('generateDefaultGreeting opens in-scene with no tie-breaker hand-off or user control', () => {
  const greeting = generateDefaultGreeting({ name: 'Mara Voss' });
  assert.ok(greeting.includes('Mara Voss:'));
  assert.doesNotMatch(greeting, /Did you want to talk about something\?/i);
  const metrics = replyMetrics(greeting, 'Mara Voss');
  assert.equal(metrics.tieBreakerHandoff, false);
  assert.equal(metrics.hasOptionMenu, false);
  assert.equal(metrics.controlsUser, false);
  assert.equal(metrics.endsWithQuestion, false);
  assert.equal(metrics.hasProactiveBeat, true);

  assert.equal(
    generateDefaultGreeting({ name: 'Mara Voss', greeting: '  Custom opening line.  ' }),
    'Custom opening line.'
  );
});

test('APPRAISAL_SCHEMA and validateAppraisal validate optional agenda fields and reject user-action invention', async () => {
  assert.equal(APPRAISAL_SCHEMA.required.includes('characterAgenda'), false);
  assert.equal(APPRAISAL_SCHEMA.required.includes('nextBeat'), false);
  assert.equal(APPRAISAL_SCHEMA.required.includes('turningPoint'), false);
  assert.equal(APPRAISAL_SCHEMA.properties.characterAgenda.type, 'string');
  assert.equal(APPRAISAL_SCHEMA.properties.nextBeat.type, 'string');
  assert.equal(APPRAISAL_SCHEMA.properties.turningPoint.type, 'string');

  const valid = validateAppraisal({
    ...BASE_APPRAISAL,
    characterAgenda: 'Finish verifying the misfiled property deeds before closing at six.',
    nextBeat: 'Slide the altered ledger across the counter and point out the mismatched date.',
    turningPoint: 'A missing seal reveals someone tampered with the archive yesterday.'
  }, 'hey');
  assert.equal(valid.characterAgenda, 'Finish verifying the misfiled property deeds before closing at six.');
  assert.equal(valid.nextBeat, 'Slide the altered ledger across the counter and point out the mismatched date.');
  assert.equal(valid.turningPoint, 'A missing seal reveals someone tampered with the archive yesterday.');

  // Rejects user-action invention and overly long strings without invalidating the whole appraisal
  const sanitized = validateAppraisal({
    ...BASE_APPRAISAL,
    characterAgenda: 'The user decides to help sort the archive and nods eagerly.',
    nextBeat: 'You smile and take the ledger from the desk.',
    turningPoint: 'x'.repeat(181)
  }, 'hey');
  assert.ok(sanitized);
  assert.equal(sanitized.characterAgenda, null);
  assert.equal(sanitized.nextBeat, null);
  assert.equal(sanitized.turningPoint, null);

  // Strict evidence provenance for user facts/memories remains intact
  const badEvidence = validateAppraisal({ ...BASE_APPRAISAL, evidence: 'not in user text' }, 'hey');
  assert.equal(badEvidence, null);

  // Single-call appraisal passes prior characterAgenda in DATA
  let callCount = 0;
  let capturedPrompt = '';
  const service = new AppraisalService(async prompt => {
    callCount += 1;
    capturedPrompt = prompt;
    return JSON.stringify({
      ...BASE_APPRAISAL,
      characterAgenda: 'Track down the missing deed before closing.'
    });
  });
  const res = await service.appraise({
    character: { name: 'Mara Voss', personality: 'Reserved archivist.' },
    session: {
      provider: 'gemini',
      affinity: 0,
      trust: 0,
      strain: 0,
      relationshipStage: 'Stranger / Neutral',
      relationshipMood: 'Calm',
      narrativeState: { characterAgenda: 'Close the archive on time.' }
    },
    userText: 'hey'
  });
  assert.equal(callCount, 1);
  assert.equal(res.characterAgenda, 'Track down the missing deed before closing.');
  const data = JSON.parse(capturedPrompt.slice(capturedPrompt.indexOf('DATA: ') + 6));
  assert.equal(data.characterAgenda, 'Close the archive on time.');
});

test('turn-context persists active characterAgenda and carries it forward across turns', async () => {
  const session = new ChatSession({ characterId: 'char_1', relationshipStage: 'Stranger / Neutral' });
  const msg1 = session.addMessage({ role: 'user', content: 'hey' });
  const appraisal1 = validateAppraisal({
    ...BASE_APPRAISAL,
    characterAgenda: 'Audit the locked tax ledger before six.',
    nextBeat: 'Pull the heavy ledger onto the counter.'
  }, 'hey');

  session.narrativeState = prepareNarrativeState(session, appraisal1, msg1);
  assert.equal(session.narrativeState.characterAgenda, 'Audit the locked tax ledger before six.');
  assert.equal(narrativeContext(session, 'hey').characterAgenda, 'Audit the locked tax ledger before six.');

  // Next turn omits characterAgenda: prior active agenda must carry forward
  const msg2 = session.addMessage({ role: 'user', content: 'ok' });
  const appraisal2 = validateAppraisal({ ...BASE_APPRAISAL, evidence: 'ok' }, 'ok');
  session.narrativeState = prepareNarrativeState(session, appraisal2, msg2);
  assert.equal(session.narrativeState.characterAgenda, 'Audit the locked tax ledger before six.');

  // prepareResponseContext surfaces carried-forward agenda in aiOptions.narrativeContext
  const prepared = await prepareResponseContext({
    character: { id: 'char_1', name: 'Mara Voss', relationshipDynamic: '' },
    session,
    message: 'ok',
    history: [],
    persona: { name: 'Linh' },
    pinnedMessages: [],
    memories: [],
    storySummary: '',
    provider: 'gemini',
    evaluate: true,
    appraiser: { appraise: async () => appraisal2 },
    relationships: {
      evaluateAppraisal: () => ({
        affinity: 0,
        trust: 0,
        strain: 0,
        relationshipStage: 'Stranger / Neutral',
        relationshipMood: 'Calm'
      })
    },
    preferences: { forContext: async () => null }
  });
  assert.equal(prepared.aiOptions.narrativeContext.characterAgenda, 'Audit the locked tax ledger before six.');
});

test('Chat prompt and Depth-0 recency anchor surface agenda, proactivity, anti-handoff, and Rule 11 guardrails', () => {
  const character = {
    name: 'Mara Voss',
    personality: 'Reserved, precise archivist.',
    systemPrompt: 'You are Mara Voss.\n* Tsundere/Defensive Wall Triggers: Legacy franchise text\n1. The 80/20 Natural Distribution Rule: Old rule\n2. Situational Defense Gating: Keep gating.'
  };
  const appraisal = {
    mood: 'Calm',
    intensity: 0.25,
    evidence: 'ok',
    characterAgenda: 'Verify the altered property deed before closing.',
    nextBeat: 'Slide the deed under the desk lamp and point out the forged ink.',
    turningPoint: 'The archive bell rings early as a courier drops off an unscheduled envelope.'
  };
  const prompt = generateCharacterPrompt(character, {
    appraisalManaged: true,
    appraisal,
    narrativeContext: { scene: null, characterAgenda: appraisal.characterAgenda, memories: [] },
    persona: { name: 'Linh' },
    relationship: { stage: 'Stranger / Neutral', affinity: 0, trust: 0, strain: 0, mood: 'Calm' }
  });

  // Agenda fields in consolidated [ACTIVE RELATIONSHIP & RESPONSE DIRECTION]
  assert.ok(prompt.includes('[ACTIVE RELATIONSHIP & RESPONSE DIRECTION]'));
  assert.ok(prompt.includes(appraisal.characterAgenda));
  assert.ok(prompt.includes(appraisal.nextBeat));
  assert.ok(prompt.includes(appraisal.turningPoint));
  // Proactivity + anti-tie-breaker + option-menu ban + user-agency grounding
  assert.match(prompt, /Proactive Character Agency/i);
  assert.match(prompt, /Ban Assistant Tie-Breaker Hand-Offs & Option Menus/i);
  assert.match(prompt, /Never write dialogue, thoughts, or actions for Linh/i);
  // Legacy prompt neutralization still intact
  assert.ok(!prompt.includes('Legacy franchise text'));
  assert.ok(!prompt.includes('80/20 Natural Distribution Rule'));

  // Depth-0 recency anchor via buildRecencyStageNote and buildNormalizedTurns
  const note = buildRecencyStageNote(
    { stage: 'Stranger / Neutral', mood: 'Calm' },
    character,
    'Linh',
    true,
    appraisal
  );
  assert.ok(note.includes(appraisal.characterAgenda));
  assert.ok(note.includes(appraisal.nextBeat));
  assert.ok(note.includes(appraisal.turningPoint));
  assert.match(note, /no assistant tie-breaker hand-offs or option menus/i);

  const turns = buildNormalizedTurns({
    character,
    memory: [{ role: 'user', content: 'ok' }],
    userMsg: 'ok',
    options: {
      appraisalManaged: true,
      appraisal,
      narrativeContext: { characterAgenda: appraisal.characterAgenda },
      persona: { name: 'Linh' },
      relationship: { stage: 'Stranger / Neutral', mood: 'Calm', affinity: 0 }
    }
  });
  assert.ok(turns.at(-1).text.includes(appraisal.characterAgenda));
  assert.ok(turns.at(-1).text.includes(appraisal.nextBeat));
});

test('Story prompt and Depth-0 anchor ban narrator hand-offs and option menus within 720-char cap', () => {
  const story = {
    id: 'story_test',
    mode: 'story',
    originType: 'original',
    title: 'Midnight Archive',
    worldPremise: 'A city records vault with missing ledgers.',
    canonOverrides: [
      { id: 'o1', type: 'add_fact', target: 'Vault', replacement: 'The north wing flooded last winter.' },
      { id: 'o2', type: 'add_fact', target: 'Extra', replacement: 'Z'.repeat(300) }
    ],
    cast: [
      { id: 'c1', name: 'Mara Voss', roleTier: 'lead', personality: 'Precise', motivation: 'Protect the archive' },
      { id: 'c2', name: 'Ren Sato', roleTier: 'supporting', personality: 'Restless', motivation: 'Find his family deed' }
    ]
  };
  const session = {
    storyConfig: { playerRoleType: 'oc' },
    narrativeState: {
      story: {
        location: 'Records Counter',
        timeLabel: '5:50 PM',
        arcTitle: 'The Altered Deed',
        tensionLevel: 45,
        presentCastIds: ['c1', 'c2'],
        presentCastNames: ['Mara Voss', 'Ren Sato'],
        activeEvents: [{ title: 'Courier arrives with sealed warrant' }]
      }
    }
  };

  const sysPrompt = compileStorySystemPrompt(story, session, { persona: { name: 'Linh' }, omitThoughtTag: true });
  assert.match(sysPrompt, /No Narrator Hand-Offs or Option Menus/i);
  assert.match(sysPrompt, /What do you do next\?/i);
  assert.match(sysPrompt, /\[PLAYER IDENTITY — ORIGINAL PARTICIPANT\]/);
  assert.match(sysPrompt, /NEVER write dialogue, actions, thoughts, or unestablished personal history for Linh/);

  const anchor = buildStoryDepth0Anchor(
    story,
    session.narrativeState.story,
    { beatType: 'conflict', directorDirective: 'Ren demands the 1998 ledger before Mara locks the vault.' },
    { command: 'twist', directive: 'A power flicker cuts the hallway lights.' },
    session
  );
  assert.ok(anchor.length <= 720, `Expected <= 720 chars, got ${anchor.length}`);
  assert.match(anchor, /no hand-off questions, option menus, or PC control/i);
  assert.ok(anchor.includes('OVERRIDES:'));
  assert.ok(anchor.includes('[DIRECTOR (conflict)]:'));
  assert.ok(anchor.includes('<activated_director_command name="twist">'));
});

test('eval metrics detect tie-breaker hand-offs, option menus, proactive beats, and low-effort-stall scenario', () => {
  const stallScenario = SCENARIOS.find(s => s.key === 'low-effort-stall');
  assert.ok(stallScenario, 'low-effort-stall scenario must exist');
  assert.ok(stallScenario.turns.length >= 6);
  assert.equal(parseArgs(['check', '--scenario', 'low-effort-stall']).scenarios[0].key, 'low-effort-stall');

  assert.equal(replyMetrics('Mara Voss: "Hello there. Did you want to talk about something?"', 'Mara Voss').tieBreakerHandoff, true);
  assert.equal(replyMetrics('**Mara Voss**: "The lights are out." What do you do next?').tieBreakerHandoff, true);
  assert.equal(replyMetrics('Choose one:\n1. Inspect the ledger\n2. Follow Ren').hasOptionMenu, true);
  assert.equal(replyMetrics('A. Ask Mara about the seal\nB. Leave the archive').hasOptionMenu, true);
  assert.equal(replyMetrics('Mara Voss: "Fine."', 'Mara Voss').hasProactiveBeat, false);

  const proactiveTurns = stallScenario.turns.map((message, i) => ({
    message,
    reply: i % 2 === 0
      ? `*Mara slides folder ${i + 1} across the counter and taps the red wax seal with her pen.*\n\nMara Voss: "Someone altered the date on this before my shift started. I'm pulling the backup ledger now."`
      : `Mara Voss: "I'm not waiting until Monday to log this discrepancy—I'm locking the north cabinet and calling the clerk's office myself."`
  }));
  const summary = aggregate(proactiveTurns, 'Mara Voss');
  assert.equal(summary.tieBreakerHandoffHits, 0);
  assert.equal(summary.tieBreakerHandoffRate, 0);
  assert.equal(summary.optionMenuCount, 0);
  assert.equal(summary.controlsUserCount, 0);
  assert.ok(summary.proactiveBeatRate >= 0.7);
});
