import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';
import { config, validateEnvironment } from './backend/config/index.js';
import apiRoutes from './backend/routes/index.js';
import { mediaAssetStore } from './backend/services/media-asset.store.js';
import { DatabaseConnection } from './backend/db/database.js';
import {
  securityHeadersMiddleware,
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} from './backend/middlewares/security.js';
import { optionalAuth } from './backend/middlewares/auth.js';
import {
  characterRepository,
  chatSessionRepository,
  personaRepository,
  memoryRepository
} from './backend/repositories/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * ApplicationServer Class (OOP Bootstrap & HTTP Server Lifecycle Manager)
 */
export class ApplicationServer {
  constructor() {
    this.app = express();
    this.httpServer = null;
    this.dbConnection = DatabaseConnection.getInstance();
    this.#initializeProcessHooks();
    this.#initializeDatabase();
    this.#configureMiddleware();
    this.#configureRoutes();
    this.#configureErrorHandling();
  }

  #initializeProcessHooks() {
    process.on('uncaughtException', (err) => {
      console.error('UNCAUGHT EXCEPTION:', err.stack || err);
      process.exit(1);
    });

    process.on('unhandledRejection', (reason) => {
      console.error('UNHANDLED PROMISE REJECTION:', reason);
    });
  }

  #initializeDatabase() {
    validateEnvironment();
    this.dbConnection.connect();
  }

  #configureMiddleware() {
    if (process.env.TRUST_PROXY) {
      const tpVal = process.env.TRUST_PROXY.trim();
      this.app.set('trust proxy', tpVal === 'true' || tpVal === '1' ? 1 : (!isNaN(Number(tpVal)) ? Number(tpVal) : tpVal));
    } else {
      this.app.set('trust proxy', false);
    }
    this.app.disable('x-powered-by');
    this.app.use(securityHeadersMiddleware());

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

    // Apply global rate limiting to all /api routes
    this.app.use('/api', globalRateLimiter.middleware());
    this.app.use(['/api/chat', '/api/chats', '/api/character/generate', '/api/character/generate-image', '/api/character/generate-expressions', '/api/character/parse-wiki'], sensitiveEndpointLimiter.middleware());

    this.app.use(express.json({ limit: '7mb' }));
  }

  #configureRoutes() {
    this.app.get('/api/test', (_req, res) => {
      res.json({ message: 'My C.AI Universe OOP + SQL API is working!' });
    });

    this.app.get('/api/health', async (_req, res) => {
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
      res.json({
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
      });
    });

    this.app.use('/api', apiRoutes);

    const frontendDir = path.join(__dirname, 'frontend');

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

    // Admin Operations Center & Security Assets Gatekeeper
    // Strict server-side RBAC: prevents unauthenticated visitors and regular clients
    // from accessing admin.html, admin-page.js, or admin.css
    // Smoothly redirects any unauthorized client back to the website homepage (/)
    const requireAdminWebAccess = (req, res, next) => {
      optionalAuth(req, res, () => {
        if (!req.user || req.user.role !== 'admin') {
          // If browser is requesting HTML page (/admin or /admin.html), redirect directly home
          if (req.accepts('html') && !req.path.endsWith('.js') && !req.path.endsWith('.css')) {
            return res.redirect('/');
          }
          // If requesting JS/CSS assets or API, reject with 403 Forbidden
          return res.status(403).json({ error: { message: 'Forbidden: Admin access required', code: 403 } });
        }

        next();
      });
    };

    // Intercept any direct static requests to admin files before express.static can serve them
    // Normalize duplicate slashes, backslashes, and trailing Windows NTFS dots/spaces before gating admin assets
    this.app.use((req, res, next) => {
      const normalizedPath = path.posix
        .normalize(String(req.path || '/').replace(/\\/g, '/'))
        .replace(/\/+/g, '/')
        .replace(/[.\s]+$/, '');

      if (/^\/(admin(\.html)?|js\/admin-page\.js|css\/admin\.css|response-lab(\.html)?)$/i.test(normalizedPath)) {
        return requireAdminWebAccess(req, res, next);
      }
      next();
    });

    // Clean URLs & Canonical SEO Redirection Middleware
    // Permanently redirects any incoming *.html route to its clean canonical counterpart,
    // preserving the full query string (e.g. /chat.html?id=123 -> /chat?id=123)
    const HTML_REDIRECTS = {
      '/index.html': '/',
      '/chat.html': '/chat',
      '/create.html': '/create',
      '/chats.html': '/chats',
      '/personas.html': '/personas',
      '/response-lab.html': '/response-lab',
      '/auth.html': '/auth',
      '/login.html': '/auth',
      '/profile-setup.html': '/profile-setup',
      '/reset-password.html': '/reset-password',
      '/characters.html': '/characters',
      '/stories.html': '/stories',
      '/create-story.html': '/create-story',
      '/story.html': '/story'
    };

    this.app.use((req, res, next) => {
      const target = HTML_REDIRECTS[req.path];
      if (target) {
        const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
        return res.redirect(301, target + query);
      }
      next();
    });

    this.app.get(['/admin', '/admin.html'], requireAdminWebAccess, (_req, res) => {
      res.sendFile(path.join(frontendDir, 'admin.html'));
    });

    // Ensure browsers always revalidate JS and CSS assets during live updates
    this.app.use((req, res, next) => {
      if (req.path.endsWith('.js') || req.path.endsWith('.css') || req.path.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
      next();
    });

    this.app.use(express.static(frontendDir));

    this.app.get(['/', '/dashboard'], (_req, res) => {
      res.sendFile(path.join(frontendDir, 'index.html'));
    });

    this.app.get('/chat', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'chat.html'));
    });

    this.app.get(['/auth', '/login'], (_req, res) => {
      res.sendFile(path.join(frontendDir, 'auth.html'));
    });

    this.app.get(['/profile-setup', '/setup'], (_req, res) => {
      res.sendFile(path.join(frontendDir, 'profile-setup.html'));
    });

    this.app.get(['/reset-password', '/forgot-password'], (_req, res) => {
      res.sendFile(path.join(frontendDir, 'reset-password.html'));
    });

    this.app.get('/create', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'create.html'));
    });

    this.app.get('/chats', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'chats.html'));
    });

    this.app.get('/personas', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'personas.html'));
    });

    this.app.get(['/response-lab', '/response-lab.html'], requireAdminWebAccess, (_req, res) => {
      res.sendFile(path.join(frontendDir, 'response-lab.html'));
    });

    this.app.get('/characters', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'index.html'));
    });

    this.app.get('/stories', (_req, res) => {
      res.sendFile(path.join(frontendDir, 'index.html'));
    });

    this.app.get('/create-story', (_req, res, next) => {
      const filePath = path.join(frontendDir, 'create-story.html');
      if (!fs.existsSync(filePath)) return next();
      return res.sendFile(filePath);
    });

    this.app.get('/story', (_req, res, next) => {
      const filePath = path.join(frontendDir, 'story.html');
      if (!fs.existsSync(filePath)) return next();
      return res.sendFile(filePath);
    });

    this.app.get(['/admin', '/admin.html'], requireAdminWebAccess, (_req, res) => {
      res.sendFile(path.join(frontendDir, 'admin.html'));
    });
  }

  #configureErrorHandling() {
    this.app.use((_req, res) => {
      res.status(404).json({
        error: { message: 'Route not found', code: 404 }
      });
    });

    this.app.use((error, req, res, _next) => {
      console.error('Unhandled server error:', {
        message: error.message,
        url: req.url,
        method: req.method,
        timestamp: new Date().toISOString()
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
    this.httpServer = this.app.listen(port, '0.0.0.0', () => {
      console.log(`🚀 My C.AI Universe (OOP + SQL) running at http://localhost:${port}`);
      console.log(`🗄️  Relational Database: ${this.dbConnection.engineName}`);
      console.log(`🤖 Primary AI Provider: ${config.AI_PROVIDER} (${config.GEMINI_MODEL})`);
    });
    return this.httpServer;
  }

  async stop() {
    if (this.httpServer) {
      await new Promise(resolve => this.httpServer.close(resolve));
      this.httpServer = null;
    }
    this.dbConnection.close();
  }
}

export const serverInstance = new ApplicationServer();
export const httpServer = serverInstance.start();
export default serverInstance.app;
