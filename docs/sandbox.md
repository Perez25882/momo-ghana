# Testing in the MTN sandbox

1. Create an account at [momodeveloper.mtn.com](https://momodeveloper.mtn.com) and subscribe to the **Collections** product (and **Disbursements** if you need payouts). Each product gives you a primary subscription key.
2. Create an API user and key for each product. The sandbox has a provisioning API, and the SDK wraps it:

   ```bash
   cd packages/node && npm run build
   MTN_COLLECTION_SUBSCRIPTION_KEY=... node examples/sandbox-provision.mjs webhook.example.com
   ```

   ```bash
   MTN_COLLECTION_SUBSCRIPTION_KEY=... python packages/python/examples/sandbox_provision.py webhook.example.com
   ```

   The host you pass becomes the API user's `providerCallbackHost`; MTN only calls back to URLs on that host. MTN cannot show the API key again, so save it.
3. Run a payment:

   ```bash
   MTN_COLLECTION_SUBSCRIPTION_KEY=... MTN_API_USER=... MTN_API_KEY=... node examples/sandbox-collect.mjs 0241234567
   ```

Things to know:

- The sandbox only accepts **EUR**. `MtnMomoProvider` uses EUR automatically when `environment` is `"sandbox"` and GHS in production.
- The sandbox does not send real prompts. MTN documents special test numbers that produce specific outcomes (failed, rejected, timeout and so on); see the testing page on the MoMo developer portal.
- Production uses different hosts and credentials from MTN's partner portal. Set `environment: "production"`; the defaults are listed in [providers.md](providers.md).

## Paystack test mode

Use your `sk_test_` key. Paystack's test mode simulates mobile money; see Paystack's own docs for the test numbers it currently supports.

## Running the SDK's own tests

The test suites mock HTTP, so they need no credentials or network:

```bash
cd packages/node && npm ci && npm test
cd packages/python && pip install -e ".[dev]" && pytest
```
