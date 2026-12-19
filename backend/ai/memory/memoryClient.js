import { spawn } from 'child_process';
import path from 'path';
import { config, PROJECT_ROOT } from '../../config/index.js';

const ALLOWED_MEMORY_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class MemoryClient {
  constructor({ spawnFn = spawn, hasPythonRuntimeFn = null } = {}) {
    this._spawn = spawnFn;
    this._hasPythonRuntimeFn = hasPythonRuntimeFn;
    this.pythonProcess = null;
    const configuredUrl = config.MEMORY_SERVICE_URL || 'http://localhost:5001';
    this.serviceUrl = this.isAllowedServiceUrl(configuredUrl) ? configuredUrl.replace(/\/+$/, '') : 'http://localhost:5001';
    this.isRunning = false;
    this.lastHealthCheckFailedAt = 0;
    // Longer cooldown in production without an explicit MEMORY_SERVICE_URL
    const isProdWithoutExplicitUrl = process.env.NODE_ENV === 'production' && !process.env.MEMORY_SERVICE_URL;
    this.healthCheckCooldownMs = isProdWithoutExplicitUrl ? 300000 : 30000;
    this.requestTimeoutMs = 3000;
    this.healthCheckTimeoutMs = 200;
    this.retrieveTimeoutMs = 450;
  }

  /**
   * Verify that the memory microservice URL points strictly to a trusted loopback interface (SSRF Defense)
   */
  isAllowedServiceUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) return false;
      return ALLOWED_MEMORY_HOSTS.has(parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  async #fetchWithTimeout(endpoint, options = {}, timeoutMs = this.requestTimeoutMs, externalSignal = null) {
    if (!this.isAllowedServiceUrl(this.serviceUrl)) {
      throw new Error('Blocked untrusted memory service URL');
    }
    if (externalSignal?.aborted) {
      throw externalSignal.reason || new DOMException('Request aborted', 'AbortError');
    }
    const safeTimeout = Math.max(1, Math.floor(Number(timeoutMs) || this.requestTimeoutMs));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), safeTimeout);
    timeout.unref?.();

    let combinedSignal = controller.signal;
    let removeExternalListener = null;
    if (externalSignal) {
      if (typeof AbortSignal.any === 'function') {
        combinedSignal = AbortSignal.any([controller.signal, externalSignal]);
      } else {
        const onExternalAbort = () => controller.abort(externalSignal.reason);
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        removeExternalListener = () => externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    try {
      return await fetch(`${this.serviceUrl}${endpoint}`, {
        ...options,
        signal: combinedSignal
      });
    } finally {
      clearTimeout(timeout);
      if (removeExternalListener) removeExternalListener();
    }
  }

  /**
   * Check whether the Python memory microservice is reachable (with cooldown backoff)
   */
  async checkHealth(force = false, options = {}) {
    if (!force && !this.isRunning && Date.now() - this.lastHealthCheckFailedAt < this.healthCheckCooldownMs) {
      return false;
    }
    if (options?.signal?.aborted) return false;

    const timeoutMs = Number.isFinite(Number(options?.timeoutMs)) && Number(options.timeoutMs) > 0
      ? Math.min(this.healthCheckTimeoutMs, Math.floor(Number(options.timeoutMs)))
      : this.healthCheckTimeoutMs;

    try {
      const response = await this.#fetchWithTimeout('/health', {}, timeoutMs, options?.signal || null);
      this.isRunning = response.ok;
      if (this.isRunning) {
        this.lastHealthCheckFailedAt = 0;
      } else {
        this.lastHealthCheckFailedAt = Date.now();
      }
      return this.isRunning;
    } catch {
      this.isRunning = false;
      this.lastHealthCheckFailedAt = Date.now();
      return false;
    }
  }

  async #hasPythonRuntime(pythonPath) {
    if (typeof this._hasPythonRuntimeFn === 'function') {
      return await this._hasPythonRuntimeFn(pythonPath);
    }
    const { execFile } = await import('child_process');
    return new Promise((resolve) => {
      execFile(pythonPath, ['--version'], { timeout: 2500 }, (error) => {
        resolve(!error);
      });
    });
  }

  /**
   * Start the Python memory service without blocking the Node.js Event Loop
   */
  async startService() {
    if (await this.checkHealth(true)) {
      console.log('[MEMORY] Python memory service already running');
      return;
    }

    const pythonPath = process.platform === 'win32' ? 'python' : 'python3';
    if (!(await this.#hasPythonRuntime(pythonPath))) {
      console.log('[MEMORY] Python not found, using built-in Node.js semantic memory engine');
      return;
    }

    const serviceDir = path.join(PROJECT_ROOT, 'memory-service');
    const servicePath = path.join(serviceDir, 'memory_service.py');

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      const proc = this._spawn(pythonPath, [servicePath], {
        cwd: serviceDir,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.pythonProcess = proc;

      proc.on('error', (err) => {
        console.error(`[PY-MEMORY ERR] Failed to start Python memory service: ${err?.message ?? String(err)}`);
        if (this.pythonProcess === proc) {
          this.pythonProcess = null;
        }
        this.isRunning = false;
        this.lastHealthCheckFailedAt = Date.now();
        finish();
      });

      proc.stdout?.on('data', (data) => {
        console.log(`[PY-MEMORY] ${data.toString().trim()}`);
      });

      proc.stderr?.on('data', (data) => {
        console.error(`[PY-MEMORY ERR] ${data.toString().trim()}`);
      });

      proc.on('close', () => {
        if (this.pythonProcess === proc) {
          this.pythonProcess = null;
        }
        this.isRunning = false;
      });

      this.waitForService(12, 350).then(() => {
        if (settled || this.pythonProcess !== proc) return;
        this.isRunning = true;
        this.lastHealthCheckFailedAt = 0;
        console.log('[MEMORY] Python embedding service started');
        finish();
      }).catch(() => {
        this.stopService();
        console.log('[MEMORY] Using built-in Node.js semantic memory engine');
        finish();
      });
    });
  }

  async waitForService(maxAttempts = 12, intervalMs = 350) {
    for (let i = 0; i < maxAttempts; i++) {
      if (await this.checkHealth(true)) return;
      if (i + 1 < maxAttempts) {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, intervalMs);
          timer.unref?.();
        });
      }
    }
    throw new Error('Python memory service timeout');
  }

  stopService() {
    const proc = this.pythonProcess;
    this.pythonProcess = null;
    this.isRunning = false;
    if (proc) {
      try {
        proc.kill();
      } catch (err) {
        console.warn(`[MEMORY] Failed to stop Python memory service cleanly: ${err?.message ?? String(err)}`);
      }
    }
  }

  #normalizeMetadata(metadata = {}) {
    const safeMeta = metadata && typeof metadata === 'object' ? metadata : {};
    const sessionId = safeMeta.sessionId || safeMeta.session_id || null;
    const source = safeMeta.source || 'conversation';
    return {
      id: safeMeta.id || null,
      sessionId,
      source,
      raw: { ...safeMeta, sessionId, session_id: sessionId, source }
    };
  }

  async addMemory(content, characterId, metadata = {}) {
    const normalized = this.#normalizeMetadata(metadata);
    const trimmed = String(content || '').trim();
    if (!trimmed || !characterId || String(normalized.source).toLowerCase() === 'story_summary') return null;
    if (!this.isRunning && !(await this.checkHealth())) return null;

    try {
      const response = await this.#fetchWithTimeout('/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: normalized.id,
          content: trimmed.slice(0, 2000),
          character_id: characterId,
          session_id: normalized.sessionId,
          source: normalized.source,
          metadata: normalized.raw
        })
      });
      if (!response.ok) return null;
      const result = await response.json();
      return result.memory_id;
    } catch {
      this.isRunning = false;
      this.lastHealthCheckFailedAt = Date.now();
      return null;
    }
  }

  async retrieveMemories(query, characterId, topK = 3, threshold = 0.25, sessionId = null, options = {}) {
    if (!query || !characterId) return null;
    const signal = options?.signal || null;
    if (signal?.aborted) return null;

    const totalBudgetMs = Number.isFinite(Number(options?.timeoutMs)) && Number(options.timeoutMs) > 0
      ? Math.floor(Number(options.timeoutMs))
      : this.retrieveTimeoutMs;
    const deadlineAt = Date.now() + totalBudgetMs;

    if (!this.isRunning) {
      const healthBudget = Math.min(this.healthCheckTimeoutMs, Math.max(1, deadlineAt - Date.now()));
      if (!(await this.checkHealth(false, { timeoutMs: healthBudget, signal }))) return null;
    }

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0 || signal?.aborted) return null;

    try {
      const safeTopK = Math.max(1, Math.min(20, Number(topK) || 3));
      const safeThreshold = Math.max(0, Math.min(1, Number(threshold) || 0.25));
      const response = await this.#fetchWithTimeout('/memories/retrieve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: String(query).trim().slice(0, 1000),
          character_id: characterId,
          session_id: sessionId || null,
          top_k: safeTopK,
          threshold: safeThreshold
        })
      }, remainingMs, signal);
      if (!response.ok) return null;
      const result = await response.json();
      return result.memories || null;
    } catch {
      this.isRunning = false;
      this.lastHealthCheckFailedAt = Date.now();
      return null;
    }
  }

  async deleteMemory(memoryId) {
    if (!memoryId || typeof memoryId !== 'string') return false;
    if (!this.isRunning && !(await this.checkHealth())) return false;
    try {
      const response = await this.#fetchWithTimeout(`/memories/${encodeURIComponent(memoryId)}`, {
        method: 'DELETE'
      });
      return response.ok;
    } catch {
      this.isRunning = false;
      this.lastHealthCheckFailedAt = Date.now();
      return false;
    }
  }
}

export const memoryClient = new MemoryClient();
