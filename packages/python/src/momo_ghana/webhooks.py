"""Webhook verification for Paystack and safe handling of MTN callbacks."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Mapping, Optional, Union, cast

from .errors import MomoError
from .types import PaymentResult

Body = Union[bytes, bytearray, str]


def verify_paystack_webhook(
    raw_body: Body,
    headers: Mapping[str, str],
    *,
    signing_secret: Optional[str] = None,
    secret_key: Optional[str] = None,
    tolerance_seconds: int = 300,
    now: Optional[Callable[[], float]] = None,
) -> Dict[str, Any]:
    """Verify a Paystack webhook and return the parsed event.

    Pass the raw body exactly as received. Supports the current
    ``Paystack-Signature: t=...,v1=<key id>:<hex>`` header (HMAC-SHA512 over ``f"{t}.{body}"``
    with your ``whsec_`` secret, with replay protection) and the older ``X-Paystack-Signature``
    header (HMAC-SHA512 over the body with your secret key).
    """
    body = raw_body.encode("utf-8") if isinstance(raw_body, str) else bytes(raw_body)
    current = _header(headers, "paystack-signature")
    legacy = _header(headers, "x-paystack-signature")

    if not signing_secret and not secret_key:
        raise MomoError("INVALID_REQUEST", "Pass signing_secret (whsec_...) or secret_key (sk_...) to verify Paystack webhooks")
    if current and signing_secret:
        ok = _verify_current(body, current, signing_secret, tolerance_seconds, now or time.time)
    elif legacy and secret_key:
        ok = hmac.compare_digest(_hmac(secret_key, body), legacy.strip().lower())
    else:
        ok = False
    if not ok:
        raise MomoError("INVALID_SIGNATURE", "Paystack webhook signature is missing or invalid", provider="paystack")
    try:
        parsed = json.loads(body.decode("utf-8"))
    except ValueError as error:
        raise MomoError("INVALID_REQUEST", "Paystack webhook body is not valid JSON", provider="paystack") from error
    if not isinstance(parsed, dict):
        raise MomoError("INVALID_REQUEST", "Paystack webhook body is not a JSON object", provider="paystack")
    return cast(Dict[str, Any], parsed)


def _verify_current(body: bytes, value: str, secret: str, tolerance: int, now: Callable[[], float]) -> bool:
    timestamp = None
    signatures = []
    for part in value.split(","):
        key, sep, val = part.partition("=")
        if not sep:
            continue
        key, val = key.strip(), val.strip()
        if key == "t":
            timestamp = val
        elif key == "v1":
            signatures.append(val.rpartition(":")[2].lower())
    if not timestamp or not timestamp.isdigit() or not signatures:
        return False
    if abs(now() - int(timestamp)) > tolerance:
        return False
    expected = _hmac(secret, timestamp.encode("ascii") + b"." + body)
    return any(hmac.compare_digest(expected, sig) for sig in signatures)


def _hmac(secret: str, payload: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), payload, hashlib.sha512).hexdigest()


def _header(headers: Mapping[str, str], name: str) -> Optional[str]:
    for key, value in headers.items():
        if key.lower() == name:
            return value
    return None


@dataclass
class MtnCallback:
    reference: str
    """Your reference, echoed by MTN as ``externalId``."""
    claimed_status: str
    """What the callback says. Not trustworthy on its own."""
    financial_transaction_id: Optional[str] = None
    raw: Any = field(default=None, repr=False)


def parse_mtn_callback(body: Any) -> MtnCallback:
    """Parse the body MTN sends to your callback URL.

    MTN callbacks are not signed, so anyone who finds the URL can post a fake success.
    Use ``confirm_mtn_callback`` to get the real status from MTN before giving value.
    """
    value = body
    if isinstance(value, (bytes, bytearray, str)):
        try:
            value = json.loads(value)
        except ValueError as error:
            raise MomoError("INVALID_REQUEST", "MTN callback body is not valid JSON", provider="mtn") from error
    if not isinstance(value, dict) or not isinstance(value.get("externalId"), str) or not value["externalId"]:
        raise MomoError("INVALID_REQUEST", "MTN callback has no externalId", provider="mtn", raw=value)
    return MtnCallback(
        reference=value["externalId"],
        claimed_status=str(value["status"]) if isinstance(value.get("status"), str) else "",
        financial_transaction_id=value.get("financialTransactionId") if isinstance(value.get("financialTransactionId"), str) else None,
        raw=value,
    )


def confirm_mtn_callback(
    body: Any,
    get_status: Callable[[str], PaymentResult],
    is_known_reference: Optional[Callable[[str], bool]] = None,
) -> PaymentResult:
    """Ask MTN for the real status of the payment a callback refers to."""
    callback = parse_mtn_callback(body)
    if is_known_reference is not None and not is_known_reference(callback.reference):
        raise MomoError("NOT_FOUND", f"Callback for unknown reference {callback.reference!r}", provider="mtn")
    return get_status(callback.reference)
