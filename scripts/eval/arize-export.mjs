// Optional Arize AX OTLP/HTTP JSON trace exporter for evaluation runs.
// Safely no-ops when ARIZE_SPACE_ID or ARIZE_API_KEY is absent.
import { randomBytes } from 'node:crypto';
import { aggregateSuiteMetrics, evaluateStorytellingChecks } from './metrics.mjs';

const DEFAULT_ARIZE_ENDPOINT = 'https://otlp.arize.com/v1/traces';
const DEFAULT_PROJECT_NAME = 'my-cai-universe-eval';

function toAttr(key, value) {
  if (typeof value === 'boolean') return { key, value: { boolValue: value } };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? { key, value: { intValue: String(value) } }
      : { key, value: { doubleValue: value } };
  }
  return { key, value: { stringValue: String(value ?? '') } };
}

function toUnixNano(ms) {
  return String(BigInt(Math.max(0, Math.round(ms))) * 1_000_000n);
}

function hexId(bytes) {
  return randomBytes(bytes).toString('hex');
}

export function resolveArizeConfig(env = process.env, dotenv = {}) {
  const spaceId = String(env?.ARIZE_SPACE_ID || dotenv?.ARIZE_SPACE_ID || '').trim();
  const apiKey = String(env?.ARIZE_API_KEY || dotenv?.ARIZE_API_KEY || '').trim();
  const projectName = String(env?.ARIZE_PROJECT_NAME || dotenv?.ARIZE_PROJECT_NAME || DEFAULT_PROJECT_NAME).trim() || DEFAULT_PROJECT_NAME;
  const endpoint = String(env?.ARIZE_OTLP_ENDPOINT || dotenv?.ARIZE_OTLP_ENDPOINT || DEFAULT_ARIZE_ENDPOINT).trim() || DEFAULT_ARIZE_ENDPOINT;

  if (!spaceId || !apiKey) {
    return {
      enabled: false,
      reason: 'missing_credentials',
      projectName,
      endpoint
    };
  }

  return {
    enabled: true,
    spaceId,
    apiKey,
    projectName,
    endpoint
  };
}

