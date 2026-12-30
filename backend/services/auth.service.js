import crypto from 'node:crypto';
import { User } from '../models/User.js';
import { userRepository, personaRepository, passwordResetRepository, mediaAssetRepository } from '../repositories/index.js';
import { MediaAssetStore, mediaAssetStore } from './media-asset.store.js';
import { AuthenticationError, ConflictError, ValidationError } from '../core/errors.js';
import { RESERVED_USERNAMES } from '../config/index.js';
import { isSafeImageRef } from '../../shared/domain/image-ref.js';
import { validateUsername } from '../../shared/domain/username.js';
import { mergeAccountPreferences } from '../../shared/domain/user-preferences.js';
import {
  generateToken as generateSessionToken,
  verifyToken as verifySessionToken,
  getUserFromToken as resolveUserFromToken
} from './auth/token.helper.js';
import { verifySocialProviderToken } from './auth/oauth.helper.js';
import {
  FailedAttemptTracker,
  maskEmail as maskResetEmail,
  requestPasswordReset as requestPasswordResetFlow,
  verifyResetCode as verifyResetCodeFlow,
  resetPassword as resetPasswordFlow
} from './auth/password-reset.helper.js';
import { createStarterPersona } from './auth/starter-persona.helper.js';

export { RESERVED_USERNAMES };

/**
 * AuthService Class (OOP Authentication, Session Token & Account Lifecycle Facade)
 */
export class AuthService {
  constructor(
    userRepo = userRepository,
    personaRepo = personaRepository,
    passwordResetRepo = passwordResetRepository,
    mediaAssetRepo = mediaAssetRepository,
    mediaStore = mediaAssetStore,
    { emailService, nowFn = () => Date.now() } = {}
  ) {
    this.userRepo = userRepo;
    this.personaRepo = personaRepo;
    this.passwordResetRepo = passwordResetRepo;
    this.mediaAssetRepo = mediaAssetRepo;
    this.mediaStore = (mediaStore === mediaAssetStore && mediaAssetRepo !== mediaAssetRepository)
      ? new MediaAssetStore({ mediaAssetRepo })
      : mediaStore;
    this.emailService = emailService;
    this.nowFn = nowFn;
    this.failedResetAttempts = new FailedAttemptTracker({ nowFn });
  }

  /**
   * Validate whether an avatar input string is safe against XSS and protocol smuggling
   * Delegates to the shared image-reference validator.
   * @param {string} avatar
   * @returns {boolean}
   */
  static isSafeAvatar(avatar) {
    return isSafeImageRef(avatar);
  }

  /**
   * Mask an email address to protect privacy during password reset queries
   * @param {string} email
   * @returns {string}
   */
  static maskEmail(email) {
    return maskResetEmail(email);
  }

  /**
   * Create a signed JWT token for a user
   * @param {User} user
   * @returns {string}
   */
  generateToken(user) {
    return generateSessionToken(user);
  }

  /**
   * Verify and decode a JWT token
   * @param {string} token
   * @returns {Object} payload
   */
  verifyToken(token) {
    return verifySessionToken(token);
  }

