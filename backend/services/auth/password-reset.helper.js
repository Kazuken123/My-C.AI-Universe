import crypto from 'node:crypto';
import { User } from '../../models/User.js';
import { emailService as defaultEmailService } from '../email.service.js';
import { ValidationError, NotFoundError } from '../../core/errors.js';
import { config } from '../../config/index.js';

export const DEFAULT_MAX_FAILED_RESET_ENTRIES = 1000;
export const DEFAULT_FAILED_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_FAILED_RESET_ATTEMPTS = 5;

/**
 * Bounded, TTL-expiring in-memory tracker for failed OTP verification attempts.
 * Prunes expired keys and evicts oldest entries when reaching maxEntries.
 */
export class FailedAttemptTracker {
  constructor({
    maxEntries = DEFAULT_MAX_FAILED_RESET_ENTRIES,
    ttlMs = DEFAULT_FAILED_RESET_TTL_MS,
    nowFn = () => Date.now()
  } = {}) {
    this.maxEntries = Math.max(1, Number(maxEntries) || DEFAULT_MAX_FAILED_RESET_ENTRIES);
    this.ttlMs = Math.max(1, Number(ttlMs) || DEFAULT_FAILED_RESET_TTL_MS);
    this.nowFn = nowFn;
    this.entries = new Map();
  }

  /**
   * Remove all expired entries from the tracker.
   * @param {number} [now]
   * @returns {number} number of removed entries
   */
  prune(now = this.nowFn()) {
    let removed = 0;
    for (const [key, record] of this.entries.entries()) {
      if (record.expiresAt <= now) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /**
   * Retrieve the active attempt count for a key (0 if absent or expired).
   * @param {string} key
   * @returns {number}
   */
  get(key) {
    const record = this.entries.get(key);
    if (!record) return 0;
    if (record.expiresAt <= this.nowFn()) {
      this.entries.delete(key);
      return 0;
    }
    return record.count;
  }

  /**
   * Increment the failed attempt count for a key, pruning expired keys
   * and evicting the oldest entry if the tracker is at capacity.
   * @param {string} key
   * @returns {number} updated attempt count
   */
  increment(key) {
    const now = this.nowFn();
    this.prune(now);

    const existing = this.entries.get(key);
    if (existing) {
      const nextCount = existing.count + 1;
      existing.count = nextCount;
      existing.expiresAt = now + this.ttlMs;
      return nextCount;
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, {
      count: 1,
      expiresAt: now + this.ttlMs
    });
    return 1;
  }

  /**
   * Clear tracked attempts for a key.
   * @param {string} key
   * @returns {boolean}
   */
  delete(key) {
    return this.entries.delete(key);
  }

  /**
   * Clear all tracked attempts.
   */
  clear() {
    this.entries.clear();
  }

  /**
   * Current number of entries stored (after pruning expired entries).
   * @returns {number}
   */
  get size() {
    this.prune();
    return this.entries.size;
  }
}

/**
 * Mask an email address to protect privacy during password reset queries.
 * @param {string} email
 * @returns {string}
 */
export function maskEmail(email) {
  if (!email || typeof email !== 'string') return '';
  const parts = email.split('@');
  if (parts.length !== 2) return email;
  const [name, domain] = parts;
  if (name.length <= 2) {
    return `${name[0] || '*'}***@${domain}`;
  }
  return `${name[0]}***${name[name.length - 1]}@${domain}`;
}

/**
 * Resolve an email or username identifier to its matching user and canonical target email.
 * @param {string} identifier
 * @param {Object} userRepo
 * @returns {Promise<{ cleanInput: string, user: Object|null, targetEmail: string }>}
 */
export async function resolveResetTarget(identifier, userRepo) {
  const cleanInput = String(identifier).trim().toLowerCase();
  let user = null;

  if (typeof userRepo?.findByEmail === 'function') {
    user = await userRepo.findByEmail(cleanInput);
  }
  if (!user && typeof userRepo?.findByUsername === 'function') {
    user = await userRepo.findByUsername(cleanInput);
  }

  const targetEmail = user?.email ? String(user.email).trim().toLowerCase() : cleanInput;
  return { cleanInput, user, targetEmail };
}

/**
 * Validate basic email format in linear time without backtracking regexes.
 * @param {string} value
 * @returns {boolean}
 */
function isValidEmailFormat(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 254 || /\s/.test(value)) {
    return false;
  }
  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) {
    return false;
  }
  const domain = value.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  return dotIndex > 0 && domain.lastIndexOf('.') < domain.length - 1;
}

