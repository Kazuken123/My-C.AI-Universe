/**
 * Base application error carrying standardized HTTP status and code properties.
 */
export class AppError extends Error {
  constructor(message, status = 500, code = status) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.statusCode = status;
    this.code = code;
  }
}

/**
 * Custom error class for AI-related errors
 */
export class AIError extends AppError {
  constructor(message, code = 500, originalError = null, options = {}) {
    const httpStatus = typeof code === 'number' && Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
    super(message, httpStatus, code);
    this.name = 'AIError';
    this.status = code;
    this.statusCode = httpStatus;
    this.originalError = originalError;
    this.exposeMessage = Boolean(options?.exposeMessage);
    this.publicMessage = typeof options?.publicMessage === 'string' && options.publicMessage.trim()
      ? options.publicMessage.trim()
      : null;
  }
}

/**
 * Custom error class for validation errors (400 Bad Request)
 */
export class ValidationError extends AppError {
  constructor(message, field = null) {
    super(message, 400, 400);
    this.name = 'ValidationError';
    this.field = field;
  }
}

/**
 * Custom error class for authentication failures (401 Unauthorized)
 */
export class AuthenticationError extends AppError {
  constructor(message = 'Invalid credentials') {
    super(message, 401, 401);
    this.name = 'AuthenticationError';
  }
}

/**
 * Custom error class for authorization failures (403 Forbidden)
 */
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 403);
    this.name = 'ForbiddenError';
  }
}

/**
 * Custom error class for resource not found errors (404 Not Found)
 */
export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 404);
    this.name = 'NotFoundError';
  }
}

/**
 * Custom error class for resource conflicts (409 Conflict)
 */
export class ConflictError extends AppError {
  constructor(message = 'Resource conflict') {
    super(message, 409, 409);
    this.name = 'ConflictError';
  }
}

/**
 * Custom error class for rate limit / queue overflow rejection (429 Too Many Requests)
 */
export class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests', retryAfterSeconds = null) {
    super(message, 429, 429);
    this.name = 'TooManyRequestsError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Custom error class for transient upstream / capacity unavailability (503 Service Unavailable)
 */
export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable') {
    super(message, 503, 503);
    this.name = 'ServiceUnavailableError';
  }
}

/**
 * Custom error class for durable media persistence failures (503 Service Unavailable)
 */
export class MediaPersistenceError extends AppError {
  constructor(message = 'Durable media storage unavailable', details = null) {
    super(message, 503, 503);
    this.name = 'MediaPersistenceError';
    this.details = details;
  }
}
