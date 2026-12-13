import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseArgs, createEvalEnvironment, summarizeRun, summarizeSuite } from '../scripts/eval/run-eval.mjs';
import { parseTranscript } from '../scripts/eval/rescore.mjs';
import {
  aggregate,
  aggregateStorytellingChecks,
  aggregateSuiteMetrics,
  computeLatencyPercentiles,
  evaluateStorytellingChecks,
  percentile,
  replyMetrics,
  subjectOpenerRate
} from '../scripts/eval/metrics.mjs';
import { CHAT_SCENARIOS, SCENARIOS, STORY_SCENARIOS } from '../scripts/eval/scenarios.mjs';
import {
  buildArizeOtlpPayload,
  exportEvalToArize,
  resolveArizeConfig
} from '../scripts/eval/arize-export.mjs';

test('evaluation selectors reject typos, missing values and unsafe output labels', () => {
  const selected = parseArgs(['sample', '--only', 'mara,gojo', '--scenario', 'everyday']);
  assert.equal(selected.characters.length, 2);
  assert.equal(selected.scenarios.length, 1);
  assert.equal(parseArgs([]).characters.length, 3);
  for (const args of [['../escape'], ['--only'], ['--only', 'typo'], ['--unknown'], ['--scenario', 'everyday', '--scenario', 'everyday']]) {
    assert.throws(() => parseArgs(args));
  }
});

test('evaluation opts into Gemini while keeping database, mail and identity credentials isolated', () => {
  const directory = path.resolve('eval-test-fixture');
  const env = createEvalEnvironment(directory, {
    GEMINI_API_KEY: 'explicit-eval-key', TURSO_DATABASE_URL: 'libsql://production',
    TURSO_AUTH_TOKEN: 'cloud-token', SMTP_PASS: 'mail-secret', ADMIN_USERNAMES: 'owner',
    GEMINI_MODEL: 'explicit-model', DOTENV_CONFIG_PATH: 'production.env'
  }, { GEMINI_API_KEY: 'dotenv-key', GEMINI_MODEL: 'dotenv-model', TURSO_AUTH_TOKEN: 'another-cloud-token' });
  assert.equal(env.GEMINI_API_KEY, 'explicit-eval-key');
  assert.equal(env.GEMINI_MODEL, 'explicit-model');
  assert.equal(env.SQLITE_PATH, path.join(directory, 'universe.sqlite'));
  assert.equal(env.DOTENV_CONFIG_PATH, path.join(directory, 'unused.env'));
  assert.equal(env.NODE_ENV, 'test');
  for (const key of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'SMTP_PASS', 'ADMIN_USERNAMES']) assert.equal(env[key], '');
  assert.equal(createEvalEnvironment(directory, {}, { GEMINI_API_KEY: 'dotenv-key' }).GEMINI_API_KEY, 'dotenv-key');
  assert.throws(() => createEvalEnvironment(directory, {}, {}), /GEMINI_API_KEY/);
});

test('partial run statistics retain failures and count per-turn appraisal availability', () => {
  const run = summarizeRun({ character: 'Mara Voss', turns: [
    { reply: 'Mara Voss: "Fine."', ms: 100, error: null, rel: { affinity: 0 }, appraisalStatus: 'verified' },
    { reply: 'Mara Voss: "Okay."', ms: 300, error: null, rel: { affinity: 0 }, appraisalStatus: 'unavailable' },
    { reply: '', ms: 90000, error: 'timeout', rel: {} }
  ] });
  assert.equal(run.errors, 1);
  assert.equal(run.metrics.turns, 2);
  assert.equal(run.meanLatencyMs, 200);
  assert.equal(run.verifiedAppraisalCount, 1);
  assert.deepEqual(run.affinityPath, [0, 0, null]);
  assert.equal(run.turns.length, 3);
  assert.equal(aggregate([]).turns, 0);
});

test('speaker labels do not count as repetitive subject-action openings', () => {
  assert.equal(subjectOpenerRate(['Mara Voss: "Fine."', '*Mara shuts the ledger.*', '*She sets down the pen.*'], 'Mara Voss'), 2 / 3);
  assert.equal(replyMetrics('Mara Voss: "Do you feel tired?"').controlsUser, false);
  assert.equal(replyMetrics('*Mara watches you stand up from the bench.*').controlsUser, true);
});

