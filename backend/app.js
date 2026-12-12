import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { config, validateEnvironment } from './config/index.js';
import apiRoutes from './routes/index.js';
import discoveryRoutes from './routes/discovery.routes.js';
import { mediaAssetStore } from './services/media-asset.store.js';
import { DatabaseConnection } from './db/database.js';
import {
  securityHeadersMiddleware,
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} from './middlewares/security.js';
import { optionalAuth } from './middlewares/auth.js';
import { logger, requestContextMiddleware } from './core/logger.js';
import { backgroundTaskRegistry } from './core/background-tasks.js';
import { initTracing, shutdownTracing } from './core/tracing.js';
import {
  characterRepository,
  chatSessionRepository,
  personaRepository,
  memoryRepository,
  storyRepository
} from './repositories/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveDefaultNextDir() {
  if (process.env.STATIC_WEB_DIR) {
    return null;
  }
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_NEXT_SSR !== '1') {
    return null;
  }
  const nextDir = path.join(ROOT_DIR, 'nextjs-frontend');
  if (fs.existsSync(path.join(nextDir, '.next', 'BUILD_ID'))) {
    return nextDir;
  }
  return null;
}

function resolveDefaultStaticWebDir() {
  if (process.env.STATIC_WEB_DIR) {
    return path.resolve(process.env.STATIC_WEB_DIR);
  }
  const nextOutDir = path.join(ROOT_DIR, 'nextjs-frontend', 'out');
  if (fs.existsSync(path.join(nextOutDir, 'index.html'))) {
    return nextOutDir;
  }
  return null;
}

/**
 * ApplicationServer (HTTP server composition, middleware pipeline, and lifecycle manager).
 */
export class ApplicationServer {
  constructor({ staticWebDir, nextDir, healthCacheMs = 5000 } = {}) {
    this.app = express();
    this.httpServer = null;
    this.dbConnection = DatabaseConnection.getInstance();
    this.nextDir =
      nextDir !== undefined
        ? (nextDir ? path.resolve(nextDir) : null)
        : (staticWebDir ? null : resolveDefaultNextDir());
    this.staticWebDir =
      staticWebDir !== undefined
        ? (staticWebDir ? path.resolve(staticWebDir) : null)
        : (this.nextDir ? null : resolveDefaultStaticWebDir());
    this.nextApp = null;
    this.nextRequestHandler = null;
    this.nextReadyPromise = null;
    this.ssrCatalogLoader = null;
    this.healthCacheMs = Math.max(0, Number(healthCacheMs) || 0);
    this.healthCache = { expiresAt: 0, payload: null, inFlight: null };

    this.#initializeDatabase();
    this.#registerSsrCatalogLoader();
    this.#configureMiddleware();
    this.#configureRoutes();
    this.#configureErrorHandling();
  }

