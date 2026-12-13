import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureGoogleGsiScript,
  createGoogleOAuthSession,
  formatGoogleAuthError,
  resolveGoogleClientId
} from '../shared/client/google-auth.js';

function createFakeDom({ existingScript = null } = {}) {
  const appended = [];
  const makeScript = () => {
    const listeners = new Map();
    return {
      src: '',
      async: false,
      defer: false,
      addEventListener(event, cb) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(cb);
      },
      dispatch(event) {
        for (const cb of listeners.get(event) || []) cb();
      }
    };
  };

  let createdScript = existingScript;
  const fakeDocument = {
    head: {
      appendChild(el) {
        appended.push(el);
        return el;
      }
    },
    querySelector() {
      return existingScript;
    },
    createElement(tag) {
      assert.equal(tag, 'script');
      createdScript = makeScript();
      return createdScript;
    }
  };

  return {
    fakeDocument,
    appended,
    makeScript,
    getScript: () => createdScript
  };
}

describe('shared/client/google-auth', () => {
  let prevWindow;
  let prevDocument;

  beforeEach(() => {
    prevWindow = globalThis.window;
    prevDocument = globalThis.document;
  });

  afterEach(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  });

  describe('ensureGoogleGsiScript', () => {
    it('rejects when window or document is undefined (non-browser environment)', async () => {
      globalThis.window = undefined;
      globalThis.document = undefined;
      await assert.rejects(
        () => ensureGoogleGsiScript(),
        /requires a browser environment/i
      );
    });

    it('resolves immediately when window.google.accounts is already ready', async () => {
      const accounts = { id: {}, oauth2: {} };
      globalThis.window = { google: { accounts } };
      globalThis.document = createFakeDom().fakeDocument;

      const resolved = await ensureGoogleGsiScript();
      assert.equal(resolved, accounts);
    });

    it('injects script tag and resolves on script load event', async () => {
      const dom = createFakeDom();
      globalThis.window = {};
      globalThis.document = dom.fakeDocument;

      const promise = ensureGoogleGsiScript({ timeoutMs: 2000 });
      const script = dom.getScript();
      assert.equal(dom.appended.length, 1);
      assert.equal(script.src, 'https://accounts.google.com/gsi/client');
      assert.equal(script.async, true);
      assert.equal(script.defer, true);

      const accounts = { id: { initialize() {} } };
      globalThis.window.google = { accounts };
      script.dispatch('load');

      const resolved = await promise;
      assert.equal(resolved, accounts);
    });

    it('reuses an existing script element and rejects on script error event', async () => {
      const tempDom = createFakeDom();
      const existing = tempDom.makeScript();
      const dom = createFakeDom({ existingScript: existing });
      globalThis.window = {};
      globalThis.document = dom.fakeDocument;

      const promise = ensureGoogleGsiScript({ timeoutMs: 2000 });
      assert.equal(dom.appended.length, 0);

      existing.dispatch('error');
      await assert.rejects(
        () => promise,
        /Unable to load Google Sign-In script/i
      );
    });

    it('resolves via poll timer when window.google.accounts appears without load event', async () => {
      const dom = createFakeDom();
      globalThis.window = {};
      globalThis.document = dom.fakeDocument;

      const accounts = { oauth2: {} };
      const promise = ensureGoogleGsiScript({ timeoutMs: 2000 });
      setTimeout(() => {
        globalThis.window.google = { accounts };
      }, 30);

      const resolved = await promise;
      assert.equal(resolved, accounts);
    });

    it('rejects on timeout when script never populates window.google.accounts', async () => {
      const dom = createFakeDom();
      globalThis.window = {};
      globalThis.document = dom.fakeDocument;

      await assert.rejects(
        () => ensureGoogleGsiScript({ timeoutMs: 30 }),
        /timed out while loading/i
      );
    });
  });

  describe('createGoogleOAuthSession', () => {
    it('throws when accounts or clientId is missing', () => {
      assert.throws(() => createGoogleOAuthSession({ accounts: null, clientId: 'cid' }), /configuration is missing/i);
      assert.throws(() => createGoogleOAuthSession({ accounts: {}, clientId: '' }), /configuration is missing/i);
    });

    it('invokes One Tap credential callback and OAuth2 token/error/empty callbacks', async () => {
      const tokens = [];
      const errors = [];
      let oneTapCb = null;
      let oauthCb = null;
      let oauthErrCb = null;
      let promptCalls = 0;
      let tokenReqCalls = 0;

      const session = createGoogleOAuthSession({
        clientId: 'client-123',
        enableOneTap: true,
        accounts: {
          id: {
            initialize(cfg) {
              oneTapCb = cfg.callback;
            },
            prompt() {
              promptCalls++;
            }
          },
          oauth2: {
            initTokenClient(cfg) {
              oauthCb = cfg.callback;
              oauthErrCb = cfg.error_callback;
              return {
                requestAccessToken(opts) {
                  assert.deepEqual(opts, { prompt: '' });
                  tokenReqCalls++;
                }
              };
            }
          }
        },
        onToken: async (tok) => tokens.push(tok),
        onError: (msg, raw) => errors.push({ msg, raw })
      });

      // One Tap prompted on init
      assert.equal(promptCalls, 1);

      // 1. One Tap credential callback
      await oneTapCb({ credential: 'jwt.id.token' });
      await oneTapCb({}); // no credential -> ignored
      assert.deepEqual(tokens, ['jwt.id.token']);

      // 2. OAuth2 access_token callback
      await oauthCb({ access_token: 'ya29.access' });
      assert.deepEqual(tokens, ['jwt.id.token', 'ya29.access']);

      // 3. OAuth2 error in tokenResponse
      await oauthCb({ error: 'access_denied' });
      assert.match(errors[0].msg, /permission was denied/i);

      // 4. OAuth2 missing both error and access_token
      await oauthCb({});
      assert.match(errors[1].msg, /did not return a valid token/i);

      // 5. OAuth2 error_callback
      oauthErrCb({ type: 'user_cancel' });
      assert.match(errors[2].msg, /closed before completing/i);

      // 6. triggerSignIn uses tokenClient.requestAccessToken
      session.triggerSignIn();
      assert.equal(tokenReqCalls, 1);
    });

    it('falls back to One Tap prompt when oauth2 tokenClient fails, and throws when neither is ready', () => {
      let promptCalls = 0;
      const fallbackSession = createGoogleOAuthSession({
        clientId: 'cid',
        enableOneTap: false,
        accounts: {
          id: {
            initialize() {},
            prompt() {
              promptCalls++;
            }
          },
          oauth2: {
            initTokenClient() {
              throw new Error('Blocked');
            }
          }
        },
        onToken: () => {}
      });
      fallbackSession.triggerSignIn();
      assert.equal(promptCalls, 1);

      const brokenSession = createGoogleOAuthSession({
        clientId: 'cid',
        accounts: {
          id: {
            initialize() {
              throw new Error('No One Tap');
            }
          }
        },
        onToken: () => {}
      });
      assert.throws(() => brokenSession.triggerSignIn(), /could not be initialized/i);
    });
  });

  describe('formatGoogleAuthError & resolveGoogleClientId', () => {
    it('formats custom messages, unknown codes, and fallback defaults', async () => {
      assert.equal(formatGoogleAuthError({ message: 'Custom failure' }), 'Custom failure');
      assert.equal(formatGoogleAuthError({ code: 'strange_code' }), 'Google authentication error: strange_code');
      assert.match(formatGoogleAuthError(null), /unavailable right now/i);

      const fallback = await resolveGoogleClientId({
        fetchConfig: async () => { throw new Error('offline'); },
        fallbackClientId: 'fallback-cid'
      });
      assert.equal(fallback, 'fallback-cid');
    });
  });
});
