import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError as SharedApiError, UniverseClient } from '../../../shared/client/universe-client.js';
import { ChatSessionModel } from '../../../shared/client/chat-session-model.js';
import {
  hydrateAuthSession,
  isAuthRejectionError,
  isAbortError,
  getErrorMessage,
  runAsyncAction,
} from '../../lib/client-resilience.ts';

test('hydrateAuthSession retains token and session state on 5xx and network getMe failures', async () => {
  const existingUser = { id: 'u1', username: 'pilot' };

  // 503 Service Unavailable from UniverseClient ApiError (different class from types/api.ts ApiError)
  let storedToken = 'valid.jwt.token';
  let userState = existingUser;
  let tokenState = storedToken;
  let loadingState = true;
  let removedCount = 0;

  await hydrateAuthSession({
    getAuthToken: () => storedToken,
    removeAuthToken: () => {
      removedCount += 1;
      storedToken = null;
    },
    getMe: async () => {
      throw new SharedApiError('Upstream temporarily unavailable', 503);
    },
    setUser: (u) => { userState = u; },
    setToken: (t) => { tokenState = t; },
    setLoading: (l) => { loadingState = l; },
  });

  assert.equal(removedCount, 0);
  assert.equal(storedToken, 'valid.jwt.token');
  assert.deepEqual(userState, existingUser);
  assert.equal(tokenState, 'valid.jwt.token');
  assert.equal(loadingState, false);

  // Network TypeError (no numeric status property)
  loadingState = true;
  await hydrateAuthSession({
    getAuthToken: () => storedToken,
    removeAuthToken: () => {
      removedCount += 1;
      storedToken = null;
    },
    getMe: async () => {
      throw new TypeError('Failed to fetch');
    },
    setUser: (u) => { userState = u; },
    setToken: (t) => { tokenState = t; },
    setLoading: (l) => { loadingState = l; },
  });

  assert.equal(removedCount, 0);
  assert.equal(storedToken, 'valid.jwt.token');
  assert.deepEqual(userState, existingUser);
  assert.equal(loadingState, false);
});

test('hydrateAuthSession clears stored token on 401, 403, and authenticated: false', async () => {
  assert.equal(isAuthRejectionError(new SharedApiError('Unauthorized', 401)), true);
  assert.equal(isAuthRejectionError(new SharedApiError('Forbidden', 403)), true);
  assert.equal(isAuthRejectionError(new SharedApiError('Server error', 500)), false);
  assert.equal(isAuthRejectionError(new Error('Network down')), false);

  for (const scenario of [
    { name: 'authenticated false', getMe: async () => ({ authenticated: false, user: null }) },
    { name: 'HTTP 401', getMe: async () => { throw new SharedApiError('Expired', 401); } },
    { name: 'HTTP 403', getMe: async () => { throw new SharedApiError('Revoked', 403); } },
  ]) {
    let storedToken = 'stale.jwt.token';
    let userState = { id: 'u1' };
    let tokenState = storedToken;
    let loadingState = true;

    await hydrateAuthSession({
      getAuthToken: () => storedToken,
      removeAuthToken: () => { storedToken = null; },
      getMe: scenario.getMe,
      setUser: (u) => { userState = u; },
      setToken: (t) => { tokenState = t; },
      setLoading: (l) => { loadingState = l; },
    });

    assert.equal(storedToken, null, `${scenario.name} should remove stored token`);
    assert.equal(userState, null, `${scenario.name} should clear user state`);
    assert.equal(tokenState, null, `${scenario.name} should clear token state`);
    assert.equal(loadingState, false, `${scenario.name} should clear loading state`);
  }
});

