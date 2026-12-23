import { MomoError, type MomoErrorCode } from "../errors.js";
import { HttpClient, basicAuth, type FetchLike, type HttpResponse, type RetryOptions } from "../http.js";
import { normalizeAmount } from "../money.js";
import { parsePhone } from "../phone.js";
import { newReference, toProviderUuid } from "../reference.js";
import type {
  CollectRequest,
  DisburseRequest,
  Network,
  PaymentProvider,
  PaymentResult,
  PaymentStatus,
} from "../types.js";

export const MTN_SANDBOX_URL = "https://sandbox.momodeveloper.mtn.com";
export const MTN_PRODUCTION_URL = "https://proxy.momoapi.mtn.com";

export type MtnProduct = "collection" | "disbursement";

/** Credentials for one MTN MoMo product. Each product has its own subscription key, API user and API key. */
export interface MtnProductCredentials {
  /** "Primary key" for the product from the MoMo developer or partner portal (Ocp-Apim-Subscription-Key). */
  subscriptionKey: string;
  /** API user id (a UUID). */
  apiUser: string;
  apiKey: string;
}

export interface MtnProviderOptions {
  /** "sandbox" (default) or "production". */
  environment?: "sandbox" | "production";
  /** X-Target-Environment. Defaults to "sandbox" in sandbox and "mtnghana" in production. */
  targetEnvironment?: string;
  /** Override the API host, e.g. if MTN gives you a different production URL. */
  baseUrl?: string;
  collection?: MtnProductCredentials;
  disbursement?: MtnProductCredentials;
  /** Default callback URL. Its host must match the providerCallbackHost registered for your API user. */
  callbackUrl?: string;
  /** Currency override. Defaults to EUR in sandbox (the only currency MTN's sandbox accepts) and GHS in production. */
  currency?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retry?: RetryOptions;
  /** Refresh tokens this many seconds before they expire. Default 60. */
  tokenRefreshMarginSeconds?: number;
  /** Injected for tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface CachedToken {
  value: string;
  expiresAt: number;
}

/** Raw shape of MTN's request-to-pay / transfer status response. */
interface MtnTransaction {
  amount?: string;
  currency?: string;
  financialTransactionId?: string;
  externalId?: string;
  payer?: { partyIdType?: string; partyId?: string };
  payee?: { partyIdType?: string; partyId?: string };
  status?: string;
  reason?: string | { code?: string; message?: string };
}

const MTN_ERROR_CODES: Record<string, MomoErrorCode> = {
  PAYER_NOT_FOUND: "PAYER_NOT_FOUND",
  PAYEE_NOT_FOUND: "PAYER_NOT_FOUND",
  NOT_ENOUGH_FUNDS: "INSUFFICIENT_FUNDS",
  PAYER_LIMIT_REACHED: "LIMIT_REACHED",
  PAYEE_NOT_ALLOWED_TO_RECEIVE: "REJECTED",
  NOT_ALLOWED: "REJECTED",
  NOT_ALLOWED_TARGET_ENVIRONMENT: "AUTHENTICATION_FAILED",
  INVALID_CALLBACK_URL_HOST: "INVALID_REQUEST",
  INVALID_CURRENCY: "INVALID_REQUEST",
  PAYMENT_NOT_APPROVED: "REJECTED",
  APPROVAL_REJECTED: "REJECTED",
  TRANSACTION_CANCELED: "REJECTED",
  EXPIRED: "EXPIRED",
  RESOURCE_NOT_FOUND: "NOT_FOUND",
  RESOURCE_ALREADY_EXIST: "DUPLICATE_REFERENCE",
  SERVICE_UNAVAILABLE: "PROVIDER_UNAVAILABLE",
  INTERNAL_PROCESSING_ERROR: "PROVIDER_UNAVAILABLE",
  COULD_NOT_PERFORM_TRANSACTION: "PROVIDER_UNAVAILABLE",
};

/**
 * Direct integration with the MTN MoMo Open API (Collections and Disbursements).
 * Docs: https://momodeveloper.mtn.com
 */
export class MtnMomoProvider implements PaymentProvider {
  readonly name = "mtn";
  readonly networks: readonly Network[] = ["mtn"];

  private readonly http: HttpClient;
  private readonly environment: "sandbox" | "production";
  private readonly targetEnvironment: string;
  private readonly currency: string;
  private readonly callbackUrl?: string;
  readonly #credentials: Partial<Record<MtnProduct, MtnProductCredentials>>;
  private readonly marginMs: number;
  private readonly now: () => number;
  private readonly tokens = new Map<MtnProduct, CachedToken>();
  private readonly pendingTokens = new Map<MtnProduct, Promise<string>>();

