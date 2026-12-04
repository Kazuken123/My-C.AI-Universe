import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH || process.env.TURSO_DATABASE_URL?.trim()) {
  throw new Error('Use npm test (scripts/run-tests.js) so SQLite is isolated.');
}

const { serverInstance } = await import('../server.js');
const { getDatabase, runTransaction } = await import('../backend/db/database.js');
const { runtimeSettingsRepository, userRepository, storyRepository, chatSessionRepository } = await import('../backend/repositories/index.js');
const { colabGlmService, validateEndpointUrl } = await import('../backend/services/colab-glm.service.js');
const {
  ColabGlmPort,
  GLM_REASONING_LEVELS,
  normalizeReasoningLevel,
  stripThinkingTags,
  buildReasoningPayload
} = await import('../backend/ai/providers/colabGlm.js');
const { AIGateway, aiGateway, enforceProviderAccess, resolveProviderForCharacter, ALLOWED_PROVIDERS } = await import('../backend/ai/index.js');
const { chatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
const { responseLabService } = await import('../backend/services/response-lab.service.js');
const { Story, StoryCastMember } = await import('../backend/models/Story.js');

if (!serverInstance.httpServer.listening) {
  await once(serverInstance.httpServer, 'listening');
}

const baseUrl = `http://127.0.0.1:${serverInstance.httpServer.address().port}`;

// Mock OpenAI-compatible Colab G4 GLM upstream server
let mockUpstreamRequests = [];
let mockUpstreamMode = 'ok'; // 'ok' | 'stream_split_think' | 'stream_no_trailing_newline' | '503' | '530'
let mockUpstreamServer;
let mockUpstreamPort;

before(async () => {
  mockUpstreamServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let bodyJson = null;
    try { bodyJson = JSON.parse(bodyText); } catch {}
    mockUpstreamRequests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: bodyJson
    });

    if (req.headers.authorization !== 'Bearer test-glm-api-key') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (mockUpstreamMode === '503' || mockUpstreamMode === '530') {
      const code = mockUpstreamMode === '530' ? 530 : 503;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Upstream HTTP ${code}` }));
      return;
    }

    if (req.url === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'glm-5.3-flash-uncensored-3.05bpw' }] }));
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      if (bodyJson?.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });

        if (mockUpstreamMode === 'stream_no_trailing_newline') {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Stray </th' } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ink>EOF tail' } }] })}`);
          res.end();
          return;
        }

        const sseFrames = mockUpstreamMode === 'stream_split_think'
          ? [
              { choices: [{ delta: { reasoning_content: 'hidden reasoning token', content: '<th' } }] },
              { choices: [{ delta: { content: 'ink>internal secret' } }] },
              { choices: [{ delta: { content: ' thoughts</th' } }] },
              { choices: [{ delta: { content: 'ink>\n\n*Smiles warmly.* ' } }] },
              { choices: [{ delta: { reasoning_content: 'more hidden', content: 'Hello from Colab G4!' } }] }
            ]
          : [
              { choices: [{ delta: { content: 'Stream reply OK.' } }] }
            ];

        for (const frame of sseFrames) {
          res.write(`data: ${JSON.stringify(frame)}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            role: 'assistant',
            reasoning_content: 'Must not leak into visible output',
            content: '<think>Internal chain of thought</think>\n*Nods calmly.* Visible GLM response.'
          }
        }]
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  mockUpstreamServer.listen(0, '127.0.0.1');
  await once(mockUpstreamServer, 'listening');
  mockUpstreamPort = mockUpstreamServer.address().port;
});

after(async () => {
  await Promise.allSettled([...responseLabService.jobs.values()]);
  mockUpstreamServer?.closeAllConnections?.();
  mockUpstreamServer?.close?.();
  serverInstance.httpServer.closeAllConnections();
  await serverInstance.stop();
});

async function apiJson(routePath, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('1. Turso-safe runtime_settings table & RuntimeSettingsRepository TTL cache + invalidation', async () => {
  const db = getDatabase();
  const tableRow = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'runtime_settings'")
    .get();
  assert.equal(tableRow?.name, 'runtime_settings');

  const migrationSrc = readFileSync(
    path.join(rootDir, 'backend/db/migrations/20261204-runtime-settings.js'),
    'utf8'
  );
  assert.equal(migrationSrc.includes('legacy_alter_table'), false);

  runtimeSettingsRepository.clearCache();
  assert.equal(await runtimeSettingsRepository.getJson('test_key'), null);

  await runtimeSettingsRepository.setJson('test_key', { count: 1, nested: { ok: true } });
  const firstRead = await runtimeSettingsRepository.getJson('test_key');
  assert.deepEqual(firstRead, { count: 1, nested: { ok: true } });

  // Mutating returned object must not pollute cache
  firstRead.nested.ok = false;
  const cachedRead = await runtimeSettingsRepository.getJson('test_key');
  assert.equal(cachedRead.nested.ok, true);

  // Upsert overwrites cleanly and invalidates cache
  await runtimeSettingsRepository.setJson('test_key', { count: 2 });
  assert.deepEqual(await runtimeSettingsRepository.getJson('test_key'), { count: 2 });

  assert.equal(await runtimeSettingsRepository.delete('test_key'), true);
  assert.equal(await runtimeSettingsRepository.getJson('test_key'), null);
});

test('2. SSRF & Host-Allowlist guards reject unsafe URLs in production and dev/test', () => {
  const prevEnv = { ...process.env };
  try {
    process.env.GLM_ALLOWED_HOSTS = '.trycloudflare.com';
    delete process.env.GLM_ALLOW_LOCAL_HTTP;

    // Valid cloudflare tunnel normalized to origin
    assert.equal(
      validateEndpointUrl('https://my-gpu-42.trycloudflare.com/v1/chat'),
      'https://my-gpu-42.trycloudflare.com'
    );

    // Reject credentials, query, hash, non-https, disallowed hosts, private/link-local/loopback IPs
    const invalidCases = [
      '',
      'not-a-url',
      'https://user:pass@abc.trycloudflare.com',
      'https://abc.trycloudflare.com/?foo=bar',
      'https://abc.trycloudflare.com/#frag',
      'http://abc.trycloudflare.com',
      'https://trycloudflare.com',
      'https://evil.example.com',
      'https://169.254.169.254',
      'https://10.0.0.1',
      'https://192.168.1.50',
      'https://127.0.0.1:8091',
      'https://[::1]:8091',
      'https://[fe80::1]',
      'http://127.0.0.1:8091'
    ];

    for (const badUrl of invalidCases) {
      assert.throws(
        () => validateEndpointUrl(badUrl),
        err => err.status === 400,
        `Should reject: ${badUrl}`
      );
    }

    // Production rejects http://127.0.0.1 even if allowLocalHttp or allowlist includes 127.0.0.1
    process.env.NODE_ENV = 'production';
    process.env.GLM_ALLOW_LOCAL_HTTP = 'true';
    process.env.GLM_ALLOWED_HOSTS = '.trycloudflare.com,127.0.0.1,localhost';
    assert.throws(() => validateEndpointUrl('http://127.0.0.1:8091'), err => err.status === 400);
    assert.throws(() => validateEndpointUrl('http://localhost:8091'), err => err.status === 400);
    assert.throws(() => validateEndpointUrl('https://[::1]:8091'), err => err.status === 400);

    // Test/dev allows http://127.0.0.1 when explicitly permitted
    process.env.NODE_ENV = 'test';
    assert.equal(validateEndpointUrl('http://127.0.0.1:8091/v1'), 'http://127.0.0.1:8091');
  } finally {
    process.env = prevEnv;
  }
});

test('3. Webhook authentication (503 unset, 401 invalid, 200 timingSafeEqual) & Admin RBAC', async () => {
  const prevEnv = { ...process.env };
  try {
    process.env.GLM_ALLOWED_HOSTS = '.trycloudflare.com,127.0.0.1';
    process.env.GLM_ALLOW_LOCAL_HTTP = 'true';
    process.env.GLM_API_KEY = 'test-glm-api-key';

    // 503 when GLM_WEBHOOK_SECRET is unset
    delete process.env.GLM_WEBHOOK_SECRET;
    const unsetRes = await apiJson('/api/integrations/colab-glm/register', {
      method: 'POST',
      body: { endpointUrl: `http://127.0.0.1:${mockUpstreamPort}` },
      headers: { 'x-glm-webhook-secret': 'anything' }
    });
    assert.equal(unsetRes.status, 503);

    // 401 when missing or wrong secret
    process.env.GLM_WEBHOOK_SECRET = 'super-secret-webhook-key-2026';
    const missingRes = await apiJson('/api/integrations/colab-glm/register', {
      method: 'POST',
      body: { endpointUrl: `http://127.0.0.1:${mockUpstreamPort}` }
    });
    assert.equal(missingRes.status, 401);

    const wrongRes = await apiJson('/api/integrations/colab-glm/register', {
      method: 'POST',
      body: { endpointUrl: `http://127.0.0.1:${mockUpstreamPort}` },
      headers: { 'x-glm-webhook-secret': 'wrong-secret-same-length-2026!' }
    });
    assert.equal(wrongRes.status, 401);

    // 200 when valid secret
    const okReg = await apiJson('/api/integrations/colab-glm/register', {
      method: 'POST',
      body: {
        endpointUrl: `http://127.0.0.1:${mockUpstreamPort}`,
        modelName: 'glm-5.3-flash-uncensored-3.05bpw',
        quantTier: '3.05',
        maxContext: 131072
      },
      headers: { 'x-glm-webhook-secret': 'super-secret-webhook-key-2026' }
    });
    assert.equal(okReg.status, 200);
    assert.equal(okReg.data.success, true);
    assert.equal(okReg.data.endpoint.quantTier, '3.05');

    // Create standard user and admin user
    const userReg = await apiJson('/api/auth/register', {
      method: 'POST',
      body: { username: 'glm_std_user', password: 'StrongPassword123', displayName: 'Standard' }
    });
    assert.equal(userReg.status, 201);

    const adminReg = await apiJson('/api/auth/register', {
      method: 'POST',
      body: { username: 'glm_admin_user', password: 'StrongPassword123', displayName: 'Admin' }
    });
    assert.equal(adminReg.status, 201);
    await userRepository.updateRole(adminReg.data.user.id, 'admin');

    // Admin endpoints require admin
    assert.equal((await apiJson('/api/admin/glm-endpoint')).status, 401);
    assert.equal((await apiJson('/api/admin/glm-endpoint', { token: userReg.data.token })).status, 403);
    assert.equal((await apiJson('/api/admin/glm-endpoint', { method: 'DELETE', token: userReg.data.token })).status, 403);

    const adminGet = await apiJson('/api/admin/glm-endpoint?force=true', { token: adminReg.data.token });
    assert.equal(adminGet.status, 200);
    assert.equal(adminGet.data.online, true);
    assert.equal(adminGet.data.quantTier, '3.05');
    assert.equal('apiKey' in adminGet.data, false, 'Must never expose apiKey');

    // Unregister webhook clears DB persistence
    const unregRes = await apiJson('/api/integrations/colab-glm/unregister', {
      method: 'POST',
      headers: { Authorization: 'Bearer super-secret-webhook-key-2026' }
    });
    assert.equal(unregRes.status, 200);

    const afterClear = await apiJson('/api/admin/glm-endpoint?force=true', { token: adminReg.data.token });
    assert.equal(afterClear.status, 200);
    assert.equal(afterClear.data.configured, false);
    assert.equal(afterClear.data.online, false);
  } finally {
    process.env = prevEnv;
  }
});

