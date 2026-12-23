import { MomoError, type MomoErrorCode } from "../errors.js";
import { HttpClient, type FetchLike, type HttpResponse, type RetryOptions } from "../http.js";
import { formatCedis, toPesewas } from "../money.js";
import { parsePhone } from "../phone.js";
import type { CollectRequest, Network, PaymentProvider, PaymentResult, PaymentStatus } from "../types.js";

export const PAYSTACK_URL = "https://api.paystack.co";

/** Paystack's provider codes for Ghanaian wallets (https://paystack.com/docs/api/charge/). */
export const PAYSTACK_PROVIDER_CODES: Readonly<Record<Network, string>> = {
  mtn: "mtn",
  telecel: "vod",
  at: "atl",
};

const CODE_TO_NETWORK: Readonly<Record<string, Network>> = { mtn: "mtn", vod: "telecel", atl: "at", tgo: "at" };

/** Paystack allows only these characters in a reference. */
const REFERENCE_RE = /^[A-Za-z0-9.=-]{1,100}$/;

export interface PaystackProviderOptions {
  /** Secret key from the Paystack dashboard: sk_test_... or sk_live_... */
  secretKey: string;
  /**
   * Paystack requires an email on every charge, but many mobile money customers do not have one.
   * Supply a function to derive one (for example from your own customer records) when a request has none.
   */
  emailForPhone?: (msisdn: string) => string;
  /** Networks to route through Paystack. Defaults to all three. */
  networks?: readonly Network[];
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retry?: RetryOptions;
  sleep?: (ms: number) => Promise<void>;
}

interface PaystackEnvelope<T> {
  status?: boolean;
  message?: string;
  data?: T;
}

interface PaystackCharge {
  id?: number;
  reference?: string;
  status?: string;
  amount?: number;
  currency?: string;
  display_text?: string;
  gateway_response?: string;
  message?: string;
  metadata?: unknown;
  authorization?: { bank?: string; mobile_money_number?: string };
}

/**
 * Collect from MTN, Telecel and AT wallets through Paystack's Charge API.
 * Paystack must have enabled mobile money on your Ghana account.
 */
export class PaystackProvider implements PaymentProvider {
  readonly name = "paystack";
  readonly networks: readonly Network[];

  private readonly http: HttpClient;
  private readonly emailForPhone?: (msisdn: string) => string;

  constructor(options: PaystackProviderOptions) {
    if (!options.secretKey || !/^sk_(test|live)_/.test(options.secretKey)) {
      throw new MomoError("INVALID_REQUEST", "Paystack secretKey must start with sk_test_ or sk_live_");
    }
    this.networks = options.networks ?? ["mtn", "telecel", "at"];
    this.emailForPhone = options.emailForPhone;
    this.http = new HttpClient({
      provider: this.name,
      baseUrl: options.baseUrl ?? PAYSTACK_URL,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retry: options.retry,
      sleep: options.sleep,
    });
    this.#authHeader = `Bearer ${options.secretKey}`;
  }

  /** ES private field: never serialised or printed, so the key does not leak into logs. */
  readonly #authHeader: string;

