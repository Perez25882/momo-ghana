import { MomoError } from "./errors.js";

/**
 * Convert an amount in cedis to pesewas without floating point error.
 * Accepts "10", "10.5", "10.50", 10.5. Rejects negatives, zero, NaN and more than two decimals.
 */
export function toPesewas(amount: string | number): number {
  let text: string;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) throw new MomoError("INVALID_AMOUNT", `Amount ${amount} is not a finite number`);
    text = String(amount);
    if (/e/i.test(text)) throw new MomoError("INVALID_AMOUNT", `Amount ${amount} is out of range`);
  } else if (typeof amount === "string") {
    text = amount.trim();
  } else {
    throw new MomoError("INVALID_AMOUNT", "Amount must be a string or a number");
  }

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) {
    throw new MomoError("INVALID_AMOUNT", `Amount "${amount}" must be a positive number of cedis with at most two decimal places`);
  }
  const cedis = Number(match[1]);
  const pesewas = Number((match[2] ?? "").padEnd(2, "0"));
  const total = cedis * 100 + pesewas;
  if (!Number.isSafeInteger(total)) throw new MomoError("INVALID_AMOUNT", `Amount "${amount}" is too large`);
  if (total <= 0) throw new MomoError("INVALID_AMOUNT", "Amount must be greater than zero");
  return total;
}

/** Format pesewas as a two-decimal cedi string: 1050 -> "10.50". */
export function formatCedis(pesewas: number): string {
  if (!Number.isSafeInteger(pesewas) || pesewas < 0) {
    throw new MomoError("INVALID_AMOUNT", `Invalid pesewa amount ${pesewas}`);
  }
  const whole = Math.floor(pesewas / 100);
  const fraction = String(pesewas % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}

/** Normalise any accepted amount to a two-decimal cedi string. */
export function normalizeAmount(amount: string | number): string {
  return formatCedis(toPesewas(amount));
}
