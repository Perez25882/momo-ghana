# Errors

Everything the library throws is a `MomoError`:

| Field (Node / Python) | Meaning |
|---|---|
| `code` | Stable code from the table below. Switch on this. |
| `message` | Human-readable detail, including the provider's message. Do not show it to customers as is. |
| `provider` | `"mtn"`, `"paystack"`, ... |
| `httpStatus` / `http_status` | HTTP status from the provider, when there was one. |
| `providerCode` / `provider_code` | The provider's own error code, e.g. MTN's `NOT_ENOUGH_FUNDS`. |
| `retryable` | `true` when retrying the same request with the same reference may succeed. |
| `raw` | The provider's response body. |

| Code | When |
|---|---|
| `INVALID_PHONE` | Not a Ghanaian mobile number. |
| `INVALID_AMOUNT` | Zero, negative, not a number, or more than two decimal places. |
| `INVALID_REQUEST` | Missing or wrong input, rejected by the SDK or the provider (bad currency, missing email, bad reference). |
| `UNSUPPORTED_NETWORK` | No provider for this network, or the number belongs to a network the provider does not handle. |
| `NOT_SUPPORTED` | The provider cannot do this operation (for example payouts through Paystack, for now). |
| `AUTHENTICATION_FAILED` | Wrong keys, expired credentials, or wrong target environment. |
| `DUPLICATE_REFERENCE` | The reference was already used for a different payment. Use a new one. |
| `NOT_FOUND` | No transaction with that reference. |
| `PAYER_NOT_FOUND` | The number has no wallet on that network. |
| `INSUFFICIENT_FUNDS` | Not enough money in the wallet. |
| `LIMIT_REACHED` | The wallet hit a transaction limit. |
| `REJECTED` | The customer or the network declined. |
| `EXPIRED` | The customer did not approve in time. |
| `PROVIDER_UNAVAILABLE` | The provider returned a server error. Retryable. |
| `NETWORK_ERROR` | Could not reach the provider. Retryable. |
| `TIMEOUT` | The provider did not answer in time. Retryable. |
| `INVALID_SIGNATURE` | A webhook signature is missing, stale or wrong. |
| `UNKNOWN` | Anything else. Check `providerCode` and `raw`. |

## Declines are results, not errors

A payment that the customer declines usually comes back as a normal result with `status: "failed"` and a `failureReason`, because the network accepted the request and the customer said no later. Errors are for requests that could not be made at all.

## Retries

The HTTP layer already retries requests that are safe to repeat (status checks, and payment requests that the provider deduplicates by reference) on network errors and `429`/`5xx`, with exponential backoff and jitter. Configure it with `retry: { retries, baseDelayMs, maxDelayMs }` (Node) or `retry=RetryOptions(...)` (Python). If you retry yourself, always reuse the same `reference`.
