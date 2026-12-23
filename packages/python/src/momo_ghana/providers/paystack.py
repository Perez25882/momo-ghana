"""Collect from MTN, Telecel and AT wallets through Paystack's Charge API.

Docs: https://paystack.com/docs/api/charge/
"""

from __future__ import annotations

import json
import re
import secrets
import time
from typing import Any, Callable, Dict, Optional, Sequence, Tuple, cast

from ..errors import MomoError
from ..http import HttpClient, HttpResponse, RetryOptions, Transport, urllib_transport
from ..money import Amount, format_cedis, to_pesewas
from ..phone import parse_phone
from ..types import Network, NextAction, PaymentResult

PAYSTACK_URL = "https://api.paystack.co"
PAYSTACK_PROVIDER_CODES: Dict[str, str] = {"mtn": "mtn", "telecel": "vod", "at": "atl"}
_CODE_TO_NETWORK: Dict[str, str] = {"mtn": "mtn", "vod": "telecel", "atl": "at", "tgo": "at"}
_REFERENCE = re.compile(r"^[A-Za-z0-9.=-]{1,100}$")
_PENDING = {"pay_offline", "pending", "ongoing", "processing", "queued"}


class PaystackProvider:
    name = "paystack"

    def __init__(
        self,
        *,
        secret_key: str,
        email_for_phone: Optional[Callable[[str], str]] = None,
        networks: Sequence[Network] = ("mtn", "telecel", "at"),
        base_url: str = PAYSTACK_URL,
        transport: Transport = urllib_transport,
        timeout: float = 30.0,
        retry: Optional[RetryOptions] = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if not secret_key or not re.match(r"^sk_(test|live)_", secret_key):
            raise MomoError("INVALID_REQUEST", "Paystack secret_key must start with sk_test_ or sk_live_")
        self.networks: Tuple[Network, ...] = tuple(networks)
        self._email_for_phone = email_for_phone
        self._auth = f"Bearer {secret_key}"
        self._http = HttpClient(provider=self.name, base_url=base_url, transport=transport, timeout=timeout, retry=retry or RetryOptions(), sleep=sleep)

    def __repr__(self) -> str:
        return f"PaystackProvider(networks={self.networks!r})"

    def collect(
        self,
        *,
        amount: Amount,
        phone: str,
        network: Optional[Network] = None,
        reference: Optional[str] = None,
        currency: Optional[str] = None,
        description: Optional[str] = None,
        email: Optional[str] = None,
        callback_url: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> PaymentResult:
        parsed = parse_phone(phone)
        net = network or parsed.network
        if net is None or net not in self.networks:
            raise MomoError("UNSUPPORTED_NETWORK", f"Paystack provider is not set up for {net or 'this number'}'s network", provider=self.name)
        pesewas = to_pesewas(amount)
        cur = currency or "GHS"
        if cur != "GHS":
            raise MomoError("INVALID_REQUEST", "Paystack only accepts GHS for Ghanaian mobile money", provider=self.name)
        mail = email or (self._email_for_phone(parsed.msisdn) if self._email_for_phone else None)
        if not mail:
            raise MomoError("INVALID_REQUEST", "Paystack requires an email. Pass email= or set email_for_phone on the provider.", provider=self.name)
        ref = reference or f"momo-{int(time.time() * 1000)}-{secrets.token_hex(4)}"
        if not _REFERENCE.match(ref):
            raise MomoError("INVALID_REQUEST", f'Paystack references may only contain letters, digits, "-", "." and "=" (got {ref!r})', provider=self.name)

        response = self._http.request(
            "POST",
            "/charge",
            headers={"Authorization": self._auth},
            body={
                "email": mail,
                "amount": str(pesewas),
                "currency": cur,
                "reference": ref,
                "mobile_money": {"phone": parsed.local, "provider": PAYSTACK_PROVIDER_CODES[net]},
                "metadata": {**(metadata or {}), "momo_ghana": {"phone": parsed.msisdn, "network": net, "description": description}},
            },
            # Paystack rejects a reused reference, so a retry cannot double-charge.
            idempotent=True,
        )
        data = _data(response)
        if 200 <= response.status < 300 and data is not None:
            return self._map(ref, data, network=net, phone=parsed.msisdn, pesewas=pesewas)
        error = self._error(response, "Charge failed")
        if error.code == "DUPLICATE_REFERENCE":
            existing = self.get_status(ref)
            if existing.amount == format_cedis(pesewas) and existing.phone == parsed.msisdn:
                return existing
        raise error

    def get_status(self, reference: str) -> PaymentResult:
        """Verify a transaction. Call this before giving value, even after a webhook."""
        from urllib.parse import quote

        response = self._http.request("GET", f"/transaction/verify/{quote(reference, safe='')}", headers={"Authorization": self._auth})
        data = _data(response)
        if response.status != 200 or data is None:
            raise self._error(response, "Verify failed")
        return self._map(reference, data)

    def submit_otp(self, reference: str, otp: str) -> PaymentResult:
        otp = otp.strip()
        if not re.fullmatch(r"\d{4,8}", otp):
            raise MomoError("INVALID_REQUEST", "OTP must be 4 to 8 digits", provider=self.name)
        response = self._http.request("POST", "/charge/submit_otp", headers={"Authorization": self._auth}, body={"otp": otp, "reference": reference})
        data = _data(response)
        if 200 <= response.status < 300 and data is not None:
            return self._map(reference, data)
        raise self._error(response, "OTP submission failed")

    def _map(
        self,
        reference: str,
        data: Dict[str, Any],
        *,
        network: Optional[str] = None,
        phone: Optional[str] = None,
        pesewas: Optional[int] = None,
    ) -> PaymentResult:
        raw_status = str(data.get("status") or "").lower()
        next_action = None
        if raw_status == "success":
            status = "successful"
        elif raw_status == "send_otp":
            status = "requires_action"
            next_action = NextAction("submit_otp", data.get("display_text"))
        elif raw_status in _PENDING:
            status = "pending"
            next_action = NextAction("approve_on_phone", data.get("display_text"))
        else:
            status = "failed"

        meta = _meta(data.get("metadata"))
        auth = data.get("authorization") or {}
        net = network or meta.get("network") or _CODE_TO_NETWORK.get(str(auth.get("bank") or "").lower()) or "mtn"
        number = phone or meta.get("phone") or ""
        if not number and auth.get("mobile_money_number"):
            try:
                number = parse_phone(str(auth["mobile_money_number"])).msisdn
            except MomoError:
                number = str(auth["mobile_money_number"])
        amount_subunit = data.get("amount") if isinstance(data.get("amount"), int) else pesewas
        return PaymentResult(
            reference=data.get("reference") or reference,
            provider=self.name,
            network=net,  # type: ignore[arg-type]
            status=status,  # type: ignore[arg-type]
            amount=format_cedis(amount_subunit) if amount_subunit is not None else "",
            currency=data.get("currency") or "GHS",
            phone=number,
            provider_transaction_id=str(data["id"]) if data.get("id") is not None else None,
            failure_reason=(data.get("gateway_response") or data.get("message") or raw_status) if status == "failed" else None,
            next_action=next_action,
            raw=data,
        )

    def _error(self, response: HttpResponse, context: str) -> MomoError:
        body = response.body if isinstance(response.body, dict) else {}
        message = body.get("message") or response.text[:200]
        if response.status in (401, 403):
            code = "AUTHENTICATION_FAILED"
        elif re.search("duplicate", message or "", re.I):
            code = "DUPLICATE_REFERENCE"
        elif response.status == 404:
            code = "NOT_FOUND"
        elif response.status in (400, 422):
            code = "INVALID_REQUEST"
        elif response.status >= 500:
            code = "PROVIDER_UNAVAILABLE"
        else:
            code = "UNKNOWN"
        return MomoError(
            code,
            f"{context}: HTTP {response.status}" + (f" ({message})" if message else ""),
            provider=self.name,
            http_status=response.status,
            provider_code=body.get("code") if isinstance(body.get("code"), str) else None,
            retryable=code == "PROVIDER_UNAVAILABLE",
            raw=response.body,
        )


def _data(response: HttpResponse) -> Optional[Dict[str, Any]]:
    body = response.body
    if isinstance(body, dict) and isinstance(body.get("data"), dict):
        return cast(Dict[str, Any], body["data"])
    return None


def _meta(metadata: Any) -> Dict[str, Any]:
    if isinstance(metadata, str):
        try:
            metadata = json.loads(metadata)
        except ValueError:
            return {}
    inner = metadata.get("momo_ghana") if isinstance(metadata, dict) else None
    if not isinstance(inner, dict):
        return {}
    out: Dict[str, Any] = {}
    if isinstance(inner.get("phone"), str):
        out["phone"] = inner["phone"]
    if inner.get("network") in ("mtn", "telecel", "at"):
        out["network"] = inner["network"]
    return out