  #hasNextBuild() {
    return Boolean(this.nextDir && fs.existsSync(path.join(this.nextDir, '.next', 'BUILD_ID')));
  }

  #registerSsrCatalogLoader() {
    if (!this.#hasNextBuild()) return;
    this.ssrCatalogLoader = {
      getPublicCharacters: async () => {
        const characters = await characterRepository.findAllFiltered({ sort: 'popular' });
        return characters.map((c) => c.toJSON());
      },
      getPublicStories: async () => {
        const stories = await storyRepository.findAllFiltered({
          origin: null,
          q: '',
          mine: false,
          viewerUserId: null,
          isAdmin: false
        });
        return stories.map((s) => s.toJSON());
      }
    };
    globalThis.__CAI_SSR_CATALOG_LOADER__ = this.ssrCatalogLoader;
  }

  async #prepareNextApp() {
    if (this.nextRequestHandler) return this.nextRequestHandler;
    if (!this.nextReadyPromise) {
      this.nextReadyPromise = (async () => {
        const requireFromNext = createRequire(path.join(this.nextDir, 'package.json'));
        const nextFactory = requireFromNext('next');
        const nextApp = nextFactory({
          dev: false,
          dir: this.nextDir,
          quiet: process.env.NODE_ENV === 'test'
        });
        await nextApp.prepare();
        this.nextApp = nextApp;
        this.nextRequestHandler = nextApp.getRequestHandler();
        return this.nextRequestHandler;
      })().catch((err) => {
        this.nextReadyPromise = null;
        throw err;
      });
    }
    return this.nextReadyPromise;
  }

  #initializeDatabase() {
    validateEnvironment();
    initTracing();
    this.dbConnection.connect();
  }

  #configureMiddleware() {
    if (process.env.TRUST_PROXY) {
      const tpVal = process.env.TRUST_PROXY.trim();
      this.app.set(
        'trust proxy',
        tpVal === 'true' || tpVal === '1' ? 1 : (!Number.isNaN(Number(tpVal)) ? Number(tpVal) : tpVal)
      );
    } else {
      this.app.set('trust proxy', false);
    }

    this.app.disable('x-powered-by');
    this.app.use(securityHeadersMiddleware());
    this.app.use(requestContextMiddleware(logger));

    // Zero-DB liveness probe (exempt from CORS and rate limits for infra health checks)
    this.app.get('/healthz', (_req, res) => {
      res.json({
        status: 'ok',
        service: 'my-cai-universe',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString()
      });
    });

    this.app.use(cors({
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token']
    }));

    // Attach optional auth to populate req.user before per-user rate limiters
    this.app.use('/api', optionalAuth);

    // Apply strict rate limiting to auth endpoints
    this.app.use([
      '/api/auth/login',
      '/api/auth/register',
      '/api/auth/forgot-password',
      '/api/auth/reset-password',
      '/api/auth/verify-code'
    ], authRateLimiter.middleware());

    // Apply global rate limiting and sensitive AI limiter
    this.app.use('/api', globalRateLimiter.middleware());
    this.app.use([
      '/api/chat',
      '/api/chats',
      '/api/character/generate',
      '/api/character/generate-image',
      '/api/character/generate-expressions',
      '/api/character/parse-wiki'
    ], sensitiveEndpointLimiter.middleware());

    this.app.use(express.json({ limit: '7mb' }));
  }

  async #computeHealthPayload() {
    const connMgr = DatabaseConnection.getInstance();
    const [characters, chat_sessions, chat_messages, message_variants, user_personas, character_memories] = await Promise.all([
      characterRepository.count(),
      chatSessionRepository.count(),
      chatSessionRepository.countMessages(),
      chatSessionRepository.countVariants(),
      personaRepository.count(),
      memoryRepository.count()
    ]);
    const dbType = connMgr.engineName && connMgr.engineName.includes('Turso') ? 'turso' : 'sqlite';
    return {
      status: 'healthy',
      architecture: 'OOP (Models, Repositories, Services, Controllers, Providers)',
      timestamp: new Date().toISOString(),
      database: dbType,
      ai_provider: config.AI_PROVIDER,
      gemini_model: config.GEMINI_MODEL,
      gemini_available: !!process.env.GEMINI_API_KEY,
      gemini_relay: !!(process.env.GEMINI_BASE_URL || '').trim(),
      stats: {
        characters,
        chat_sessions,
        chat_messages,
        message_variants,
        user_personas,
        character_memories
      }
    };
  }

  #configureRoutes() {
    this.app.get('/api/test', (_req, res) => {
      res.json({ message: 'My C.AI Universe OOP + SQL API is working!' });
    });

    this.app.get('/api/health', async (_req, res, next) => {
      try {
        const now = Date.now();
        if (this.healthCacheMs > 0 && this.healthCache.payload && now < this.healthCache.expiresAt) {
          return res.json(this.healthCache.payload);
        }
        if (!this.healthCache.inFlight) {
          this.healthCache.inFlight = this.#computeHealthPayload().finally(() => {
            this.healthCache.inFlight = null;
          });
        }
        const payload = await this.healthCache.inFlight;
        if (this.healthCacheMs > 0) {
          this.healthCache.payload = payload;
          this.healthCache.expiresAt = Date.now() + this.healthCacheMs;
        }
        return res.json(payload);
      } catch (err) {
        return next(err);
      }
    });

    this.app.use('/api', apiRoutes);

    const sendMediaAsset = async (category, relPath, res) => {
      try {
        const resolved = await mediaAssetStore.resolveMedia(category, relPath);
        if (!resolved) {
          return res.status(404).end();
        }
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', resolved.mimeType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.send(resolved.buffer);
      } catch (err) {
        if (err?.status === 400) {
          return res.status(400).end();
        }
        return res.status(500).end();
      }
    };

    this.app.get('/assets/avatars/:filename', (req, res) => sendMediaAsset('avatars', req.params.filename, res));
    this.app.get('/assets/expressions/:filename', (req, res) => sendMediaAsset('expressions', req.params.filename, res));
    this.app.get('/assets/story/*relPath', (req, res) => {
      const rel = Array.isArray(req.params.relPath) ? req.params.relPath.join('/') : req.params.relPath;
      return sendMediaAsset('story', rel, res);
    });

    const adminWebRateLimiter = globalRateLimiter.middleware();

    const requireAdminWebAccess = (req, res, next) => {
      optionalAuth(req, res, () => {
        if (!req.user || req.user.role !== 'admin') {
          if (req.accepts('html') && !req.path.endsWith('.js') && !req.path.endsWith('.css')) {
            return res.redirect('/');
          }
          return res.status(403).json({ error: { message: 'Forbidden: Admin access required', code: 403 } });
        }
        return next();
      });
    };

    this.app.use((req, res, next) => {
      const normalizedPath = path.posix
        .normalize(String(req.path || '/').replace(/\\/g, '/'))
        .replace(/\/+/g, '/')
        .replace(/[.\s]+$/, '');

      if (/^\/(admin(\.html)?|js\/admin-page\.js|css\/admin\.css|response-lab(\.html)?)\/?$/i.test(normalizedPath)) {
        return adminWebRateLimiter(req, res, () => requireAdminWebAccess(req, res, next));
      }
      return next();
    });

    const sendStaticOrFallbackHtml = (res, candidates, fallbackTitle, fallbackHeading) => {
      if (this.staticWebDir) {
        for (const rel of candidates) {
          const fullPath = path.join(this.staticWebDir, rel);
          if (fs.existsSync(fullPath)) {
            return res.sendFile(fullPath);
          }
        }
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(`<!doctype html><html><head><meta charset="utf-8"><title>${fallbackTitle}</title></head><body><h1>${fallbackHeading}</h1></body></html>`);
    };

    this.app.get(['/admin', '/admin.html'], (req, res, next) => {
      if (this.#hasNextBuild() && !this.staticWebDir) {
        if (req.path === '/admin.html') return res.redirect(302, '/admin');
        return next();
      }
      return sendStaticOrFallbackHtml(
        res,
        ['admin.html', path.join('admin', 'index.html')],
        'Admin Operations Center',
        'Admin Operations Center'
      );
    });

    this.app.get(['/response-lab', '/response-lab.html'], (req, res, next) => {
      if (this.#hasNextBuild() && !this.staticWebDir) {
        if (req.path === '/response-lab.html') return res.redirect(302, '/response-lab');
        return next();
      }
      return sendStaticOrFallbackHtml(
        res,
        ['response-lab.html', path.join('response-lab', 'index.html')],
        'Response Lab',
        'Response Lab'
      );
    });

    this.app.use(discoveryRoutes);

    const pageAliases = new Map([
      ['/dashboard', '/'],
      ['/login', '/auth'],
      ['/setup', '/profile-setup'],
      ['/forgot-password', '/reset-password'],
      ['/create-story', '/stories/create'],
      ['/story', '/stories']
    ]);

    const applyNoindexHeader = (req, res, next) => {
      let rawPath = String(req.path || '/');
      try {
        rawPath = decodeURIComponent(rawPath);
      } catch {
        // Keep rawPath when percent-encoding is malformed.
      }
      const normalizedPath = path.posix
        .normalize(rawPath.replace(/\\/g, '/'))
        .replace(/\/+/g, '/')
        .replace(/\/+$/, '')
        .replace(/[.\s]+$/, '');

      if (/^\/(auth|chats|personas|profile|profile-setup|reset-password|login|setup|forgot-password)(\.html|\/index\.html)?$/i.test(normalizedPath)) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      }
      next();
    };

    if (this.#hasNextBuild()) {
      this.app.use(applyNoindexHeader);
      this.app.all(/.*/, async (req, res, next) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) return next();
        const normalizedPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
        const aliasTarget = pageAliases.get(normalizedPath);
        if (aliasTarget) {
          const queryIndex = req.originalUrl.indexOf('?');
          const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
          return res.redirect(301, `${aliasTarget}${search}`);
        }
        try {
          const handle = await this.#prepareNextApp();
          return handle(req, res);
        } catch (err) {
          return next(err);
        }
      });
    } else if (this.staticWebDir && fs.existsSync(this.staticWebDir)) {
      this.app.use((req, res, next) => {
        if (req.path.endsWith('.js') || req.path.endsWith('.css') || req.path.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
        next();
      });

      this.app.use(applyNoindexHeader);

      // Directories such as out/stories/ coexist with out/stories.html in a Next export,
      // so directory redirects are disabled and clean URLs are resolved below.
      this.app.use(express.static(this.staticWebDir, { redirect: false, index: 'index.html' }));

      this.app.get(/.*/, (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        const normalizedPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
        const aliasTarget = pageAliases.get(normalizedPath);
        if (aliasTarget) {
          const queryIndex = req.originalUrl.indexOf('?');
          const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
          return res.redirect(301, `${aliasTarget}${search}`);
        }
        const page = this.#resolveStaticPage(req.path);
        if (page) return res.sendFile(page);
        const redirectTarget = this.#resolveDynamicExportRedirect(req);
        if (redirectTarget) return res.redirect(302, redirectTarget);
        return next();
      });
    }
  }

  #resolveDynamicExportRedirect(req) {
    const storyChatMatch = req.path.match(/^\/chat\/story\/([^/]+)\/?$/);
    if (storyChatMatch) {
      const id = this.#safeDecodeSegment(storyChatMatch[1]);
      if (id && id !== '_shell') return this.#buildQueryRedirect('/chat/story', id, req.query);
    }
    const charChatMatch = req.path.match(/^\/chat\/([^/]+)\/?$/);
    if (charChatMatch) {
      const id = this.#safeDecodeSegment(charChatMatch[1]);
      if (id && id !== 'story' && id !== '_shell') return this.#buildQueryRedirect('/chat', id, req.query);
    }
    const storyLobbyMatch = req.path.match(/^\/stories\/([^/]+)\/?$/);
    if (storyLobbyMatch) {
      const id = this.#safeDecodeSegment(storyLobbyMatch[1]);
      if (id && id !== 'create' && id !== '_shell') return this.#buildQueryRedirect('/stories', id, req.query);
    }
    return null;
  }

  #buildQueryRedirect(basePath, id, query = {}) {
    const params = new URLSearchParams();
    params.set('id', id);
    for (const [key, val] of Object.entries(query || {})) {
      if (key === 'id' || val === undefined || val === null) continue;
      if (Array.isArray(val)) {
        for (const item of val) params.append(key, String(item));
      } else {
        params.set(key, String(val));
      }
    }
    return `${basePath}?${params.toString()}`;
  }

  #safeDecodeSegment(segment) {
    try {
      return decodeURIComponent(segment).trim();
    } catch {
      return null;
    }
  }

  #resolveStaticPage(urlPath) {
    let decoded;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return null;
    }
    const clean = decoded.replace(/\/+$/, '');
    const candidates = clean ? [`${clean}.html`, `${clean}/index.html`] : ['index.html'];
    for (const rel of candidates) {
      const fullPath = path.resolve(this.staticWebDir, `.${path.posix.sep}${rel.replace(/^\/+/, '')}`);
      if (!fullPath.startsWith(this.staticWebDir + path.sep)) continue;
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) return fullPath;
    }
    return null;
  }

  #configureErrorHandling() {
    this.app.use((req, res, next) => {
      const wantsPage = req.method === 'GET' && !req.path.startsWith('/api/') && req.accepts(['html', 'json']) === 'html';
      const notFoundPage = this.staticWebDir ? path.join(this.staticWebDir, '404.html') : null;
      if (wantsPage && notFoundPage && fs.existsSync(notFoundPage)) {
        return res.status(404).sendFile(notFoundPage);
      }
      return next();
    });

    this.app.use((_req, res) => {
      res.status(404).json({
        error: { message: 'Route not found', code: 404 }
      });
    });

    this.app.use((error, req, res, _next) => {
      logger.error('Unhandled server error', {
        requestId: req.requestId || null,
        message: error.message,
        url: req.url,
        method: req.method
      });

      const rawCode = error?.statusCode ?? error?.status ?? error?.code;
      const statusCode =
        typeof rawCode === 'number' && Number.isInteger(rawCode) && rawCode >= 400 && rawCode <= 599
          ? rawCode
          : 500;

      const safeMessage =
        statusCode >= 500
          ? 'Internal server error'
          : (error?.message || 'Internal server error');

      res.status(statusCode).json({
        error: {
          message: safeMessage,
          code: statusCode
        }
      });
    });
  }

  start(port = config.PORT) {
    if (this.#hasNextBuild()) {
      void this.#prepareNextApp().catch((err) => {
        logger.error('next.prepare_failed', { message: err?.message });
      });
    }
    this.httpServer = this.app.listen(port, '0.0.0.0', () => {
      logger.info('server.started', {
        port,
        database: this.dbConnection.engineName,
        aiProvider: config.AI_PROVIDER,
        geminiModel: config.GEMINI_MODEL,
        nextSsr: this.#hasNextBuild()
      });
    });
    return this.httpServer;
  }

  async stop() {
    if (this.httpServer) {
      await new Promise(resolve => this.httpServer.close(resolve));
      this.httpServer = null;
    }
    if (this.ssrCatalogLoader && globalThis.__CAI_SSR_CATALOG_LOADER__ === this.ssrCatalogLoader) {
      delete globalThis.__CAI_SSR_CATALOG_LOADER__;
    }
    if (this.nextApp && typeof this.nextApp.close === 'function') {
      await this.nextApp.close();
    }
    this.nextApp = null;
    this.nextRequestHandler = null;
    this.nextReadyPromise = null;
    await backgroundTaskRegistry.drain(5000);
    await shutdownTracing();
    this.dbConnection.close();
  }
}

export function createApp(options = {}) {
  return new ApplicationServer(options);
}
