import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH ||
    path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR) {
  throw new Error('Run through scripts/run-tests.js with disposable SQLite.');
}
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { default: express } = await import('express');
const { default: authRoutes } = await import('../backend/routes/auth.route.js');
const { default: memoryRoutes } = await import('../backend/routes/memory.route.js');
const { ChatController } = await import('../backend/controllers/chat.controller.js');
const { AuthService, authService } = await import('../backend/services/auth.service.js');
const { emailService } = await import('../backend/services/email.service.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const db = getDatabase();
const app = express();
app.use(express.json());
app.use('/api', authRoutes, memoryRoutes);
const chat = new ChatController();
chat.pipeline = {
  async executeTurn(_input, callbacks) {
    callbacks.onReady();
    callbacks.onDirector({ title: 'Fixture' });
    callbacks.onToken('Fixture');
    return { sessionId: 'fixture-session', response: 'Fixture' };
  }
};
app.post('/api/chat', chat.sendChatMessage.bind(chat));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await closeDatabase();
});

function request(endpoint, { body, token } = {}) {
  return fetch(`${baseUrl}${endpoint}`, {
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  });
}

async function account(username) {
  return authService.register({ username, email: `${username}@example.test`, password: 'Original-password' });
}

async function issueCode(email) {
  const response = await request('/auth/forgot-password', { body: { email } });
  assert.equal(response.status, 200);
  return (await response.json()).previewCode;
}

function reset(email, code, newPassword = 'Replacement-password') {
  return request('/auth/reset-password', { body: { email, code, newPassword } });
}

async function authenticated(token) {
  return (await (await request('/auth/me', { token })).json()).authenticated;
}

test('failed SMTP leaves no usable OTP, response preview, or OTP in logs', async (t) => {
  const { user } = await account('mail_failure');
  const errorLog = t.mock.method(console, 'error', () => {});
  const infoLog = t.mock.method(console, 'log', () => {});
  let code;
  t.mock.method(emailService, 'sendPasswordResetOtp', async function (args) {
    code = args.code;
    const savedTransport = this.transporter;
    this.transporter = { sendMail: async () => { throw new Error(`Synthetic SMTP error ${code}`); } };
    try {
      return await emailServicePrototype.call(this, args);
    } finally {
      this.transporter = savedTransport;
    }
  });
  const response = await request('/auth/forgot-password', { body: { email: user.email } });
  const payload = await response.json();
  assert.ok(code);
  assert.equal(Object.hasOwn(payload, 'previewCode'), false);
  for (const log of [infoLog, errorLog]) {
    assert.equal(JSON.stringify(log.mock.calls.map(call => call.arguments)).includes(code), false);
  }
  assert.equal((await request('/auth/verify-code', { body: { email: user.email, code } })).status, 400);
});

const emailServicePrototype = Object.getPrototypeOf(emailService).sendPasswordResetOtp;

test('concurrent resets have one winner and revoke the prior session', async (t) => {
  const { user, token } = await account('reset_race');
  const code = await issueCode(user.username);
  assert.ok(code);
  const repo = authService.passwordResetRepo;
  const findActive = repo.findActiveByEmailAndCode.bind(repo);
  let reads = 0;
  let release;
  const bothVerified = new Promise(resolve => { release = resolve; });
  t.mock.method(repo, 'findActiveByEmailAndCode', async (...args) => {
    const record = await findActive(...args);
    if (++reads === 2) release();
    await bothVerified;
    return record;
  });
  const passwords = ['First-replacement', 'Second-replacement'];
  const responses = await Promise.all(passwords.map(password => reset(user.email, code, password)));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
  assert.equal(await authenticated(token), false);
  assert.equal((await reset(user.email, code)).status, 400);
  const login = await authService.login({ username: user.username, password: passwords[responses.findIndex(r => r.ok)] });
  assert.equal(await authenticated(login.token), true);
});

