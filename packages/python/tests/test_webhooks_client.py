import hashlib
import hmac
import json

import pytest

from momo_ghana import MomoClient, MomoError, PaymentResult, confirm_mtn_callback, parse_mtn_callback, verify_paystack_webhook

BODY = json.dumps({"event": "charge.success", "data": {"reference": "r1", "status": "success", "amount": 1000}})


def sign(secret: str, payload: str) -> str:
    return hmac.new(secret.encode(), payload.encode(), hashlib.sha512).hexdigest()


def test_paystack_current_signature():
    t = 1_766_000_000
    sig = sign("whsec_test", f"{t}.{BODY}")
    headers = {"Paystack-Signature": f"t={t},v1=old:{'0' * 128},v1=new:{sig}"}
    assert verify_paystack_webhook(BODY.encode(), headers, signing_secret="whsec_test", now=lambda: t + 10)["event"] == "charge.success"


@pytest.mark.parametrize(
    "body,header,now_offset",
    [(BODY, "t={t},v1=k:{sig}", 301), (BODY.replace("1000", "9000"), "t={t},v1=k:{sig}", 0), (BODY, "t={t}", 0)],
)
def test_paystack_rejects(body, header, now_offset):
    t = 1_766_000_000
    sig = sign("whsec_test", f"{t}.{BODY}")
    with pytest.raises(MomoError) as info:
        verify_paystack_webhook(body, {"paystack-signature": header.format(t=t, sig=sig)}, signing_secret="whsec_test", now=lambda: t + now_offset)
    assert info.value.code == "INVALID_SIGNATURE"


def test_paystack_legacy_signature():
    sig = sign("sk_test_abc", BODY)
    assert verify_paystack_webhook(BODY, {"X-Paystack-Signature": sig}, secret_key="sk_test_abc")["event"] == "charge.success"
    with pytest.raises(MomoError):
        verify_paystack_webhook(BODY, {"x-paystack-signature": sig[:-1] + ("1" if sig[-1] == "0" else "0")}, secret_key="sk_test_abc")
    with pytest.raises(MomoError):
        verify_paystack_webhook(BODY, {}, secret_key="sk_test_abc")


def result(reference: str, status: str, provider: str = "mtn", network: str = "mtn") -> PaymentResult:
    return PaymentResult(reference=reference, provider=provider, network=network, status=status, amount="1.00", currency="GHS", phone="")


def test_mtn_callback_is_confirmed_not_trusted():
    forged = {"externalId": "ORDER-5", "status": "SUCCESSFUL"}
    assert parse_mtn_callback(json.dumps(forged)).claimed_status == "SUCCESSFUL"
    assert confirm_mtn_callback(forged, lambda ref: result(ref, "pending")).status == "pending"
    with pytest.raises(MomoError) as info:
        confirm_mtn_callback(forged, lambda ref: result(ref, "pending"), lambda ref: False)
    assert info.value.code == "NOT_FOUND"
    with pytest.raises(MomoError):
        parse_mtn_callback({"status": "SUCCESSFUL"})


class Fake:
    def __init__(self, name, networks, statuses=()):
        self.name, self.networks, self.statuses, self.seen = name, tuple(networks), list(statuses), []

    def collect(self, **kwargs):
        self.seen.append(kwargs)
        return result(kwargs.get("reference") or "gen", "pending", self.name, kwargs["network"])

    def get_status(self, reference):
        return result(reference, self.statuses.pop(0) if self.statuses else "pending", self.name)


def test_routing():
    mtn, paystack = Fake("mtn", ["mtn"]), Fake("paystack", ["mtn", "telecel", "at"])
    client = MomoClient({"mtn": mtn, "telecel": paystack, "at": paystack})
    assert client.collect(amount=1, phone="0241234567").provider == "mtn"
    assert client.collect(amount=1, phone="0501234567").provider == "paystack"
    assert paystack.seen[0]["network"] == "telecel"
    assert client.collect(amount=1, phone="0241234567", network="at").provider == "paystack"


def test_routing_errors():
    client = MomoClient({"mtn": Fake("mtn", ["mtn"])})
    for call in (lambda: client.collect(amount=1, phone="0201234567"), lambda: client.collect(amount=1, phone="0231234567")):
        with pytest.raises(MomoError) as info:
            call()
        assert info.value.code == "UNSUPPORTED_NETWORK"
    with pytest.raises(MomoError) as info:
        client.disburse(amount=1, phone="0241234567")
    assert info.value.code == "NOT_SUPPORTED"
    with pytest.raises(MomoError):
        MomoClient({})
    with pytest.raises(MomoError):
        MomoClient({"telecel": Fake("mtn", ["mtn"])})


def test_wait_for_completion():
    slept = []
    client = MomoClient({"mtn": Fake("mtn", ["mtn"], ["pending", "pending", "successful"])}, sleep=slept.append)
    assert client.wait_for_completion("r", network="mtn", interval=1).status == "successful"
    assert slept == [1, 1]
    client = MomoClient({"mtn": Fake("mtn", ["mtn"])}, sleep=lambda s: None)
    assert client.wait_for_completion("r", network="mtn", interval=1, timeout=3).status == "pending"
