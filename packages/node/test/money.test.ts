import { test } from "node:test";
import assert from "node:assert/strict";
import { toPesewas, formatCedis, normalizeAmount, MomoError } from "../src/index.js";

test("converts cedis to pesewas without float error", () => {
  assert.equal(toPesewas("10"), 1000);
  assert.equal(toPesewas("10.5"), 1050);
  assert.equal(toPesewas("10.50"), 1050);
  assert.equal(toPesewas(0.1), 10);
  assert.equal(toPesewas(19.99), 1999);
  assert.equal(toPesewas("0.01"), 1);
  assert.equal(toPesewas(3.3), 330);
});

test("formats pesewas", () => {
  assert.equal(formatCedis(1050), "10.50");
  assert.equal(formatCedis(5), "0.05");
  assert.equal(normalizeAmount(7), "7.00");
});

test("rejects bad amounts", () => {
  for (const bad of ["0", 0, -1, "-1", "1.234", "abc", "", NaN, Infinity, "1e3", 1e21]) {
    assert.throws(() => toPesewas(bad as never), (e: unknown) => e instanceof MomoError && e.code === "INVALID_AMOUNT", String(bad));
  }
});