  /**
   * Register a new user, create a clean starter persona, and return session token
   * @param {Object} param0
   * @returns {Promise<{ user: Object, token: string }>}
   */
  async register({ username, email, password, displayName, avatar = '👤' }) {
    if (!username || !password) {
      throw new ValidationError('Username and password are required');
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const cleanEmail = email ? String(email).trim().toLowerCase() : '';

    if (RESERVED_USERNAMES.has(cleanUsername)) {
      throw new ValidationError(`Username "${cleanUsername}" is reserved and cannot be registered`, 'username');
    }
    const existing = await this.userRepo.findByUsername(cleanUsername);
    if (existing) {
      throw new ConflictError(`Username "${cleanUsername}" is already taken`);
    }

    if (cleanEmail) {
      const existingEmail = await this.userRepo.findByEmail(cleanEmail);
      if (existingEmail) {
        throw new ConflictError(`Email "${cleanEmail}" is already registered`);
      }
    }

    if (avatar) {
      const cleanAvatar = String(avatar).trim();
      if (!AuthService.isSafeAvatar(cleanAvatar)) {
        throw new ValidationError('Invalid avatar URL or format', 'avatar');
      }
    }

    const passwordHash = await User.hashPassword(password);
    const user = new User({
      username: cleanUsername,
      email: cleanEmail || null,
      passwordHash,
      displayName: displayName || cleanUsername,
      avatar,
      role: 'user'
    });

    const savedUser = await this.userRepo.create(user);
    await createStarterPersona(this.personaRepo, savedUser, { fallbackName: 'Adventurer' });

    const token = this.generateToken(savedUser);
    return {
      user: savedUser.toJSON(),
      token
    };
  }

  /**
   * Log in an existing user and return session token
   * @param {Object} param0
   * @returns {Promise<{ user: Object, token: string }>}
   */
  async login({ username, password }) {
    if (!username || !password) {
      throw new ValidationError('Username and password are required');
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const user = await this.userRepo.findByUsername(cleanUsername);
    if (!user || !(await user.verifyPassword(password))) {
      throw new AuthenticationError('Invalid username or password');
    }

    const token = this.generateToken(user);
    return {
      user: user.toJSON(),
      token
    };
  }

  /**
   * Update user profile: display name, username, and avatar
   * @param {Object} param0
   * @returns {Promise<Object>}
   */
  async updateProfile({ userId, displayName, username, avatar, preferences }) {
    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new AuthenticationError('User not found');
    }
    if (displayName !== undefined) {
      const cleanName = String(displayName).trim();
      if (!cleanName || cleanName.length > 50) {
        throw new ValidationError('Display name must be between 1 and 50 characters');
      }
      user.displayName = cleanName;
    }
    if (username !== undefined) {
      const usernameCheck = validateUsername(username);
      if (!usernameCheck.valid) {
        throw new ValidationError(usernameCheck.message, 'username');
      }
      const cleanUsername = usernameCheck.username;
      if (RESERVED_USERNAMES.has(cleanUsername) && !user.isAdmin()) {
        throw new ValidationError(`Username "${cleanUsername}" is reserved and cannot be claimed`, 'username');
      }
      const existing = await this.userRepo.findByUsername(cleanUsername);
      if (existing && existing.id !== user.id) {
        throw new ValidationError('Username is already taken by another user', 'username');
      }
      user.username = cleanUsername;
    }
    if (avatar !== undefined) {
      const cleanAvatar = String(avatar).trim();
      if (cleanAvatar && !AuthService.isSafeAvatar(cleanAvatar)) {
        throw new ValidationError('Invalid avatar URL or format', 'avatar');
      }
      user.avatar = cleanAvatar.slice(0, 100000);
    }
    if (preferences !== undefined) {
      if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
        throw new ValidationError('Preferences must be a JSON object', 'preferences');
      }
      user.preferences = mergeAccountPreferences(user.preferences, preferences, {
        isAdmin: user.isAdmin(),
      });
    }
    await this.userRepo.update(user);
    return user.toJSON();
  }

