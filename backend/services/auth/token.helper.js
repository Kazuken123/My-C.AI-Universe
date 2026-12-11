import crypto from 'node:crypto';
import { AuthenticationError } from '../../core/errors.js';
import { config } from '../../config/index.js';

export const TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

/**
 * Base64URL encode a UTF-8 string
 * @param {string} str
 * @returns {string}
 */
export function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Base64URL decode into a UTF-8 string
 * @param {string} str
 * @returns {string}
 */
export function base64UrlDecode(str) {
  let normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4) normalized += '=';
  return Buffer.from(normalized, 'base64').toString('utf8');
}

/**
 * Compute short password hash fingerprint embedded in session tokens for revocation
 * @param {string} passwordHash
 * @returns {string}
 */
export function computePasswordFingerprint(passwordHash) {
  if (!passwordHash) return '';
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
}

/**
 * Sign a header.payload input with HMAC-SHA256 using the current config.JWT_SECRET
 * @param {string} signingInput
 * @returns {string}
 */
function signHmacSha256(signingInput) {
  return crypto
    .createHmac('sha256', config.JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Create a signed HS256 JWT token for a user, reading config.JWT_SECRET dynamically.
 * @param {Object} user
 * @returns {string}
 */
export function generateToken(user) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const pwdFingerprint = computePasswordFingerprint(user.passwordHash);
  const payload = {
    sub: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role || 'user',
    pwd: pwdFingerprint,
    exp: Date.now() + TOKEN_TTL_MS
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = signHmacSha256(`${encodedHeader}.${encodedPayload}`);

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

/**
 * Verify and decode an HS256 JWT token, reading config.JWT_SECRET dynamically.
 * @param {string} token
 * @returns {Object} payload
 */
export function verifyToken(token) {
  if (!token || typeof token !== 'string') {
    throw new AuthenticationError('Token missing or invalid');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AuthenticationError('Malformed token format');
  }

  const [encodedHeader, encodedPayload, signature] = parts;
  const expectedSig = signHmacSha256(`${encodedHeader}.${encodedPayload}`);

  const expectedBuf = Buffer.from(expectedSig);
  const actualBuf = Buffer.from(signature);

  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new AuthenticationError('Invalid token signature');
  }

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload));
  } catch {
    throw new AuthenticationError('Invalid token payload');
  }

  if (payload.exp && Date.now() > payload.exp) {
    throw new AuthenticationError('Session token expired');
  }

  return payload;
}

/**
 * Retrieve active user entity from a Bearer token and validate password fingerprint.
 * @param {string} token
 * @param {Object} userRepo
 * @param {(token: string) => Object} [verifyFn]
 * @returns {Promise<Object|null>}
 */
export async function getUserFromToken(token, userRepo, verifyFn = verifyToken) {
  try {
    const payload = verifyFn(token);
    const user = await userRepo.findById(payload.sub);
    if (!user) return null;
    if (user.passwordHash) {
      const expectedPwd = computePasswordFingerprint(user.passwordHash);
      if (!payload.pwd || payload.pwd !== expectedPwd) {
        return null;
      }
    }
    return user;
  } catch {
    return null;
  }
}