  constructor(options: MtnProviderOptions) {
    this.environment = options.environment ?? "sandbox";
    if (this.environment !== "sandbox" && this.environment !== "production") {
      throw new MomoError("INVALID_REQUEST", `environment must be "sandbox" or "production"`);
    }
    if (!options.collection && !options.disbursement) {
      throw new MomoError("INVALID_REQUEST", "Pass credentials for at least one MTN product (collection or disbursement)");
    }
    this.#credentials = { collection: options.collection, disbursement: options.disbursement };
    this.targetEnvironment = options.targetEnvironment ?? (this.environment === "sandbox" ? "sandbox" : "mtnghana");
    this.currency = options.currency ?? (this.environment === "sandbox" ? "EUR" : "GHS");
    this.callbackUrl = options.callbackUrl;
    this.marginMs = (options.tokenRefreshMarginSeconds ?? 60) * 1000;
    this.now = options.now ?? Date.now;
    this.http = new HttpClient({
      provider: this.name,
      baseUrl: options.baseUrl ?? (this.environment === "sandbox" ? MTN_SANDBOX_URL : MTN_PRODUCTION_URL),
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retry: options.retry,
      sleep: options.sleep,
    });
  }

  /** Ask the customer to approve a payment on their phone (Request to Pay). */
  async collect(request: CollectRequest): Promise<PaymentResult> {
    const phone = this.checkPhone(request.phone, request.network);
    const amount = normalizeAmount(request.amount);
    const currency = request.currency ?? this.currency;
    const reference = request.reference ?? newReference();
    const xref = toProviderUuid(reference);
    const note = truncate(request.description ?? "Payment", 160);

    const response = await this.call("collection", {
      method: "POST",
      path: "/collection/v1_0/requesttopay",
      idempotent: true,
      headers: this.callbackHeader(request.callbackUrl, { "X-Reference-Id": xref }),
      body: {
        amount,
        currency,
        externalId: truncate(reference, 64),
        payer: { partyIdType: "MSISDN", partyId: phone },
        payerMessage: note,
        payeeNote: note,
      },
    });

    if (response.status === 202) {
      return {
        reference,
        provider: this.name,
        network: "mtn",
        status: "pending",
        amount,
        currency,
        phone,
        nextAction: { type: "approve_on_phone", message: "Ask the customer to approve the payment prompt on their phone." },
        raw: response.body,
      };
    }
    if (response.status === 409) {
      // Same reference already submitted (for example a retry after a dropped connection).
      return this.resolveDuplicate("collection", reference, amount, phone);
    }
    throw this.toError(response, "Request to Pay failed");
  }

  /** Current status of a collection. `reference` is the value you passed to (or got back from) `collect`. */
  async getStatus(reference: string): Promise<PaymentResult> {
    return this.fetchTransaction("collection", reference);
  }

  /** Send money from your disbursement account to a customer's wallet (Transfer). */
  async disburse(request: DisburseRequest): Promise<PaymentResult> {
    const phone = this.checkPhone(request.phone, request.network);
    const amount = normalizeAmount(request.amount);
    const currency = request.currency ?? this.currency;
    const reference = request.reference ?? newReference();
    const xref = toProviderUuid(reference);
    const note = truncate(request.description ?? "Transfer", 160);

    const response = await this.call("disbursement", {
      method: "POST",
      path: "/disbursement/v1_0/transfer",
      idempotent: true,
      headers: this.callbackHeader(request.callbackUrl, { "X-Reference-Id": xref }),
      body: {
        amount,
        currency,
        externalId: truncate(reference, 64),
        payee: { partyIdType: "MSISDN", partyId: phone },
        payerMessage: note,
        payeeNote: note,
      },
    });

    if (response.status === 202) {
      return {
        reference,
        provider: this.name,
        network: "mtn",
        status: "pending",
        amount,
        currency,
        phone,
        raw: response.body,
      };
    }
    if (response.status === 409) return this.resolveDuplicate("disbursement", reference, amount, phone);
    throw this.toError(response, "Transfer failed");
  }

  async getDisbursementStatus(reference: string): Promise<PaymentResult> {
    return this.fetchTransaction("disbursement", reference);
  }

  /** Available balance of the collection or disbursement account. */
  async getBalance(product: MtnProduct = "collection"): Promise<{ availableBalance: string; currency: string; raw: unknown }> {
    const response = await this.call(product, { method: "GET", path: `/${product}/v1_0/account/balance` });
    if (response.status !== 200) throw this.toError(response, "Could not read balance");
    const body = (response.body ?? {}) as { availableBalance?: string; currency?: string };
    return { availableBalance: String(body.availableBalance ?? "0"), currency: String(body.currency ?? ""), raw: response.body };
  }

