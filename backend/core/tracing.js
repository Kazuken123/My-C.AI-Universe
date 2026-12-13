import { context, trace, SpanStatusCode } from '@opentelemetry/api';
import {
  NodeTracerProvider,
  BatchSpanProcessor,
  SimpleSpanProcessor
} from '@opentelemetry/sdk-trace-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import {
  SemanticConventions,
  OpenInferenceSpanKind,
  SEMRESATTRS_PROJECT_NAME
} from '@arizeai/openinference-semantic-conventions';
import { logger } from './logger.js';

export { SemanticConventions, OpenInferenceSpanKind, SEMRESATTRS_PROJECT_NAME };

export const DEFAULT_ARIZE_OTLP_ENDPOINT = 'https://otlp.arize.com/v1/traces';
export const DEFAULT_ARIZE_PROJECT_NAME = 'my-cai-universe';
export const TRACER_NAME = 'my-cai-universe.backend';

const NOOP_SPAN_HANDLE = Object.freeze({
  setAttribute() {},
  setAttributes() {},
  addEvent() {},
  recordException() {}
});

let activeProvider = null;
let tracingEnabled = false;
let activeConfig = null;

function trimEnv(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolve Arize AX OpenTelemetry configuration from environment variables.
 * Tracing is enabled only when both ARIZE_SPACE_ID and ARIZE_API_KEY are set.
 */
export function resolveTracingConfig(env = process.env) {
  const spaceId = trimEnv(env?.ARIZE_SPACE_ID);
  const apiKey = trimEnv(env?.ARIZE_API_KEY);
  const projectName = trimEnv(env?.ARIZE_PROJECT_NAME) || DEFAULT_ARIZE_PROJECT_NAME;
  const endpoint = trimEnv(env?.ARIZE_OTLP_ENDPOINT) || DEFAULT_ARIZE_OTLP_ENDPOINT;
  return {
    spaceId,
    apiKey,
    projectName,
    endpoint,
    enabled: Boolean(spaceId && apiKey)
  };
}

export function isTracingEnabled() {
  return tracingEnabled;
}

export function getTracingConfig() {
  return activeConfig ? { ...activeConfig, apiKey: activeConfig.apiKey ? '[REDACTED]' : '' } : null;
}

/**
 * Filter and coerce attributes to OpenTelemetry-compatible primitives.
 */
export function sanitizeAttributes(attributes = {}) {
  const cleaned = {};
  if (!attributes || typeof attributes !== 'object') return cleaned;
  for (const [key, value] of Object.entries(attributes)) {
    if (!key || value === undefined || value === null) continue;
    if (typeof value === 'string' || typeof value === 'boolean') {
      cleaned[key] = value;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) cleaned[key] = value;
    } else if (Array.isArray(value)) {
      const primitiveItems = value.filter(
        item => typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))
      );
      if (primitiveItems.length > 0) cleaned[key] = primitiveItems;
    }
  }
  return cleaned;
}

function createSafeSpanHandle(span) {
  if (!span) return NOOP_SPAN_HANDLE;
  return {
    setAttribute(key, value) {
      try {
        const sanitized = sanitizeAttributes({ [key]: value });
        if (key in sanitized) span.setAttribute(key, sanitized[key]);
      } catch {}
    },
    setAttributes(attrs) {
      try {
        const sanitized = sanitizeAttributes(attrs);
        if (Object.keys(sanitized).length > 0) span.setAttributes(sanitized);
      } catch {}
    },
    addEvent(name, attrs) {
      try {
        span.addEvent(String(name), sanitizeAttributes(attrs));
      } catch {}
    },
    recordException(err) {
      try {
        if (err instanceof Error) {
          span.recordException(err);
        } else if (err !== undefined && err !== null) {
          span.recordException(new Error(String(err)));
        }
      } catch {}
    }
  };
}

function safeRecordError(span, error) {
  if (!span) return;
  try {
    if (error instanceof Error) {
      span.recordException(error);
    } else if (error !== undefined && error !== null) {
      span.recordException(new Error(String(error)));
    }
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : String(error || 'Unknown error')
    });
  } catch {}
}

function safeSetOk(span) {
  if (!span) return;
  try {
    span.setStatus({ code: SpanStatusCode.OK });
  } catch {}
}

function safeEndSpan(span) {
  if (!span) return;
  try {
    span.end();
  } catch {}
}

function buildInitialAttributes(kind, attributes) {
  const merged = { ...(attributes || {}) };
  if (kind) {
    merged[SemanticConventions.OPENINFERENCE_SPAN_KIND] = kind;
  }
  return sanitizeAttributes(merged);
}

/**
 * Initialize OpenTelemetry / OpenInference tracing targeting Arize AX.
 * Safely no-ops when ARIZE_SPACE_ID or ARIZE_API_KEY are unset unless a custom
 * exporter or spanProcessor is injected (e.g., InMemorySpanExporter in tests).
 */
