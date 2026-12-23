import { createHmac, timingSafeEqual } from "node:crypto";
import { MomoError } from "../errors.js";

export type HeaderBag = Headers | Record<string, string | string[] | undefined>;

export interface VerifyPaystackOptions {
  /**
   * Webhook signing secret (starts with "whsec_") for the current `Paystack-Signature` header.
   * Test and live modes have different secrets.
   */
  signingSecret?: string;
  /** Your secret key (sk_...), for the older `X-Paystack-Signature` header. */
  secretKey?: string;
  /** Maximum age of a `Paystack-Signature` timestamp. Default 300 seconds. */
  toleranceSeconds?: number;
  /** Injected for tests. Unix time in seconds. */
  nowSeconds?: () => number;
}

export interface PaystackWebhookEvent<T = Record<string, unknown>> {
  event: string;
  data: T;
  [key: string]: unknown;
}

/**
 * Verify a Paystack webhook and return the parsed event.
 *
 * Pass the raw request body exactly as received (Buffer or string), never re-serialised JSON.
 * Supports both the current `Paystack-Signature: t=...,v1=<key id>:<hex>` header
 * (HMAC-SHA512 over `${t}.${body}` with your whsec_ secret, with replay protection)
 * and the older `X-Paystack-Signature` header (HMAC-SHA512 over the body with your secret key).
 *
 * @throws MomoError with code INVALID_SIGNATURE when the signature is missing, stale or wrong.
 */
export function verifyPaystackWebhook<T = Record<string, unknown>>(
  rawBody: string | Uint8Array,
  headers: HeaderBag,
  options: VerifyPaystackOptions,
): PaystackWebhookEvent<T> {
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : Buffer.from(rawBody);
  const current = header(headers, "paystack-signature");
  const legacy = header(headers, "x-paystack-signature");

  let verified = false;
  if (current && options.signingSecret) {
    verified = verifyCurrent(body, current, options.signingSecret, options.toleranceSeconds ?? 300, options.nowSeconds);
  } else if (legacy && options.secretKey) {
    verified = safeEqualHex(hmacHex(options.secretKey, body), legacy.trim().toLowerCase());
  } else if (!options.signingSecret && !options.secretKey) {
    throw new MomoError("INVALID_REQUEST", "Pass signingSecret (whsec_...) or secretKey (sk_...) to verify Paystack webhooks");
  }
  if (!verified) {
    throw new MomoError("INVALID_SIGNATURE", "Paystack webhook signature is missing or invalid", { provider: "paystack" });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch (cause) {
    throw new MomoError("INVALID_REQUEST", "Paystack webhook body is not valid JSON", { provider: "paystack", cause });
  }
  return parsed as PaystackWebhookEvent<T>;
}

function verifyCurrent(
  body: Buffer,
  headerValue: string,
  secret: string,
  toleranceSeconds: number,
  nowSeconds: (() => number) | undefined,
): boolean {
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of headerValue.split(",")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === "t") timestamp = value;
    else if (key === "v1") {
      // v1=<key id>:<signature>; the signature is the part after the last colon.
      const colon = value.lastIndexOf(":");
      signatures.push((colon >= 0 ? value.slice(colon + 1) : value).toLowerCase());
    }
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false;

  const now = nowSeconds ? nowSeconds() : Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > toleranceSeconds) return false;

  const expected = hmacHex(secret, Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), body]));
  // Any matching v1 is valid, which allows secret rotation.
  return signatures.some((signature) => safeEqualHex(expected, signature));
}

function hmacHex(secret: string, payload: Buffer): string {
  return createHmac("sha512", secret).update(payload).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function header(headers: HeaderBag, name: string): string | undefined {
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? undefined;
  }
  for (const [key, value] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}