  /** Whether the number has an active MTN MoMo wallet. Useful before showing a payment prompt. */
  async isAccountActive(phone: string): Promise<boolean> {
    const msisdn = parsePhone(phone).msisdn;
    const response = await this.call("collection", {
      method: "GET",
      path: `/collection/v1_0/accountholder/msisdn/${msisdn}/active`,
    });
    if (response.status === 404) return false;
    if (response.status !== 200) throw this.toError(response, "Could not check account holder");
    return (response.body as { result?: unknown } | undefined)?.result === true;
  }

  // ---------------------------------------------------------------- internals

  private checkPhone(input: string, network?: Network): string {
    const parsed = parsePhone(input);
    const effective = network ?? parsed.network;
    if (effective !== "mtn") {
      const hint = network
        ? ""
        : ` If the customer ported this number to MTN, pass network: "mtn".`;
      throw new MomoError(
        "UNSUPPORTED_NETWORK",
        `${parsed.local} looks like a ${effective ?? "non-mobile-money"} number; the MTN provider only handles MTN wallets.${hint}`,
        { provider: this.name },
      );
    }
    return parsed.msisdn;
  }

  private callbackHeader(perRequest: string | undefined, headers: Record<string, string>): Record<string, string> {
    const url = perRequest ?? this.callbackUrl;
    return url ? { ...headers, "X-Callback-Url": url } : headers;
  }

  private async fetchTransaction(product: MtnProduct, reference: string): Promise<PaymentResult> {
    const xref = toProviderUuid(reference);
    const path = product === "collection" ? `/collection/v1_0/requesttopay/${xref}` : `/disbursement/v1_0/transfer/${xref}`;
    const response = await this.call(product, { method: "GET", path });
    if (response.status !== 200) throw this.toError(response, `Could not read ${product} status`);
    return this.mapTransaction(reference, response.body as MtnTransaction);
  }

  private async resolveDuplicate(product: MtnProduct, reference: string, amount: string, msisdn: string): Promise<PaymentResult> {
    const existing = await this.fetchTransaction(product, reference);
    if (existing.amount !== amount || existing.phone !== msisdn) {
      throw new MomoError(
        "DUPLICATE_REFERENCE",
        `Reference "${reference}" was already used for a different payment (${existing.amount} from ${existing.phone}). Use a new reference.`,
        { provider: this.name, httpStatus: 409, raw: existing.raw },
      );
    }
    return existing;
  }

  private mapTransaction(reference: string, tx: MtnTransaction): PaymentResult {
    const raw = (tx?.status ?? "").toUpperCase();
    let status: PaymentStatus;
    if (raw === "SUCCESSFUL") status = "successful";
    else if (raw === "PENDING" || raw === "ONGOING" || raw === "CREATED") status = "pending";
    else status = "failed";

    const reason = typeof tx?.reason === "string" ? tx.reason : tx?.reason?.code ?? tx?.reason?.message;
    const party = tx?.payer?.partyId ?? tx?.payee?.partyId ?? "";
    let amount = String(tx?.amount ?? "");
    try {
      amount = normalizeAmount(amount);
    } catch {
      // Keep MTN's value if it is not a plain decimal.
    }
    return {
      reference,
      provider: this.name,
      network: "mtn",
      status,
      amount,
      currency: String(tx?.currency ?? ""),
      phone: party,
      providerTransactionId: tx?.financialTransactionId || undefined,
      failureReason: status === "failed" ? reason ?? (raw || "UNKNOWN") : undefined,
      nextAction: status === "pending" ? { type: "approve_on_phone" } : undefined,
      raw: tx,
    };
  }

  private async call(
    product: MtnProduct,
    req: { method: "GET" | "POST"; path: string; headers?: Record<string, string>; body?: unknown; idempotent?: boolean },
  ): Promise<HttpResponse> {
    const creds = this.requireCredentials(product);
    const send = async (token: string) =>
      this.http.request({
        ...req,
        headers: {
          ...req.headers,
          Authorization: `Bearer ${token}`,
          "X-Target-Environment": this.targetEnvironment,
          "Ocp-Apim-Subscription-Key": creds.subscriptionKey,
        },
      });

    let response = await send(await this.token(product));
    if (response.status === 401) {
      // Token revoked or expired early: refresh once.
      this.tokens.delete(product);
      response = await send(await this.token(product));
    }
    return response;
  }

  private requireCredentials(product: MtnProduct): MtnProductCredentials {
    const creds = this.#credentials[product];
    if (!creds) {
      throw new MomoError("NOT_SUPPORTED", `No MTN ${product} credentials configured`, { provider: this.name });
    }
    return creds;
  }

