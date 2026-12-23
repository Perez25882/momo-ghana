export type MomoErrorCode =
  | "INVALID_PHONE"
  | "INVALID_AMOUNT"
  | "INVALID_REQUEST"
  | "UNSUPPORTED_NETWORK"
  | "NOT_SUPPORTED"
  | "AUTHENTICATION_FAILED"
  | "DUPLICATE_REFERENCE"
  | "NOT_FOUND"
  | "PAYER_NOT_FOUND"
  | "INSUFFICIENT_FUNDS"
  | "LIMIT_REACHED"
  | "REJECTED"
  | "EXPIRED"
  | "PROVIDER_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "INVALID_SIGNATURE"
  | "UNKNOWN";

export interface MomoErrorOptions {
  provider?: string;
  httpStatus?: number;
  providerCode?: string;
  retryable?: boolean;
  raw?: unknown;
  cause?: unknown;
}

/** Every error thrown by this library is a MomoError with a stable `code`. */
export class MomoError extends Error {
  readonly code: MomoErrorCode;
  readonly provider?: string;
  readonly httpStatus?: number;
  /** The provider's own error code, when it sent one. */
  readonly providerCode?: string;
  /** True when retrying the same request (with the same reference) may succeed. */
  readonly retryable: boolean;
  readonly raw?: unknown;

  constructor(code: MomoErrorCode, message: string, options: MomoErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MomoError";
    this.code = code;
    this.provider = options.provider;
    this.httpStatus = options.httpStatus;
    this.providerCode = options.providerCode;
    this.retryable = options.retryable ?? false;
    this.raw = options.raw;
  }
}

export function isMomoError(value: unknown): value is MomoError {
  return value instanceof MomoError;
}
