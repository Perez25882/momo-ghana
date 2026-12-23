# Adding a provider

A provider is a class that implements one small interface. The client, phone parsing, money handling, errors and retries are shared.

## The interface

```ts
interface PaymentProvider {
  readonly name: string;                    // "hubtel"
  readonly networks: readonly Network[];    // which wallets it can collect from
  collect(request: CollectRequest): Promise<PaymentResult>;
  getStatus(reference: string): Promise<PaymentResult>;
  disburse?(request: DisburseRequest): Promise<PaymentResult>;
  getDisbursementStatus?(reference: string): Promise<PaymentResult>;
  submitOtp?(reference: string, otp: string): Promise<PaymentResult>;
}
```

Python uses the same methods in snake_case (`get_status`, `submit_otp`, ...), with keyword arguments.

## Rules every provider follows

1. **Use the shared helpers.** `parsePhone` for numbers, `toPesewas` / `normalizeAmount` for money, `HttpClient` for requests, `MomoError` for failures.
2. **Map statuses to the four normalised ones** (`pending`, `requires_action`, `successful`, `failed`) and keep the provider's body in `raw`.
3. **Make retries safe.** Send the caller's reference so that a repeated request is deduplicated by the provider, mark only those requests `idempotent`, and on a duplicate response return the existing payment if it matches.
4. **Return the caller's reference** in `PaymentResult.reference`, so `getStatus(result.reference)` works.
5. **Never log or expose secrets.** Keep keys in private fields (`#field` in TypeScript; exclude them from `repr` in Python).
6. **Cite your sources.** Link the provider's official docs in the code and in [providers.md](providers.md). Do not guess endpoints: if a detail is not documented, say so.
7. **Implement both SDKs**, or open the PR for one and an issue for the other.

## Tests

Mock HTTP with the helpers in `packages/node/test/helpers.ts` and `packages/python/tests/conftest.py`. Cover at least: the exact request sent, each status mapping, duplicate references, authentication failure, a retryable server error, and that secrets do not appear in `JSON.stringify` / `repr`.
