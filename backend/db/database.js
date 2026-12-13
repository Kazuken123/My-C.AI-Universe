import { createClient } from '@libsql/client';
import fs from 'fs';
import path from 'path';
import { DB_DIR } from '../config/index.js';
import { runSchemaMigrations } from './migration-runner.js';
import { seedInitialCharactersIfEmpty } from './seed.js';

const DEFAULT_SQLITE_PATH = path.join(DB_DIR, 'universe.sqlite');

function resolveSqlitePath(env = process.env, { defaultSqlitePath = DEFAULT_SQLITE_PATH, varDataDir = '/var/data' } = {}) {
  if (env.SQLITE_PATH) return env.SQLITE_PATH;
  if (env.DATA_DIR) {
    if (!fs.existsSync(env.DATA_DIR)) {
      try { fs.mkdirSync(env.DATA_DIR, { recursive: true }); } catch {}
    }
    return path.join(env.DATA_DIR, 'universe.sqlite');
  }
  if (varDataDir && fs.existsSync(varDataDir)) {
    return path.join(varDataDir, 'universe.sqlite');
  }
  return defaultSqlitePath;
}

function isTransientNetworkError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || err?.cause?.code;
  return (
    msg.includes('fetch failed') ||
    msg.includes('SQLITE_BUSY') ||
    msg.includes('database is locked') ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'SQLITE_BUSY'
  );
}

async function executeOperationWithRetry(operation, { retryEnabled = true, maxRetries = 2, retryDelayMs = 120 } = {}) {
  const attemptsAllowed = retryEnabled ? Math.max(0, maxRetries) : 0;
  let lastError;
  for (let attempt = 0; attempt <= attemptsAllowed; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (retryEnabled && isTransientNetworkError(err) && attempt < attemptsAllowed) {
        const delay = retryDelayMs * (attempt + 1);
        if (delay > 0) {
          await new Promise((r) => setTimeout(r, delay));
        }
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

/**
 * Statement Wrapper for @libsql/client providing SQLite-compatible prepare/all/get/run APIs
 */
export class LibsqlStatementWrapper {
  constructor(executor, sql, dbConnection = null, options = {}) {
    this.executor = executor;
    this.sql = sql;
    this.dbConnection = dbConnection;
    this.retryEnabled = options.retryEnabled ?? true;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 120;
  }

  #flattenArgs(args) {
    if (args.length === 1 && Array.isArray(args[0])) {
      return args[0];
    }
    return args;
  }

  async #executeWithRetry(payload, maxRetries = this.maxRetries) {
    return await executeOperationWithRetry(() => this.executor.execute(payload), {
      retryEnabled: this.retryEnabled,
      maxRetries,
      retryDelayMs: this.retryDelayMs
    });
  }

  async all(...args) {
    if (this.dbConnection) await this.dbConnection.ensureReady();
    const flat = this.#flattenArgs(args);
    const res = await this.#executeWithRetry({ sql: this.sql, args: flat });
    return res.rows || [];
  }

  async get(...args) {
    if (this.dbConnection) await this.dbConnection.ensureReady();
    const flat = this.#flattenArgs(args);
    const res = await this.#executeWithRetry({ sql: this.sql, args: flat });
    return (res.rows && res.rows.length > 0) ? res.rows[0] : null;
  }

  async run(...args) {
    if (this.dbConnection) {
      await this.dbConnection.ensureReady();
      await this.dbConnection.waitForTransactions();
    }
    const flat = this.#flattenArgs(args);
    const res = await this.#executeWithRetry({ sql: this.sql, args: flat });
    return {
      changes: res.rowsAffected || 0,
      lastInsertRowid: res.lastInsertRowid
    };
  }
}

/**
 * Connection Wrapper around @libsql/client or Transaction object
 */
export class LibsqlConnectionWrapper {
  constructor(client, dbConnection = null, options = {}) {
    this.client = client;
    this.dbConnection = dbConnection;
    this.retryEnabled = options.retryEnabled ?? true;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 120;
  }

  async #executeWithRetry(operation, maxRetries = this.maxRetries) {
    return await executeOperationWithRetry(operation, {
      retryEnabled: this.retryEnabled,
      maxRetries,
      retryDelayMs: this.retryDelayMs
    });
  }

  prepare(sql) {
    return new LibsqlStatementWrapper(this.client, sql, this.dbConnection, {
      retryEnabled: this.retryEnabled,
      maxRetries: this.maxRetries,
      retryDelayMs: this.retryDelayMs
    });
  }

  async exec(sql) {
    if (this.dbConnection) await this.dbConnection.ensureReady();
    return await this.#executeWithRetry(() => this.client.executeMultiple(sql));
  }

  async execute(sqlOrObj) {
    if (this.dbConnection) await this.dbConnection.ensureReady();
    return await this.#executeWithRetry(() => this.client.execute(sqlOrObj));
  }

  close() {
    if (this.client && typeof this.client.close === 'function') {
      this.client.close();
    }
  }
}

/**
 * DatabaseConnection Singleton Class (Turso / libSQL Unified Manager)
 * Automatically connects to Turso Cloud (via TURSO_DATABASE_URL) or falls back
 * transparently to local SQLite (backend/db/universe.sqlite).
 */
