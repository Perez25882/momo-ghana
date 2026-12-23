"""Charge a test wallet in MTN's sandbox and wait for the result.

    MTN_COLLECTION_SUBSCRIPTION_KEY=... MTN_API_USER=... MTN_API_KEY=... python examples/sandbox_collect.py 0241234567

No API user yet? Run examples/sandbox_provision.py first.
"""

import os
import sys

from momo_ghana import MomoClient, MomoError, MtnCredentials, MtnMomoProvider


def env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        sys.exit(f"Set {name}")
    return value


def main() -> None:
    phone = sys.argv[1] if len(sys.argv) > 1 else "0241234567"
    mtn = MtnMomoProvider(
        environment="sandbox",
        collection=MtnCredentials(
            subscription_key=env("MTN_COLLECTION_SUBSCRIPTION_KEY"),
            api_user=env("MTN_API_USER"),
            api_key=env("MTN_API_KEY"),
        ),
    )
    client = MomoClient({"mtn": mtn})
    try:
        payment = client.collect(amount="5.00", phone=phone, network="mtn", description="Sandbox test")
        print(f"Prompt sent. Reference {payment.reference}, status {payment.status}")
        final = client.wait_for_completion(payment.reference, network="mtn", interval=3, timeout=60)
        print(f"Final status: {final.status}" + (f" ({final.failure_reason})" if final.failure_reason else ""))
    except MomoError as error:
        sys.exit(f"{error.code}: {error.message}")


if __name__ == "__main__":
    main()
