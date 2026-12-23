import { MomoError } from "../errors.js";
import type { PaymentResult } from "../types.js";

export interface MtnCallback {
  /** Your reference, sent back by MTN as `externalId`. */
  reference: string;
  /** Status as MTN sent it. Not trustworthy on its own: see `confirmMtnCallback`. */
  claimedStatus: string;
  financialTransactionId?: string;
  raw: unknown;
}

/**
 * Parse the body MTN posts to your X-Callback-Url.
 *
 * MTN's callbacks are not signed. Anyone who learns your callback URL can post a fake
 * "SUCCESSFUL" body, so treat this only as a hint that something changed and confirm it
 * with `confirmMtnCallback` (or `provider.getStatus`) before giving value.
 */
export function parseMtnCallback(body: unknown): MtnCallback {
  let value = body;
  if (typeof value === "string" || value instanceof Uint8Array) {
    try {
      value = JSON.parse(typeof value === "string" ? value : Buffer.from(value).toString("utf8"));
    } catch (cause) {
      throw new MomoError("INVALID_REQUEST", "MTN callback body is not valid JSON", { provider: "mtn", cause });
    }
  }
  const record = (value ?? {}) as { externalId?: unknown; status?: unknown; financialTransactionId?: unknown };
  if (typeof record.externalId !== "string" || record.externalId.length === 0) {
    throw new MomoError("INVALID_REQUEST", "MTN callback has no externalId", { provider: "mtn", raw: value });
  }
  return {
    reference: record.externalId,
    claimedStatus: typeof record.status === "string" ? record.status : "",
    financialTransactionId: typeof record.financialTransactionId === "string" ? record.financialTransactionId : undefined,
    raw: value,
  };
}

/**
 * Turn an unsigned MTN callback into a trustworthy result by asking MTN directly.
 * Pass a function that loads the status (for example `(ref) => mtn.getStatus(ref)`).
 * `isKnownReference` lets you reject callbacks for references you never created.
 */
export async function confirmMtnCallback(
  body: unknown,
  getStatus: (reference: string) => Promise<PaymentResult>,
  isKnownReference?: (reference: string) => boolean | Promise<boolean>,
): Promise<PaymentResult> {
  const callback = parseMtnCallback(body);
  if (isKnownReference && !(await isKnownReference(callback.reference))) {
    throw new MomoError("NOT_FOUND", `Callback for unknown reference "${callback.reference}"`, { provider: "mtn" });
  }
  return getStatus(callback.reference);
}