  async collect(request: CollectRequest): Promise<PaymentResult> {
    const parsed = parsePhone(request.phone);
    const network = request.network ?? parsed.network;
    if (!network || !this.networks.includes(network)) {
      throw new MomoError("UNSUPPORTED_NETWORK", `Paystack provider is not set up for ${network ?? "this number's"} network`, {
        provider: this.name,
      });
    }
    const pesewas = toPesewas(request.amount);
    const currency = request.currency ?? "GHS";
    if (currency !== "GHS") {
      throw new MomoError("INVALID_REQUEST", "Paystack only accepts GHS for Ghanaian mobile money", { provider: this.name });
    }
    const email = request.email ?? this.emailForPhone?.(parsed.msisdn);
    if (!email) {
      throw new MomoError("INVALID_REQUEST", "Paystack requires an email. Pass `email` or set `emailForPhone` on the provider.", {
        provider: this.name,
      });
    }
    const reference = request.reference ?? `momo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    if (!REFERENCE_RE.test(reference)) {
      throw new MomoError(
        "INVALID_REQUEST",
        `Paystack references may only contain letters, digits, "-", "." and "=" (got "${reference}")`,
        { provider: this.name },
      );
    }

    const response = await this.http.request({
      method: "POST",
      path: "/charge",
      // Paystack rejects a reused reference, so a retry cannot double-charge.
      idempotent: true,
      headers: { Authorization: this.#authHeader },
      body: {
        email,
        amount: String(pesewas),
        currency,
        reference,
        mobile_money: { phone: parsed.local, provider: PAYSTACK_PROVIDER_CODES[network] },
        metadata: { ...request.metadata, momo_ghana: { phone: parsed.msisdn, network, description: request.description } },
      },
    });

    const envelope = response.body as PaystackEnvelope<PaystackCharge> | undefined;
    if (response.status >= 200 && response.status < 300 && envelope?.data) {
      return this.mapCharge(reference, envelope.data, { network, phone: parsed.msisdn, pesewas });
    }
    const error = this.toError(response, "Charge failed");
    if (error.code === "DUPLICATE_REFERENCE") {
      const existing = await this.getStatus(reference);
      if (existing.amount === formatCedis(pesewas) && existing.phone === parsed.msisdn) return existing;
    }
    throw error;
  }

  /** Verify a transaction by reference. Call this before giving value, even after a webhook. */
  async getStatus(reference: string): Promise<PaymentResult> {
    const response = await this.http.request({
      method: "GET",
      path: `/transaction/verify/${encodeURIComponent(reference)}`,
      headers: { Authorization: this.#authHeader },
    });
    const envelope = response.body as PaystackEnvelope<PaystackCharge> | undefined;
    if (response.status !== 200 || !envelope?.data) throw this.toError(response, "Verify failed");
    return this.mapCharge(reference, envelope.data);
  }

  /** Submit the OTP the customer received, when a charge returns `nextAction.type === "submit_otp"`. */
  async submitOtp(reference: string, otp: string): Promise<PaymentResult> {
    if (!/^\d{4,8}$/.test(otp.trim())) {
      throw new MomoError("INVALID_REQUEST", "OTP must be 4 to 8 digits", { provider: this.name });
    }
    const response = await this.http.request({
      method: "POST",
      path: "/charge/submit_otp",
      headers: { Authorization: this.#authHeader },
      body: { otp: otp.trim(), reference },
    });
    const envelope = response.body as PaystackEnvelope<PaystackCharge> | undefined;
    if (response.status >= 200 && response.status < 300 && envelope?.data) return this.mapCharge(reference, envelope.data);
    throw this.toError(response, "OTP submission failed");
  }

  private mapCharge(
    reference: string,
    data: PaystackCharge,
    known?: { network: Network; phone: string; pesewas: number },
  ): PaymentResult {
    const raw = (data.status ?? "").toLowerCase();
    let status: PaymentStatus;
    let nextAction: PaymentResult["nextAction"];
    switch (raw) {
      case "success":
        status = "successful";
        break;
      case "send_otp":
        status = "requires_action";
        nextAction = { type: "submit_otp", message: data.display_text };
        break;
      case "pay_offline":
      case "pending":
      case "ongoing":
      case "processing":
      case "queued":
        status = "pending";
        nextAction = { type: "approve_on_phone", message: data.display_text };
        break;
      default:
        // failed, abandoned, reversed, timeout and anything new
        status = "failed";
    }

    const meta = readMeta(data.metadata);
    const network: Network =
      known?.network ?? meta.network ?? CODE_TO_NETWORK[(data.authorization?.bank ?? "").toLowerCase()] ?? "mtn";
    let phone = known?.phone ?? meta.phone ?? "";
    if (!phone && data.authorization?.mobile_money_number) {
      try {
        phone = parsePhone(data.authorization.mobile_money_number).msisdn;
      } catch {
        phone = data.authorization.mobile_money_number;
      }
    }
    const pesewas = typeof data.amount === "number" ? data.amount : known?.pesewas;

    return {
      reference: data.reference ?? reference,
      provider: this.name,
      network,
      status,
      amount: pesewas === undefined ? "" : formatCedis(pesewas),
      currency: data.currency ?? "GHS",
      phone,
      providerTransactionId: data.id === undefined ? undefined : String(data.id),
      failureReason: status === "failed" ? data.gateway_response ?? data.message ?? raw : undefined,
      nextAction,
      raw: data,
    };
  }

  private toError(response: HttpResponse, context: string): MomoError {
    const envelope = (response.body ?? {}) as PaystackEnvelope<unknown> & { code?: string };
    const message = envelope.message ?? response.text.slice(0, 200);
    let code: MomoErrorCode = "UNKNOWN";
    if (response.status === 401 || response.status === 403) code = "AUTHENTICATION_FAILED";
    else if (/duplicate/i.test(message)) code = "DUPLICATE_REFERENCE";
    else if (response.status === 404) code = "NOT_FOUND";
    else if (response.status === 400 || response.status === 422) code = "INVALID_REQUEST";
    else if (response.status >= 500) code = "PROVIDER_UNAVAILABLE";
    return new MomoError(code, `${context}: HTTP ${response.status}${message ? ` (${message})` : ""}`, {
      provider: this.name,
      httpStatus: response.status,
      providerCode: typeof envelope.code === "string" ? envelope.code : undefined,
      retryable: code === "PROVIDER_UNAVAILABLE",
      raw: response.body,
    });
  }
}

function readMeta(metadata: unknown): { phone?: string; network?: Network } {
  let value = metadata;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  const inner = (value as { momo_ghana?: { phone?: unknown; network?: unknown } } | null)?.momo_ghana;
  const network = inner?.network;
  return {
    phone: typeof inner?.phone === "string" ? inner.phone : undefined,
    network: network === "mtn" || network === "telecel" || network === "at" ? network : undefined,
  };
}
