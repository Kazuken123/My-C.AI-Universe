import { validateUsername } from '../../shared/domain/username.js';

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'admin',
  'community',
  'system',
  'administrator',
  'moderator',
  'root',
  'support',
  'kazuken',
  'guest',
  'you',
  'universe',
]);

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LoginValidationFields {
  username?: string | null;
  password?: string | null;
}

export interface LoginValidationError {
  field: 'username' | 'password';
  message: string;
}

export interface RegisterValidationFields {
  username?: string | null;
  password?: string | null;
  confirmPassword?: string | null;
  displayName?: string | null;
  email?: string | null;
}

export type RegisterErrorField = 'displayName' | 'email' | 'username' | 'password' | 'confirmPassword';

export interface RegisterValidationError {
  field: RegisterErrorField;
  message: string;
}

export interface ProfileValidationFields {
  displayName?: string | null;
  username?: string | null;
  role?: string | null;
}

export interface ProfileValidationError {
  field: 'displayName' | 'username';
  message: string;
}

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.has(username.trim().toLowerCase());
}

export function validateLoginFields(fields: LoginValidationFields): LoginValidationError | null {
  const trimmedUsername = (fields.username || '').trim();
  if (!trimmedUsername) {
    return {
      field: 'username',
      message: 'Please enter your username.',
    };
  }

  if (!fields.password) {
    return {
      field: 'password',
      message: 'Please enter your password.',
    };
  }

  return null;
}

export function validateRegisterFields(fields: RegisterValidationFields): RegisterValidationError | null {
  const trimmedUser = (fields.username || '').trim();
  const displayName = fields.displayName || '';
  const email = fields.email || '';
  const password = fields.password || '';
  const confirmPassword = fields.confirmPassword || '';

  if (!trimmedUser) {
    return {
      field: 'username',
      message: 'Please choose a username.',
    };
  }

  const usernameCheck = validateUsername(trimmedUser);
  if (!usernameCheck.valid) {
    return {
      field: 'username',
      message: `${usernameCheck.message}.`,
    };
  }

  if (isReservedUsername(usernameCheck.username)) {
    return {
      field: 'username',
      message: 'This username is reserved. Please choose another.',
    };
  }

  if (displayName && displayName.trim().length > 50) {
    return {
      field: 'displayName',
      message: 'Display name must not exceed 50 characters.',
    };
  }

  if (email && !EMAIL_REGEX.test(email.trim())) {
    return {
      field: 'email',
      message: 'Please enter a valid email address.',
    };
  }

  if (!password) {
    return {
      field: 'password',
      message: 'Please enter a password.',
    };
  }

  if (password.length < 6) {
    return {
      field: 'password',
      message: 'Password must contain at least 6 characters.',
    };
  }

  if (password !== confirmPassword) {
    return {
      field: 'confirmPassword',
      message: 'Passwords do not match.',
    };
  }

  return null;
}

export function validateProfileFields(fields: ProfileValidationFields): ProfileValidationError | null {
  const cleanDisplayName = (fields.displayName || '').trim();
  const cleanUsername = (fields.username || '').trim().toLowerCase();

  if (!cleanDisplayName) {
    return {
      field: 'displayName',
      message: 'Display name is required (between 1 and 50 characters).',
    };
  }

  if (cleanDisplayName.length > 50) {
    return {
      field: 'displayName',
      message: 'Display name must not exceed 50 characters.',
    };
  }

  const usernameCheck = validateUsername(cleanUsername);
  if (!usernameCheck.valid) {
    return {
      field: 'username',
      message: `${usernameCheck.message}.`,
    };
  }

  if (RESERVED_USERNAMES.has(cleanUsername) && fields.role !== 'admin') {
    return {
      field: 'username',
      message: `Username handle "${cleanUsername}" is reserved.`,
    };
  }

  return null;
}
