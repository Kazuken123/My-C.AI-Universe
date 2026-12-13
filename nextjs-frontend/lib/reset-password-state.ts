export type ResetStep = 'request' | 'reset' | 'success';

export type ResetErrorField = 'email' | 'code' | 'email-code' | 'newPassword' | 'confirmPassword';

export interface ResetValidationError {
  field: ResetErrorField;
  message: string;
}

export interface ResetPasswordQueryParams {
  email?: string | null;
  code?: string | null;
}

export interface ResetPasswordState {
  step: ResetStep;
  email: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
  error: string | null;
  info: string | null;
  devPreviewCode: string | null;
}

export interface ResetPasswordSubmissionFields {
  email?: string | null;
  code?: string | null;
  newPassword?: string | null;
  confirmPassword?: string | null;
}

export interface ResetCodeRequestResult {
  message?: string | null;
  previewCode?: string | null;
}

const RESET_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getInitialResetStep(params: ResetPasswordQueryParams = {}): ResetStep {
  const paramEmail = params.email || '';
  const paramCode = params.code || '';
  return paramEmail && paramCode ? 'reset' : 'request';
}

export function createInitialResetPasswordState(
  params: ResetPasswordQueryParams = {}
): ResetPasswordState {
  const email = params.email || '';
  const code = params.code || '';
  return {
    step: getInitialResetStep({ email, code }),
    email,
    code,
    newPassword: '',
    confirmPassword: '',
    error: null,
    info: null,
    devPreviewCode: null,
  };
}

export function syncResetPasswordParams(
  state: ResetPasswordState,
  params: ResetPasswordQueryParams = {}
): ResetPasswordState {
  const paramEmail = params.email || '';
  const paramCode = params.code || '';

  if (paramEmail && paramCode) {
    return {
      ...state,
      email: paramEmail,
      code: paramCode,
      step: 'reset',
    };
  }

  if (paramEmail && !state.email) {
    return {
      ...state,
      email: paramEmail,
    };
  }

  return state;
}

export function sanitizeResetCode(rawInput: string | null | undefined): string {
  return String(rawInput || '').replace(/\D/g, '').slice(0, 6);
}

export function validateResetCodeRequest(email: string | null | undefined): string | null {
  const trimmedEmail = (email || '').trim();
  if (!trimmedEmail) {
    return 'Please enter your email address.';
  }

  if (!RESET_EMAIL_REGEX.test(trimmedEmail)) {
    return 'Please enter a valid email address.';
  }

  return null;
}

export function validateResetPasswordSubmission(
  fields: ResetPasswordSubmissionFields
): ResetValidationError | null {
  const trimmedEmail = (fields.email || '').trim();
  const trimmedCode = (fields.code || '').trim();
  const newPassword = fields.newPassword || '';
  const confirmPassword = fields.confirmPassword || '';

  if (!trimmedEmail || !trimmedCode) {
    return {
      field: !trimmedEmail && !trimmedCode ? 'email-code' : !trimmedEmail ? 'email' : 'code',
      message: 'Please enter both your email and the 6-digit verification code.',
    };
  }

  if (!/^\d{6}$/.test(trimmedCode)) {
    return {
      field: 'code',
      message: 'Verification code must be exactly 6 digits.',
    };
  }

  if (!newPassword || newPassword.length < 6) {
    return {
      field: 'newPassword',
      message: 'New password must contain at least 6 characters.',
    };
  }

  if (newPassword !== confirmPassword) {
    return {
      field: 'confirmPassword',
      message: 'Passwords do not match. Please verify.',
    };
  }

  return null;
}

export function applyResetCodeRequestSuccess(
  state: ResetPasswordState,
  result: ResetCodeRequestResult = {}
): ResetPasswordState {
  const previewCode = result.previewCode || null;
  return {
    ...state,
    error: null,
    info: result.message || 'Verification code sent to your email.',
    devPreviewCode: previewCode ?? state.devPreviewCode,
    code: previewCode ?? state.code,
    step: 'reset',
  };
}

export function applyResetPasswordSuccess(state: ResetPasswordState): ResetPasswordState {
  return {
    ...state,
    error: null,
    info: null,
    step: 'success',
  };
}

export function transitionResetStep(
  state: ResetPasswordState,
  targetStep: ResetStep
): ResetPasswordState {
  return {
    ...state,
    error: null,
    step: targetStep,
  };
}
