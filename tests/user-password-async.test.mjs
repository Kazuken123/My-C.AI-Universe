import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { User } from '../backend/models/User.js';
import { ValidationError } from '../backend/core/errors.js';

console.log('🧪 Running async scrypt password hashing & verification regression tests...\n');

// 1. User.hashPassword returns a Promise resolving to salt:hash format
const hashPromise = User.hashPassword('ValidPassword123!');
assert.ok(hashPromise instanceof Promise, 'User.hashPassword must return a Promise');
const hash = await hashPromise;
assert.equal(typeof hash, 'string');
const [salt, derivedHex] = hash.split(':');
assert.equal(salt.length, 32, 'Salt must be 16 random bytes encoded as 32 hex chars');
assert.equal(derivedHex.length, 128, 'Derived key must be 64 bytes encoded as 128 hex chars');
assert.match(salt, /^[0-9a-f]{32}$/);
assert.match(derivedHex, /^[0-9a-f]{128}$/);

// Distinct salts for identical passwords
const secondHash = await User.hashPassword('ValidPassword123!');
assert.notEqual(hash, secondHash, 'Hashing the same password twice must produce distinct salts');
console.log('✅ 1. User.hashPassword asynchronously generates salted scrypt hashes');

// 2. ValidationError rejections for invalid passwords
for (const badPassword of [undefined, null, '', '12345', 123456, {}, []]) {
  await assert.rejects(
    User.hashPassword(badPassword),
    (err) => err instanceof ValidationError && err.field === 'password',
    `Expected ValidationError for invalid password: ${String(badPassword)}`
  );
}
console.log('✅ 2. User.hashPassword rejects missing, non-string, and short passwords with ValidationError');

// 3. User.prototype.verifyPassword validates matching and wrong passwords asynchronously
const user = new User({ username: 'async_user', passwordHash: hash });
const verifyPromise = user.verifyPassword('ValidPassword123!');
assert.ok(verifyPromise instanceof Promise, 'verifyPassword must return a Promise');
assert.equal(await verifyPromise, true, 'Correct password must verify as true');
assert.equal(await user.verifyPassword('WrongPassword123!'), false, 'Wrong password must verify as false');
assert.equal(await user.verifyPassword(''), false, 'Empty password must verify as false');
assert.equal(await user.verifyPassword(null), false, 'Null password must verify as false');
assert.equal(await user.verifyPassword(123456), false, 'Non-string password must verify as false');
console.log('✅ 3. verifyPassword asynchronously distinguishes valid and invalid passwords');

// 4. Malformed stored hashes return false cleanly without throwing
const malformedHashes = [
  '',
  'no-colon-separator',
  ':onlyhash',
  'onlysalt:',
  ':',
  `${salt}:abcd`, // truncated hex buffer (length mismatch)
  `${salt}:${'z'.repeat(128)}`, // non-hex characters -> empty buffer
  `${salt}:${derivedHex}:extra` // extra colon
];
for (const malformed of malformedHashes) {
  const malformedUser = new User({ username: 'malformed_user', passwordHash: malformed });
  assert.equal(
    await malformedUser.verifyPassword('ValidPassword123!'),
    false,
    `Malformed passwordHash "${malformed}" must return false cleanly`
  );
}
console.log('✅ 4. Malformed stored password hashes return false cleanly');

// 5. Backward compatibility with existing synchronous scryptSync salt:hash values
const legacySalt = crypto.randomBytes(16).toString('hex');
const legacyDerived = crypto.scryptSync('LegacyPass999', legacySalt, 64).toString('hex');
const legacyUser = new User({
  username: 'legacy_user',
  passwordHash: `${legacySalt}:${legacyDerived}`
});
assert.equal(await legacyUser.verifyPassword('LegacyPass999'), true, 'Async verifyPassword must verify legacy scryptSync hashes');
assert.equal(await legacyUser.verifyPassword('WrongLegacyPass'), false, 'Async verifyPassword must reject wrong password on legacy hash');
console.log('✅ 5. Existing salt:hash format remains fully compatible');

// 6. Event loop remains responsive during concurrent scrypt calls
const histogram = monitorEventLoopDelay({ resolution: 1 });
histogram.enable();
await new Promise((resolve) => setTimeout(resolve, 10));
await Promise.all([
  ...Array.from({ length: 5 }, (_, i) => User.hashPassword(`ConcurrentPass_${i}`)),
  ...Array.from({ length: 5 }, () => user.verifyPassword('ValidPassword123!'))
]);
await new Promise((resolve) => setTimeout(resolve, 10));
histogram.disable();
const maxDelayMs = histogram.max / 1e6;
assert.ok(
  maxDelayMs < 200,
  `Expected async scrypt not to block event loop (got maxDelayMs=${maxDelayMs.toFixed(2)}ms)`
);
console.log(`✅ 6. 10 concurrent async scrypt calls kept max event-loop delay at ${maxDelayMs.toFixed(2)}ms`);

console.log('\n✨ All async scrypt password tests passed!\n');