export function initTracing({
  env = process.env,
  spaceId: spaceIdOverride,
  apiKey: apiKeyOverride,
  projectName: projectNameOverride,
  endpoint: endpointOverride,
  exporter = null,
  spanProcessor = null,
  force = false
} = {}) {
  if (activeProvider && !force) {
    return { enabled: tracingEnabled, alreadyInitialized: true };
  }

  try {
    const resolved = resolveTracingConfig(env);
    const spaceId = trimEnv(spaceIdOverride) || resolved.spaceId;
    const apiKey = trimEnv(apiKeyOverride) || resolved.apiKey;
    const projectName = trimEnv(projectNameOverride) || resolved.projectName;
    const endpoint = trimEnv(endpointOverride) || resolved.endpoint;
    const hasCustomPipeline = Boolean(exporter || spanProcessor);
    const shouldEnable = hasCustomPipeline || Boolean(spaceId && apiKey);

    if (!shouldEnable) {
      tracingEnabled = false;
      activeConfig = { spaceId: '', apiKey: '', projectName, endpoint, enabled: false };
      return { enabled: false, reason: 'missing_credentials' };
    }

    if (activeProvider && force) {
      try {
        void activeProvider.shutdown().catch(() => {});
      } catch {}
      try {
        trace.disable();
      } catch {}
      activeProvider = null;
      tracingEnabled = false;
    }

    const processor = spanProcessor || (
      exporter
        ? new SimpleSpanProcessor(exporter)
        : new BatchSpanProcessor(
            new OTLPTraceExporter({
              url: endpoint,
              headers: {
                space_id: spaceId,
                api_key: apiKey
              }
            })
          )
    );

    const resource = resourceFromAttributes({
      'service.name': projectName,
      model_id: projectName,
      [SEMRESATTRS_PROJECT_NAME]: projectName
    });

    const provider = new NodeTracerProvider({
      resource,
      spanProcessors: [processor]
    });

    provider.register();
    activeProvider = provider;
    tracingEnabled = true;
    activeConfig = { spaceId, apiKey, projectName, endpoint, enabled: true };

    if (!hasCustomPipeline) {
      logger.info('tracing.initialized', {
        provider: 'arize-ax',
        projectName,
        endpoint
      });
    }

    return { enabled: true, projectName, endpoint };
  } catch (err) {
    tracingEnabled = false;
    activeProvider = null;
    logger.warn('tracing.init_failed', {
      message: err instanceof Error ? err.message : String(err)
    });
    return { enabled: false, reason: 'init_error' };
  }
}

/**
 * Flush and shut down the active TracerProvider without ever throwing.
 */
export async function shutdownTracing() {
  const provider = activeProvider;
  activeProvider = null;
  tracingEnabled = false;
  activeConfig = null;

  if (!provider) return;
  try {
    await provider.shutdown();
  } catch (err) {
    logger.warn('tracing.shutdown_failed', {
      message: err instanceof Error ? err.message : String(err)
    });
  } finally {
    try {
      trace.disable();
    } catch {}
  }
}

export async function resetTracingForTests() {
  await shutdownTracing();
}

export function captureActiveContext() {
  if (!tracingEnabled) return null;
  try {
    return context.active();
  } catch {
    return null;
  }
}

export function runWithCapturedContext(capturedCtx, fn) {
  if (!tracingEnabled || !capturedCtx) {
    return fn();
  }
  try {
    return context.with(capturedCtx, fn);
  } catch {
    return fn();
  }
}

/**
 * Wrap an async operation in an OpenTelemetry / OpenInference span.
 * Safely no-ops when tracing is disabled and guarantees tracing errors never break fn.
 */
export async function withSpan(name, { kind = null, attributes = {} } = {}, fn) {
  if (!tracingEnabled) {
    return await fn(NOOP_SPAN_HANDLE);
  }

  let tracer;
  try {
    tracer = trace.getTracer(TRACER_NAME);
  } catch {
    return await fn(NOOP_SPAN_HANDLE);
  }

  const initialAttrs = buildInitialAttributes(kind, attributes);
  let span;
  try {
    span = tracer.startSpan(name, { attributes: initialAttrs });
  } catch {
    return await fn(NOOP_SPAN_HANDLE);
  }

  const spanHandle = createSafeSpanHandle(span);
  const startedAt = Date.now();
  let spanContext;
  try {
    spanContext = trace.setSpan(context.active(), span);
  } catch {
    safeEndSpan(span);
    return await fn(NOOP_SPAN_HANDLE);
  }

  try {
    const result = await context.with(spanContext, () => fn(spanHandle));
    spanHandle.setAttribute('stage.latency_ms', Date.now() - startedAt);
    safeSetOk(span);
    return result;
  } catch (error) {
    spanHandle.setAttribute('stage.latency_ms', Date.now() - startedAt);
    safeRecordError(span, error);
    throw error;
  } finally {
    safeEndSpan(span);
  }
}