test('4. Reasoning levels, <think> / reasoning_content stripping & chunk-split SSE streaming', async () => {
  assert.deepEqual([...GLM_REASONING_LEVELS], ['off', 'low', 'medium', 'high']);
  assert.equal(normalizeReasoningLevel(' HIGH '), 'high');
  assert.equal(normalizeReasoningLevel('invalid'), 'off');

  assert.deepEqual(buildReasoningPayload('off', 512), {
    chat_template_kwargs: { enable_thinking: false },
    max_tokens: 512
  });
  assert.deepEqual(buildReasoningPayload('low', 1024), {
    chat_template_kwargs: { enable_thinking: true },
    reasoning_effort: 'low',
    max_tokens: 2048
  });
  assert.deepEqual(buildReasoningPayload('medium', 1024), {
    chat_template_kwargs: { enable_thinking: true },
    reasoning_effort: 'medium',
    max_tokens: 3072
  });
  assert.deepEqual(buildReasoningPayload('high', 1024), {
    chat_template_kwargs: { enable_thinking: true },
    reasoning_effort: 'high',
    max_tokens: 4096
  });

  assert.equal(stripThinkingTags('<think>secret</think>\nHello there!'), 'Hello there!');
  assert.equal(stripThinkingTags('Before <THINK>mid</think> After'), 'Before  After');

  const prevEnv = { ...process.env };
  try {
    process.env.GLM_ALLOWED_HOSTS = '.trycloudflare.com,127.0.0.1';
    process.env.GLM_ALLOW_LOCAL_HTTP = 'true';
    process.env.GLM_API_KEY = 'test-glm-api-key';

    await colabGlmService.registerEndpoint({
      endpointUrl: `http://127.0.0.1:${mockUpstreamPort}`,
      quantTier: '3.05',
      maxContext: 131072
    });

    const port = new ColabGlmPort();
    mockUpstreamRequests = [];
    mockUpstreamMode = 'ok';

    const reply = await port.generateChat(
      { name: 'Kana Arima', personality: 'Sharp-tongued actress' },
      'Hello!',
      [],
      { reasoningLevel: 'medium' }
    );
    assert.equal(reply, '*Nods calmly.* Visible GLM response.');
    assert.equal(mockUpstreamRequests.at(-1).body.reasoning_effort, 'medium');
    assert.equal(mockUpstreamRequests.at(-1).body.max_tokens, 3072);
    assert.equal(mockUpstreamRequests.at(-1).body.chat_template_kwargs.enable_thinking, true);

    // Chunk-split <think>...</think> + reasoning_content in SSE stream
    mockUpstreamMode = 'stream_split_think';
    let streamed = '';
    for await (const tok of port.generateChatStream(
      { name: 'Kana Arima', personality: 'Sharp-tongued actress' },
      'Tell me a story',
      [],
      { reasoningLevel: 'high' }
    )) {
      streamed += tok;
    }
    assert.equal(streamed, '*Smiles warmly.* Hello from Colab G4!');
    assert.equal(streamed.includes('<think>'), false);
    assert.equal(streamed.includes('hidden reasoning'), false);
    assert.equal(streamed.includes('internal secret'), false);

    // Non-newline-terminated final SSE line at EOF + stray </think> split across chunks
    mockUpstreamMode = 'stream_no_trailing_newline';
    let eofStreamed = '';
    for await (const tok of port.generateChatStream(
      { name: 'Kana Arima', personality: 'Sharp-tongued actress' },
      'EOF test',
      [],
      { reasoningLevel: 'low' }
    )) {
      eofStreamed += tok;
    }
    assert.equal(eofStreamed, 'Stray EOF tail');
  } finally {
    await colabGlmService.unregisterEndpoint();
    process.env = prevEnv;
  }
});

