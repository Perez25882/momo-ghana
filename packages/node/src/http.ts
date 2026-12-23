import { MomoError } from "./errors.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RetryOptions {
  /** Extra attempts after the first. Default 2. */
  retries?: number;
  /** Base delay in milliseconds for exponential backoff. Default 300. */
  baseDelayMs?: number;
  /** Upper bound for a single delay. Default 3000. */
  maxDelayMs?: number;
}

export interface HttpClientOptions {
  provider: string;
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retry?: RetryOptions;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface HttpRequest {
  method: "GET" | "POST" | "PUT";
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  /**
   * Whether repeating this request is safe. GETs always are. POSTs are safe only
   * when the provider deduplicates on a reference we control.
   */
  idempotent?: boolean;
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Small fetch wrapper: timeouts, JSON, bounded retries with jitter. No dependencies. */
export class HttpClient {
  private readonly provider: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: HttpClientOptions) {
    this.provider = options.provider;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    const globalFetch = (globalThis as { fetch?: FetchLike }).fetch;
    const impl = options.fetch ?? globalFetch;
    if (!impl) {
      throw new MomoError("INVALID_REQUEST", "No fetch implementation found. Use Node 18+ or pass `fetch` in the options.");
    }
    this.fetchImpl = impl;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.retries = Math.max(0, options.retry?.retries ?? 2);
    this.baseDelayMs = options.retry?.baseDelayMs ?? 300;
    this.maxDelayMs = options.retry?.maxDelayMs ?? 3_000;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const canRetry = req.method === "GET" || req.idempotent === true;
    const maxAttempts = canRetry ? this.retries + 1 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await this.once(req);
        if (RETRYABLE_STATUS.has(response.status) && attempt < maxAttempts) {
          await this.sleep(this.delay(attempt, response.headers.get("retry-after")));
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
        const retryable = error instanceof MomoError && error.retryable;
        if (!retryable || attempt >= maxAttempts) throw error;
        await this.sleep(this.delay(attempt, null));
      }
    }
    // Unreachable: the loop either returns or throws.
    throw lastError;
  }

  private async once(req: HttpRequest): Promise<HttpResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers: Record<string, string> = { Accept: "application/json", ...req.headers };
    let body: string | undefined;
    if (req.body !== undefined) {
      body = JSON.stringify(req.body);
      headers["Content-Type"] = "application/json";
    }
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${req.path}`, {
        method: req.method,
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = (error as { name?: string })?.name === "AbortError";
      throw new MomoError(
        aborted ? "TIMEOUT" : "NETWORK_ERROR",
        aborted
          ? `${this.provider} did not respond within ${this.timeoutMs} ms`
          : `Could not reach ${this.provider}: ${(error as Error)?.message ?? String(error)}`,
        { provider: this.provider, retryable: true, cause: error },
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: response.status, headers: response.headers, body: parsed, text };
  }

  private delay(attempt: number, retryAfter: string | null): number {
    const seconds = retryAfter === null ? NaN : Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, this.maxDelayMs);
    const exp = this.baseDelayMs * 2 ** (attempt - 1);
    const jitter = Math.random() * this.baseDelayMs;
    return Math.min(exp + jitter, this.maxDelayMs);
  }
}

export function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
}
