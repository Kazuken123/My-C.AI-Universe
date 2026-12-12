import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const port = Number(process.env.E2E_BACKEND_PORT || '3101');
const tempDir = mkdtempSync(path.join(tmpdir(), 'cai-pw-e2e-'));

// Enforce strict isolation: never connect to Turso, live Gemini APIs, SMTP, or external AI endpoints.
for (const key of [
  'TURSO_DATABASE_URL',
  'TURSO_AUTH_TOKEN',
  'GEMINI_API_KEY',
  'GOOGLE_CLIENT_ID',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'GMAIL_USER',
  'GMAIL_APP_PASS',
  'ADMIN_USERNAMES',
  'ADMIN_EMAILS',
  'TEST_BASE_URL',
  'NODE_OPTIONS',
  'GLM_ENDPOINT_URL',
  'GLM_API_KEY',
  'GLM_WEBHOOK_SECRET',
  'GLM_ALLOWED_HOSTS',
  'GLM_ALLOW_LOCAL_HTTP',
  'MODAL_GEMMA_ENDPOINT',
  'FISH_AUDIO_API_KEY',
]) {
  process.env[key] = '';
}

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = path.join(tempDir, 'unused.env');
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.DOTENV_CONFIG_OVERRIDE = 'false';
process.env.SQLITE_PATH = path.join(tempDir, 'universe.sqlite');
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'ci-only-isolated-test-secret-never-use-in-production';
process.env.AI_PROVIDER = 'gemini';
process.env.MEMORY_SERVICE_URL = 'http://127.0.0.1:1';
process.env.OLLAMA_URL = 'http://127.0.0.1:1';
process.env.PUBLIC_BASE_URL = `http://127.0.0.1:${port}`;
process.env.PORT = String(port);

function registerOfflineAiFixtures(aiOrchestrator) {
  const fixture = {
    providerName: 'playwright-offline-fixture',
    async generateReply(character) {
      return `${character.name}: A deterministic offline reply for Playwright E2E.`;
    },
    async *generateReplyStream(character) {
      yield `${character.name}: `;
      yield 'A deterministic offline streamed reply for Playwright E2E.';
    },
  };
  aiOrchestrator.registerProvider('gemini', fixture);
  aiOrchestrator.registerProvider('ollama', fixture);
}

const { aiOrchestrator } = await import('../../../../backend/ai/index.js');
registerOfflineAiFixtures(aiOrchestrator);

const { httpServer } = await import('../../../../server.js');
const { closeDatabase } = await import('../../../../backend/db/database.js');

if (!httpServer.listening) {
  await once(httpServer, 'listening');
}

const address = httpServer.address();
const boundPort = typeof address === 'object' && address ? address.port : port;
console.log(`[e2e-backend] Listening on http://127.0.0.1:${boundPort} (sqlite: ${process.env.SQLITE_PATH})`);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await new Promise((resolve) => httpServer.close(resolve));
  } catch {
    // ignore close errors during teardown
  }
  try {
    closeDatabase();
  } catch {
    // ignore db close errors during teardown
  }
  try {
    if (
      path.dirname(path.resolve(tempDir)) === path.resolve(tmpdir()) &&
      path.basename(tempDir).startsWith('cai-pw-e2e-')
    ) {
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
    }
  } catch {
    // ignore cleanup errors
  }
  process.exit(0);
}

process.once('SIGTERM', () => { void shutdown(); });
process.once('SIGINT', () => { void shutdown(); });