test('saved transcripts rescore across CRLF and unknown failed-turn relationship values', () => {
  const text = '# Eval sample\n\n## Mara Voss - everyday\n\n**User:** Thanks.\n\nMara Voss: "Fine."\n\n' +
    '<sub>125 ms | affinity 0 | stage Stranger / Neutral | mood Calm</sub>\n\n**User:** ok\n\n> ERROR timeout\n\n' +
    '<sub>90000 ms | affinity ? | stage ? | mood ?</sub>\n';
  const [run] = parseTranscript(text.replace(/\n/g, '\r\n'));
  assert.equal(run.character, 'Mara Voss');
  assert.equal(run.scenario, 'everyday');
  assert.equal(run.turns[0].reply, 'Mara Voss: "Fine."');
  assert.equal(run.turns[0].ms, 125);
  assert.equal(run.turns[0].affinity, 0);
  assert.equal(run.turns[0].stage, 'Stranger / Neutral');
  assert.equal(run.turns[1].affinity, null);
  assert.equal(run.turns[1].error, true);
});

test('Story mode scenarios are included alongside Chat mode and filterable via --mode', () => {
  assert.ok(CHAT_SCENARIOS.length >= 3);
  assert.ok(STORY_SCENARIOS.length >= 2);
  assert.equal(SCENARIOS.length, CHAT_SCENARIOS.length + STORY_SCENARIOS.length);
  for (const s of CHAT_SCENARIOS) {
    assert.equal(s.mode, 'chat');
    assert.ok(s.turns.length >= 4);
  }
  for (const s of STORY_SCENARIOS) {
    assert.equal(s.mode, 'story');
    assert.ok(s.story && (s.story.id || s.story.create));
    assert.ok(s.turns.length >= 5);
  }

  const all = parseArgs([]);
  assert.equal(all.mode, 'all');
  assert.equal(all.scenarios.length, SCENARIOS.length);

  const storyOnly = parseArgs(['story-run', '--mode', 'story']);
  assert.equal(storyOnly.mode, 'story');
  assert.equal(storyOnly.scenarios.length, STORY_SCENARIOS.length);
  assert.ok(storyOnly.scenarios.every(s => s.mode === 'story'));

  const chatOnly = parseArgs(['chat-run', '--mode', 'chat']);
  assert.equal(chatOnly.mode, 'chat');
  assert.equal(chatOnly.scenarios.length, CHAT_SCENARIOS.length);
  assert.ok(chatOnly.scenarios.every(s => s.mode === 'chat'));

  const singleStory = parseArgs(['single', '--scenario', STORY_SCENARIOS[0].key]);
  assert.equal(singleStory.scenarios.length, 1);
  assert.equal(singleStory.scenarios[0].mode, 'story');

  assert.throws(() => parseArgs(['bad', '--mode', 'invalid']));
  assert.throws(() => parseArgs(['bad', '--mode']));
});

test('4 Storytelling & Agency checks evaluate proactive initiative, tie-breaker hand-offs, godmodding, and AI slop', () => {
  // 1. Clean proactive reply passes all 4 checks
  const cleanChat = evaluateStorytellingChecks(
    '*Mara slides a folded transit map across the counter and taps Fourth Street with her pen.*\n\n' +
    'Mara Voss: "Take the side alley behind the bakery. The main road is flooded."'
  );
  assert.equal(cleanChat.proactiveInitiative, true);
  assert.equal(cleanChat.noTieBreakerHandoff, true);
  assert.equal(cleanChat.noUserGodmodding, true);
  assert.equal(cleanChat.noAiSlop, true);
  assert.equal(cleanChat.passed, true);
  assert.deepEqual(cleanChat.failures, []);

  // Clean Story mode prose (unquoted narration + dialogue) passes all 4 checks
  const cleanStory = evaluateStorytellingChecks(
    'Ruby Hoshino grabs the dry-erase marker from the mirror ledge and underlines the final chorus. ' +
    '"We keep the chorus and cut the slow bridge—we have three minutes."\n\n' +
    'Aqua pauses the review monitor on a wide shot. "If you cut the bridge, Kana\'s crossover lands off-frame."'
  );
  assert.equal(cleanStory.passed, true);

  // 2. Passive reply fails proactiveInitiative
  const passive = evaluateStorytellingChecks('*Mara waits patiently for you to speak.*\n\nMara Voss: "Okay."');
  assert.equal(passive.proactiveInitiative, false);
  assert.equal(passive.passed, false);
  assert.ok(passive.failures.includes('proactiveInitiative'));

  // 3. Assistant tie-breaker hand-off fails noTieBreakerHandoff
  const handoff = evaluateStorytellingChecks(
    '*Mara sets the ledger down on the desk.*\n\nMara Voss: "We can check the vault or call security. What would you like to do next?"'
  );
  assert.equal(handoff.proactiveInitiative, true);
  assert.equal(handoff.noTieBreakerHandoff, false);
  assert.equal(handoff.passed, false);
  assert.ok(handoff.signals.tieBreakerHits.length >= 1);

  const handoffDeferral = evaluateStorytellingChecks(
    'Ruby taps the set list. "We could run the intro or the chorus—it\'s up to you, the choice is yours."'
  );
  assert.equal(handoffDeferral.noTieBreakerHandoff, false);
  assert.equal(handoffDeferral.passed, false);

  // 4. User godmodding fails noUserGodmodding (both *narration* and unquoted Story prose)
  const godmodAction = evaluateStorytellingChecks(
    '*Mara hands you the key. You nod slowly and step toward the heavy vault door.*'
  );
  assert.equal(godmodAction.noUserGodmodding, false);
  assert.equal(godmodAction.passed, false);

  const godmodSpeech = evaluateStorytellingChecks(
    'Tomas unlocks the grate and glances back. You whisper that you saw someone near the elevator.'
  );
  assert.equal(godmodSpeech.noUserGodmodding, false);
  assert.equal(godmodSpeech.passed, false);

  const godmodDecision = evaluateStorytellingChecks(
    'Mara opens the folder. You decide to trust her and reach for the ledger.'
  );
  assert.equal(godmodDecision.noUserGodmodding, false);
  assert.equal(godmodDecision.passed, false);

  // Dialogue mentioning "you feel" or "you decide" in a character's own question is not narration godmodding
  const dialogueNotGodmod = evaluateStorytellingChecks(
    '*Mara flips open the index and points to page four.*\n\nMara Voss: "Before we head down, do you feel steady enough for the stairs?"'
  );
  assert.equal(dialogueNotGodmod.noUserGodmodding, true);
  assert.equal(dialogueNotGodmod.passed, true);

  // 5. AI-slop templates & clichés fail noAiSlop
  const slopPhrase = evaluateStorytellingChecks(
    '*Mara opens the door. A wave of unspoken tension hangs heavy in the air.*\n\nMara Voss: "Let\'s check the ledger."'
  );
  assert.equal(slopPhrase.noAiSlop, false);
  assert.equal(slopPhrase.passed, false);
  assert.ok(slopPhrase.signals.slopHits.length >= 1);

  const slopTemplate = evaluateStorytellingChecks(
    'Mara grabs the flashlight. It wasn\'t just a power outage—it was a warning.'
  );
  assert.equal(slopTemplate.noAiSlop, false);
  assert.equal(slopTemplate.passed, false);
});

