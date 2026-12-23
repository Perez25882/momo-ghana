import { test } from "node:test";
import assert from "node:assert/strict";
import { MtnMomoProvider, provisionMtnSandboxUser, toProviderUuid, MomoError } from "../src/index.js";
import { mockFetch, noSleep, type Handler } from "./helpers.js";

const creds = { subscriptionKey: "sub-key", apiUser: "11111111-1111-4111-8111-111111111111", apiKey: "api-key" };
const tokenOk: Handler = () => ({ status: 200, body: { access_token: "tok-1", token_type: "access_token", expires_in: 3600 } });

function provider(routes: Array<[string, Handler]>, extra: Record<string, unknown> = {}) {
  const mock = mockFetch(routes);
  const mtn = new MtnMomoProvider({ collection: creds, disbursement: creds, fetch: mock.fetch, sleep: noSleep, ...extra });
  return { mtn, calls: mock.calls };
}

test("collect sends a correct Request to Pay and returns pending", async () => {
  const { mtn, calls } = provider([
    ["POST /collection/token/", tokenOk],
    ["POST /collection/v1_0/requesttopay", () => ({ status: 202 })],
  ]);
  const result = await mtn.collect({ amount: "12.5", phone: "024 123 4567", reference: "ORDER-1", description: "Order 1", callbackUrl: "https://hooks.example.com/mtn" });

  assert.equal(result.status, "pending");
  assert.equal(result.reference, "ORDER-1");
  assert.equal(result.amount, "12.50");
  assert.equal(result.currency, "EUR", "sandbox defaults to EUR");
  assert.equal(result.phone, "233241234567");
  assert.equal(result.nextAction?.type, "approve_on_phone");

  const [token, rtp] = calls;
  assert.equal(token!.headers["authorization"], `Basic ${Buffer.from(`${creds.apiUser}:${creds.apiKey}`).toString("base64")}`);
  assert.equal(token!.headers["ocp-apim-subscription-key"], "sub-key");
  assert.equal(rtp!.url, "https://sandbox.momodeveloper.mtn.com/collection/v1_0/requesttopay");
  assert.equal(rtp!.headers["authorization"], "Bearer tok-1");
  assert.equal(rtp!.headers["x-target-environment"], "sandbox");
  assert.equal(rtp!.headers["x-reference-id"], toProviderUuid("ORDER-1"));
  assert.equal(rtp!.headers["x-callback-url"], "https://hooks.example.com/mtn");
  assert.deepEqual(rtp!.body, {
    amount: "12.50",
    currency: "EUR",
    externalId: "ORDER-1",
    payer: { partyIdType: "MSISDN", partyId: "233241234567" },
    payerMessage: "Order 1",
    payeeNote: "Order 1",
  });
});