  /**
   * Update account-synced chat, story, and audio preferences
   * @param {Object} param0
   * @returns {Promise<Object>}
   */
  async updatePreferences({ userId, preferences }) {
    if (!userId) {
      throw new AuthenticationError('Authentication required');
    }
    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
      throw new ValidationError('Preferences must be a JSON object', 'preferences');
    }
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new AuthenticationError('User not found');
    }
    const merged = mergeAccountPreferences(user.preferences, preferences, {
      isAdmin: user.isAdmin(),
    });
    const updatedAt = await this.userRepo.updatePreferences(user.id, merged);
    user.preferences = merged;
    if (updatedAt) user.updatedAt = updatedAt;
    return user.toJSON();
  }

  /**
   * Authenticate via Social OAuth (Google / Facebook)
   * Strictly verifies cryptographic provider token before trusting identity claims.
   * Auto-links existing accounts by verified email (matching provider only) or creates new user.
   * @param {Object} param0
   * @returns {Promise<{ user: Object, token: string, isNewUser: boolean }>}
   */
  async socialAuth({ provider, providerId, email, name, avatar, token } = {}) {
    const {
      cleanProvider,
      verifiedEmail,
      verifiedName,
      verifiedAvatar,
      verifiedProviderId
    } = await verifySocialProviderToken({ provider, providerId, email, name, avatar, token });

    // 1. Look up existing user by provider and providerId
    let user = verifiedProviderId ? await this.userRepo.findByProvider(cleanProvider, verifiedProviderId) : null;

    // 2. Look up user by verified email ONLY (never by derived username)
    if (!user && verifiedEmail) {
      user = await this.userRepo.findByEmail(verifiedEmail);
    }

    if (user) {
      // Prevent OAuth account pre-hijacking / overwriting password-based local accounts
      if ((user.authProvider || 'local') !== cleanProvider) {
        throw new ValidationError(
          'An account with this email already exists using a different sign-in method. Please sign in with your password.',
          'email'
        );
      }

      user.authProvider = cleanProvider;
      user.providerId = verifiedProviderId || user.providerId;
      if (!user.email && verifiedEmail) user.email = verifiedEmail;
      if ((!user.avatar || user.avatar === '👤') && verifiedAvatar) {
        user.avatar = verifiedAvatar;
      }
      await this.userRepo.update(user);

      // Ensure user has an active persona configured
      const personas = await this.personaRepo.findAll(user.id);
      if (!personas || personas.length === 0) {
        try {
          await createStarterPersona(this.personaRepo, user, { fallbackName: user.username });
        } catch {
          // ignore
        }
      }

      const sessionToken = this.generateToken(user);
      return {
        user: user.toJSON(),
        token: sessionToken,
        isNewUser: false
      };
    }

    // 3. New user: generate a clean unique username without collision with reserved usernames
    const rawHandle = verifiedEmail
      .split('@')[0]
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20);
    const baseHandle = rawHandle.length >= 3 ? rawHandle : `${cleanProvider}_user`;
    const uniqueUsername = await this.#generateUniqueSocialUsername(baseHandle);

    const dummyPasswordHash = await User.hashPassword(crypto.randomBytes(32).toString('hex'));
    const newUser = new User({
      username: uniqueUsername,
      email: verifiedEmail,
      passwordHash: dummyPasswordHash,
      displayName: (verifiedName || uniqueUsername).slice(0, 50),
      avatar: verifiedAvatar || '✨',
      role: 'user',
      authProvider: cleanProvider,
      providerId: verifiedProviderId || null
    });

    const savedUser = await this.userRepo.create(newUser);
    await createStarterPersona(this.personaRepo, savedUser, { fallbackName: 'Adventurer' });

    const sessionToken = this.generateToken(savedUser);
    return {
      user: savedUser.toJSON(),
      token: sessionToken,
      isNewUser: true
    };
  }

  async #generateUniqueSocialUsername(baseHandle) {
    let candidate = baseHandle.toLowerCase();
    if (RESERVED_USERNAMES.has(candidate)) {
      candidate = `${candidate}_user`;
    }
    let attempt = 0;
    while (attempt < 20) {
      const existing = await this.userRepo.findByUsername(candidate);
      if (!existing && !RESERVED_USERNAMES.has(candidate)) return candidate;
      attempt++;
      const suffix = crypto.randomBytes(2).toString('hex');
      candidate = `${baseHandle.slice(0, 18).toLowerCase()}_${suffix}`;
    }
    return `pilot_${crypto.randomBytes(4).toString('hex')}`;
  }

  /**
   * Generate 6-digit OTP and send Password Reset Email
   * @param {Object} param0
   * @returns {Promise<Object>}
   */
  async requestPasswordReset({ email, baseUrl }) {
    return await requestPasswordResetFlow({
      email,
      baseUrl,
      userRepo: this.userRepo,
      passwordResetRepo: this.passwordResetRepo,
      failedResetAttempts: this.failedResetAttempts,
      emailService: this.emailService,
      nowFn: this.nowFn
    });
  }

  /**
   * Verify whether an OTP code is valid and unexpired
   * @param {Object} param0
   * @returns {Promise<{ valid: boolean }>}
   */
  async verifyResetCode({ email, code }) {
    return await verifyResetCodeFlow({
      email,
      code,
      userRepo: this.userRepo,
      passwordResetRepo: this.passwordResetRepo,
      failedResetAttempts: this.failedResetAttempts,
      nowFn: this.nowFn
    });
  }

  /**
   * Set a new password using a verified OTP code
   * @param {Object} param0
   * @returns {Promise<{ success: boolean, message: string }>}
   */
  async resetPassword({ email, code, newPassword }) {
    return await resetPasswordFlow({
      email,
      code,
      newPassword,
      userRepo: this.userRepo,
      passwordResetRepo: this.passwordResetRepo,
      failedResetAttempts: this.failedResetAttempts,
      nowFn: this.nowFn
    });
  }

  /**
   * Save uploaded base64 data URL avatar image to static storage
   * Strictly enforces raster image formats (PNG, JPEG, WEBP, GIF) and validates magic bytes.
   * @param {string} dataUrl
   * @returns {{ url: string, filename: string, size: number }}
   */
  async saveBase64Avatar(dataUrl) {
    return await this.mediaStore.saveAvatar({ dataUrl });
  }

  /**
   * Save uploaded avatar (alias for test and client compatibility)
   */
  async saveUploadedAvatar(image) {
    return await this.saveBase64Avatar(image);
  }

  /**
   * Retrieve active user entity from a Bearer token
   * @param {string} token
   * @returns {Promise<User|null>}
   */
  async getUserFromToken(token) {
    return await resolveUserFromToken(token, this.userRepo, (rawToken) => this.verifyToken(rawToken));
  }
}

export const authService = new AuthService();