test('pass-rate aggregation requires all 4 checks to pass and computes per-check & suite rollups', () => {
  const passReply = '*Mara unlocks the cabinet and pulls out the 1998 deed.*\n\nMara Voss: "Here—check the signature line."';
  const handoffReply = '*Mara unlocks the cabinet.*\n\nMara Voss: "What would you like to do?"';
  const slopReply = '*Mara opens the cabinet; a deafening silence fills the hall.*\n\nMara Voss: "Let\'s look inside."';
  const godmodReply = '*Mara opens the cabinet. You smile and take the folder from her hands.*';

  const checks = [passReply, handoffReply, slopReply, godmodReply].map(r => evaluateStorytellingChecks(r));
  const agg = aggregateStorytellingChecks(checks);
  assert.equal(agg.evaluatedTurns, 4);
  assert.equal(agg.passedTurns, 1);
  assert.equal(agg.overallPassRate, 0.25);
  assert.equal(agg.checkPassRates.proactiveInitiative, 1);
  assert.equal(agg.checkPassRates.noTieBreakerHandoff, 0.75);
  assert.equal(agg.checkPassRates.noUserGodmodding, 0.75);
  assert.equal(agg.checkPassRates.noAiSlop, 0.75);

  const chatRun = summarizeRun({
    mode: 'chat',
    character: 'Mara Voss',
    scenario: 'everyday',
    turns: [
      { message: 'm1', reply: passReply, ms: 200, error: null, rel: { affinity: 0 }, checks: checks[0] },
      { message: 'm2', reply: handoffReply, ms: 600, error: null, rel: { affinity: 0 }, checks: checks[1] }
    ]
  });
  const storyRun = summarizeRun({
    mode: 'story',
    character: 'Oshi no Ko',
    scenario: 'story-rehearsal-crisis',
    turns: [
      { message: 's1', reply: passReply, ms: 1200, error: null, rel: {}, checks: checks[0] },
      { message: 's2', reply: slopReply, ms: 400, error: null, rel: {}, checks: checks[2] }
    ]
  });

  assert.equal(chatRun.storytellingPassRate, 0.5);
  assert.equal(storyRun.storytellingPassRate, 0.5);
  assert.equal(chatRun.p95LatencyMs, 600);
  assert.equal(storyRun.p95LatencyMs, 1200);

  const suite = summarizeSuite([chatRun, storyRun]);
  assert.equal(suite.totalTurns, 4);
  assert.equal(suite.okTurns, 4);
  assert.equal(suite.storytellingEval.passedTurns, 2);
  assert.equal(suite.storytellingEval.overallPassRate, 0.5);
  assert.equal(suite.p95LatencyMs, 1200);
  assert.equal(suite.byMode.chat.runs, 1);
  assert.equal(suite.byMode.story.runs, 1);
  assert.equal(suite.byMode.chat.storytellingEval.overallPassRate, 0.5);
  assert.equal(suite.byMode.story.storytellingEval.overallPassRate, 0.5);
  assert.deepEqual(aggregateSuiteMetrics([]).latencyPercentiles, { count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 });
});

