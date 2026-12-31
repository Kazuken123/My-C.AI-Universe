import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OPENROUTER_CHAT_MODEL as model, OPENROUTER_MODELS } from '../shared/domain/provider-policy.js';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL || !process.env.DOTENV_CONFIG_PATH ||
    path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR) {
  throw new Error('Run through scripts/run-tests.js with disposable SQLite.');
}
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });
process.env.OPENROUTER_API_KEY = 'fixture-only';
const registryUrl = 'https://openrouter.ai/api/v1/endpoints/zdr';
const chatUrl = 'https://openrouter.ai/api/v1/chat/completions';
const endpoint = {
  model_id: model,
  tag: 'decart/fp4',
  safety_retention: false,
  pricing: { prompt: '0', completion: '0', discount: 0 },
  supported_parameters: ['response_format', 'structured_outputs']
};
const requestRouting = {
  only: ['decart/fp4'], allow_fallbacks: false, require_parameters: true,
  data_collection: 'deny', zdr: true, max_price: { prompt: 0, completion: 0, request: 0, image: 0 }
};
const realFetch = globalThis.fetch;
const calls = [];
const unexpected = [];
let endpoints;
let reply;

function jsonChoice(content) {
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
}

function sse(...data) {
  return new Response(data.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join(''));
}

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === 'http://127.0.0.1:1/health') return new Response(null, { status: 503 });
  if (url === registryUrl) {
    assert.equal(init?.method, undefined);
    assert.equal(init?.headers, undefined);
    assert.equal(init?.body, undefined);
    assert.equal(init?.redirect, 'error');
    calls.push({ url });
    return Response.json({ data: endpoints });
  }
  if (url === chatUrl) {
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer fixture-only');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    return reply(body, init.signal);
  }
  unexpected.push(url);
  throw new Error('Blocked unexpected network request');
};