export class DatabaseConnection {
  static #instance = null;
  #rawClient = null;
  #wrappedDb = null;
  #initPromise = null;
  #env = process.env;
  #createClient = createClient;
  #defaultSqlitePath = DEFAULT_SQLITE_PATH;
  #varDataDir = '/var/data';
  #retryDelayMs = 120;
  #maxRetries = 2;
  #runSchemaMigrations = runSchemaMigrations;
  #seedInitialCharactersIfEmpty = seedInitialCharactersIfEmpty;

  constructor(options = null) {
    const isIsolated = options !== null && options !== undefined;
    if (!isIsolated && DatabaseConnection.#instance) {
      return DatabaseConnection.#instance;
    }

    const opts = options || {};
    this.#env = opts.env || process.env;
    this.#createClient = opts.createClient || createClient;
    this.#defaultSqlitePath = opts.defaultSqlitePath || DEFAULT_SQLITE_PATH;
    this.#varDataDir = opts.varDataDir ?? '/var/data';
    this.#retryDelayMs = opts.retryDelayMs ?? 120;
    this.#maxRetries = opts.maxRetries ?? 2;
    this.#runSchemaMigrations = opts.runSchemaMigrations || runSchemaMigrations;
    this.#seedInitialCharactersIfEmpty = opts.seedInitialCharactersIfEmpty || seedInitialCharactersIfEmpty;

    this.dbPath = resolveSqlitePath(this.#env, {
      defaultSqlitePath: this.#defaultSqlitePath,
      varDataDir: this.#varDataDir
    });
    this.isTurso = Boolean(this.#env.TURSO_DATABASE_URL && this.#env.TURSO_DATABASE_URL.trim());
    this.engineName = this.isTurso
      ? `Turso Cloud libSQL (${this.#env.TURSO_DATABASE_URL.trim()})`
      : `SQLite (${this.dbPath})`;

    if (!isIsolated) {
      DatabaseConnection.#instance = this;
    }
  }

  static getInstance() {
    if (!DatabaseConnection.#instance) {
      DatabaseConnection.#instance = new DatabaseConnection();
    }
    return DatabaseConnection.#instance;
  }

  connect() {
    if (this.#wrappedDb) return this.#wrappedDb;

    this.isTurso = Boolean(this.#env.TURSO_DATABASE_URL && this.#env.TURSO_DATABASE_URL.trim());

    if (this.isTurso) {
      const url = this.#env.TURSO_DATABASE_URL.trim();
      const authToken = (this.#env.TURSO_AUTH_TOKEN || '').trim();
      this.#rawClient = this.#createClient({
        url,
        authToken: authToken || undefined
      });
      this.engineName = `Turso Cloud libSQL (${url})`;
      console.log(`🌐 [DatabaseConnection] Connected to Turso Cloud: ${url}`);
    } else {
      const targetDir = path.dirname(this.dbPath);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      if (this.dbPath !== this.#defaultSqlitePath && !fs.existsSync(this.dbPath) && fs.existsSync(this.#defaultSqlitePath)) {
        try {
          fs.copyFileSync(this.#defaultSqlitePath, this.dbPath);
        } catch (copyErr) {
          console.warn('[SQL DB] Could not copy default database to persistent path:', copyErr.message);
        }
      }

      const fileUrl = `file:${path.resolve(this.dbPath)}`;
      this.#rawClient = this.#createClient({ url: fileUrl });
      this.engineName = `SQLite (${this.dbPath})`;
      console.log(`🗄️  [DatabaseConnection] Connected to local SQLite: ${this.dbPath}`);
    }

    this.#wrappedDb = new LibsqlConnectionWrapper(this.#rawClient, this, {
      retryEnabled: true,
      maxRetries: this.#maxRetries,
      retryDelayMs: this.#retryDelayMs
    });
    return this.#wrappedDb;
  }

  async ensureReady() {
    if (!this.#rawClient) {
      this.connect();
    }
    if (!this.#initPromise) {
      this.#initPromise = this.#runMigrationsAndSeed().catch((err) => {
        this.#initPromise = null;
        throw err;
      });
    }
    return this.#initPromise;
  }

  async #runMigrationsAndSeed() {
    const raw = this.#rawClient;
    if (!raw) return;

    await this.#runSchemaMigrations(raw);
    await this.#seedInitialCharactersIfEmpty(raw);
  }

  #txQueue = Promise.resolve();

  async waitForTransactions() {
    await this.#txQueue;
  }

  async runTransaction(callback) {
    this.connect();
    await this.ensureReady();
    const execute = async () => {
      const tx = await this.#rawClient.transaction();
      const txWrapper = new LibsqlConnectionWrapper(tx, null, {
        retryEnabled: false,
        maxRetries: this.#maxRetries,
        retryDelayMs: this.#retryDelayMs
      });
      try {
        const result = await callback(txWrapper);
        await tx.commit();
        return result;
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
    };
    const next = this.#txQueue.then(execute, execute);
    this.#txQueue = next.catch(() => {});
    return next;
  }

  close() {
    if (this.#wrappedDb) {
      this.#wrappedDb.close();
      this.#wrappedDb = null;
      this.#rawClient = null;
      this.#initPromise = null;
    }
  }
}

export function getDatabase() {
  return DatabaseConnection.getInstance().connect();
}

export async function runTransaction(fn) {
  return await DatabaseConnection.getInstance().runTransaction(fn);
}

export function closeDatabase() {
  return DatabaseConnection.getInstance().close();
}
