import test from 'node:test';
import assert from 'node:assert/strict';
import { createResponseLabController } from '../shared/client/response-lab-client.js';

const makeTrial = (status = 'generating', revision = 1) => ({
  id: 'trial',
  revision,
  status,
  batches: [
    {
      id: 'round',
      tournament: true,
      roundNumber: 4,
      carriedCount: 3,
      screening: { filteredCount: 5 },
      feedback: null,
      candidates: ['a', 'b', 'c'].map((id) => ({
        id,
        text: `Existing answer ${id}`,
        status: 'complete',
        carriedFromBatchId: 'previous'
      }))
    }
  ]
});

function harness(respond) {
  const storage = new Map();
  const writes = [];
  const requests = [];
  const timers = new Map();
  let clock = 0;
  let sequence = 0;

  const controller = createResponseLabController({
    request(url, method = 'GET', body, options = {}) {
      requests.push({ url, options: { ...options, method, body } });
      return respond(requests.length, { ...options, method, body });
    },
    storage: {
      getItem: (key) => storage.get(key) || null,
      setItem(key, value) {
        writes.push({ key, value });
        storage.set(key, value);
      },
      removeItem(key) {
        writes.push({ key });
        storage.delete(key);
      }
    },
    setTimeoutFn(fn, delay) {
      const id = ++sequence;
      timers.set(id, { fn, due: clock + delay, delay });
      return id;
    },
    clearTimeoutFn(id) {
      timers.delete(id);
    }
  });

  const flush = async () => {
    for (let n = 0; n < 15; n++) await Promise.resolve();
  };

  return {
    storage,
    writes,
    requests,
    controller,
    start(initial = makeTrial()) {
      controller.setState({
        lab: { id: 'lab' },
        trial: structuredClone(initial),
        trials: [structuredClone(initial)],
        batchIndex: 0
      });
      controller.schedulePoll();
    },
    delays: () => [...timers.values()].map((timer) => timer.due - clock).sort((a, b) => a - b),
    async tick(delay) {
      clock += delay;
      const due = [...timers].filter(([, timer]) => timer.due <= clock);
      for (const [id, timer] of due) {
        timers.delete(id);
        timer.fn();
      }
      await flush();
    },
    flush
  };
}

test('a failed poll reconnects and discovers completion without regenerating or changing draft ratings', async () => {
  const h = harness((count) =>
    count === 1 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve(makeTrial('ready', 2))
  );
  const draft = JSON.stringify({ accepted: ['a', 'c'], favorite: 'c' });
  h.storage.set('response-lab-draft:trial:round', draft);
  h.start();
  await h.tick(1800);

  const midState = h.controller.getState();
  assert.match(midState.pollMessage, /Reconnecting/);
  assert.equal(midState.trial.status, 'generating', 'network errors cannot claim the worker is finished');
  assert.deepEqual(h.delays(), [3000]);

  await h.tick(3000);
  const doneState = h.controller.getState();
  assert.equal(doneState.trial.status, 'ready');
  assert.equal(doneState.draftDirty, true);
  assert.deepEqual(Array.from(doneState.accepted), ['a', 'c']);
  assert.equal(doneState.favorite, 'c');
  assert.equal(h.storage.get('response-lab-draft:trial:round'), draft);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(
    h.requests.map((r) => [r.url, r.options.method]),
    [['/trials/trial', 'GET'], ['/trials/trial', 'GET']]
  );
  assert.deepEqual(h.delays(), []);
});

test('a stalled status read is aborted, retried, and cannot overwrite a later completed state', async () => {
  let release;
  const stalled = new Promise((resolve) => { release = resolve; });
  const h = harness((count) => (count === 1 ? stalled : Promise.resolve(makeTrial('ready', 2))));
  h.start();
  await h.tick(1800);
  assert.deepEqual(h.delays(), [15000]);
  await h.tick(15000);
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.deepEqual(h.delays(), [3000]);
  await h.tick(3000);
  assert.equal(h.controller.getState().trial.status, 'ready');
  release(makeTrial('generating', 99));
  await h.flush();
  assert.equal(h.controller.getState().trial.revision, 2);
  assert.deepEqual(h.delays(), []);
  assert.deepEqual(h.writes, []);
});

test('leaving and reopening the same trial invalidates an in-flight read', async () => {
  let release;
  const h = harness((count) =>
    count === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(makeTrial('ready', 2))
  );
  h.start();
  await h.tick(1800);
  h.controller.stopPolling();
  assert.equal(h.requests[0].options.signal.aborted, true);
  h.start();
  release(makeTrial('ready', 99));
  await h.flush();
  assert.equal(h.controller.getState().trial.revision, 1, 'same IDs do not make an old navigation response current');
  await h.tick(1800);
  assert.equal(h.controller.getState().trial.revision, 2);
});

test('authentication failures ask for sign-in without generating, resubmitting feedback, or endless retries', async () => {
  const h = harness(() => Promise.reject(new Error('Authentication required. Please sign in or create an account.')));
  h.start();
  await h.tick(1800);
  const st = h.controller.getState();
  assert.equal(st.authRequired, true);
  assert.match(st.pollMessage, /Sign in again/);
  assert.equal(st.trial.status, 'generating');
  assert.deepEqual(h.delays(), []);
  assert.deepEqual(h.writes, []);
  assert.equal(h.requests.length, 1);
});

test('an older status revision cannot roll back a newer local round', async () => {
  const h = harness((count) => Promise.resolve(makeTrial('ready', count === 1 ? 2 : 4)));
  h.start(makeTrial('generating', 3));
  await h.tick(1800);
  assert.equal(h.controller.getState().trial.revision, 3);
  assert.equal(h.controller.getState().trial.status, 'generating');
  await h.tick(1800);
  assert.equal(h.controller.getState().trial.revision, 4);
  assert.equal(h.controller.getState().trial.status, 'ready');
});