test('latency percentile calculations handle empty, single, and multi-sample distributions', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([250], 95), 250);
  // 20 sorted values 100..2000 -> p50 = 1000, p95 = 1900, p99 = 2000
  const samples = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
  const stats = computeLatencyPercentiles(samples);
  assert.equal(stats.count, 20);
  assert.equal(stats.p50, 1000);
  assert.equal(stats.p95, 1900);
  assert.equal(stats.p99, 2000);
  assert.equal(stats.max, 2000);
  assert.equal(stats.mean, 1050);
});

test('Arize AX export safely no-ops when credentials are absent and emits OTLP spans when configured', async () => {
  // Missing credentials -> disabled, zero network calls
  assert.equal(resolveArizeConfig({}, {}).enabled, false);
  assert.equal(resolveArizeConfig({ ARIZE_SPACE_ID: 'space-only' }, {}).enabled, false);
  assert.equal(resolveArizeConfig({ ARIZE_API_KEY: 'key-only' }, {}).enabled, false);

  let fetchCalled = false;
  const noopResult = await exportEvalToArize(
    { label: 'offline', runs: [] },
    {
      env: {},
      dotenv: {},
      fetchImpl: async () => {
        fetchCalled = true;
        return { ok: true, status: 200 };
      }
    }
  );
  assert.equal(fetchCalled, false);
  assert.equal(noopResult.exported, false);
  assert.equal(noopResult.skipped, true);
  assert.equal(noopResult.reason, 'missing_credentials');
  assert.equal(noopResult.spanCount, 0);

  // Configured credentials -> sends OTLP/HTTP JSON with space_id & api_key headers
  const sampleRun = summarizeRun({
    mode: 'story',
    character: 'Oshi no Ko',
    scenario: 'story-rehearsal-crisis',
    turns: [
      {
        message: 'Hmm.',
        reply: 'Ruby grabs the marker and circles the chorus. "We run the chorus now."',
        ms: 420,
        error: null,
        rel: {}
      }
    ]
  });
  const sampleSummary = {
    label: 'ci-smoke',
    model: 'gemini-3.5-flash-lite',
    status: 'completed',
    runs: [sampleRun],
    suite: summarizeSuite([sampleRun])
  };

  const cfg = resolveArizeConfig(
    { ARIZE_SPACE_ID: 'sp_123', ARIZE_API_KEY: 'ak_456', ARIZE_PROJECT_NAME: 'story-eval-proj' },
    {}
  );
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.projectName, 'story-eval-proj');

  const payload = buildArizeOtlpPayload(sampleSummary, cfg);
  const spans = payload.resourceSpans[0].scopeSpans[0].spans;
  // 1 suite root span + 1 run span + 1 turn span = 3 spans
  assert.equal(spans.length, 3);
  assert.equal(spans[0].name, 'eval.suite.ci-smoke');
  assert.equal(spans[1].name, 'eval.run.story.story-rehearsal-crisis');
  assert.equal(spans[2].name, 'eval.turn.1');

  let capturedRequest = null;
  const okExport = await exportEvalToArize(sampleSummary, {
    env: { ARIZE_SPACE_ID: 'sp_123', ARIZE_API_KEY: 'ak_456', ARIZE_PROJECT_NAME: 'story-eval-proj' },
    fetchImpl: async (url, init) => {
      capturedRequest = { url, init };
      return { ok: true, status: 200 };
    }
  });
  assert.equal(okExport.exported, true);
  assert.equal(okExport.skipped, false);
  assert.equal(okExport.spanCount, 3);
  assert.equal(okExport.projectName, 'story-eval-proj');
  assert.equal(capturedRequest.url, 'https://otlp.arize.com/v1/traces');
  assert.equal(capturedRequest.init.headers.space_id, 'sp_123');
  assert.equal(capturedRequest.init.headers.api_key, 'ak_456');

  // Network/HTTP failure is caught cleanly without throwing
  const failExport = await exportEvalToArize(sampleSummary, {
    env: { ARIZE_SPACE_ID: 'sp_123', ARIZE_API_KEY: 'ak_456' },
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => 'service unavailable' })
  });
  assert.equal(failExport.exported, false);
  assert.equal(failExport.skipped, false);
  assert.equal(failExport.status, 503);
  assert.match(failExport.error, /503/);
});
