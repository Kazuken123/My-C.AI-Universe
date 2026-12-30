import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { ChatSessionModel } from '../../../shared/client/chat-session-model.js';

const resolver = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === './auth' && context.parentURL?.endsWith('/lib/api.ts')
      ? './auth.ts'
      : specifier, context);
  },
});
const { api } = await import('../../lib/api.ts');
const { setAuthToken } = await import('../../lib/auth.ts');
resolver.deregister();

function setup(t) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  };
  t.after(() => { delete globalThis.localStorage; });
  setAuthToken('account-a');
}

function sse(...frames) {
  return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('memory result and mutation response cannot settle into a different account', async (t) => {
  setup(t);
  const pending = [];
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise(resolve => pending.push({ url, init, resolve })));
  const read = api.getMemories('character-a', 'session-a');
  const mutation = api.deleteMemory('memory-a');
  assert.equal(pending.length, 2);
  assert.equal(pending[0].url, '/api/memories?characterId=character-a&sessionId=session-a');
  assert.ok(pending.every(req => req.init.headers.Authorization === 'Bearer account-a'));
  setAuthToken('account-b');
  pending[0].resolve(Response.json({ memories: [{ id: 'memory-a' }] }));
  pending[1].resolve(Response.json({ success: true, deletedId: 'memory-a' }));
  for (const operation of [read, mutation]) await assert.rejects(operation, { name: 'AbortError' });
});

test('chat stream rejects foreign request and session IDs before dispatching their events', async (t) => {
  setup(t);
  let fixture;
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => fixture(JSON.parse(body).requestId));
  const payload = { charId: 'character-a', sessionId: 'session-a', message: 'synthetic' };
  const effects = [];
  const send = () => api.sendChatMessageStream(payload, token => effects.push(token), done => { effects.push(done.sessionId); }, {
    onEvent: event => { if (!event.done && !event.token) effects.push('event'); },
  });

  fixture = () => sse({ requestId: 'unrelated', token: 'discard' }, { requestId: 'unrelated', done: true, sessionId: 'session-a' });
  await assert.rejects(send());
  assert.deepEqual(effects, []);

  fixture = requestId => sse({ requestId, done: true, sessionId: 'session-b' });
  await assert.rejects(send());
  assert.deepEqual(effects, []);

  fixture = requestId => {
    assert.equal(typeof requestId, 'string');
    return sse({ requestId, token: 'keep' }, { requestId, done: true, sessionId: 'session-a' });
  };
  await send();
  assert.deepEqual(effects, ['keep', 'session-a']);
});

test('switching accounts mid-stream suppresses all later Story events and errors', async (t) => {
  setup(t);
  let stream;
  let requestId;
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    requestId = JSON.parse(body).requestId;
    return new Response(new ReadableStream({ start(controller) { stream = controller; } }));
  });
  const effects = [];
  let firstToken;
  const started = new Promise(resolve => { firstToken = resolve; });
  const operation = api.sendStoryTurnStream({ storyId: 'story-a', sessionId: 'session-a' }, {
    onToken: token => { effects.push(token); firstToken(); },
    onDirector: () => { effects.push('director'); },
    onDone: () => { effects.push('done'); },
    onError: () => { effects.push('error'); },
  });
  const frame = event => stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ requestId, ...event })}\n\n`));
  frame({ token: 'initial' });
  await started;
  setAuthToken('account-b');
  setAuthToken('account-a');
  frame({ director: { title: 'stale' } });
  frame({ done: true, sessionId: 'session-a' });
  stream.close();
  await assert.rejects(operation, { name: 'AbortError' });
  assert.deepEqual(effects, ['initial']);
});

test('a late Story stream cannot apply its turn after the model switches sessions', async (t) => {
  setup(t);
  let resolveResponse;
  let requestId;
  t.mock.method(globalThis, 'fetch', (_url, { body }) => {
    requestId = JSON.parse(body).requestId;
    return new Promise(resolve => { resolveResponse = resolve; });
  });
  const effects = [];
  const model = new ChatSessionModel({ client: api, setActiveSession: (_scope, id) => effects.push(id) });
  model.setStory({ id: 'story-a' });
  model.setSession({ id: 'session-a', mode: 'story', storyId: 'story-a', messages: [] });
  const operation = model.sendMessage('original draft', {
    onToken: () => effects.push('token'),
    onDone: () => effects.push('done'),
  });
  model.setSession({ id: 'session-b', mode: 'story', storyId: 'story-a', messages: [] });
  resolveResponse(sse({ requestId, token: 'stale' }, { requestId, done: true, sessionId: 'session-a' }));
  assert.equal(await operation, null);
  assert.equal(model.getState().session.id, 'session-b');
  assert.deepEqual(model.getState().session.messages, []);
  assert.deepEqual(effects, ['session-a', 'session-b']);
});
