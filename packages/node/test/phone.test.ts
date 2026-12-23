import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePhone, detectNetwork, isValidPhone, normalizeNetwork, MomoError } from "../src/index.js";

test("parses every common Ghanaian format to the same number", () => {
  const inputs = ["0241234567", "024 123 4567", "024-123-4567", "+233241234567", "233241234567", "00233241234567", "+233 (0) 24 123 4567", "241234567", " +233 24 123 4567 "];
  for (const input of inputs) {
    const parsed = parsePhone(input);
    assert.equal(parsed.msisdn, "233241234567", input);
    assert.equal(parsed.e164, "+233241234567");
    assert.equal(parsed.local, "0241234567");
    assert.equal(parsed.network, "mtn");
  }
});

test("detects each network from its prefix", () => {
  const cases: Array<[string, string | null]> = [
    ["0244000000", "mtn"], ["0254000000", "mtn"], ["0534000000", "mtn"], ["0544000000", "mtn"], ["0554000000", "mtn"], ["0594000000", "mtn"],
    ["0204000000", "telecel"], ["0504000000", "telecel"],
    ["0264000000", "at"], ["0274000000", "at"], ["0564000000", "at"], ["0574000000", "at"],
    ["0234000000", null],
  ];
  for (const [phone, network] of cases) assert.equal(detectNetwork(phone), network, phone);
});

test("rejects numbers that are not Ghanaian mobiles", () => {
  for (const bad of ["", "abc", "0302123456", "024123456", "02412345678", "+234241234567", "0214000000", "0294000000", "024 1234 567 x"]) {
    assert.equal(isValidPhone(bad), false, bad);
    assert.throws(() => parsePhone(bad), (e: unknown) => e instanceof MomoError && e.code === "INVALID_PHONE");
  }
});

test("normalises network names and old brand names", () => {
  assert.equal(normalizeNetwork("Vodafone Cash"), "telecel");
  assert.equal(normalizeNetwork("AirtelTigo"), "at");
  assert.equal(normalizeNetwork("MTN MoMo"), "mtn");
  assert.equal(normalizeNetwork("vod"), "telecel");
  assert.throws(() => normalizeNetwork("glo"), (e: unknown) => e instanceof MomoError && e.code === "UNSUPPORTED_NETWORK");
});