/**
 * Generate a 6-digit OTP and send a password reset email.
 * Preserves account-enumeration defense for unknown emails or usernames.
 */
export async function requestPasswordReset({
  email,
  baseUrl,
  userRepo,
  passwordResetRepo,
  failedResetAttempts,
  emailService = defaultEmailService
}) {
  if (!email || typeof email !== 'string') {
    throw new ValidationError('Email is required', 'email');
  }

  const { cleanInput, user, targetEmail } = await resolveResetTarget(email, userRepo);

  if (!user) {
    return {
      success: true,
      message: 'A 6-digit verification code has been sent to your email address if an account exists.',
      email: maskEmail(cleanInput)
    };
  }

  if (!isValidEmailFormat(targetEmail)) {
    throw new ValidationError('This account does not have a valid email configured to receive verification codes');
  }

  // Invalidate previous active codes for this email and reset failed attempt counter
  await passwordResetRepo.invalidateByEmail(targetEmail);
  failedResetAttempts.delete(targetEmail);

  // Generate cryptographically secure 6-digit OTP
  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const id = `reset_${crypto.randomUUID()}`;

  await passwordResetRepo.createReset({
    id,
    email: targetEmail,
    code,
    expiresAt
  });

  const emailResult = await emailService.sendPasswordResetOtp({
    email: targetEmail,
    code,
    baseUrl
  });

  const response = {
    success: true,
    message: 'A 6-digit verification code has been sent to your email address.',
    email: maskEmail(targetEmail)
  };

  if (config.IS_TEST && emailResult.previewCode) {
    response.previewCode = emailResult.previewCode;
  }

  return response;
}

/**
 * Verify whether an OTP code is valid and unexpired for an email or username.
 */
export async function verifyResetCode({
  email,
  code,
  userRepo,
  passwordResetRepo,
  failedResetAttempts
}) {
  if (!email || !code) {
    throw new ValidationError('Email and verification code are required');
  }

  const { targetEmail } = await resolveResetTarget(email, userRepo);
  const cleanCode = String(code).trim();

  const row = await passwordResetRepo.findActiveByEmailAndCode(targetEmail, cleanCode);

  if (!row) {
    const attempts = failedResetAttempts.increment(targetEmail);
    if (attempts >= MAX_FAILED_RESET_ATTEMPTS) {
      try {
        await passwordResetRepo.invalidateByEmail(targetEmail);
      } catch {
        // ignore invalidation failure on lockout
      }
      failedResetAttempts.delete(targetEmail);
      throw new ValidationError('Too many failed verification attempts. Verification code has been invalidated for security. Please request a new code.');
    }
    throw new ValidationError('Invalid or previously used verification code');
  }

  if (Date.now() > new Date(row.expires_at).getTime()) {
    throw new ValidationError('Verification code has expired');
  }

  failedResetAttempts.delete(targetEmail);
  return { valid: true };
}

/**
 * Set a new password using a verified OTP code for an email or username.
 */
export async function resetPassword({
  email,
  code,
  newPassword,
  userRepo,
  passwordResetRepo,
  failedResetAttempts,
  verifyFn
}) {
  if (typeof verifyFn === 'function') {
    await verifyFn({ email, code });
  } else {
    await verifyResetCode({ email, code, userRepo, passwordResetRepo, failedResetAttempts });
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
    throw new ValidationError('New password must contain at least 6 characters', 'newPassword');
  }

  const { user, targetEmail } = await resolveResetTarget(email, userRepo);
  if (!user) {
    throw new NotFoundError('User account not found');
  }

  const newHash = await User.hashPassword(newPassword);
  await userRepo.updatePassword(user.id, newHash);

  await passwordResetRepo.markUsedByEmailAndCode(targetEmail, String(code).trim());

  return {
    success: true,
    message: 'Password changed successfully. You can now sign in.'
  };
}