/**
 * Wrap a synchronous operation in an OpenTelemetry / OpenInference span.
 */
export function withSyncSpan(name, { kind = null, attributes = {} } = {}, fn) {
  if (!tracingEnabled) {
    return fn(NOOP_SPAN_HANDLE);
  }

  let tracer;
  try {
    tracer = trace.getTracer(TRACER_NAME);
  } catch {
    return fn(NOOP_SPAN_HANDLE);
  }

  const initialAttrs = buildInitialAttributes(kind, attributes);
  let span;
  try {
    span = tracer.startSpan(name, { attributes: initialAttrs });
  } catch {
    return fn(NOOP_SPAN_HANDLE);
  }

  const spanHandle = createSafeSpanHandle(span);
  const startedAt = Date.now();
  let spanContext;
  try {
    spanContext = trace.setSpan(context.active(), span);
  } catch {
    safeEndSpan(span);
    return fn(NOOP_SPAN_HANDLE);
  }

  try {
    const result = context.with(spanContext, () => fn(spanHandle));
    spanHandle.setAttribute('stage.latency_ms', Date.now() - startedAt);
    safeSetOk(span);
    return result;
  } catch (error) {
    spanHandle.setAttribute('stage.latency_ms', Date.now() - startedAt);
    safeRecordError(span, error);
    throw error;
  } finally {
    safeEndSpan(span);
  }
}

/**
 * Wrap an async generator (such as streaming LLM responses) in an OpenInference span.
 * Records time-to-first-token (llm.ttft_ms), chunk count, output characters, and latency.
 */
export async function* withAsyncGeneratorSpan(name, { kind = null, attributes = {} } = {}, genFactory) {
  if (!tracingEnabled) {
    yield* genFactory(NOOP_SPAN_HANDLE);
    return;
  }

  let span = null;
  let spanContext;
  try {
    const tracer = trace.getTracer(TRACER_NAME);
    span = tracer.startSpan(name, { attributes: buildInitialAttributes(kind, attributes) });
    spanContext = trace.setSpan(context.active(), span);
  } catch {
    safeEndSpan(span);
    yield* genFactory(NOOP_SPAN_HANDLE);
    return;
  }

  const spanHandle = createSafeSpanHandle(span);
  const startedAt = Date.now();
  let firstTokenMs = null;
  let chunkCount = 0;
  let outputChars = 0;

  const iterator = context.with(spanContext, () => genFactory(spanHandle))[Symbol.asyncIterator]();

  try {
    while (true) {
      const next = await context.with(spanContext, () => iterator.next());
      if (next.done) break;
      const chunk = next.value;
      if (firstTokenMs === null) {
        firstTokenMs = Date.now() - startedAt;
        spanHandle.setAttribute('llm.ttft_ms', firstTokenMs);
      }
      chunkCount += 1;
      if (typeof chunk === 'string') {
        outputChars += chunk.length;
      }
      yield chunk;
    }
    spanHandle.setAttributes({
      'llm.chunk_count': chunkCount,
      'llm.output_chars': outputChars,
      'stage.latency_ms': Date.now() - startedAt
    });
    safeSetOk(span);
  } catch (error) {
    spanHandle.setAttributes({
      'llm.chunk_count': chunkCount,
      'llm.output_chars': outputChars,
      'stage.latency_ms': Date.now() - startedAt
    });
    safeRecordError(span, error);
    throw error;
  } finally {
    safeEndSpan(span);
  }
}

/**
 * Safely attach LLM model/provider/token-usage attributes onto the currently active span.
 */
export function recordLlmMetadataOnActiveSpan({
  model,
  provider,
  promptTokens,
  completionTokens,
  totalTokens,
  finishReason
} = {}) {
  if (!tracingEnabled) return;
  try {
    const span = trace.getActiveSpan();
    if (!span) return;
    const attrs = {};
    if (model) attrs[SemanticConventions.LLM_MODEL_NAME] = String(model);
    if (provider) attrs[SemanticConventions.LLM_PROVIDER] = String(provider);
    if (Number.isFinite(promptTokens)) attrs[SemanticConventions.LLM_TOKEN_COUNT_PROMPT] = Number(promptTokens);
    if (Number.isFinite(completionTokens)) attrs[SemanticConventions.LLM_TOKEN_COUNT_COMPLETION] = Number(completionTokens);
    if (Number.isFinite(totalTokens)) attrs[SemanticConventions.LLM_TOKEN_COUNT_TOTAL] = Number(totalTokens);
    if (finishReason) attrs['llm.finish_reason'] = String(finishReason);
    const sanitized = sanitizeAttributes(attrs);
    if (Object.keys(sanitized).length > 0) {
      span.setAttributes(sanitized);
    }
  } catch {}
}