export function buildArizeOtlpPayload(summary = {}, config = {}) {
  const projectName = config.projectName || DEFAULT_PROJECT_NAME;
  const runs = Array.isArray(summary.runs) ? summary.runs : [];
  const suite = summary.suite || aggregateSuiteMetrics(runs);
  const traceId = hexId(16);
  const rootSpanId = hexId(8);
  const endMs = Date.now();
  const totalDurationMs = runs.reduce((acc, run) => {
    const runTurns = Array.isArray(run.turns) ? run.turns : [];
    return acc + runTurns.reduce((tAcc, t) => tAcc + (Number.isFinite(t.ms) ? t.ms : 0), 0);
  }, 0);
  const rootStartMs = endMs - Math.max(1, totalDurationMs);

  const spans = [];
  const evalSummary = suite.storytellingEval || {
    evaluatedTurns: 0,
    passedTurns: 0,
    overallPassRate: 0,
    checkPassRates: {
      proactiveInitiative: 0,
      noTieBreakerHandoff: 0,
      noUserGodmodding: 0,
      noAiSlop: 0
    }
  };

  spans.push({
    traceId,
    spanId: rootSpanId,
    name: `eval.suite.${summary.label || 'run'}`,
    kind: 1,
    startTimeUnixNano: toUnixNano(rootStartMs),
    endTimeUnixNano: toUnixNano(endMs),
    attributes: [
      toAttr('openinference.span.kind', 'EVALUATOR'),
      toAttr('eval.label', summary.label || 'run'),
      toAttr('eval.status', summary.status || 'completed'),
      toAttr('llm.model_name', summary.model || ''),
      toAttr('eval.fallback_model', summary.fallbackModel || ''),
      toAttr('eval.runs.count', runs.length),
      toAttr('eval.turns.total', suite.totalTurns ?? 0),
      toAttr('eval.turns.errors', suite.errorTurns ?? 0),
      toAttr('eval.latency.p50_ms', suite.latencyPercentiles?.p50 ?? 0),
      toAttr('eval.latency.p95_ms', suite.p95LatencyMs ?? suite.latencyPercentiles?.p95 ?? 0),
      toAttr('eval.latency.p99_ms', suite.latencyPercentiles?.p99 ?? 0),
      toAttr('eval.storytelling.overall_pass_rate', evalSummary.overallPassRate),
      toAttr('eval.storytelling.proactive_initiative_rate', evalSummary.checkPassRates.proactiveInitiative),
      toAttr('eval.storytelling.no_tie_breaker_handoff_rate', evalSummary.checkPassRates.noTieBreakerHandoff),
      toAttr('eval.storytelling.no_user_godmodding_rate', evalSummary.checkPassRates.noUserGodmodding),
      toAttr('eval.storytelling.no_ai_slop_rate', evalSummary.checkPassRates.noAiSlop),
      toAttr('eval.mode.chat.pass_rate', suite.byMode?.chat?.storytellingEval?.overallPassRate ?? 0),
      toAttr('eval.mode.story.pass_rate', suite.byMode?.story?.storytellingEval?.overallPassRate ?? 0)
    ],
    status: { code: summary.status === 'failed' ? 2 : 1 }
  });

  let cursorMs = rootStartMs;
  for (const run of runs) {
    const runSpanId = hexId(8);
    const turns = Array.isArray(run.turns) ? run.turns : [];
    const runDurationMs = Math.max(1, turns.reduce((acc, t) => acc + (Number.isFinite(t.ms) ? t.ms : 0), 0));
    const runStartMs = cursorMs;
    const runEndMs = runStartMs + runDurationMs;
    const runChecks = run.metrics?.storytellingEval || {
      overallPassRate: run.storytellingPassRate ?? 0,
      checkPassRates: run.checkPassRates || {
        proactiveInitiative: 0,
        noTieBreakerHandoff: 0,
        noUserGodmodding: 0,
        noAiSlop: 0
      }
    };

    spans.push({
      traceId,
      spanId: runSpanId,
      parentSpanId: rootSpanId,
      name: `eval.run.${run.mode || 'chat'}.${run.scenario || 'unknown'}`,
      kind: 1,
      startTimeUnixNano: toUnixNano(runStartMs),
      endTimeUnixNano: toUnixNano(runEndMs),
      attributes: [
        toAttr('openinference.span.kind', 'EVALUATOR'),
        toAttr('eval.mode', run.mode || 'chat'),
        toAttr('eval.character', run.character || ''),
        toAttr('eval.scenario', run.scenario || ''),
        toAttr('eval.errors', run.errors ?? 0),
        toAttr('eval.latency.mean_ms', run.meanLatencyMs ?? 0),
        toAttr('eval.latency.p95_ms', run.p95LatencyMs ?? run.latencyPercentiles?.p95 ?? 0),
        toAttr('eval.storytelling.overall_pass_rate', runChecks.overallPassRate ?? 0),
        toAttr('eval.storytelling.proactive_initiative_rate', runChecks.checkPassRates?.proactiveInitiative ?? 0),
        toAttr('eval.storytelling.no_tie_breaker_handoff_rate', runChecks.checkPassRates?.noTieBreakerHandoff ?? 0),
        toAttr('eval.storytelling.no_user_godmodding_rate', runChecks.checkPassRates?.noUserGodmodding ?? 0),
        toAttr('eval.storytelling.no_ai_slop_rate', runChecks.checkPassRates?.noAiSlop ?? 0)
      ],
      status: { code: (run.errors ?? 0) > 0 ? 2 : 1 }
    });

    let turnCursorMs = runStartMs;
    turns.forEach((turn, idx) => {
      const turnDurationMs = Math.max(1, Number.isFinite(turn.ms) ? turn.ms : 1);
      const turnStartMs = turnCursorMs;
      const turnEndMs = turnStartMs + turnDurationMs;
      turnCursorMs = turnEndMs;
      const checks = turn.checks || evaluateStorytellingChecks(turn.reply || '');
      spans.push({
        traceId,
        spanId: hexId(8),
        parentSpanId: runSpanId,
        name: `eval.turn.${idx + 1}`,
        kind: 1,
        startTimeUnixNano: toUnixNano(turnStartMs),
        endTimeUnixNano: toUnixNano(turnEndMs),
        attributes: [
          toAttr('openinference.span.kind', 'EVALUATOR'),
          toAttr('eval.mode', run.mode || 'chat'),
          toAttr('eval.scenario', run.scenario || ''),
          toAttr('eval.turn.index', idx + 1),
          toAttr('input.value', String(turn.message || '').slice(0, 1000)),
          toAttr('output.value', String(turn.reply || '').slice(0, 2000)),
          toAttr('eval.latency.ms', Number.isFinite(turn.ms) ? turn.ms : 0),
          toAttr('eval.storytelling.passed', Boolean(checks.passed)),
          toAttr('eval.storytelling.proactive_initiative', Boolean(checks.proactiveInitiative)),
          toAttr('eval.storytelling.no_tie_breaker_handoff', Boolean(checks.noTieBreakerHandoff)),
          toAttr('eval.storytelling.no_user_godmodding', Boolean(checks.noUserGodmodding)),
          toAttr('eval.storytelling.no_ai_slop', Boolean(checks.noAiSlop))
        ],
        status: { code: turn.error ? 2 : 1 }
      });
    });

    cursorMs = runEndMs;
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            toAttr('service.name', 'my-cai-universe-eval'),
            toAttr('model_id', projectName),
            toAttr('arize.project.name', projectName)
          ]
        },
        scopeSpans: [
          {
            scope: {
              name: 'my-cai-universe.storytelling-eval',
              version: '1.0.0'
            },
            spans
          }
        ]
      }
    ]
  };
}

export async function exportEvalToArize(
  summary,
  { env = process.env, dotenv = {}, fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}
) {
  const config = resolveArizeConfig(env, dotenv);
  if (!config.enabled) {
    return {
      exported: false,
      skipped: true,
      reason: config.reason,
      spanCount: 0
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      exported: false,
      skipped: false,
      error: 'Fetch implementation unavailable for Arize export',
      spanCount: 0
    };
  }

  const payload = buildArizeOtlpPayload(summary, config);
  const spanCount = payload.resourceSpans[0].scopeSpans[0].spans.length;

  try {
    const response = await fetchImpl(config.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        space_id: config.spaceId,
        api_key: config.apiKey
      },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    });

    if (!response.ok) {
      const bodyText = typeof response.text === 'function' ? (await response.text().catch(() => '')).slice(0, 200) : '';
      return {
        exported: false,
        skipped: false,
        status: response.status,
        error: `Arize AX OTLP export failed with HTTP ${response.status}${bodyText ? `: ${bodyText}` : ''}`,
        spanCount,
        projectName: config.projectName
      };
    }

    return {
      exported: true,
      skipped: false,
      status: response.status,
      spanCount,
      projectName: config.projectName
    };
  } catch (error) {
    return {
      exported: false,
      skipped: false,
      error: error?.message || String(error),
      spanCount,
      projectName: config.projectName
    };
  }
}
