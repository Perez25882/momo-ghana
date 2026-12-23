# momo-ghana

**One typed interface for mobile money payments in Ghana: MTN MoMo, Telecel Cash and AT Money.**
Node.js (TypeScript) and Python. No runtime dependencies. MIT licensed.

[![CI](https://github.com/Perez25882/momo-ghana/actions/workflows/ci.yml/badge.svg)](https://github.com/Perez25882/momo-ghana/actions/workflows/ci.yml)

```ts
import { MomoClient, MtnMomoProvider, PaystackProvider } from "momo-ghana";

const mtn = new MtnMomoProvider({ environment: "production", collection: { subscriptionKey, apiUser, apiKey } });
const paystack = new PaystackProvider({ secretKey: process.env.PAYSTACK_SECRET_KEY! });

// MTN wallets go direct to MTN; Telecel Cash and AT Money go through Paystack.
const momo = new MomoClient({ providers: { mtn, telecel: paystack, at: paystack } });

const payment = await momo.collect({ amount: "25.00", phone: "024 123 4567", reference: "ORDER-1001", email: "ama@example.com" });
// payment.status === "pending": the customer has a prompt on their phone
```

```python
from momo_ghana import MomoClient, MtnCredentials, MtnMomoProvider, PaystackProvider

momo = MomoClient({"mtn": mtn, "telecel": paystack, "at": paystack})
payment = momo.collect(amount="25.00", phone="024 123 4567", reference="ORDER-1001", email="ama@example.com")
```

## Why this exists

Mobile money is how most people in Ghana pay, yet every developer who wants to accept it starts from zero:

- **Three networks, three integration paths.** MTN publishes an open API. We could not find a public self-serve developer API for Telecel Cash or AT Money, so most businesses reach them through a payment gateway. Your code ends up with a different shape for each network.
- **Phone numbers arrive in a dozen formats.** `0241234567`, `+233 24 123 4567`, `233241234567`, `024-123-4567`. MTN wants `233241234567`; Paystack's docs show `0241234567`. You also need the prefix table to know which network a number belongs to.
- **MTN's API has sharp edges.** A separate token per product, a fresh UUID per request, a sandbox that only accepts EUR, a `409` when you retry, and callbacks that are **not signed**, so trusting a callback body lets anyone fake a successful payment.
- **Money handled as floats.** `0.1 + 0.2` is not `0.3`. Gateways want pesewas; MTN wants a decimal string.
- **The existing libraries cover one network each and are not maintained.** On npm, `mtn-momo` was last published in 2022; on PyPI, `mtnmomo` in 2019. Neither covers Telecel or AT, and neither helps with webhooks.

`momo-ghana` solves these once, in the open, with tests:

| | |
|---|---|
| **One interface** | `collect`, `getStatus`, `disburse`, `submitOtp` look the same whichever network or provider is behind them. |
| **Automatic routing** | The client reads the number's prefix and sends it to the provider you configured for that network. Ported numbers can be overridden. |
| **Phone parsing** | Every common Ghanaian format, validated, normalised and mapped to its network. |
| **Exact money** | Amounts are converted to integer pesewas. Anything with more than two decimals is rejected, not rounded. |
| **Safe retries** | Your order id becomes a stable request id (UUID v5 for MTN), so retrying after a dropped connection returns the existing payment instead of charging twice. |
| **Typed errors** | Every failure is a `MomoError` with a stable `code` (`INSUFFICIENT_FUNDS`, `PAYER_NOT_FOUND`, `DUPLICATE_REFERENCE`, ...), the provider's own code, the HTTP status and a `retryable` flag. |
| **Webhook safety** | Paystack signatures verified (current `Paystack-Signature` scheme with replay protection, and the older `X-Paystack-Signature`). MTN callbacks are confirmed by asking MTN, never trusted as sent. |
| **Token handling** | MTN tokens are cached per product, refreshed before expiry, shared across concurrent requests and refreshed once on a `401`. |
| **Sandbox helpers** | Create MTN sandbox API users from code; sandbox currency set for you. |
| **No dependencies** | Node uses the built-in `fetch`; Python uses the standard library. Both let you inject your own HTTP transport. |

## Network support

| Network | Direct to the network | Through Paystack |
|---|---|---|
| **MTN MoMo** | Collections, disbursements, status, balance, account check | Collections |
| **Telecel Cash** (formerly Vodafone Cash) | No public developer API found (checked December 2026) | Collections |
| **AT Money** (formerly AirtelTigo Money) | No public developer API found (checked December 2026) | Collections |

Paystack payouts, Hubtel and other gateways are on the [roadmap](#roadmap). Each one is a small adapter behind the same interface: see [docs/providers.md](docs/providers.md) for exactly what each provider supports and where the facts come from, and [docs/adding-a-provider.md](docs/adding-a-provider.md) to add one.

## Install

```bash
npm install momo-ghana      # Node 18+
pip install momo-ghana      # Python 3.9+
```

The packages are not published to npm or PyPI yet. Until they are, install from source: see [packages/node](packages/node) and [packages/python](packages/python).

## Quick start

### 1. Get credentials

- **MTN MoMo:** sign up at [momodeveloper.mtn.com](https://momodeveloper.mtn.com), subscribe to *Collections* (and *Disbursements* for payouts) and create a sandbox API user with `provisionMtnSandboxUser` ([guide](docs/sandbox.md)). Production keys come from MTN's partner portal after onboarding.
- **Paystack:** a Ghana Paystack account with mobile money enabled. Use your `sk_test_` key while testing.

### 2. Take a payment

```ts
import { MomoClient, MtnMomoProvider, PaystackProvider, isMomoError } from "momo-ghana";

const paystack = new PaystackProvider({ secretKey: process.env.PAYSTACK_SECRET_KEY! });
const momo = new MomoClient({
  providers: {
    mtn: new MtnMomoProvider({ environment: "sandbox", collection: { subscriptionKey, apiUser, apiKey } }),
    telecel: paystack,
    at: paystack,
  },
});

try {
  const payment = await momo.collect({
    amount: "10.50",
    phone: "0501234567",          // Telecel, so this goes through Paystack
    reference: "ORDER-1001",      // your id; makes retries safe
    email: "kofi@example.com",    // Paystack requires one
  });

  if (payment.status === "requires_action") {
    // Paystack sometimes asks for an OTP first
    await momo.submitOtp(payment.reference, otpFromCustomer, { network: payment.network });
  }
} catch (error) {
  if (isMomoError(error) && error.code === "INSUFFICIENT_FUNDS") {
    // tell the customer to top up
  }
  throw error;
}
```

### 3. Confirm the result

Use webhooks in production and confirm before giving value:

```ts
import { verifyPaystackWebhook, confirmMtnCallback } from "momo-ghana";

// Paystack: verify the signature on the raw body
const event = verifyPaystackWebhook(rawBody, req.headers, { signingSecret: process.env.PAYSTACK_WEBHOOK_SECRET });

// MTN: callbacks are unsigned, so ask MTN for the real status
const result = await confirmMtnCallback(rawBody, (ref) => mtn.getStatus(ref), (ref) => orders.has(ref));
```

For scripts, or when a webhook does not arrive, poll:

```ts
const final = await momo.waitForCompletion("ORDER-1001", { network: "telecel" });
```

Full examples, including dependency-free webhook servers: [Node](packages/node/examples) · [Python](packages/python/examples).

## Documentation

- [Providers and network support](docs/providers.md)
- [Phone numbers and networks](docs/phone-numbers.md)
- [Webhooks and callbacks](docs/webhooks.md)
- [Errors](docs/errors.md)
- [Testing in the MTN sandbox](docs/sandbox.md)
- [Adding a provider](docs/adding-a-provider.md)

## Roadmap

- Paystack transfers (payouts to Telecel and AT wallets)
- Hubtel adapter, once its public API docs can be checked against a test account
- Async Python client
- Direct Telecel Cash and AT Money adapters, if the networks publish developer APIs
- Other countries where these networks run (MTN MoMo has the same API in several markets)

Want one of these, or something else? [Open an issue](https://github.com/Perez25882/momo-ghana/issues/new/choose).

## Repository layout

```
packages/node     TypeScript SDK (npm: momo-ghana)
packages/python   Python SDK (PyPI: momo-ghana)
docs/             Guides shared by both SDKs
```

Both SDKs implement the same behaviour and are tested against the same cases. They even derive the same MTN request id from the same order id, so a Node service and a Python worker can check each other's payments.

## Contributing

Bug reports, provider adapters and docs fixes are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Please report security issues privately as described in [SECURITY.md](SECURITY.md).

## Disclaimer

This is an independent open source project. It is not affiliated with, endorsed by or a partner of MTN, Telecel, AT, Paystack or any other company named here. Product names belong to their owners. Network rules and APIs change: check the provider's own documentation before going live.

## Licence

[MIT](LICENSE) © 2026 Perez Tegbey
