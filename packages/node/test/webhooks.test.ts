import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyPaystackWebhook, parseMtnCallback, confirmMtnCallback, MomoError, type PaymentResult } from "../src/index.js";

const body = JSON.stringify({ event: "charge.success", data: { reference: "r1", status: "success", amount: 1000 } });

test("verifies the current Paystack-Signature header", () => {
  const secret = "whsec_test";
  const t = 1_766_000_000;
  const sig = createHmac("sha512", secret).update(`${t}.${body}`).digest("hex");
  const event = verifyPaystackWebhook(body, { "Paystack-Signature": `t=${t},v1=key_old:${"0".repeat(128)},v1=key_new:${sig}` }, { signingSecret: secret, nowSeconds: () => t + 10 });
  assert.equal(event.event, "charge.success");
});

test("rejects a stale or tampered Paystack-Signature", () => {
  const secret = "whsec_test";
  const t = 1_766_000_000;
  const sig = createHmac("sha512", secret).update(`${t}.${body}`).digest("hex");
  const isInvalid = (e: unknown) => e instanceof MomoError && e.code === "INVALID_SIGNATURE";
  assert.throws(() => verifyPaystackWebhook(body, { "paystack-signature": `t=${t},v1=k:${sig}` }, { signingSecret: secret, nowSeconds: () => t + 301 }), isInvalid);
  assert.throws(() => verifyPaystackWebhook(body.replace("1000", "9000"), { "paystack-signature": `t=${t},v1=k:${sig}` }, { signingSecret: secret, nowSeconds: () => t }), isInvalid);
  assert.throws(() => verifyPaystackWebhook(body, { "paystack-signature": `t=${t}` }, { signingSecret: secret, nowSeconds: () => t }), isInvalid);
});

test("verifies the legacy X-Paystack-Signature header, with Headers objects too", () => {
  const key = "sk_test_abc";
  const sig = createHmac("sha512", key).update(body).digest("hex");
  const headers = new Headers({ "x-paystack-signature": sig });
  assert.equal(verifyPaystackWebhook(Buffer.from(body), headers, { secretKey: key }).event, "charge.success");
  assert.throws(() => verifyPaystackWebhook(body, { "x-paystack-signature": sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0") }, { secretKey: key }), MomoError);
  assert.throws(() => verifyPaystackWebhook(body, {}, { secretKey: key }), MomoError);
});

test("MTN callbacks are parsed but always confirmed with MTN", async () => {
  const forged = { externalId: "ORDER-5", status: "SUCCESSFUL", amount: "100" };
  assert.equal(parseMtnCallback(JSON.stringify(forged)).claimedStatus, "SUCCESSFUL");
  const truth: PaymentResult = { reference: "ORDER-5", provider: "mtn", network: "mtn", status: "pending", amount: "100.00", currency: "GHS", phone: "233241234567", raw: {} };
  const confirmed = await confirmMtnCallback(forged, async (ref) => ({ ...truth, reference: ref }));
  assert.equal(confirmed.status, "pending", "the forged SUCCESSFUL is ignored");
  await assert.rejects(confirmMtnCallback(forged, async () => truth, () => false), (e: unknown) => e instanceof MomoError && e.code === "NOT_FOUND");
  assert.throws(() => parseMtnCallback({ status: "SUCCESSFUL" }), MomoError);
});
