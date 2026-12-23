import { test } from "node:test";
import assert from "node:assert/strict";
import { PaystackProvider, MomoError } from "../src/index.js";
import { mockFetch, noSleep, type Handler } from "./helpers.js";

function provider(routes: Array<[string, Handler]>, extra: Record<string, unknown> = {}) {
  const mock = mockFetch(routes);
  const paystack = new PaystackProvider({ secretKey: "sk_test_xxx", fetch: mock.fetch, sleep: noSleep, ...extra });
  return { paystack, calls: mock.calls };
}

test("charges each network with Paystack's provider code and pesewa amount", async () => {
  const { paystack, calls } = provider([
    ["POST /charge", (c) => ({ status: 200, body: { status: true, message: "Charge attempted", data: { reference: (c.body as { reference: string }).reference, status: "pay_offline", display_text: "Please complete authorization process on your mobile phone", amount: 1050, currency: "GHS" } } })],
  ]);
  const expected: Array<[string, string, string]> = [["0241234567", "mtn", "mtn"], ["0501234567", "vod", "telecel"], ["0271234567", "atl", "at"]];
  for (const [phone, code, network] of expected) {
    const result = await paystack.collect({ amount: "10.50", phone, email: "buyer@example.com", reference: `ref-${code}` });
    assert.equal(result.status, "pending");
    assert.equal(result.network, network);
    assert.equal(result.amount, "10.50");
    assert.equal(result.nextAction?.message, "Please complete authorization process on your mobile phone");
    const body = calls.at(-1)!.body as Record<string, unknown>;
    assert.equal(body["amount"], "1050");
    assert.equal(body["currency"], "GHS");
    assert.deepEqual(body["mobile_money"], { phone, provider: code });
    assert.equal(calls.at(-1)!.headers["authorization"], "Bearer sk_test_xxx");
  }
});

test("send_otp becomes requires_action and submitOtp finishes it", async () => {
  const { paystack, calls } = provider([
    ["POST /charge", () => ({ status: 200, body: { status: true, data: { reference: "r1", status: "send_otp", display_text: "Enter the OTP sent to your phone", amount: 500 } } })],
    ["POST /charge/submit_otp", () => ({ status: 200, body: { status: true, data: { reference: "r1", status: "pay_offline", amount: 500 } } })],
  ]);
  const first = await paystack.collect({ amount: 5, phone: "0201234567", email: "a@b.co", reference: "r1" });
  assert.equal(first.status, "requires_action");
  assert.equal(first.nextAction?.type, "submit_otp");
  const second = await paystack.submitOtp("r1", "123456");
  assert.equal(second.status, "pending");
  assert.deepEqual(calls.at(-1)!.body, { otp: "123456", reference: "r1" });
});

test("getStatus verifies and reads network and phone back from metadata", async () => {
  const { paystack, calls } = provider([
    ["GET /transaction/verify/order%201", () => ({ status: 200, body: { status: true, data: { id: 42, reference: "order 1", status: "success", amount: 2000, currency: "GHS", metadata: { momo_ghana: { phone: "233271234567", network: "at" } } } } })],
  ]);
  const result = await paystack.getStatus("order 1");
  assert.equal(result.status, "successful");
  assert.equal(result.network, "at");
  assert.equal(result.phone, "233271234567");
  assert.equal(result.amount, "20.00");
  assert.equal(result.providerTransactionId, "42");
  assert.match(calls[0]!.url, /verify\/order%201$/);
});

test("failed and abandoned map to failed with Paystack's reason", async () => {
  const { paystack } = provider([
    ["GET /transaction/verify/x", () => ({ status: 200, body: { status: true, data: { reference: "x", status: "abandoned", gateway_response: "Customer did not approve", amount: 100 } } })],
  ]);
  const result = await paystack.getStatus("x");
  assert.equal(result.status, "failed");
  assert.equal(result.failureReason, "Customer did not approve");
});

test("requires an email, or emailForPhone", async () => {
  const { paystack } = provider([]);
  await assert.rejects(paystack.collect({ amount: 1, phone: "0241234567" }), (e: unknown) => e instanceof MomoError && e.code === "INVALID_REQUEST");
  const { paystack: withFallback, calls } = provider(
    [["POST /charge", () => ({ status: 200, body: { status: true, data: { reference: "r", status: "pay_offline", amount: 100 } } })]],
    { emailForPhone: (msisdn: string) => `${msisdn}@customers.example.com` },
  );
  await withFallback.collect({ amount: 1, phone: "0241234567", reference: "r" });
  assert.equal((calls[0]!.body as { email: string }).email, "233241234567@customers.example.com");
});

test("rejects references Paystack would refuse, before calling it", async () => {
  const { paystack, calls } = provider([]);
  await assert.rejects(paystack.collect({ amount: 1, phone: "0241234567", email: "a@b.co", reference: "order#1" }), (e: unknown) => e instanceof MomoError && e.code === "INVALID_REQUEST");
  assert.equal(calls.length, 0);
});

test("duplicate reference returns the existing charge when it matches", async () => {
  const { paystack } = provider([
    ["POST /charge", () => ({ status: 400, body: { status: false, message: "Duplicate Transaction Reference" } })],
    ["GET /transaction/verify/dup-1", () => ({ status: 200, body: { status: true, data: { reference: "dup-1", status: "ongoing", amount: 300, metadata: { momo_ghana: { phone: "233241234567", network: "mtn" } } } } })],
  ]);
  const result = await paystack.collect({ amount: 3, phone: "0241234567", email: "a@b.co", reference: "dup-1" });
  assert.equal(result.status, "pending");
  await assert.rejects(
    paystack.collect({ amount: 4, phone: "0241234567", email: "a@b.co", reference: "dup-1" }),
    (e: unknown) => e instanceof MomoError && e.code === "DUPLICATE_REFERENCE",
  );
});

test("invalid key and bad config", async () => {
  assert.throws(() => new PaystackProvider({ secretKey: "pk_test_123" }), MomoError);
  const { paystack } = provider([["POST /charge", () => ({ status: 401, body: { status: false, message: "Invalid key" } })]]);
  await assert.rejects(paystack.collect({ amount: 1, phone: "0241234567", email: "a@b.co" }), (e: unknown) => e instanceof MomoError && e.code === "AUTHENTICATION_FAILED");
});

test("can be limited to some networks", async () => {
  const { paystack } = provider([], { networks: ["telecel", "at"] });
  await assert.rejects(paystack.collect({ amount: 1, phone: "0241234567", email: "a@b.co" }), (e: unknown) => e instanceof MomoError && e.code === "UNSUPPORTED_NETWORK");
});

test("does not expose the secret key when logged", () => {
  const { paystack } = provider([]);
  assert.ok(!JSON.stringify(paystack).includes("sk_test_xxx"));
});