const { default: express } = await import('express');
const { default: chatRoutes } = await import('../backend/routes/chat.route.js');
const { default: storyRoutes } = await import('../backend/routes/story.route.js');
const { default: authRoutes } = await import('../backend/routes/auth.route.js');
const { authService } = await import('../backend/services/auth.service.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { AIGateway, aiGateway, resolveCloudOssConfig, resolveStageRoute, defaultTimeoutFor } = await import('../backend/ai/index.js');
const { StoryDirectorService } = await import('../backend/services/story-director.service.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const db = getDatabase();
const app = express();
app.use(express.json());
app.use('/api', authRoutes, chatRoutes, storyRoutes);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api`;
let owner;
let other;

before(async () => {
  owner = await authService.register({ username: 'fixture_owner', email: 'owner@example.test', password: 'Fixture-password' });
  other = await authService.register({ username: 'fixture_other', email: 'other@example.test', password: 'Fixture-password' });
  await db.exec("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES ('char','Fixture','fixture','now','now')");
  await db.prepare("INSERT INTO stories (id,title,visibility,owner_user_id,created_at,updated_at) VALUES ('story','Fixture Story','public',?,'now','now')")
    .run(owner.user.id);
});

beforeEach(() => {
  assert.deepEqual(unexpected, []);
  calls.length = 0;
  endpoints = [endpoint];
  reply = body => body.response_format
    ? jsonChoice('{}')
    : body.stream
      ? sse({ choices: [{ delta: { reasoning: 'never emitted' } }] },
        { choices: [{ delta: { content: 'Synthetic reply.' } }] },
        { choices: [{ finish_reason: 'stop' }] }, '[DONE]')
      : jsonChoice('Synthetic reply.');
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise(resolve => server.close(resolve));
  await closeDatabase();
  assert.deepEqual(unexpected, []);
});

function request(route, body, account = owner, method = 'POST') {
  return realFetch(base + route, {
    method: body === undefined ? 'GET' : method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

async function createChat(provider = model) {
  const res = await request('/chats', { characterId: 'char', provider, directorEffort: 'high' });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.provider, provider);
  return body;
}

const posts = () => calls.filter(call => call.url === chatUrl).map(call => call.body);

test('stored Chat selection drives prose, director and appraisal on the exact protected wire route', async () => {
  const session = await createChat();
  const res = await request('/chat', { charId: 'char', sessionId: session.id, message: 'Synthetic turn.' });
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  assert.equal(result.response, 'Synthetic reply.');
  assert.equal(posts().filter(body => body.response_format).length, 2);
  const [prose] = posts().filter(body => !body.response_format);
  assert.deepEqual(Object.keys(prose).sort(), ['max_tokens', 'messages', 'model', 'provider', 'reasoning', 'stream', 'temperature']);
  assert.equal(prose.messages.at(-1).role, 'user');
  assert.match(prose.messages.at(-1).content, /^Synthetic turn\./);
  for (const body of posts()) {
    assert.equal(body.model, model);
    assert.deepEqual(body.provider, requestRouting);
    assert.deepEqual(body.reasoning, { effort: 'low', exclude: true });
    assert.equal(body.stream, false);
    assert.ok(body.messages.every(message => typeof message.content === 'string'));
    for (const field of ['models', 'route', 'tools', 'plugins', 'user']) assert.equal(Object.hasOwn(body, field), false);
    if (body.response_format) assert.equal(body.response_format.type, 'json_schema');
  }
});

test('Story launch and streamed turn use the exact model and keep reasoning out of the transcript', async () => {
  let res = await request('/stories/story/sessions', { provider: model, directorEffort: 'high' });
  const created = await res.json();
  assert.equal(res.status, 201, JSON.stringify(created));
  assert.equal(created.session.provider, model);
  res = await request('/chat?stream=true', { storyId: 'story', sessionId: created.session.id, message: 'Enter the hall.' });
  const transcript = await res.text();
  assert.equal(res.status, 200, transcript);
  assert.match(transcript, /"done":true/);
  assert.match(transcript, /Synthetic reply\./);
  assert.doesNotMatch(transcript, /never emitted/);
  assert.ok(posts().some(body => body.response_format));
  assert.ok(posts().some(body => body.stream));
  assert.ok(posts().every(body => body.model === model));
  const denied = await request('/chat', { storyId: 'story', sessionId: created.session.id, provider: model, message: 'Other user.' }, other);
  assert.equal(denied.status, 404);
  assert.ok(posts().every(body => !JSON.stringify(body).includes('Other user.')));
});

test('blocked choices and paid aliases are rejected before any transport call', async () => {
  assert.equal(OPENROUTER_MODELS.length, 6);
  for (const id of [...OPENROUTER_MODELS.slice(1).map(choice => choice.id), model.replace(':free', ''), 'openrouter/free']) {
    for (const [route, data] of [
      ['/chats', { characterId: 'char' }],
      ['/stories/story/sessions', {}],
      ['/chat', { charId: 'char', message: 'Synthetic turn.' }]
    ]) {
      const res = await request(route, { ...data, provider: id });
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error.field, 'provider');
    }
  }
  assert.deepEqual(calls, []);
});

test('account preferences and sessions keep selection scoped to the authenticated account', async () => {
  const save = await request('/auth/preferences', { storyDefaults: { defaultProvider: model } }, owner, 'PUT');
  assert.equal(save.status, 200, await save.text());
  for (const [account, expected] of [[owner, model], [other, 'gemini']]) {
    const me = await (await request('/auth/me', undefined, account)).json();
    assert.equal(me.user.preferences.storyDefaults.defaultProvider, expected);
  }
  const session = await createChat();
  const res = await request('/chat', { charId: 'char', sessionId: session.id, provider: model, message: 'Other account.' }, other);
  assert.equal(res.status, 404);
  assert.deepEqual(calls, []);
});

test('pricing, retention and schema changes fail closed at the registry boundary', async () => {
  for (const fixtures of [[], [{ ...endpoint, safety_retention: true }], [
    { ...endpoint, pricing: { ...endpoint.pricing, completion: '0.01' } }
  ]]) {
    endpoints = fixtures;
    await assert.rejects(aiGateway.chat({ name: 'Fixture' }, 'Synthetic.', null, { provider: model }), { status: 503 });
  }
  endpoints = [{ ...endpoint, supported_parameters: [] }];
  await assert.rejects(aiGateway.generateStructured({
    provider: model, prompt: 'Synthetic.', schema: { type: 'object' }
  }), { status: 503 });
  await assert.rejects(aiGateway.generateText({ provider: model, model: 'z-ai/glm-5.3', prompt: 'Synthetic.' }), { status: 400 });
  assert.equal(posts().length, 0);
  assert.equal(defaultTimeoutFor(model), 25000);
  assert.equal(defaultTimeoutFor(model, { timeout: 90000 }), 25000);
});

test('a stalled OpenRouter request uses the bounded transport signal', async () => {
  reply = (_body, signal) => new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  await assert.rejects(aiGateway.chat({ name: 'Fixture' }, 'Synthetic.', null, { provider: model, timeout: 25 }), { status: 504 });
  assert.equal(posts().length, 1);
});

test('HTTP and midstream errors are visible and neither persist nor retry failed prose', async () => {
  const session = await createChat();
  const body = { sessionId: session.id, charId: 'char', message: 'Synthetic turn.', directorEffort: 'off' };
  reply = incoming => incoming.response_format ? jsonChoice('{}') : new Response('private upstream details', { status: 404 });
  let res = await request('/chat', body);
  assert.equal(res.status, 404);
  assert.match(await res.text(), /no eligible endpoint/);

  const partial = { choices: [{ delta: { content: 'Partial' } }] };
  const stop = { choices: [{ finish_reason: 'stop' }] };
  const invalidStreams = [
    [{ error: { message: 'private upstream details' } }],
    [partial, { error: { message: 'private upstream details' } }],
    [partial],
    [partial, '[DONE]'],
    [partial, stop],
    [partial, { choices: [{ finish_reason: 'length' }] }, '[DONE]'],
    [partial, stop, { error: { message: 'private upstream details' } }, '[DONE]']
  ].map(events => () => sse(...events));
  invalidStreams.push(() => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(partial)}\n\n`));
    },
    pull(controller) {
      controller.error(new DOMException('Fixture upstream aborted', 'AbortError'));
    }
  }, { highWaterMark: 0 })));
  const initial = await (await request(`/chats/${session.id}`)).json();
  for (const invalidStream of invalidStreams) {
    calls.length = 0;
    reply = incoming => incoming.response_format ? jsonChoice('{}') : invalidStream();
    res = await request('/chat?stream=true', body);
    const transcript = await res.text();
    assert.match(transcript, /"error":"OpenRouter (stream|request failed)/);
    assert.doesNotMatch(transcript, /private upstream details|"done":true/);
    assert.equal(posts().filter(entry => !entry.response_format).length, 1);
    const stored = await (await request(`/chats/${session.id}`)).json();
    assert.deepEqual(stored.messages, initial.messages);
  }
});

