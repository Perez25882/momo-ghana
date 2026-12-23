# Webhooks and callbacks

Never give value (ship the order, top up the account) because of a webhook alone. Verify it, then confirm the status with the provider.

## Paystack

Paystack signs every webhook. Verify it against the **raw** request body, before any JSON parsing:

```ts
import { verifyPaystackWebhook } from "momo-ghana";

app.post("/webhooks/paystack", express.raw({ type: "application/json" }), async (req, res) => {
  const event = verifyPaystackWebhook(req.body, req.headers, {
    signingSecret: process.env.PAYSTACK_WEBHOOK_SECRET, // whsec_..., current scheme
    secretKey: process.env.PAYSTACK_SECRET_KEY,         // sk_..., older scheme (optional)
  });
  res.sendStatus(200); // acknowledge quickly
  if (event.event === "charge.success") {
    const payment = await paystack.getStatus(event.data.reference as string);
    if (payment.status === "successful") await fulfil(payment);
  }
});
```

```python
from momo_ghana import verify_paystack_webhook

event = verify_paystack_webhook(request.get_data(), request.headers, signing_secret=os.environ["PAYSTACK_WEBHOOK_SECRET"])
```

Two schemes are supported:

| Header | How it is checked |
|---|---|
| `Paystack-Signature: t=<unix>,v1=<key id>:<hex>` | HMAC-SHA512 of `"<t>." + body` with your `whsec_` signing secret. Rejected if `t` is more than 300 seconds from now. Any matching `v1` passes, which allows secret rotation. |
| `X-Paystack-Signature: <hex>` (older) | HMAC-SHA512 of the body with your secret key. |

Comparisons are constant-time. Failures raise `MomoError` with code `INVALID_SIGNATURE`; answer those with `401`.

## MTN MoMo

MTN calls the `X-Callback-Url` you pass (its host must match the `providerCallbackHost` of your API user). **MTN's callbacks carry no signature.** Anyone who learns the URL can post a body saying `"status": "SUCCESSFUL"`.

So `confirmMtnCallback` uses the callback only as a signal and asks MTN for the real status:

```ts
import { confirmMtnCallback } from "momo-ghana";

app.put("/webhooks/mtn", express.raw({ type: "*/*" }), async (req, res) => {
  res.sendStatus(200);
  const payment = await confirmMtnCallback(
    req.body,
    (reference) => mtn.getStatus(reference),
    (reference) => db.orders.exists(reference), // ignore references you never created
  );
  if (payment.status === "successful") await fulfil(payment);
});
```

MTN echoes your reference back as `externalId`. The SDK sends the first 64 characters of your reference there, so keep references shorter than that.

## Polling as a fallback

If no webhook arrives (network trouble, wrong URL), poll:

```ts
const result = await momo.waitForCompletion(reference, { network: "mtn", intervalMs: 5000, timeoutMs: 180000 });
```

```python
result = momo.wait_for_completion(reference, network="mtn", interval=5, timeout=180)
```
