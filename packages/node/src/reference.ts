import { createHash, randomUUID } from "node:crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Fixed namespace so the same order id always maps to the same UUID. Do not change between releases. */
export const REFERENCE_NAMESPACE = "6f6d6f6d-6f67-4861-8e61-7265666e7300";

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function newReference(): string {
  return randomUUID();
}

/** RFC 4122 version 5 (SHA-1, name-based) UUID. */
export function uuidV5(name: string, namespace: string = REFERENCE_NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  if (ns.length !== 16) throw new Error("Namespace must be a UUID");
  const hash = createHash("sha1").update(ns).update(Buffer.from(name, "utf8")).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * MTN requires each request id to be a UUID. Merchants usually have order ids instead.
 * A UUID is used as-is; anything else is mapped to a stable UUID v5, so retrying with the
 * same order id hits MTN's duplicate check instead of charging twice.
 */
export function toProviderUuid(reference: string): string {
  return isUuid(reference) ? reference.toLowerCase() : uuidV5(reference);
}
