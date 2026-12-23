import { MomoError } from "./errors.js";
import type { Network } from "./types.js";

/**
 * Mobile prefixes (trunk "0" + two digits) assigned to each network, per the
 * National Communications Authority numbering plan. Ghana has mobile number
 * portability, so a prefix tells you the *original* network only. Let users
 * override it.
 */
export const NETWORK_PREFIXES: Readonly<Record<Network, readonly string[]>> = {
  mtn: ["024", "025", "053", "054", "055", "059"],
  telecel: ["020", "050"],
  at: ["026", "027", "056", "057"],
};

/** Prefixes that are valid Ghanaian mobile numbers but have no mobile money wallet we support. */
export const OTHER_MOBILE_PREFIXES: readonly string[] = ["023", "028"];

const PREFIX_TO_NETWORK: ReadonlyMap<string, Network> = new Map(
  (Object.entries(NETWORK_PREFIXES) as [Network, readonly string[]][]).flatMap(([network, prefixes]) =>
    prefixes.map((prefix) => [prefix, network] as const),
  ),
);

export interface ParsedPhone {
  /** International format without "+": 233241234567. This is what MTN expects. */
  msisdn: string;
  /** E.164 with "+": +233241234567. */
  e164: string;
  /** Local format with trunk zero: 0241234567. This is what Paystack shows in its docs. */
  local: string;
  /** Network inferred from the prefix, or null when the prefix is not a known mobile money network. */
  network: Network | null;
}

/**
 * Parse a Ghanaian mobile number written in any common way.
 *
 * Accepts: 0241234567, 024 123 4567, 024-123-4567, +233241234567,
 * 233241234567, 00233241234567, +233 (0) 24 123 4567, 241234567.
 *
 * @throws MomoError with code INVALID_PHONE when the input is not a Ghanaian mobile number.
 */
export function parsePhone(input: string): ParsedPhone {
  if (typeof input !== "string") {
    throw new MomoError("INVALID_PHONE", "Phone number must be a string");
  }
  const trimmed = input.trim();
  if (!/^[+\d\s().-]+$/.test(trimmed)) {
    throw new MomoError("INVALID_PHONE", `"${input}" contains characters that are not allowed in a phone number`);
  }
  let digits = trimmed.replace(/[^\d]/g, "");

  if (digits.startsWith("00233")) digits = digits.slice(5);
  else if (digits.startsWith("233")) digits = digits.slice(3);
  if (digits.length === 10 && digits.startsWith("0")) digits = digits.slice(1);

  // "+233 (0) 24..." leaves a stray zero after the country code.
  if (digits.length === 10 && digits.startsWith("0")) digits = digits.slice(1);

  if (!/^\d{9}$/.test(digits)) {
    throw new MomoError("INVALID_PHONE", `"${input}" is not a Ghanaian mobile number (expected 9 digits after 0 or +233)`);
  }
  if (!/^[25]/.test(digits)) {
    throw new MomoError("INVALID_PHONE", `"${input}" is not a Ghanaian mobile number (mobile numbers start with 02 or 05)`);
  }

  const local = `0${digits}`;
  const prefix = local.slice(0, 3);
  const network = PREFIX_TO_NETWORK.get(prefix) ?? null;
  if (network === null && !OTHER_MOBILE_PREFIXES.includes(prefix)) {
    throw new MomoError("INVALID_PHONE", `"${input}" uses prefix ${prefix}, which is not assigned to a Ghanaian mobile network`);
  }

  return { msisdn: `233${digits}`, e164: `+233${digits}`, local, network };
}

/** Returns true when `input` is a valid Ghanaian mobile number. Never throws. */
export function isValidPhone(input: string): boolean {
  try {
    parsePhone(input);
    return true;
  } catch {
    return false;
  }
}

/** Network that a number was originally issued on, or null. Never throws. */
export function detectNetwork(input: string): Network | null {
  try {
    return parsePhone(input).network;
  } catch {
    return null;
  }
}

/** Accepts common spellings ("vodafone", "airteltigo", "tigo", "MTN") and returns the canonical network. */
export function normalizeNetwork(input: string): Network {
  const key = input.trim().toLowerCase().replace(/[\s_-]+/g, "");
  const aliases: Record<string, Network> = {
    mtn: "mtn",
    mtnmomo: "mtn",
    mtnmobilemoney: "mtn",
    telecel: "telecel",
    telecelcash: "telecel",
    vodafone: "telecel",
    vodafonecash: "telecel",
    vod: "telecel",
    at: "at",
    atmoney: "at",
    airteltigo: "at",
    airteltigomoney: "at",
    tigo: "at",
    airtel: "at",
    atl: "at",
  };
  const network = aliases[key];
  if (!network) {
    throw new MomoError("UNSUPPORTED_NETWORK", `Unknown network "${input}". Use one of: mtn, telecel, at`);
  }
  return network;
}
