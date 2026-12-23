# Providers and network support

A *provider* is the company you send API calls to. A *network* is the customer's mobile money wallet. One provider can serve several networks.

| Network | `MtnMomoProvider` | `PaystackProvider` |
|---|---|---|
| MTN MoMo | Collect, disburse, status, balance, account check | Collect, status, OTP |
| Telecel Cash | Not applicable | Collect, status, OTP |
| AT Money | Not applicable | Collect, status, OTP |

## MTN MoMo (`MtnMomoProvider`)

Talks to the [MTN MoMo Open API](https://momodeveloper.mtn.com) directly.

| What | Endpoint |
|---|---|
| Token | `POST /{collection|disbursement}/token/` with Basic auth (API user and key) |
| Request to Pay | `POST /collection/v1_0/requesttopay` → `202 Accepted` |
| Request to Pay status | `GET /collection/v1_0/requesttopay/{referenceId}` |
| Transfer | `POST /disbursement/v1_0/transfer` → `202 Accepted` |
| Transfer status | `GET /disbursement/v1_0/transfer/{referenceId}` |
| Balance | `GET /{product}/v1_0/account/balance` |
| Account holder check | `GET /collection/v1_0/accountholder/msisdn/{msisdn}/active` |
| Sandbox user (sandbox only) | `POST /v1_0/apiuser`, `POST /v1_0/apiuser/{id}/apikey` |

Every call sends `Ocp-Apim-Subscription-Key` and `X-Target-Environment`. Defaults:

| | Sandbox | Production |
|---|---|---|
| Host | `https://sandbox.momodeveloper.mtn.com` | `https://proxy.momoapi.mtn.com` |
| `X-Target-Environment` | `sandbox` | `mtnghana` |
| Currency | `EUR` (the only one the sandbox accepts) | `GHS` |

Override any of them with `baseUrl`, `targetEnvironment` and `currency` if MTN gives you different values during onboarding. Production credentials are issued in MTN's partner portal; there is no provisioning API in production.

Statuses map as: `SUCCESSFUL` → `successful`; `PENDING`/`ONGOING`/`CREATED` → `pending`; anything else (`FAILED`, `REJECTED`, `TIMEOUT`, ...) → `failed`, with MTN's `reason` in `failureReason`.

## Paystack (`PaystackProvider`)

Uses Paystack's [Charge API](https://paystack.com/docs/api/charge/) and its [Ghana mobile money channel](https://paystack.com/docs/v2/gh/payments/channels/mobile-money). Your Paystack account must have mobile money enabled.

| What | Endpoint |
|---|---|
| Charge | `POST https://api.paystack.co/charge` with `mobile_money: { phone, provider }` |
| Submit OTP | `POST /charge/submit_otp` |
| Verify | `GET /transaction/verify/{reference}` |

Provider codes: MTN `mtn`, Telecel `vod`, AT `atl`. Amounts are sent in pesewas, currency `GHS`. Paystack needs an email for every charge; pass `email`, or set `emailForPhone` / `email_for_phone` to derive one from your own customer records.

Paystack statuses map as: `success` → `successful`; `send_otp` → `requires_action` (call `submitOtp`); `pay_offline`, `pending`, `ongoing`, `processing`, `queued` → `pending`; anything else (`failed`, `abandoned`, `reversed`) → `failed`. Paystack gives the customer 180 seconds to approve, and suggests verifying the transaction if no `charge.success` webhook arrives in that window.

## Telecel Cash and AT Money

We looked for public, self-serve developer APIs for Telecel Cash and AT Money in December 2026 and did not find any. Businesses usually reach these wallets through an aggregator or gateway (Paystack, Hubtel, Flutterwave and others). If either network publishes a developer API, a direct adapter is welcome: see [adding-a-provider.md](adding-a-provider.md).

## Gateways we would like to support

| Gateway | Status |
|---|---|
| Paystack transfers (payouts) | Planned |
| Hubtel | Planned. We could not verify its current receive-money API from public documentation alone, so it needs a contributor with a Hubtel test account. |
| Flutterwave | Open to contributions |

## Caveats

- Facts here were checked against the providers' public documentation in December 2026. APIs change; if something here is out of date, please open an issue.
- This library is independent and has no partnership with any network or gateway.
