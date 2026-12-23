"""Direct integration with the MTN MoMo Open API (Collections and Disbursements).

Docs: https://momodeveloper.mtn.com
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Optional, Tuple

from ..errors import MomoError
from ..http import HttpClient, HttpResponse, RetryOptions, Transport, basic_auth, urllib_transport
from ..money import Amount, normalize_amount
from ..phone import parse_phone
from ..reference import new_reference, to_provider_uuid
from ..types import Network, NextAction, PaymentResult

MTN_SANDBOX_URL = "https://sandbox.momodeveloper.mtn.com"
MTN_PRODUCTION_URL = "https://proxy.momoapi.mtn.com"

_ERROR_CODES: Dict[str, str] = {
    "PAYER_NOT_FOUND": "PAYER_NOT_FOUND",
    "PAYEE_NOT_FOUND": "PAYER_NOT_FOUND",
    "NOT_ENOUGH_FUNDS": "INSUFFICIENT_FUNDS",
    "PAYER_LIMIT_REACHED": "LIMIT_REACHED",
    "PAYEE_NOT_ALLOWED_TO_RECEIVE": "REJECTED",
    "NOT_ALLOWED": "REJECTED",
    "NOT_ALLOWED_TARGET_ENVIRONMENT": "AUTHENTICATION_FAILED",
    "INVALID_CALLBACK_URL_HOST": "INVALID_REQUEST",
    "INVALID_CURRENCY": "INVALID_REQUEST",
    "PAYMENT_NOT_APPROVED": "REJECTED",
    "APPROVAL_REJECTED": "REJECTED",
    "TRANSACTION_CANCELED": "REJECTED",
    "EXPIRED": "EXPIRED",
    "RESOURCE_NOT_FOUND": "NOT_FOUND",
    "RESOURCE_ALREADY_EXIST": "DUPLICATE_REFERENCE",
    "SERVICE_UNAVAILABLE": "PROVIDER_UNAVAILABLE",
    "INTERNAL_PROCESSING_ERROR": "PROVIDER_UNAVAILABLE",
    "COULD_NOT_PERFORM_TRANSACTION": "PROVIDER_UNAVAILABLE",
}


@dataclass(frozen=True)
class MtnCredentials:
    """Credentials for one MTN product. Each product has its own subscription key, API user and key."""

    subscription_key: str
    api_user: str
    api_key: str = field(repr=False)


class MtnMomoProvider:
    name = "mtn"
    networks: Tuple[Network, ...] = ("mtn",)

    def __init__(
        self,
        *,
        collection: Optional[MtnCredentials] = None,
        disbursement: Optional[MtnCredentials] = None,
        environment: str = "sandbox",
        target_environment: Optional[str] = None,
        base_url: Optional[str] = None,
        callback_url: Optional[str] = None,
        currency: Optional[str] = None,
        transport: Transport = urllib_transport,
        timeout: float = 30.0,
        retry: Optional[RetryOptions] = None,
        token_refresh_margin: float = 60.0,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if environment not in ("sandbox", "production"):
            raise MomoError("INVALID_REQUEST", 'environment must be "sandbox" or "production"')
        if collection is None and disbursement is None:
            raise MomoError("INVALID_REQUEST", "Pass credentials for at least one MTN product (collection or disbursement)")
        sandbox = environment == "sandbox"
        self.environment = environment
        self.target_environment = target_environment or ("sandbox" if sandbox else "mtnghana")
        # MTN's sandbox only accepts EUR.
        self.currency = currency or ("EUR" if sandbox else "GHS")
        self.callback_url = callback_url
        self._credentials: Dict[str, Optional[MtnCredentials]] = {"collection": collection, "disbursement": disbursement}
        self._margin = token_refresh_margin
        self._clock = clock
        self._tokens: Dict[str, Tuple[str, float]] = {}
        self._token_lock = threading.Lock()
        self._http = HttpClient(
            provider=self.name,
            base_url=base_url or (MTN_SANDBOX_URL if sandbox else MTN_PRODUCTION_URL),
            transport=transport,
            timeout=timeout,
            retry=retry or RetryOptions(),
            sleep=sleep,
        )

    def __repr__(self) -> str:
        return f"MtnMomoProvider(environment={self.environment!r}, target_environment={self.target_environment!r})"

    # ------------------------------------------------------------------ public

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
        """Ask the customer to approve a payment on their phone (Request to Pay)."""
        msisdn = self._check_phone(phone, network)
        value = normalize_amount(amount)
        cur = currency or self.currency
        ref = reference or new_reference()
        note = (description or "Payment")[:160]
        response = self._call(
            "collection",
            "POST",
            "/collection/v1_0/requesttopay",
            headers=self._callback_header(callback_url, {"X-Reference-Id": to_provider_uuid(ref)}),
            body={
                "amount": value,
                "currency": cur,
                "externalId": ref[:64],
                "payer": {"partyIdType": "MSISDN", "partyId": msisdn},
                "payerMessage": note,
                "payeeNote": note,
            },
            idempotent=True,
        )
        if response.status == 202:
            return PaymentResult(
                reference=ref,
                provider=self.name,
                network="mtn",
                status="pending",
                amount=value,
                currency=cur,
                phone=msisdn,
                next_action=NextAction("approve_on_phone", "Ask the customer to approve the payment prompt on their phone."),
                raw=response.body,
            )
        if response.status == 409:
            return self._resolve_duplicate("collection", ref, value, msisdn)
        raise self._error(response, "Request to Pay failed")

    def get_status(self, reference: str) -> PaymentResult:
        return self._fetch("collection", reference)

    def disburse(
        self,
        *,
        amount: Amount,
        phone: str,
        network: Optional[Network] = None,
        reference: Optional[str] = None,
        currency: Optional[str] = None,
        description: Optional[str] = None,
        callback_url: Optional[str] = None,
    ) -> PaymentResult:
        """Send money from your disbursement account to a wallet (Transfer)."""
        msisdn = self._check_phone(phone, network)
        value = normalize_amount(amount)
        cur = currency or self.currency
        ref = reference or new_reference()
        note = (description or "Transfer")[:160]
        response = self._call(
            "disbursement",
            "POST",
            "/disbursement/v1_0/transfer",
            headers=self._callback_header(callback_url, {"X-Reference-Id": to_provider_uuid(ref)}),
            body={
                "amount": value,
                "currency": cur,
                "externalId": ref[:64],
                "payee": {"partyIdType": "MSISDN", "partyId": msisdn},
                "payerMessage": note,
                "payeeNote": note,
            },
            idempotent=True,
        )
        if response.status == 202:
            return PaymentResult(reference=ref, provider=self.name, network="mtn", status="pending", amount=value, currency=cur, phone=msisdn, raw=response.body)
        if response.status == 409:
            return self._resolve_duplicate("disbursement", ref, value, msisdn)
        raise self._error(response, "Transfer failed")

    def get_disbursement_status(self, reference: str) -> PaymentResult:
        return self._fetch("disbursement", reference)

    def get_balance(self, product: str = "collection") -> Dict[str, Any]:
        response = self._call(product, "GET", f"/{product}/v1_0/account/balance")
        if response.status != 200:
            raise self._error(response, "Could not read balance")
        body = response.body or {}
        return {"available_balance": str(body.get("availableBalance", "0")), "currency": str(body.get("currency", "")), "raw": body}

    def is_account_active(self, phone: str) -> bool:
        msisdn = parse_phone(phone).msisdn
        response = self._call("collection", "GET", f"/collection/v1_0/accountholder/msisdn/{msisdn}/active")
        if response.status == 404:
            return False
        if response.status != 200:
            raise self._error(response, "Could not check account holder")
        return isinstance(response.body, dict) and response.body.get("result") is True

    # --------------------------------------------------------------- internals

    def _check_phone(self, phone: str, network: Optional[Network]) -> str:
        parsed = parse_phone(phone)
        effective = network or parsed.network
        if effective != "mtn":
            hint = "" if network else ' If the customer ported this number to MTN, pass network="mtn".'
            raise MomoError(
                "UNSUPPORTED_NETWORK",
                f"{parsed.local} looks like a {effective or 'non-mobile-money'} number; the MTN provider only handles MTN wallets.{hint}",
                provider=self.name,
            )
        return parsed.msisdn

    def _callback_header(self, per_request: Optional[str], headers: Dict[str, str]) -> Dict[str, str]:
        url = per_request or self.callback_url
        return {**headers, "X-Callback-Url": url} if url else headers

    def _fetch(self, product: str, reference: str) -> PaymentResult:
        xref = to_provider_uuid(reference)
        path = f"/collection/v1_0/requesttopay/{xref}" if product == "collection" else f"/disbursement/v1_0/transfer/{xref}"
        response = self._call(product, "GET", path)
        if response.status != 200:
            raise self._error(response, f"Could not read {product} status")
        return self._map(reference, response.body if isinstance(response.body, dict) else {})

    def _resolve_duplicate(self, product: str, reference: str, amount: str, msisdn: str) -> PaymentResult:
        existing = self._fetch(product, reference)
        if existing.amount != amount or existing.phone != msisdn:
            raise MomoError(
                "DUPLICATE_REFERENCE",
                f"Reference {reference!r} was already used for a different payment ({existing.amount} from {existing.phone}). Use a new reference.",
                provider=self.name,
                http_status=409,
                raw=existing.raw,
            )
        return existing

    def _map(self, reference: str, tx: Dict[str, Any]) -> PaymentResult:
        raw_status = str(tx.get("status") or "").upper()
        if raw_status == "SUCCESSFUL":
            status = "successful"
        elif raw_status in ("PENDING", "ONGOING", "CREATED"):
            status = "pending"
        else:
            status = "failed"
        reason = tx.get("reason")
        if isinstance(reason, dict):
            reason = reason.get("code") or reason.get("message")
        party = (tx.get("payer") or {}).get("partyId") or (tx.get("payee") or {}).get("partyId") or ""
        amount = str(tx.get("amount") or "")
        try:
            amount = normalize_amount(amount)
        except MomoError:
            pass
        return PaymentResult(
            reference=reference,
            provider=self.name,
            network="mtn",
            status=status,  # type: ignore[arg-type]
            amount=amount,
            currency=str(tx.get("currency") or ""),
            phone=str(party),
            provider_transaction_id=tx.get("financialTransactionId") or None,
            failure_reason=(reason or raw_status or "UNKNOWN") if status == "failed" else None,
            next_action=NextAction("approve_on_phone") if status == "pending" else None,
            raw=tx,
        )

    def _call(
        self,
        product: str,
        method: str,
        path: str,
        *,
        headers: Optional[Dict[str, str]] = None,
        body: Any = None,
        idempotent: bool = False,
    ) -> HttpResponse:
        creds = self._require(product)

        def send(token: str) -> HttpResponse:
            return self._http.request(
                method,
                path,
                headers={
                    **(headers or {}),
                    "Authorization": f"Bearer {token}",
                    "X-Target-Environment": self.target_environment,
                    "Ocp-Apim-Subscription-Key": creds.subscription_key,
                },
                body=body,
                idempotent=idempotent,
            )

        response = send(self._token(product))
        if response.status == 401:
            self._tokens.pop(product, None)
            response = send(self._token(product))
        return response

    def _require(self, product: str) -> MtnCredentials:
        creds = self._credentials.get(product)
        if creds is None:
            raise MomoError("NOT_SUPPORTED", f"No MTN {product} credentials configured", provider=self.name)
        return creds

    def _token(self, product: str) -> str:
        cached = self._tokens.get(product)
        if cached and cached[1] - self._margin > self._clock():
            return cached[0]
        with self._token_lock:
            cached = self._tokens.get(product)
            if cached and cached[1] - self._margin > self._clock():
                return cached[0]
            creds = self._require(product)
            response = self._http.request(
                "POST",
                f"/{product}/token/",
                headers={"Authorization": basic_auth(creds.api_user, creds.api_key), "Ocp-Apim-Subscription-Key": creds.subscription_key},
                idempotent=True,
            )
            body = response.body if isinstance(response.body, dict) else {}
            token = body.get("access_token")
            if not isinstance(token, str):
                token = None
            if response.status != 200 or not token:
                raise MomoError(
                    "AUTHENTICATION_FAILED",
                    f"Could not get an MTN {product} token (HTTP {response.status}). Check the subscription key, API user and API key.",
                    provider=self.name,
                    http_status=response.status,
                    raw=response.body,
                )
            self._tokens[product] = (token, self._clock() + float(body.get("expires_in") or 3600))
            return str(token)

    def _error(self, response: HttpResponse, context: str) -> MomoError:
        body = response.body if isinstance(response.body, dict) else {}
        provider_code = body.get("code") if isinstance(body.get("code"), str) else None
        code = _ERROR_CODES.get(provider_code or "", "UNKNOWN")
        if code == "UNKNOWN":
            if response.status in (401, 403):
                code = "AUTHENTICATION_FAILED"
            elif response.status == 404:
                code = "NOT_FOUND"
            elif response.status == 400:
                code = "INVALID_REQUEST"
            elif response.status == 409:
                code = "DUPLICATE_REFERENCE"
            elif response.status >= 500:
                code = "PROVIDER_UNAVAILABLE"
        detail = body.get("message") or provider_code or response.text[:200]
        return MomoError(
            code,
            f"{context}: HTTP {response.status}" + (f" ({detail})" if detail else ""),
            provider=self.name,
            http_status=response.status,
            provider_code=provider_code,
            retryable=code == "PROVIDER_UNAVAILABLE",
            raw=response.body,
        )


def provision_mtn_sandbox_user(
    *,
    subscription_key: str,
    callback_host: str,
    api_user: Optional[str] = None,
    transport: Transport = urllib_transport,
    base_url: str = MTN_SANDBOX_URL,
) -> Dict[str, str]:
    """Create an API user and key in MTN's sandbox. In production, use the partner portal instead."""
    http = HttpClient(provider="mtn", base_url=base_url, transport=transport, retry=RetryOptions(retries=0))
    user = api_user or new_reference()
    headers = {"Ocp-Apim-Subscription-Key": subscription_key}
    created = http.request("POST", "/v1_0/apiuser", headers={**headers, "X-Reference-Id": user}, body={"providerCallbackHost": callback_host})
    if created.status != 201:
        raise MomoError("AUTHENTICATION_FAILED", f"Could not create sandbox API user (HTTP {created.status})", provider="mtn", http_status=created.status, raw=created.body)
    key = http.request("POST", f"/v1_0/apiuser/{user}/apikey", headers=headers)
    api_key = key.body.get("apiKey") if isinstance(key.body, dict) else None
    if key.status != 201 or not api_key:
        raise MomoError("AUTHENTICATION_FAILED", f"Could not create sandbox API key (HTTP {key.status})", provider="mtn", http_status=key.status, raw=key.body)
    return {"api_user": user, "api_key": api_key}