test('key alone cannot trigger fallback, and an unrelated configured Cloud OSS provider still works', async () => {
  let cloudCalls = 0;
  let ollamaCalls = 0;
  const gateway = new AIGateway({ ports: {
    gemini: { generateChat() { throw new Error('Synthetic Gemini outage'); } },
    cloud_oss: { generateChat() { cloudCalls++; return 'Cloud fixture'; } },
    ollama: { generateChat() { ollamaCalls++; return 'Local fixture'; } }
  } });
  assert.equal(resolveCloudOssConfig({ OPENROUTER_API_KEY: 'fixture-only' }).configured, false);
  assert.equal(resolveCloudOssConfig({ OPENROUTER_API_KEY: 'fixture-only', CLOUD_OSS_PRESET: 'openrouter' }).configured, false);
  assert.equal(resolveCloudOssConfig({ CLOUD_OSS_API_KEY: 'fixture-only', CLOUD_OSS_BASE_URL: 'https://eu.openrouter.ai/api/v1' }).configured, false);
  assert.equal(await gateway.chat({ name: 'Fixture' }, 'Synthetic.'), 'Local fixture');
  assert.deepEqual([cloudCalls, ollamaCalls], [0, 1]);
  process.env.GROQ_API_KEY = 'fixture-groq';
  try {
    assert.equal(await gateway.chat({ name: 'Fixture' }, 'Synthetic.'), 'Cloud fixture');
    assert.equal(cloudCalls, 1);
  } finally {
    delete process.env.GROQ_API_KEY;
  }
  assert.deepEqual(calls, []);
});

test('stage defaults cannot auto-select OpenRouter and disabled structured selections stay local', async () => {
  assert.equal(resolveStageRoute('story_prose', { env: { AI_PROVIDER: model, AI_STAGE_STORY_PROSE_PROVIDER: model } }).provider, 'gemini');
  const route = resolveStageRoute('director_json', { sessionProvider: model, env: {
    AI_STAGE_DIRECTOR_JSON_PROVIDER: 'gemini', AI_STAGE_DIRECTOR_JSON_MODEL: 'changed'
  } });
  assert.equal(route.provider, model);
  assert.equal(route.model, model);
  const director = new StoryDirectorService({ ai: aiGateway });
  await director.planNextDirectBeat({ provider: OPENROUTER_MODELS[1].id });
  assert.deepEqual(calls, []);
});

test('lookahead and rolling continuity keep using the selected model', async () => {
  const director = new StoryDirectorService({ ai: aiGateway });
  await director.planNextDirectBeat({ provider: model });
  await director.planNextStoryBeat({ provider: model });
  const memory = new SemanticMemoryService({}, null, {
    getSummaryCheckpoint: async () => null,
    getChronicleCheckpoint: async () => null,
    commitSummaryCheckpoint: async () => ({ content: 'Synthetic reply.' }),
    commitChronicleCheckpoint: async () => ({ content: 'Synthetic reply.' })
  });
  const session = {
    id: 'fixture',
    mode: 'story',
    revision: 1,
    provider: model,
    narrativeState: { story: { rollingSummary: 'Earlier fixture summary.' } },
    messages: Array.from({ length: 24 }, (_, i) => ({ id: String(i), role: 'user', content: 'Earlier fixture turn.' }))
  };
  const story = { id: 'story', title: 'Fixture Story' };
  assert.ok(await memory.updateRollingStorySummary(session, story, ''));
  assert.ok(await memory.updateRollingStoryChronicle(session, story, {
    apiKey: '', storyRepo: { upsertChronicleSummary() {} }
  }));
  assert.deepEqual(posts().map(body => [body.model, Boolean(body.response_format)]), [
    [model, true], [model, true], [model, false], [model, false]
  ]);
});
