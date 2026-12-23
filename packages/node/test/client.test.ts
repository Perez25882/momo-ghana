import { test } from "node:test";
import assert from "node:assert/strict";
import { MomoClient, MomoError, type PaymentProvider, type PaymentResult, type CollectRequest, type Network } from "../src/index.js";

function fakeProvider(name: string, networks: Network[], statuses: string[] = []): PaymentProvider & { seen: CollectRequest[] } {
  const seen: CollectRequest[] = [];
  let i = 0;
  const result = (reference: string, status: PaymentResult["status"]): PaymentResult => ({
    reference, provider: name, network: networks[0]!, status, amount: "1.00", currency: "GHS", phone: "", raw: {},
  });
  return {
    name,
    networks,
    seen,
    async collect(request) {
      seen.push(request);
      return result(request.reference ?? "gen", "pending");
    },
    async getStatus(reference) {
      return result(reference, (statuses[i++] ?? "pending") as PaymentResult["status"]);
    },
  };
}

test("routes each payment to the provider for the number's network", async () => {
  const mtn = fakeProvider("mtn", ["mtn"]);
  const paystack = fakeProvider("paystack", ["mtn", "telecel", "at"]);
  const client = new MomoClient({ providers: { mtn, telecel: paystack, at: paystack } });
  assert.equal((await client.collect({ amount: 1, phone: "0241234567" })).provider, "mtn");
  assert.equal((await client.collect({ amount: 1, phone: "0501234567" })).provider, "paystack");
  assert.equal(paystack.seen[0]!.network, "telecel");
  assert.equal((await client.collect({ amount: 1, phone: "0571234567" })).provider, "paystack");
  assert.equal((await client.collect({ amount: 1, phone: "0241234567", network: "at" })).provider, "paystack", "explicit network wins (ported numbers)");
});

test("clear errors for unconfigured networks and unsupported operations", async () => {
  const client = new MomoClient({ providers: { mtn: fakeProvider("mtn", ["mtn"]) } });
  await assert.rejects(client.collect({ amount: 1, phone: "0201234567" }), (e: unknown) => e instanceof MomoError && e.code === "UNSUPPORTED_NETWORK");
  await assert.rejects(client.collect({ amount: 1, phone: "0231234567" }), (e: unknown) => e instanceof MomoError && e.code === "UNSUPPORTED_NETWORK");
  await assert.rejects(client.disburse({ amount: 1, phone: "0241234567" }), (e: unknown) => e instanceof MomoError && e.code === "NOT_SUPPORTED");
  await assert.rejects(client.submitOtp("r", "1234", { network: "mtn" }), (e: unknown) => e instanceof MomoError && e.code === "NOT_SUPPORTED");
  assert.throws(() => new MomoClient({ providers: {} }), MomoError);
  assert.throws(() => new MomoClient({ providers: { telecel: fakeProvider("mtn", ["mtn"]) } }), MomoError);
});

test("waitForCompletion polls until the payment finishes", async () => {
  const slept: number[] = [];
  const mtn = fakeProvider("mtn", ["mtn"], ["pending", "pending", "successful"]);
  const client = new MomoClient({ providers: { mtn }, sleep: async (ms) => void slept.push(ms) });
  const result = await client.waitForCompletion("r", { network: "mtn", intervalMs: 1000 });
  assert.equal(result.status, "successful");
  assert.deepEqual(slept, [1000, 1000]);
});

test("waitForCompletion gives up at the timeout with the last result", async () => {
  const mtn = fakeProvider("mtn", ["mtn"]);
  const client = new MomoClient({ providers: { mtn }, sleep: async () => {} });
  const result = await client.waitForCompletion("r", { network: "mtn", intervalMs: 1000, timeoutMs: 3000 });
  assert.equal(result.status, "pending");
});