  /** Cached OAuth token per product, refreshed before expiry, with concurrent callers sharing one refresh. */
  private async token(product: MtnProduct): Promise<string> {
    const cached = this.tokens.get(product);
    if (cached && cached.expiresAt - this.marginMs > this.now()) return cached.value;

    const pending = this.pendingTokens.get(product);
    if (pending) return pending;

    const promise = this.fetchToken(product).finally(() => this.pendingTokens.delete(product));
    this.pendingTokens.set(product, promise);
    return promise;
  }

  private async fetchToken(product: MtnProduct): Promise<string> {
    const creds = this.requireCredentials(product);
    const response = await this.http.request({
      method: "POST",
      path: `/${product}/token/`,
      idempotent: true,
      headers: {
        Authorization: basicAuth(creds.apiUser, creds.apiKey),
        "Ocp-Apim-Subscription-Key": creds.subscriptionKey,
      },
    });
    const body = response.body as { access_token?: string; expires_in?: number } | undefined;
    if (response.status !== 200 || !body?.access_token) {
      throw new MomoError("AUTHENTICATION_FAILED", `Could not get an MTN ${product} token (HTTP ${response.status}). Check the subscription key, API user and API key.`, {
        provider: this.name,
        httpStatus: response.status,
        raw: response.body,
      });
    }
    const expiresIn = Number(body.expires_in ?? 3600);
    this.tokens.set(product, { value: body.access_token, expiresAt: this.now() + expiresIn * 1000 });
    return body.access_token;
  }

  private toError(response: HttpResponse, context: string): MomoError {
    const body = (response.body ?? {}) as { code?: string; message?: string };
    const providerCode = typeof body.code === "string" ? body.code : undefined;
    let code: MomoErrorCode = (providerCode && MTN_ERROR_CODES[providerCode]) || "UNKNOWN";
    if (code === "UNKNOWN") {
      if (response.status === 401 || response.status === 403) code = "AUTHENTICATION_FAILED";
      else if (response.status === 404) code = "NOT_FOUND";
      else if (response.status === 400) code = "INVALID_REQUEST";
      else if (response.status === 409) code = "DUPLICATE_REFERENCE";
      else if (response.status >= 500) code = "PROVIDER_UNAVAILABLE";
    }
    const detail = body.message ?? providerCode ?? response.text.slice(0, 200);
    return new MomoError(code, `${context}: HTTP ${response.status}${detail ? ` (${detail})` : ""}`, {
      provider: this.name,
      httpStatus: response.status,
      providerCode,
      retryable: code === "PROVIDER_UNAVAILABLE",
      raw: response.body,
    });
  }
}

export interface ProvisionSandboxUserOptions {
  /** Your sandbox subscription key for the product (Collections or Disbursements). */
  subscriptionKey: string;
  /** Host that MTN may send callbacks to, e.g. "webhook.example.com". */
  callbackHost: string;
  /** Use your own UUID; one is generated otherwise. */
  apiUser?: string;
  fetch?: FetchLike;
  baseUrl?: string;
}

/**
 * Create an API user and API key in MTN's sandbox. Production users are created in the
 * partner portal instead; this endpoint only exists in the sandbox.
 */
export async function provisionMtnSandboxUser(
  options: ProvisionSandboxUserOptions,
): Promise<{ apiUser: string; apiKey: string }> {
  const http = new HttpClient({
    provider: "mtn",
    baseUrl: options.baseUrl ?? MTN_SANDBOX_URL,
    fetch: options.fetch,
    retry: { retries: 0 },
  });
  const apiUser = options.apiUser ?? newReference();
  const headers = { "Ocp-Apim-Subscription-Key": options.subscriptionKey };

  const created = await http.request({
    method: "POST",
    path: "/v1_0/apiuser",
    headers: { ...headers, "X-Reference-Id": apiUser },
    body: { providerCallbackHost: options.callbackHost },
  });
  if (created.status !== 201) {
    throw new MomoError("AUTHENTICATION_FAILED", `Could not create sandbox API user (HTTP ${created.status})`, {
      provider: "mtn",
      httpStatus: created.status,
      raw: created.body,
    });
  }
  const key = await http.request({ method: "POST", path: `/v1_0/apiuser/${apiUser}/apikey`, headers });
  const apiKey = (key.body as { apiKey?: string } | undefined)?.apiKey;
  if (key.status !== 201 || !apiKey) {
    throw new MomoError("AUTHENTICATION_FAILED", `Could not create sandbox API key (HTTP ${key.status})`, {
      provider: "mtn",
      httpStatus: key.status,
      raw: key.body,
    });
  }
  return { apiUser, apiKey };
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}