test('a credential write failure rolls back OTP consumption and leaves the previous session valid', async () => {
  const { user, token } = await account('reset_rollback');
  const code = await issueCode(user.email);
  await db.exec(`CREATE TRIGGER p1_reject_password_write BEFORE UPDATE OF password_hash ON users
    WHEN OLD.username = 'reset_rollback' BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END;`);
  try {
    assert.equal((await reset(user.email, code)).status, 500);
    assert.equal(await authenticated(token), true);
    assert.equal((await request('/auth/verify-code', { body: { email: user.email, code } })).status, 200);
  } finally {
    await db.exec('DROP TRIGGER p1_reject_password_write');
  }
  assert.equal((await reset(user.email, code)).status, 200);
});

test('a concurrent profile write cannot restore the previous credential version', async (t) => {
  const { user, token } = await account('reset_profile_race');
  const code = await issueCode(user.email);
  const repo = authService.userRepo;
  const update = repo.update.bind(repo);
  let entered, release;
  const atWrite = new Promise(resolve => { entered = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  t.mock.method(repo, 'update', async (...args) => {
    entered();
    await hold;
    return update(...args);
  });
  const pending = authService.updateProfile({ userId: user.id, displayName: 'Updated Profile' });
  await atWrite;
  try {
    assert.equal((await reset(user.email, code)).status, 200);
  } finally {
    release();
    await pending;
  }
  assert.equal(await authenticated(token), false);
});

test('reset code expires at the exact injected clock boundary', async (t) => {
  const { user } = await account('reset_expiry');
  const start = Date.now();
  const clock = t.mock.method(Date, 'now', () => start);
  const code = await issueCode(user.email);
  clock.mock.mockImplementation(() => start + 15 * 60 * 1000);
  assert.equal((await request('/auth/verify-code', { body: { email: user.email, code } })).status, 400);
  assert.equal((await reset(user.email, code)).status, 400);
});

test('an injected mailer and clock gate issuance and recheck expiry at the atomic claim', async (t) => {
  const { user, token } = await account('reset_injected');
  let now = Date.now();
  let delivered = false;
  let code;
  const service = new AuthService(undefined, undefined, undefined, undefined, undefined, {
    nowFn: () => now,
    emailService: {
      async sendPasswordResetOtp(message) {
        code = message.code;
        return { delivered };
      }
    },
  });
  const address = { email: user.email };
  await service.requestPasswordReset(address);
  await assert.rejects(service.verifyResetCode({ ...address, code }), { name: 'ValidationError' });
  delivered = true;
  const response = await service.requestPasswordReset(address);
  assert.equal(Object.hasOwn(response, 'previewCode'), false);
  assert.deepEqual(await service.verifyResetCode({ ...address, code }), { valid: true });

  const repo = service.passwordResetRepo;
  const transaction = repo.runInTransaction.bind(repo);
  t.mock.method(repo, 'runInTransaction', async (callback) => {
    now += 15 * 60 * 1000;
    return transaction(callback);
  });
  await assert.rejects(service.resetPassword({ ...address, code, newPassword: 'Replacement-password' }), {
    name: 'ValidationError',
  });
  assert.equal(await authenticated(token), true);
});

test('memory route rejects mismatched character and session for the owner and an admin', async () => {
  const { user, token } = await account('memory_owner');
  const admin = await account('memory_admin');
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.user.id);
  await db.exec(`INSERT INTO characters (id, name, system_prompt, created_at, updated_at)
    VALUES ('scope_a', 'A', 'fixture', 'now', 'now'), ('scope_b', 'B', 'fixture', 'now', 'now');`);
  await db.prepare(`INSERT INTO chat_sessions (id, user_id, character_id, title, created_at, updated_at)
    VALUES ('scope_session', ?, 'scope_a', 'Fixture', 'now', 'now')`).run(user.id);
  for (const validToken of [token, admin.token]) {
    assert.equal((await request('/memories?characterId=scope_a&sessionId=scope_session', { token: validToken })).status, 200);
    assert.equal((await request('/memories?characterId=scope_b&sessionId=scope_session', { token: validToken })).status, 404);
  }
});

test('chat endpoint binds director, token, and terminal frames to the initiating request', async () => {
  const response = await request('/chat?stream=true', { body: { sessionId: 'fixture-session', requestId: 'fixture-request' } });
  const payloads = (await response.text()).split('\n').filter(line => line.startsWith('data: '))
    .map(line => JSON.parse(line.slice(6)));
  assert.equal(payloads.length, 3);
  assert.ok(payloads.every(event => event.requestId === 'fixture-request'));
});
