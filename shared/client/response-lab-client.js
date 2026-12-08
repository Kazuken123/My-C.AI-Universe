export function optionLabel(index) {
  let label = '';
  do {
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);
  return label;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

/**
 * Pure, DOM-free Response Lab controller reusable across React (Web/App), Express, and unit tests.
 */
export function createResponseLabController(deps = {}) {
  const {
    request,
    storage = typeof sessionStorage !== 'undefined' ? sessionStorage : createMemoryStorage(),
    cryptoImpl = globalThis.crypto,
    setTimeoutFn = globalThis.setTimeout,
    clearTimeoutFn = globalThis.clearTimeout,
    onChange = null,
    pollTimeoutMs = 15000
  } = deps;

  if (typeof request !== 'function') {
    throw new Error('createResponseLabController requires a request(url, method, body, options) dependency');
  }

  let labs = [];
  let lab = null;
  let trials = [];
  let trial = null;
  let batchIndex = 0;
  let busy = false;
  let pollTimer = null;
  let pollEpoch = 0;
  let pollFailures = 0;
  let pollMessage = '';
  let pollController = null;
  let authRequired = false;
  let accepted = new Set();
  let favorite = null;
  let draftDirty = false;
  const listeners = new Set();

  const currentBatch = () => trial?.batches?.[batchIndex] || null;
  const latestBatch = () => batchIndex === (trial?.batches?.length || 0) - 1;
  const feedbackLocked = () => Boolean(
    trial?.batches?.some((b) => b.tournament && b.sourceBatchId === currentBatch()?.id)
  );
  const completedAnswers = () => currentBatch()?.candidates?.filter((c) => c.status === 'complete') || [];

  const getState = () => ({
    labs,
    lab,
    trials,
    trial,
    batchIndex,
    currentBatch: currentBatch(),
    latestBatch: latestBatch(),
    feedbackLocked: feedbackLocked(),
    completedAnswers: completedAnswers(),
    busy,
    pollFailures,
    pollMessage,
    authRequired,
    accepted: new Set(accepted),
    favorite,
    draftDirty
  });

  const emit = () => {
    const snapshot = getState();
    if (typeof onChange === 'function') onChange(snapshot);
    for (const listener of listeners) listener(snapshot);
  };

  function draftKey() {
    return `response-lab-draft:${trial?.id}:${currentBatch()?.id}`;
  }

  function restoreDraft() {
    const batch = currentBatch();
    let draft = null;
    try {
      const raw = storage?.getItem?.(draftKey());
      draft = raw ? JSON.parse(raw) : null;
    } catch {
      // ignore malformed draft
    }
    const valid = new Set((batch?.candidates || []).filter((c) => c.status === 'complete').map((c) => c.id));
    if (feedbackLocked()) draft = null;
    const carried = (batch?.candidates || []).filter((c) => c.carriedFromBatchId).map((c) => c.id);
    accepted = new Set((draft?.accepted || batch?.feedback?.accepted || carried).filter((id) => valid.has(id)));
    favorite = draft?.favorite || batch?.feedback?.favorite || null;
    if (!accepted.has(favorite)) favorite = null;
    draftDirty = Boolean(draft);
  }

  function writeDraft() {
    draftDirty = true;
    try {
      storage?.setItem?.(draftKey(), JSON.stringify({ accepted: [...accepted], favorite }));
    } catch {
      // ignore storage quota errors
    }
    emit();
  }

  function stopPolling() {
    clearTimeoutFn(pollTimer);
    pollTimer = null;
    pollEpoch++;
    pollController?.abort?.();
    pollController = null;
    pollFailures = 0;
    pollMessage = '';
  }

  async function readTrialStatus(trialId) {
    const controller = new AbortController();
    pollController = controller;
    let timeout;
    try {
      return await Promise.race([
        request(`/trials/${encodeURIComponent(trialId)}`, 'GET', undefined, { signal: controller.signal }),
        new Promise((_, reject) => {
          timeout = setTimeoutFn(() => {
            controller.abort();
            reject(new Error('Checking this round timed out.'));
          }, pollTimeoutMs);
        })
      ]);
    } finally {
      clearTimeoutFn(timeout);
      if (pollController === controller) pollController = null;
    }
  }

  function schedulePoll(delay = 1800) {
    clearTimeoutFn(pollTimer);
    if (trial?.status !== 'generating') return;
    const labId = lab?.id;
    const trialId = trial.id;
    const epoch = pollEpoch;
    const stillCurrent = () => pollEpoch === epoch && lab?.id === labId && trial?.id === trialId;

    pollTimer = setTimeoutFn(async () => {
      try {
        const data = await readTrialStatus(trialId);
        if (!stillCurrent()) return;
        if (data?.id !== trialId || !Array.isArray(data.batches)) {
          throw new Error('Unable to read this round.');
        }
        if (data.revision >= trial.revision) {
          trial = data;
          trials = trials.map((item) => (item.id === trial.id ? trial : item));
        }
        pollFailures = 0;
        pollMessage = '';
        authRequired = false;
        restoreDraft();
        emit();
        schedulePoll();
      } catch (e) {
        if (!stillCurrent()) return;
        const isAuthError = e?.status === 401 || e?.status === 403 || /401|403|auth|token|sign in|permission/i.test(e?.message || '');
        authRequired = isAuthError;
        pollMessage = isAuthError
          ? 'Sign in again to check this round. Your saved choices are preserved.'
          : 'Connection interrupted. Reconnecting to check this round; your saved choices are preserved.';
        emit();
        if (!isAuthError) {
          schedulePoll(Math.min(10000, 1500 * 2 ** Math.min(++pollFailures, 3)));
        }
      }
    }, delay);
  }

  async function refreshLabs() {
    const list = await request('');
    labs = Array.isArray(list) ? list : [];
    emit();
    return labs;
  }

  async function loadLab(id, trialId = null) {
    stopPolling();
    const data = await request(`/labs/${encodeURIComponent(id)}`);
    lab = data.lab;
    trials = Array.isArray(data.trials) ? data.trials : [];
    trial = trials.find((t) => t.id === trialId) || trials[0] || null;
    batchIndex = Math.max(0, (trial?.batches?.length || 1) - 1);
    authRequired = false;
    restoreDraft();
    emit();
    schedulePoll();
    return { lab, trials, trial };
  }

  async function createLab(payload) {
    const created = await request('', 'POST', payload);
    await refreshLabs();
    await loadLab(created.id);
    return created;
  }

  function selectNewLab() {
    stopPolling();
    lab = null;
    trial = null;
    trials = [];
    batchIndex = 0;
    accepted = new Set();
    favorite = null;
    draftDirty = false;
    emit();
  }

  function selectTrial(trialId) {
    stopPolling();
    trial = trials.find((t) => t.id === trialId) || null;
    batchIndex = Math.max(0, (trial?.batches?.length || 1) - 1);
    restoreDraft();
    emit();
    schedulePoll();
  }

  function selectBatch(index) {
    batchIndex = Number(index) || 0;
    restoreDraft();
    emit();
  }

  async function startBatch(initial = false, { comparison = false } = {}) {
    stopPolling();
    const requestId = cryptoImpl?.randomUUID ? cryptoImpl.randomUUID() : `req_${Date.now()}`;
    trial = await request(`/trials/${encodeURIComponent(trial.id)}/batches`, 'POST', {
      revision: trial.revision,
      requestId,
      mode: initial && comparison ? 'comparison' : 'tournament',
      ...(!initial && currentBatch() ? { sourceBatchId: currentBatch().id } : {})
    });
    trials = trials.map((item) => (item.id === trial.id ? trial : item));
    batchIndex = Math.max(0, (trial.batches?.length || 1) - 1);
    restoreDraft();
    emit();
    schedulePoll();
    return trial;
  }

  async function createTrial(message, { comparison = false } = {}) {
    const requestId = cryptoImpl?.randomUUID ? cryptoImpl.randomUUID() : `req_${Date.now()}`;
    trial = await request(`/labs/${encodeURIComponent(lab.id)}/trials`, 'POST', {
      message,
      requestId
    });
    trials = [trial, ...trials];
    batchIndex = Math.max(0, (trial.batches?.length || 1) - 1);
    restoreDraft();
    emit();
    return await startBatch(true, { comparison });
  }

  function toggleAccept(id, checked) {
    if (checked) {
      accepted.add(id);
    } else {
      accepted.delete(id);
      if (favorite === id) favorite = null;
    }
    writeDraft();
  }

  function toggleFavorite(id) {
    favorite = favorite === id ? null : id;
    if (favorite) accepted.add(id);
    writeDraft();
  }

  async function saveFeedback(noneFit = false) {
    if (!noneFit && !accepted.size) {
      throw new Error('Select an answer to keep, or use “None fit” to reject this round.');
    }
    const key = draftKey();
    trial = await request(
      `/trials/${encodeURIComponent(trial.id)}/batches/${encodeURIComponent(currentBatch().id)}/feedback`,
      'PUT',
      {
        revision: trial.revision,
        accepted: noneFit ? [] : [...accepted],
        favorite: noneFit ? null : favorite,
        noneFit
      }
    );
    trials = trials.map((item) => (item.id === trial.id ? trial : item));
    storage?.removeItem?.(key);
    draftDirty = false;
    restoreDraft();
    emit();
    return trial;
  }

  async function nextRound(noneFit = false) {
    if (!latestBatch()) throw new Error('Open the latest round to advance.');
    if (completedAnswers().length && (noneFit || !currentBatch().feedback || draftDirty)) {
      await saveFeedback(noneFit);
    }
    return await startBatch(false);
  }

  async function clearFeedback() {
    const key = draftKey();
    trial = await request(
      `/trials/${encodeURIComponent(trial.id)}/batches/${encodeURIComponent(currentBatch().id)}/feedback`,
      'PUT',
      { revision: trial.revision, clear: true }
    );
    trials = trials.map((item) => (item.id === trial.id ? trial : item));
    storage?.removeItem?.(key);
    draftDirty = false;
    restoreDraft();
    emit();
    return trial;
  }

  async function branchFromCandidate(candidateId) {
    const branch = await request(`/trials/${encodeURIComponent(trial.id)}/branch`, 'POST', { candidateId });
    await refreshLabs();
    await loadLab(branch.id);
    return branch;
  }

  async function exportLab() {
    return await request(`/labs/${encodeURIComponent(lab.id)}/export`);
  }

  async function deleteLab() {
    if (!lab?.id) return;
    await request(`/labs/${encodeURIComponent(lab.id)}`, 'DELETE');
    selectNewLab();
    await refreshLabs();
  }

  function setBusy(value) {
    busy = Boolean(value);
    emit();
  }

  function setState(next = {}) {
    if ('labs' in next) labs = next.labs;
    if ('lab' in next) lab = next.lab;
    if ('trials' in next) trials = next.trials;
    if ('trial' in next) trial = next.trial;
    if ('batchIndex' in next) batchIndex = next.batchIndex;
    if ('accepted' in next) accepted = new Set(next.accepted);
    if ('favorite' in next) favorite = next.favorite;
    if ('draftDirty' in next) draftDirty = Boolean(next.draftDirty);
    emit();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    subscribe,
    getState,
    setState,
    setBusy,
    restoreDraft,
    draftKey,
    refreshLabs,
    loadLab,
    createLab,
    selectNewLab,
    selectTrial,
    selectBatch,
    createTrial,
    startBatch,
    toggleAccept,
    toggleFavorite,
    saveFeedback,
    nextRound,
    clearFeedback,
    branchFromCandidate,
    exportLab,
    deleteLab,
    schedulePoll,
    stopPolling,
    destroy: () => {
      stopPolling();
      listeners.clear();
    }
  };
}
