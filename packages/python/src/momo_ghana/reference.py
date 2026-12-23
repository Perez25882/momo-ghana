"""References and idempotency."""

from __future__ import annotations

import re
import uuid

#: Same namespace as the Node package, so both map an order id to the same UUID.
REFERENCE_NAMESPACE = uuid.UUID("6f6d6f6d-6f67-4861-8e61-7265666e7300")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def is_uuid(value: str) -> bool:
    return bool(_UUID.match(value))


def new_reference() -> str:
    return str(uuid.uuid4())


def to_provider_uuid(reference: str) -> str:
    """MTN needs a UUID per request. Order ids map to a stable UUID v5, so retries are deduplicated."""
    return reference.lower() if is_uuid(reference) else str(uuid.uuid5(REFERENCE_NAMESPACE, reference))