test('stream abort cleanup distinguishes local AbortError and preserves real stream error messages', async () => {
  const controller = new AbortController();
  let capturedSignal = null;

  const client = new UniverseClient({
    baseUrl: 'http://localhost:3000',
    getToken: () => 'jwt_123',
    fetchImpl: async (_url, init) => {
      capturedSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abortErr = new DOMException('The operation was aborted.', 'AbortError');
          reject(abortErr);
        });
      });
    },
  });

  const streamPromise = client.sendChatMessageStream(
    { charId: 'c1', sessionId: 's1', message: 'Hello' },
    () => {},
    () => {},
    { abortController: controller }
  );

  assert.equal(capturedSignal, controller.signal);
  controller.abort();

  let caughtErr = null;
  try {
    await streamPromise;
  } catch (err) {
    caughtErr = err;
  }

  assert.ok(caughtErr);
  assert.equal(isAbortError(caughtErr), true);

  // Real stream error preserves message; empty error falls back to default message
  const fallback = 'Connection interrupted. Review the conversation before sending again.';
  assert.equal(isAbortError(new Error('Provider quota exceeded')), false);
  assert.equal(getErrorMessage(new Error('Provider quota exceeded'), fallback), 'Provider quota exceeded');
  assert.equal(getErrorMessage(new Error('   '), fallback), fallback);
  assert.equal(getErrorMessage('raw error', fallback), fallback);
});

test('runAsyncAction handles memory and story ChatSessionModel rejections without unhandled promises', async () => {
  // 1. Memory add rejection preserves draft and surfaces error text
  let draft = 'Promised to meet at the clock tower';
  let addError = '';
  const memoryOk = await runAsyncAction(
    async () => {
      throw new SharedApiError('Memory storage full', 500);
    },
    {
      fallbackMessage: 'Could not add memory. Please try again.',
      onClearError: () => { addError = ''; },
      onError: (msg) => { addError = msg; },
    }
  );
  if (memoryOk) {
    draft = '';
  }
  assert.equal(memoryOk, false);
  assert.equal(draft, 'Promised to meet at the clock tower');
  assert.equal(addError, 'Memory storage full');

  // 2. Story ChatSessionModel async methods surface errors and keep edit mode open on editMessage failure
  const failingClient = {
    updateChatMessage: async () => { throw new SharedApiError('Failed to save edit', 500); },
    rewindChatSession: async () => { throw new SharedApiError('Rewind conflict', 409); },
    sendChatMessage: async () => { throw new SharedApiError('Model overloaded', 503); },
  };
  const model = new ChatSessionModel({ client: failingClient });
  model.setSession({
    id: 'story_sess_1',
    storyId: 'story_1',
    mode: 'story',
    messages: [{ id: 'm1', role: 'model', content: 'Original line', isPinned: false }],
  });

  let actionError = '';
  let editingId = 'm1';

  const editOk = await runAsyncAction(() => model.editMessage('m1', 'Updated line'), {
    fallbackMessage: 'Failed to save message edit.',
    onClearError: () => { actionError = ''; },
    onError: (msg) => { actionError = msg; },
  });
  if (editOk) editingId = null;
  assert.equal(editOk, false);
  assert.equal(editingId, 'm1');
  assert.equal(actionError, 'Failed to save edit');

  const rewindOk = await runAsyncAction(() => model.rewindToMessage('m1'), {
    fallbackMessage: 'Failed to rewind storyline.',
    onClearError: () => { actionError = ''; },
    onError: (msg) => { actionError = msg; },
  });
  assert.equal(rewindOk, false);
  assert.equal(actionError, 'Rewind conflict');

  const regenOk = await runAsyncAction(() => model.regenerateVariant('m1'), {
    fallbackMessage: 'Failed to generate alternative take.',
    onClearError: () => { actionError = ''; },
    onError: (msg) => { actionError = msg; },
  });
  assert.equal(regenOk, false);
  assert.equal(actionError, 'Model overloaded');

  const pinOk = await runAsyncAction(() => model.togglePinMessage('m1'), {
    fallbackMessage: 'Failed to update pinned message.',
    onClearError: () => { actionError = ''; },
    onError: (msg) => { actionError = msg; },
  });
  assert.equal(pinOk, false);
  assert.equal(actionError, 'Failed to save edit');

  model.destroy();
});
