"""Create an MTN sandbox API user and key.

MTN_COLLECTION_SUBSCRIPTION_KEY=... python examples/sandbox_provision.py webhook.example.com
"""

import os
import sys

from momo_ghana import provision_mtn_sandbox_user

key = os.environ.get("MTN_COLLECTION_SUBSCRIPTION_KEY")
if not key:
    sys.exit("Set MTN_COLLECTION_SUBSCRIPTION_KEY (from momodeveloper.mtn.com > Profile > Subscriptions)")
user = provision_mtn_sandbox_user(subscription_key=key, callback_host=sys.argv[1] if len(sys.argv) > 1 else "webhook.example.com")
print(f"MTN_API_USER={user['api_user']}")
print(f"MTN_API_KEY={user['api_key']}")
print("Store the key now: MTN cannot show it again.")