test('5. Admin-only gating across chat, story, and Response Lab + automatic Gemini fallback when offline', async () => {
  assert.equal(ALLOWED_PROVIDERS.includes('colab_glm'), true);
  assert.equal(enforceProviderAccess('colab_glm', { role: 'user' }), 'gemini');
  assert.equal(enforceProviderAccess('colab_glm', null), 'gemini');
  assert.equal(enforceProviderAccess('colab_glm', { role: 'admin' }), 'colab_glm');

  // Kana Arima must honor explicit colab_glm even when MODAL_GEMMA_ENDPOINT is configured
  const savedModal = process.env.MODAL_GEMMA_ENDPOINT;
  process.env.MODAL_GEMMA_ENDPOINT = 'https://example--gemma4.modal.run';
  try {
    assert.equal(
      resolveProviderForCharacter({ id: '1766394139616', name: 'Kana Arima' }, 'colab_glm'),
      'colab_glm'
    );
  } finally {
    if (savedModal === undefined) delete process.env.MODAL_GEMMA_ENDPOINT;
    else process.env.MODAL_GEMMA_ENDPOINT = savedModal;
  }

  const prevEnv = { ...process.env };
  const origChat = aiGateway.providers.get('colab_glm');
  const origGemini = aiGateway.providers.get('gemini');
  let glmInvokedCount = 0;
  let geminiInvokedCount = 0;

  try {
    process.env.GLM_ALLOWED_HOSTS = '.trycloudflare.com,127.0.0.1';
    process.env.GLM_ALLOW_LOCAL_HTTP = 'true';
    process.env.GLM_API_KEY = 'test-glm-api-key';

    // Ensure endpoint is unregistered -> offline fallback test
    await colabGlmService.unregisterEndpoint();

    // AIGateway falls back to Gemini when colab_glm throws 503 offline (both chat & chatStream)
    const fallbackGw = new AIGateway({
      ports: {
        colab_glm: new ColabGlmPort(),
        gemini: {
          async generateChat() { return '*Gemini fallback reply.*'; },
          async *generateChatStream() { yield '*Gemini stream fallback.*'; }
        }
      }
    });
    const chatRes = await fallbackGw.chat({ name: 'Kana' }, 'Hi', [], { provider: 'colab_glm' });
    assert.equal(chatRes, '*Gemini fallback reply.*');

    let streamFallbackOut = '';
    for await (const chunk of fallbackGw.chatStream({ name: 'Kana' }, 'Hi', [], { provider: 'colab_glm' })) {
      streamFallbackOut += chunk;
    }
    assert.equal(streamFallbackOut, '*Gemini stream fallback.*');

    // HTTP 530 (Cloudflare tunnel offline) from live endpoint must also trigger Gemini fallback
    await colabGlmService.registerEndpoint({
      endpointUrl: `http://127.0.0.1:${mockUpstreamPort}`,
      quantTier: '3.05',
      maxContext: 131072
    });
    mockUpstreamMode = '530';
    const chat530 = await fallbackGw.chat({ name: 'Kana' }, 'Hi', [], { provider: 'colab_glm' });
    assert.equal(chat530, '*Gemini fallback reply.*');

    let stream530 = '';
    for await (const chunk of fallbackGw.chatStream({ name: 'Kana' }, 'Hi', [], { provider: 'colab_glm' })) {
      stream530 += chunk;
    }
    assert.equal(stream530, '*Gemini stream fallback.*');
    mockUpstreamMode = 'ok';

    // Register live upstream and wire spy ports on global aiGateway to verify non-admin gating end-to-end
    await colabGlmService.registerEndpoint({
      endpointUrl: `http://127.0.0.1:${mockUpstreamPort}`,
      quantTier: '3.05',
      maxContext: 131072
    });

    aiGateway.registerProvider('colab_glm', {
      async generateChat(_c, _m, _mem, opts) {
        glmInvokedCount++;
        return `*Admin GLM reply (${opts.reasoningLevel}).*`;
      },
      async *generateChatStream(_c, _m, _mem, opts) {
        glmInvokedCount++;
        yield `*Admin GLM stream (${opts.reasoningLevel}).*`;
      }
    });
    aiGateway.registerProvider('gemini', {
      async generateChat() {
        geminiInvokedCount++;
        return '*Gemini standard reply.*';
      },
      async *generateChatStream() {
        geminiInvokedCount++;
        yield '*Gemini standard stream.*';
      }
    });

    // Stub appraiser so chat turns don't call external Gemini API
    const origAppraise = chatTurnPipeline.appraiser.appraise;
    chatTurnPipeline.appraiser.appraise = async () => null;

    try {
      const userReg = await apiJson('/api/auth/register', {
        method: 'POST',
        body: { username: 'glm_non_admin', password: 'StrongPassword123', displayName: 'NonAdmin' }
      });
      const adminReg = await apiJson('/api/auth/register', {
        method: 'POST',
        body: { username: 'glm_super_admin', password: 'StrongPassword123', displayName: 'SuperAdmin' }
      });
      await userRepository.updateRole(adminReg.data.user.id, 'admin');

      // Non-admin create session with provider: 'colab_glm' -> downgraded to 'gemini'
      const userSess = await apiJson('/api/chats', {
        method: 'POST',
        token: userReg.data.token,
        body: { characterId: '1766160797313', provider: 'colab_glm' }
      });
      assert.equal(userSess.status, 201);
      assert.equal(userSess.data.provider, 'gemini');

      // Non-admin chat turn forcing provider: 'colab_glm' -> downgraded to 'gemini', never invokes colab_glm
      const userTurn = await apiJson('/api/chat', {
        method: 'POST',
        token: userReg.data.token,
        body: {
          charId: '1766160797313',
          sessionId: userSess.data.id,
          provider: 'colab_glm',
          reasoningLevel: 'high',
          message: 'Hello!'
        }
      });
      assert.equal(userTurn.status, 200);
      assert.equal(glmInvokedCount, 0);
      assert.equal(geminiInvokedCount, 1);

      // Non-admin Story session creation with provider: 'colab_glm' -> downgraded to 'gemini'
      const testStory = new Story({
        id: 'story_glm_gate_test',
        originType: 'original',
        title: 'GLM Gate Story',
        worldPremise: 'Testing admin gating',
        visibility: 'public',
        ownerUserId: adminReg.data.user.id
      });
      await storyRepository.saveStoryWithAssets(
        testStory,
        [new StoryCastMember({ storyId: testStory.id, name: 'Guide', roleTier: 'lead' })],
        []
      );

      const userStorySess = await apiJson(`/api/stories/${testStory.id}/sessions`, {
        method: 'POST',
        token: userReg.data.token,
        body: { provider: 'colab_glm' }
      });
      assert.equal(userStorySess.status, 201);
      assert.equal(userStorySess.data.session.provider, 'gemini');

      // Non-admin Response Lab creation with provider: 'colab_glm' -> downgraded to 'gemini'
      const userLab = await responseLabService.create(
        userReg.data.user.id,
        { characterId: '1766160797313', provider: 'colab_glm' },
        userReg.data.user
      );
      assert.equal(userLab.snapshot.provider, 'gemini');

      // Admin CAN use colab_glm + reasoningLevel
      const adminSess = await apiJson('/api/chats', {
        method: 'POST',
        token: adminReg.data.token,
        body: { characterId: '1766160797313', provider: 'colab_glm' }
      });
      assert.equal(adminSess.status, 201);
      assert.equal(adminSess.data.provider, 'colab_glm');

      const adminTurn = await apiJson('/api/chat', {
        method: 'POST',
        token: adminReg.data.token,
        body: {
          charId: '1766160797313',
          sessionId: adminSess.data.id,
          provider: 'colab_glm',
          reasoningLevel: 'high',
          message: 'Think deeply about this.'
        }
      });
      assert.equal(adminTurn.status, 200);
      assert.equal(glmInvokedCount, 1);
      assert.equal(adminTurn.data.response, '*Admin GLM reply (high).*');

      // Pre-existing DB session with session.provider = 'colab_glm' owned by a non-admin (e.g. demoted admin):
      // 1) 1:1 chat with provider omitted must downgrade to 'gemini', persist 'gemini', and never invoke colab_glm
      const db = getDatabase();
      const staleCharSess = await apiJson('/api/chats', {
        method: 'POST',
        token: userReg.data.token,
        body: { characterId: '1766160797313', provider: 'gemini' }
      });
      assert.equal(staleCharSess.status, 201);
      await db.prepare('UPDATE chat_sessions SET provider = ? WHERE id = ?').run('colab_glm', staleCharSess.data.id);

      const staleCharTurn = await apiJson('/api/chat', {
        method: 'POST',
        token: userReg.data.token,
        body: {
          charId: '1766160797313',
          sessionId: staleCharSess.data.id,
          message: 'Omitted provider turn'
        }
      });
      assert.equal(staleCharTurn.status, 200);
      assert.equal(glmInvokedCount, 1, 'colab_glm must NOT be invoked for non-admin with stale session.provider');
      const reloadedStaleChar = await chatSessionRepository.findById(staleCharSess.data.id, userReg.data.user.id);
      assert.equal(reloadedStaleChar.provider, 'gemini');

      // 2) Story chat with pre-existing session.provider = 'colab_glm' and provider omitted
      const staleStorySess = await apiJson(`/api/stories/${testStory.id}/sessions`, {
        method: 'POST',
        token: userReg.data.token,
        body: { provider: 'gemini' }
      });
      assert.equal(staleStorySess.status, 201);
      await db.prepare('UPDATE chat_sessions SET provider = ? WHERE id = ?').run('colab_glm', staleStorySess.data.session.id);

      const staleStoryTurn = await apiJson('/api/chat', {
        method: 'POST',
        token: userReg.data.token,
        body: {
          storyId: testStory.id,
          sessionId: staleStorySess.data.session.id,
          message: 'Advance story'
        }
      });
      assert.equal(staleStoryTurn.status, 200);
      assert.equal(glmInvokedCount, 1, 'colab_glm must NOT be invoked for non-admin story turn');
      const reloadedStaleStory = await chatSessionRepository.findById(staleStorySess.data.session.id, userReg.data.user.id);
      assert.equal(reloadedStaleStory.provider, 'gemini');

      // 3) ResponseLabService.create with sourceSessionId pointing to a stale 'colab_glm' session
      await db.prepare('UPDATE chat_sessions SET provider = ? WHERE id = ?').run('colab_glm', staleCharSess.data.id);
      const staleLab = await responseLabService.create(
        userReg.data.user.id,
        { sourceSessionId: staleCharSess.data.id },
        userReg.data.user
      );
      assert.equal(staleLab.snapshot.provider, 'gemini');
    } finally {
      chatTurnPipeline.appraiser.appraise = origAppraise;
    }
  } finally {
    aiGateway.registerProvider('colab_glm', origChat);
    aiGateway.registerProvider('gemini', origGemini);
    await colabGlmService.unregisterEndpoint();
    process.env = prevEnv;
  }
});

