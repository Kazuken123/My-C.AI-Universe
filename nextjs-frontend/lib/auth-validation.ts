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

export interface RegisterValidationFields {
  username?: string | null;
  password?: string | null;
  confirmPassword?: string | null;
  displayName?: string | null;
  email?: string | null;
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

export function validateLoginFields(fields: LoginValidationFields): string | null {
  const trimmedUsername = (fields.username || '').trim();
  if (!trimmedUsername) {
    return 'Please enter your username.';
  }

  if (!fields.password) {
    return 'Please enter your password.';
  }

  return null;
}

export function validateRegisterFields(fields: RegisterValidationFields): string | null {
  const trimmedUser = (fields.username || '').trim();
  const displayName = fields.displayName || '';
  const email = fields.email || '';
  const password = fields.password || '';
  const confirmPassword = fields.confirmPassword || '';

  if (!trimmedUser) {
    return 'Please choose a username.';
  }

  if (trimmedUser.length < 3) {
    return 'Username must be at least 3 characters.';
  }

  if (trimmedUser.length > 50) {
    return 'Username must not exceed 50 characters.';
  }

  if (!/^[a-zA-Z0-9_]+$/.test(trimmedUser)) {
    return 'Username may only contain letters, numbers, and underscores.';
  }

  if (isReservedUsername(trimmedUser)) {
    return 'This username is reserved. Please choose another.';
  }

  if (displayName && displayName.trim().length > 50) {
    return 'Display name must not exceed 50 characters.';
  }

  if (email && !EMAIL_REGEX.test(email.trim())) {
    return 'Please enter a valid email address.';
  }

  if (!password) {
    return 'Please enter a password.';
  }

  if (password.length < 6) {
    return 'Password must contain at least 6 characters.';
  }

  if (password !== confirmPassword) {
    return 'Passwords do not match.';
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

  if (!cleanUsername) {
    return {
      field: 'username',
      message: 'Username is required.',
    };
  }

  if (!/^[a-zA-Z0-9_]{3,25}$/.test(cleanUsername)) {
    return {
      field: 'username',
      message: 'Username must be 3 to 25 characters and contain only letters, numbers, and underscores.',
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
