/**
 * Typed API errors with stable codes. Never leak internals to clients.
 */
export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "DEPENDENCY_UNAVAILABLE"
  | "FEATURE_DISABLED"
  | "QUOTA_EXCEEDED"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  FEATURE_DISABLED: 403,
  QUOTA_EXCEEDED: 429,
  INTERNAL: 500,
};

export class ApiError extends Error {
  code: ErrorCode;
  status: number;
  details?: unknown;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
  static validation(message = "Invalid input", details?: unknown) {
    return new ApiError("VALIDATION_ERROR", message, details);
  }
  static unauthenticated(message = "Authentication required") {
    return new ApiError("UNAUTHENTICATED", message);
  }
  static forbidden(message = "You do not have permission to do that") {
    return new ApiError("FORBIDDEN", message);
  }
  static notFound(message = "Not found") {
    return new ApiError("NOT_FOUND", message);
  }
  static conflict(message = "Conflict") {
    return new ApiError("CONFLICT", message);
  }
  static quota(message = "Service temporarily at capacity. Please try again later.") {
    return new ApiError("QUOTA_EXCEEDED", message);
  }
}