test('6. Colab G4 notebook JSON & required configuration cells are valid', () => {
  const nbPath = path.join(rootDir, 'notebooks/colab-g4-glm53-cloud.ipynb');
  const nb = JSON.parse(readFileSync(nbPath, 'utf8'));
  assert.equal(nb.nbformat, 4);
  assert.equal(nb.cells.length, 4);
  const allSrc = nb.cells.map(c => c.source.join('')).join('\n');
  for (const needle of [
    'nvidia-smi',
    'QUANT_TIER',
    'MAX_CONTEXT',
    'CMAKE_CUDA_ARCHITECTURES={CUDA_ARCH}',
    'MAYA_GLM_PCIE_SHARE',
    'MAYA_GLM_CPU_LANE',
    'MAYA_GLM_NGRAM_DRAFT',
    'MAYA_GLM_DSA_GRAPHS',
    '--spec-min-p',
    'hmac.compare_digest',
    'posixpath.normpath',
    'urllib.parse.unquote',
    'urllib.parse.quote',
    '/%252e%252e/',
    'Transfer-Encoding',
    'sanitized_env',
    '127.0.0.1:8090',
    '127.0.0.1:8091',
    'cloudflared',
    '/api/integrations/colab-glm/register',
    '/api/integrations/colab-glm/unregister'
  ]) {
    assert.ok(allSrc.includes(needle), `Notebook must include ${needle}`);
  }
});
