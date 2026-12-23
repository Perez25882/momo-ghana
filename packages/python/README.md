# momo-ghana (Python)

One typed interface for mobile money payments in Ghana: MTN MoMo, Telecel Cash and AT Money. Python 3.9+, standard library only, fully typed.

```bash
pip install momo-ghana
```

> Not on PyPI yet. Until it is: `pip install "git+https://github.com/Perez25882/momo-ghana.git#subdirectory=packages/python"`.

## Usage

```python
import os
from momo_ghana import MomoClient, MomoError, MtnCredentials, MtnMomoProvider, PaystackProvider

mtn = MtnMomoProvider(
    environment="production",  # "sandbox" by default
    collection=MtnCredentials(
        subscription_key=os.environ["MTN_COLLECTION_KEY"],
        api_user=os.environ["MTN_API_USER"],
        api_key=os.environ["MTN_API_KEY"],
    ),
    callback_url="https://example.com/webhooks/mtn",
)
paystack = PaystackProvider(
    secret_key=os.environ["PAYSTACK_SECRET_KEY"],
    email_for_phone=lambda msisdn: f"{msisdn}@customers.example.com",  # optional
)

momo = MomoClient({"mtn": mtn, "telecel": paystack, "at": paystack})

try:
    payment = momo.collect(amount="25.00", phone="0241234567", reference="ORDER-1001")
    latest = momo.get_status(payment.reference, network=payment.network)
except MomoError as error:
    if error.code == "INSUFFICIENT_FUNDS":
        ...
    raise
```

### API

| | |
|---|---|
| `momo.collect(amount=, phone=, ...)` | Prompt a customer to pay. |
| `momo.get_status(reference, network=)` | Current status. |
| `momo.submit_otp(reference, otp, network=)` | When `status == "requires_action"` (Paystack). |
| `momo.disburse(...)` / `get_disbursement_status` | Payouts (MTN direct). |
| `momo.wait_for_completion(reference, network=)` | Poll until finished. |
| `mtn.get_balance()`, `mtn.is_account_active(phone)` | MTN extras. |
| `provision_mtn_sandbox_user(subscription_key=, callback_host=)` | Create a sandbox API user and key. |
| `verify_paystack_webhook(raw_body, headers, signing_secret=...)` | Verify and parse a Paystack webhook. |
| `confirm_mtn_callback(body, get_status, is_known_reference=None)` | Turn an unsigned MTN callback into a confirmed status. |
| `parse_phone`, `detect_network`, `is_valid_phone`, `normalize_network` | Phone helpers. |
| `to_pesewas`, `format_cedis`, `normalize_amount` | Money helpers. |

Providers accept `transport=` (bring your own HTTP), `timeout=` and `retry=RetryOptions(...)`.

Full documentation: [github.com/Perez25882/momo-ghana](https://github.com/Perez25882/momo-ghana#readme).

## Development

```bash
pip install -e ".[dev]"
pytest && mypy && ruff check .
```

MIT © 2026 Perez Tegbey
