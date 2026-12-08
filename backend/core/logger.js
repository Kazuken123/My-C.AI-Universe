import crypto from 'node:crypto';

const REDACTED_KEYS = /(password|token|secret|authorization|apikey|api_key)/i;

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const cleaned = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEYS.test(key)) {
      cleaned[key] = '[REDACTED]';
    } else if (value instanceof Error) {
      cleaned[key] = { message: value.message, name: value.name };
    } else {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Create a structured JSON logger suitable for container stdout ingestion.
 * @param {Object} [defaultMeta]
 */
export function createLogger(defaultMeta = {}) {
  const base = sanitizeMeta(defaultMeta);

  const emit = (level, message, meta = {}) => {
    const record = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...base,
      ...sanitizeMeta(meta)
    };
    const line = JSON.stringify(record);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
    error: (message, meta) => emit('error', message, meta)
  };
}

export const logger = createLogger({ service: 'my-cai-universe' });

/**
 * Attach X-Request-Id header and emit structured access logs on response completion.
 * @param {ReturnType<typeof createLogger>} [log]
 */
export function requestContextMiddleware(log = logger) {
  return (req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const safeRequestId =
      typeof incomingId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incomingId.trim())
        ? incomingId.trim()
        : crypto.randomUUID();

    req.requestId = safeRequestId;
    res.setHeader('X-Request-Id', safeRequestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      const shouldLog = process.env.NODE_ENV !== 'test' || process.env.LOG_REQUESTS === 'true';
      if (!shouldLog) return;
      log.info('http.request', {
        requestId: safeRequestId,
        method: req.method,
        path: req.originalUrl || req.url,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
        userId: req.user?.id || null
      });
    });

    next();
  };
}
