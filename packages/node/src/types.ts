/** Mobile money networks operating in Ghana. */
export type Network = "mtn" | "telecel" | "at";

export const NETWORKS: readonly Network[] = ["mtn", "telecel", "at"] as const;

export const NETWORK_NAMES: Record<Network, string> = {
  mtn: "MTN Mobile Money",
  telecel: "Telecel Cash",
  at: "AT Money",
};

/**
 * Normalised payment status.
 *
 * - `pending`: the customer has been prompted and has not finished yet.
 * - `requires_action`: the provider needs more input (for example an OTP) before it can prompt the customer.
 * - `successful`: money has moved.
 * - `failed`: the payment ended without money moving. `failureReason` says why.
 */
export type PaymentStatus = "pending" | "requires_action" | "successful" | "failed";

export interface CollectRequest {
  /** Amount in cedis (major units), e.g. "10.50" or 10.5. At most two decimal places. */
  amount: string | number;
  /** Customer's phone number in any common Ghanaian format (0241234567, +233 24 123 4567, 233241234567). */
  phone: string;
  /**
   * Network that owns the wallet. Optional: when omitted it is inferred from the number prefix.
   * Pass it explicitly when the customer has ported their number to another network.
   */
  network?: Network;
  /**
   * Your own reference for this payment (an order id, for example). Reusing the same reference
   * makes retries safe: the provider will not charge the customer twice. Generated when omitted.
   */
  reference?: string;
  /** ISO 4217 currency. Defaults to GHS (MTN sandbox only accepts EUR, so the MTN provider defaults to EUR there). */
  currency?: string;
  /** Short text shown to the customer, where the provider supports it. */
  description?: string;
  /** Customer email. Required by Paystack; ignored by MTN. */
  email?: string;
  /** URL the provider should notify when the payment finishes, where supported per request. */
  callbackUrl?: string;
  /** Free-form metadata forwarded to providers that support it. */
  metadata?: Record<string, unknown>;
}

export interface DisburseRequest {
  amount: string | number;
  phone: string;
  network?: Network;
  reference?: string;
  currency?: string;
  description?: string;
  callbackUrl?: string;
}

export interface NextAction {
  type: "submit_otp" | "approve_on_phone";
  /** Human-readable instruction from the provider, suitable to show the customer. */
  message?: string;
}

export interface PaymentResult {
  /** The reference you pass to `getStatus`. */
  reference: string;
  /** Name of the provider that handled the payment, e.g. "mtn" or "paystack". */
  provider: string;
  network: Network;
  status: PaymentStatus;
  /** Amount in cedis as a two-decimal string, e.g. "10.50". */
  amount: string;
  currency: string;
  /** Normalised phone number in international format without "+", e.g. "233241234567". */
  phone: string;
  /** Provider's own transaction id, once known. */
  providerTransactionId?: string;
  /** Present when `status` is `failed`. */
  failureReason?: string;
  /** Present when `status` is `requires_action` or `pending`. */
  nextAction?: NextAction;
  /** The provider's response body, untouched, for logging and debugging. */
  raw: unknown;
}

/** The contract every provider adapter implements. */
export interface PaymentProvider {
  readonly name: string;
  /** Networks this provider can collect from. */
  readonly networks: readonly Network[];
  collect(request: CollectRequest): Promise<PaymentResult>;
  getStatus(reference: string): Promise<PaymentResult>;
  /** Optional: send money to a wallet. */
  disburse?(request: DisburseRequest): Promise<PaymentResult>;
  /** Optional: get the status of a disbursement. */
  getDisbursementStatus?(reference: string): Promise<PaymentResult>;
  /** Optional: submit an OTP when `nextAction.type` is `submit_otp`. */
  submitOtp?(reference: string, otp: string): Promise<PaymentResult>;
}