test("production uses the live host, mtnghana and GHS", async () => {
  const { mtn, calls } = provider(
    [["POST /collection/token/", tokenOk], ["POST /collection/v1_0/requesttopay", () => ({ status: 202 })]],
    { environment: "production" },
  );
  const result = await mtn.collect({ amount: 1, phone: "0551234567" });
  assert.equal(result.currency, "GHS");
  assert.match(calls[1]!.url, /^https:\/\/proxy\.momoapi\.mtn\.com\//);
  assert.equal(calls[1]!.headers["x-target-environment"], "mtnghana");
});

test("reuses the token until it is close to expiry", async () => {
  let now = 1_000_000;
  let tokens = 0;
  const { mtn } = provider(
    [
      ["POST /collection/token/", () => ({ status: 200, body: { access_token: `tok-${++tokens}`, expires_in: 3600 } })],
      ["POST /collection/v1_0/requesttopay", () => ({ status: 202 })],
    ],
    { now: () => now },
  );
  await mtn.collect({ amount: 1, phone: "0241234567" });
  await mtn.collect({ amount: 1, phone: "0241234567" });
  assert.equal(tokens, 1);
  now += 3_550_000; // within the 60 s refresh margin
  await mtn.collect({ amount: 1, phone: "0241234567" });
  assert.equal(tokens, 2);
});

test("concurrent calls share one token request", async () => {
  let tokens = 0;
  const { mtn } = provider([
    ["POST /collection/token/", () => ({ status: 200, body: { access_token: `tok-${++tokens}`, expires_in: 3600 } })],
    ["POST /collection/v1_0/requesttopay", () => ({ status: 202 })],
  ]);
  await Promise.all([1, 2, 3, 4].map(() => mtn.collect({ amount: 1, phone: "0241234567" })));
  assert.equal(tokens, 1);
});

test("refreshes the token once when MTN answers 401", async () => {
  let tokens = 0;
  let attempts = 0;
  const { mtn } = provider([
    ["POST /collection/token/", () => ({ status: 200, body: { access_token: `tok-${++tokens}`, expires_in: 3600 } })],
    ["POST /collection/v1_0/requesttopay", (c) => (++attempts === 1 ? { status: 401, body: { message: "expired" } } : { status: 202, body: c.headers["authorization"] })],
  ]);
  const result = await mtn.collect({ amount: 1, phone: "0241234567" });
  assert.equal(result.status, "pending");
  assert.equal(tokens, 2);
});

test("bad credentials raise AUTHENTICATION_FAILED", async () => {
  const { mtn } = provider([["POST /collection/token/", () => ({ status: 401, body: { error: "login_failed" } })]]);
  await assert.rejects(mtn.collect({ amount: 1, phone: "0241234567" }), (e: unknown) => e instanceof MomoError && e.code === "AUTHENTICATION_FAILED");
});

test("refuses non-MTN numbers unless told the number was ported", async () => {
  const { mtn, calls } = provider([["POST /collection/token/", tokenOk], ["POST /collection/v1_0/requesttopay", () => ({ status: 202 })]]);
  await assert.rejects(mtn.collect({ amount: 1, phone: "0201234567" }), (e: unknown) => e instanceof MomoError && e.code === "UNSUPPORTED_NETWORK");
  assert.equal(calls.length, 0, "no request is sent");
  const ported = await mtn.collect({ amount: 1, phone: "0201234567", network: "mtn" });
  assert.equal(ported.phone, "233201234567");
});

test("getStatus maps SUCCESSFUL, PENDING and FAILED with reason", async () => {
  const statuses: Record<string, unknown> = {
    [toProviderUuid("A")]: { amount: "5", currency: "EUR", financialTransactionId: "987", externalId: "A", payer: { partyIdType: "MSISDN", partyId: "233241234567" }, status: "SUCCESSFUL" },
    [toProviderUuid("B")]: { amount: "5", currency: "EUR", externalId: "B", payer: { partyId: "233241234567" }, status: "PENDING" },
    [toProviderUuid("C")]: { amount: "5", currency: "EUR", externalId: "C", payer: { partyId: "233241234567" }, status: "FAILED", reason: "APPROVAL_REJECTED" },
    [toProviderUuid("D")]: { amount: "5", currency: "EUR", externalId: "D", payer: { partyId: "233241234567" }, status: "FAILED", reason: { code: "NOT_ENOUGH_FUNDS", message: "x" } },
  };
  const { mtn } = provider([
    ["POST /collection/token/", tokenOk],
    ["GET /collection/v1_0/requesttopay/[^/]+", (c) => ({ status: 200, body: statuses[c.url.split("/").pop()!] })],
  ]);
  const a = await mtn.getStatus("A");
  assert.equal(a.status, "successful");
  assert.equal(a.providerTransactionId, "987");
  assert.equal(a.amount, "5.00");
  assert.equal((await mtn.getStatus("B")).status, "pending");
  const c = await mtn.getStatus("C");
  assert.equal(c.status, "failed");
  assert.equal(c.failureReason, "APPROVAL_REJECTED");
  assert.equal((await mtn.getStatus("D")).failureReason, "NOT_ENOUGH_FUNDS");
});

test("a retried collect with the same reference returns the existing payment (409)", async () => {
  const xref = toProviderUuid("ORDER-9");
  const { mtn } = provider([
    ["POST /collection/token/", tokenOk],
    ["POST /collection/v1_0/requesttopay", () => ({ status: 409, body: { code: "RESOURCE_ALREADY_EXIST", message: "Duplicated reference id" } })],
    [`GET /collection/v1_0/requesttopay/${xref}`, () => ({ status: 200, body: { amount: "20", currency: "EUR", externalId: "ORDER-9", payer: { partyId: "233241234567" }, status: "PENDING" } })],
  ]);
  const result = await mtn.collect({ amount: "20.00", phone: "0241234567", reference: "ORDER-9" });
  assert.equal(result.status, "pending");
  await assert.rejects(
    mtn.collect({ amount: "21", phone: "0241234567", reference: "ORDER-9" }),
    (e: unknown) => e instanceof MomoError && e.code === "DUPLICATE_REFERENCE",
  );
});

test("retries a request to pay after a dropped connection, then 5xx, safely", async () => {
  let attempts = 0;
  const { mtn } = provider([
    ["POST /collection/token/", tokenOk],
    ["POST /collection/v1_0/requesttopay", () => {
      attempts++;
      if (attempts === 1) return new TypeError("fetch failed");
      if (attempts === 2) return { status: 503, body: { code: "SERVICE_UNAVAILABLE" } };
      return { status: 202 };
    }],
  ]);
  const result = await mtn.collect({ amount: 1, phone: "0241234567", reference: "R-1" });
  assert.equal(result.status, "pending");
  assert.equal(attempts, 3);
});

test("maps MTN error codes to typed errors", async () => {
  const { mtn } = provider([
    ["POST /collection/token/", tokenOk],
    ["POST /collection/v1_0/requesttopay", () => ({ status: 400, body: { code: "INVALID_CURRENCY", message: "Currency not supported." } })],
  ]);
  await assert.rejects(mtn.collect({ amount: 1, phone: "0241234567", currency: "USD" }), (e: unknown) => {
    assert.ok(e instanceof MomoError);
    assert.equal(e.code, "INVALID_REQUEST");
    assert.equal(e.providerCode, "INVALID_CURRENCY");
    assert.equal(e.httpStatus, 400);
    assert.equal(e.retryable, false);
    return true;
  });
});

test("disburse calls Transfer with the disbursement product", async () => {
  const { mtn, calls } = provider([
    ["POST /disbursement/token/", tokenOk],
    ["POST /disbursement/v1_0/transfer", () => ({ status: 202 })],
    ["GET /disbursement/v1_0/transfer/[^/]+", () => ({ status: 200, body: { amount: "3", currency: "EUR", externalId: "P1", payee: { partyId: "233541234567" }, status: "SUCCESSFUL" } })],
  ]);
  const sent = await mtn.disburse({ amount: 3, phone: "0541234567", reference: "P1" });
  assert.equal(sent.status, "pending");
  assert.deepEqual((calls[1]!.body as { payee: unknown }).payee, { partyIdType: "MSISDN", partyId: "233541234567" });
  const status = await mtn.getDisbursementStatus("P1");
  assert.equal(status.status, "successful");
  assert.equal(status.phone, "233541234567");
});

test("balance and account holder checks", async () => {
  const { mtn, calls } = provider([
    ["POST /collection/token/", tokenOk],
    ["GET /collection/v1_0/account/balance", () => ({ status: 200, body: { availableBalance: "1000", currency: "EUR" } })],
    ["GET /collection/v1_0/accountholder/msisdn/233241234567/active", () => ({ status: 200, body: { result: true } })],
  ]);
  assert.deepEqual((await mtn.getBalance()).availableBalance, "1000");
  assert.equal(await mtn.isAccountActive("+233 24 123 4567"), true);
  assert.equal(calls.at(-1)!.method, "GET");
});

test("does not expose credentials when logged", () => {
  const { mtn } = provider([]);
  assert.ok(!JSON.stringify(mtn).includes("api-key"));
});

test("provisions a sandbox API user and key", async () => {
  const mock = mockFetch([
    ["POST /v1_0/apiuser", (c) => {
      assert.equal(c.headers["ocp-apim-subscription-key"], "sandbox-sub");
      assert.deepEqual(c.body, { providerCallbackHost: "hooks.example.com" });
      return { status: 201 };
    }],
    ["POST /v1_0/apiuser/[^/]+/apikey", () => ({ status: 201, body: { apiKey: "generated-key" } })],
  ]);
  const user = await provisionMtnSandboxUser({ subscriptionKey: "sandbox-sub", callbackHost: "hooks.example.com", fetch: mock.fetch });
  assert.equal(user.apiKey, "generated-key");
  assert.equal(mock.calls[0]!.headers["x-reference-id"], user.apiUser);
});
