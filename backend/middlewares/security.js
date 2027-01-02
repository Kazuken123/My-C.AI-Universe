import { recordRateLimitRejection, recordRateStoreFallback } from '../core/logger.js';

// Match express-rate-limit's default handler for our fixed object message.
export function expressApiRateLimitHandler(_req, res, _next, options) {
  if (res.writableEnded) return;
  recordRateLimitRejection('express_api', 'memory', 'memory');
  res.status(options.statusCode).send(options.message);
}

export function extractClientIp(req) {
  return req.ip || req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * In-memory rate-limit bucket store (synchronous, single-process).
 */
export class MemoryRateLimitStore {
  constructor({ windowMs = 60 * 1000, maxKeys = 10000 } = {}) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.isAsync = false;
    this.hits = new Map();

    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, record] of this.hits.entries()) {
        if (now - record.resetTime > this.windowMs) {
          this.hits.delete(key);
        }
      }
    }, Math.max(windowMs, 30000));

    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  consume(key, windowMs = this.windowMs) {
    const now = Date.now();
    let record = this.hits.get(key);
    if (!record || now > record.resetTime) {
      if (this.hits.size >= this.maxKeys) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey) this.hits.delete(oldestKey);
      }
      record = { count: 1, resetTime: now + windowMs };
      this.hits.set(key, record);
    } else {
      record.count += 1;
    }
    return { count: record.count, resetTime: record.resetTime, now };
  }

  resetKey(key) {
    return this.hits.delete(key);
  }

  resetAll() {
    this.hits.clear();
  }
}

/**
 * Distributed Upstash Redis REST pipeline rate-limit store for horizontal scaling.
 */
export class UpstashRedisRateLimitStore {
  constructor({ url, token, prefix = 'cai:rl', windowMs = 60 * 1000, timeoutMs = 2000, fetchImpl = globalThis.fetch } = {}) {
    this.url = String(url || '').replace(/\/+$/, '');
    this.token = token || '';
    this.prefix = prefix;
    this.windowMs = windowMs;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 2000;
    this.fetchImpl = fetchImpl;
    this.isAsync = true;
    this.fallbackStore = new MemoryRateLimitStore({ windowMs });
    // Keep the latest counts observed here, without scanning the Redis keyspace.
    this.hits = new Map();
  }

