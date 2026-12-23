# momo-ghana (Node.js)

One typed interface for mobile money payments in Ghana: MTN MoMo, Telecel Cash and AT Money. TypeScript, ESM, Node 18+, no runtime dependencies.

```bash
npm install momo-ghana
```

> Not on npm yet. Until it is: `git clone https://github.com/Perez25882/momo-ghana && cd momo-ghana/packages/node && npm ci && npm run build`, then `npm install /path/to/momo-ghana/packages/node`.

## Usage

```ts
import { MomoClient, MtnMomoProvider, PaystackProvider, isMomoError } from "momo-ghana";

const mtn = new MtnMomoProvider({
  environment: "production",                  // "sandbox" by default
  collection: {
    subscriptionKey: process.env.MTN_COLLECTION_KEY!,
    apiUser: process.env.MTN_API_USER!,
    apiKey: process.env.MTN_API_KEY!,
  },
  disbursement: { /* optional, for payouts */ subscriptionKey: "...", apiUser: "...", apiKey: "..." },
  callbackUrl: "https://example.com/webhooks/mtn",
});

const paystack = new PaystackProvider({
  secretKey: process.env.PAYSTACK_SECRET_KEY!,
  emailForPhone: (msisdn) => `${msisdn}@customers.example.com`, // optional: Paystack needs an email
});

const momo = new MomoClient({ providers: { mtn, telecel: paystack, at: paystack } });

const payment = await momo.collect({ amount: "25.00", phone: "0241234567", reference: "ORDER-1001" });
const latest = await momo.getStatus(payment.reference, { network: payment.network });
```

### API

| | |
|---|---|
| `momo.collect(request)` | Prompt a customer to pay. Network from `request.network` or the number's prefix. |
| `momo.getStatus(reference, { network })` | Current status. |
| `momo.submitOtp(reference, otp, { network })` | When `status === "requires_action"` (Paystack). |
| `momo.disburse(request)` / `getDisbursementStatus` | Payouts (MTN direct). |
| `momo.waitForCompletion(reference, { network })` | Poll until finished. |
| `mtn.getBalance(product?)`, `mtn.isAccountActive(phone)` | MTN extras. |
| `provisionMtnSandboxUser({ subscriptionKey, callbackHost })` | Create a sandbox API user and key. |
| `verifyPaystackWebhook(rawBody, headers, options)` | Verify and parse a Paystack webhook. |
| `confirmMtnCallback(body, getStatus, isKnownReference?)` | Turn an unsigned MTN callback into a confirmed status. |
| `parsePhone`, `detectNetwork`, `isValidPhone`, `normalizeNetwork` | Phone helpers. |
| `toPesewas`, `formatCedis`, `normalizeAmount` | Money helpers. |

Every provider option also accepts `fetch` (bring your own), `timeoutMs` and `retry: { retries, baseDelayMs, maxDelayMs }`.

Full documentation: [github.com/Perez25882/momo-ghana](https://github.com/Perez25882/momo-ghana#readme).

## Development

```bash
npm ci
npm test         # tsc build + node:test
npm run typecheck
```

MIT © 2026 Perez Tegbey