  async consume(key, windowMs = this.windowMs) {
    if (!this.url || !this.token || typeof this.fetchImpl !== 'function') {
      return { ...this.fallbackStore.consume(key, windowMs), observedStore: 'memory_fallback' };
    }

    const redisKey = `${this.prefix}:${key}`;
    const now = Date.now();
    try {
      const response = await this.fetchImpl(`${this.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify([
          ['INCR', redisKey],
          ['PEXPIRE', redisKey, windowMs, 'NX'],
          ['PTTL', redisKey]
        ]),
        signal: AbortSignal.timeout(this.timeoutMs)
      });

      if (!response.ok) {
        throw new Error(`Upstash rate-limit HTTP ${response.status}`);
      }

      const data = await response.json();
      const count = Number(data?.[0]?.result) || 1;
      const pttl = Number(data?.[2]?.result);
      const ttlMs = Number.isFinite(pttl) && pttl > 0 ? pttl : windowMs;
      const record = { count, resetTime: now + ttlMs, now };
      if (!this.hits.has(key) && this.hits.size >= this.fallbackStore.maxKeys) {
        this.hits.delete(this.hits.keys().next().value);
      }
      this.hits.set(key, record);
      return { ...record, observedStore: 'upstash' };
    } catch {
      recordRateStoreFallback();
      return { ...this.fallbackStore.consume(key, windowMs), observedStore: 'memory_fallback' };
    }
  }

  async resetKey(key) {
    const local = this.fallbackStore.resetKey(key);
    if (!this.url || !this.token) return local;
    const response = await this.fetchImpl(this.url + '/pipeline', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
      body: JSON.stringify([['DEL', this.prefix + ':' + key]]),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error'
    });
    const result = response.ok ? (await response.json())?.[0]?.result : null;
    if (result !== 0 && result !== 1) throw new Error('Remote limiter reset failed');
    this.hits.delete(key);
    return result === 1 || local;
  }

  resetAll() {
    this.hits.clear();
    return this.fallbackStore.resetAll();
  }
}

function createDefaultStore(name, windowMs) {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (upstashUrl && upstashToken && process.env.NODE_ENV !== 'test') {
    return new UpstashRedisRateLimitStore({
      url: upstashUrl,
      token: upstashToken,
      prefix: `cai:rl:${name}`,
      windowMs
    });
  }
  return new MemoryRateLimitStore({ windowMs });
}

/**
 * Security Middleware Suite for My C.AI Universe
 * Provides pluggable Rate Limiting (Memory or Upstash Redis) and OWASP HTTP Security Headers.
 */
export class MemoryRateLimiter {
  constructor({
    name = 'rate-limiter',
    windowMs = 60 * 1000,
    maxRequests = 100,
    message = 'Too many requests, please try again later.',
    keyGenerator = null,
    store = null
  } = {}) {
    this.name = name;
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.message = message;
    this.keyGenerator = keyGenerator;
    this.store = store || createDefaultStore(name, windowMs);
    this.hits = this.store.hits instanceof Map ? this.store.hits : new Map();
  }

  #resolveKey(req) {
    if (typeof this.keyGenerator === 'function') {
      return this.keyGenerator(req);
    }
    if (req.user && req.user.id) {
      return `user:${req.user.id}`;
    }
    return `ip:${extractClientIp(req)}`;
  }

  #applyRecord(record, res, next) {
    const now = record.now || Date.now();
    const remaining = Math.max(0, this.maxRequests - record.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((record.resetTime - now) / 1000));

    res.setHeader('X-RateLimit-Limit', this.maxRequests);
    res.setHeader('X-RateLimit-Remaining', remaining);
    res.setHeader('X-RateLimit-Reset', Math.ceil(record.resetTime / 1000));

    if (record.count > this.maxRequests) {
      const gate = {
        'global-api': 'global_ip', 'sensitive-ai': 'sensitive_ai', 'auth-endpoints': 'auth'
      }[this.name];
      const configuredStore = this.store instanceof UpstashRedisRateLimitStore ? 'upstash'
        : this.store instanceof MemoryRateLimitStore ? 'memory' : 'unknown';
      const observedStore = configuredStore === 'upstash' ? record.observedStore : configuredStore;
      recordRateLimitRejection(gate, configuredStore, observedStore || 'unknown');
      res.setHeader('Retry-After', retryAfterSeconds);
      return res.status(429).json({
        error: this.message,
        rateLimited: true,
        retryAfter: retryAfterSeconds
      });
    }

    return next();
  }

  middleware() {
    return (req, res, next) => {
      const key = this.#resolveKey(req);
      if (this.store.isAsync) {
        return Promise.resolve(this.store.consume(key, this.windowMs))
          .then(record => this.#applyRecord(record, res, next))
          .catch(() => next());
      }
      const record = this.store.consume(key, this.windowMs);
      return this.#applyRecord(record, res, next);
    };
  }

  getStats() {
    const now = Date.now();
    const hitsMap = this.store.hits instanceof Map ? this.store.hits : this.hits;
    const active = new Map();
    for (const hits of [hitsMap, this.store.fallbackStore?.hits]) {
      if (!hits) continue;
      for (const [key, record] of hits) {
        if (record.resetTime <= now) hits.delete(key);
        else if (!active.has(key) || active.get(key).count < record.count) active.set(key, record);
      }
    }
    const throttled = [];
    for (const [key, record] of active) {
      if (record.count > this.maxRequests) {
        throttled.push({
          key,
          count: record.count,
          maxRequests: this.maxRequests,
          retryAfterSeconds: Math.ceil((record.resetTime - now) / 1000)
        });
      }
    }
    return {
      name: this.name,
      windowMs: this.windowMs,
      maxRequests: this.maxRequests,
      activeKeysCount: active.size,
      throttledCount: throttled.length,
      throttled
    };
  }

  resetKey(key) {
    return this.store.resetKey(key);
  }

  resetAll() {
    this.store.resetAll();
  }
}

/**
 * Security Headers Middleware (OWASP recommended baseline)
 */
export function securityHeadersMiddleware() {
  return (_req, res, next) => {
    // Prevent MIME-type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Prevent clickjacking / frame embedding
    res.setHeader('X-Frame-Options', 'DENY');
    // Cross-site scripting filter
    res.setHeader('X-XSS-Protection', '1; mode=block');
    // Referrer policy
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Allow Google OAuth popup postMessage handshakes
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    // Baseline Content Security Policy
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com https://unpkg.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://api.fontshare.com https://accounts.google.com https://unpkg.com; font-src 'self' https://fonts.gstatic.com https://cdn.fontshare.com data:; img-src 'self' data: https: blob:; connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com; frame-src 'self' https://accounts.google.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; media-src 'self' blob: https:; form-action 'self';"
    );
    next();
  };
}

// IP extractor helper
const getClientIp = (req) => `ip:${extractClientIp(req)}`;

// Test-only multiplier so long end-to-end suites can exceed per-minute buckets without touching production limits.
const testRateScale = process.env.NODE_ENV === 'test'
  ? Math.max(1, Math.min(100, Number(process.env.TEST_RATE_LIMIT_MULTIPLIER) || 1))
  : 1;

// Global API rate limiter (120 req / minute)
export const globalRateLimiter = new MemoryRateLimiter({
  name: 'global-api',
  windowMs: 60 * 1000,
  maxRequests: 120 * testRateScale,
  message: 'API rate limit exceeded. Please wait a moment before sending more requests.',
  keyGenerator: getClientIp
});

// Rate limiter for protected admin web pages and assets (120 req / minute per IP)
export const adminWebRateLimiter = new MemoryRateLimiter({
  name: 'admin-web',
  windowMs: 60 * 1000,
  maxRequests: 120 * testRateScale,
  message: 'Too many admin page requests. Please wait a moment before trying again.',
  keyGenerator: getClientIp
});

// Strict rate limiter for authentication routes (login, register, reset password)
export const authRateLimiter = new MemoryRateLimiter({
  name: 'auth-endpoints',
  windowMs: 60 * 1000,
  maxRequests: (process.env.NODE_ENV === 'test' ? 40 : 15) * testRateScale,
  message: 'Too many authentication attempts. Please wait a minute before trying again.',
  keyGenerator: getClientIp
});

// Strict rate limiter for compute/AI-heavy endpoints (30 req / minute per user/IP)
export const sensitiveEndpointLimiter = new MemoryRateLimiter({
  name: 'sensitive-ai',
  windowMs: 60 * 1000,
  maxRequests: 30 * testRateScale,
  message: 'High-frequency request limit reached for AI / external scraping services. Please slow down.'
});

// Dedicated rate limiter for image/avatar uploads (15 uploads / 5 minutes per user/IP)
export const uploadRateLimiter = new MemoryRateLimiter({
  name: 'upload-avatar',
  windowMs: 5 * 60 * 1000,
  maxRequests: (process.env.NODE_ENV === 'test' ? 50 : 15) * testRateScale,
  message: 'Too many image uploads. Please wait a few minutes.',
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`)
});


// Dedicated rate limiter for voice synthesis (12 req / minute per user/IP)
export const voiceSynthesizeLimiter = new MemoryRateLimiter({
  name: 'voice-synthesize',
  windowMs: 60 * 1000,
  maxRequests: process.env.NODE_ENV === 'test' ? 60 : 12,
  message: 'Voice synthesis rate limit reached. Please wait a minute before requesting more audio.',
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`)
});

// Dedicated rate limiter for custom voice sample uploads (5 uploads / 10 minutes per user/IP)
export const voiceUploadLimiter = new MemoryRateLimiter({
  name: 'voice-upload',
  windowMs: 10 * 60 * 1000,
  maxRequests: process.env.NODE_ENV === 'test' ? 20 : 5,
  message: 'Too many voice audio uploads. Please wait a few minutes.',
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`)
});
