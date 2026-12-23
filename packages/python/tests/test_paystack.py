import pytest

from momo_ghana import MomoError, PaystackProvider

from .conftest import FakeTransport


def make(routes, no_sleep, **kwargs):
    t = FakeTransport(routes)
    return PaystackProvider(secret_key="sk_test_xxx", transport=t, sleep=no_sleep, **kwargs), t


def pay_offline(call):
    return 200, {"status": True, "data": {"reference": call.body["reference"], "status": "pay_offline", "display_text": "Approve on your phone", "amount": 1050, "currency": "GHS"}}


@pytest.mark.parametrize("phone,code,network", [("0241234567", "mtn", "mtn"), ("0501234567", "vod", "telecel"), ("0271234567", "atl", "at")])
def test_charge_each_network(no_sleep, phone, code, network):
    p, t = make([("POST /charge", pay_offline)], no_sleep)
    r = p.collect(amount="10.50", phone=phone, email="buyer@example.com", reference=f"ref-{code}")
    assert (r.status, r.network, r.amount) == ("pending", network, "10.50")
    assert r.next_action.message == "Approve on your phone"
    body = t.calls[0].body
    assert body["amount"] == "1050" and body["currency"] == "GHS"
    assert body["mobile_money"] == {"phone": phone, "provider": code}
    assert t.calls[0].headers["authorization"] == "Bearer sk_test_xxx"


def test_otp_flow(no_sleep):
    p, t = make(
        [
            ("POST /charge", lambda c: (200, {"status": True, "data": {"reference": "r1", "status": "send_otp", "display_text": "Enter OTP", "amount": 500}})),
            ("POST /charge/submit_otp", lambda c: (200, {"status": True, "data": {"reference": "r1", "status": "pay_offline", "amount": 500}})),
        ],
        no_sleep,
    )
    first = p.collect(amount=5, phone="0201234567", email="a@b.co", reference="r1")
    assert first.status == "requires_action" and first.next_action.type == "submit_otp"
    assert p.submit_otp("r1", "123456").status == "pending"
    assert t.calls[-1].body == {"otp": "123456", "reference": "r1"}


def test_verify_reads_metadata(no_sleep):
    p, t = make(
        [
            (
                "GET /transaction/verify/order%201",
                lambda c: (
                    200,
                    {
                        "status": True,
                        "data": {
                            "id": 42,
                            "reference": "order 1",
                            "status": "success",
                            "amount": 2000,
                            "currency": "GHS",
                            "metadata": {"momo_ghana": {"phone": "233271234567", "network": "at"}},
                        },
                    },
                ),
            )
        ],
        no_sleep,
    )
    r = p.get_status("order 1")
    assert (r.status, r.network, r.phone, r.amount, r.provider_transaction_id) == ("successful", "at", "233271234567", "20.00", "42")


def test_failed(no_sleep):
    p, _ = make(
        [
            (
                "GET /transaction/verify/x",
                lambda c: (200, {"status": True, "data": {"reference": "x", "status": "abandoned", "gateway_response": "Customer did not approve", "amount": 100}}),
            )
        ],
        no_sleep,
    )
    r = p.get_status("x")
    assert r.status == "failed" and r.failure_reason == "Customer did not approve"


def test_email_required_or_derived(no_sleep):
    p, _ = make([], no_sleep)
    with pytest.raises(MomoError):
        p.collect(amount=1, phone="0241234567")
    p2, t = make([("POST /charge", pay_offline)], no_sleep, email_for_phone=lambda m: f"{m}@customers.example.com")
    p2.collect(amount=1, phone="0241234567", reference="r")
    assert t.calls[0].body["email"] == "233241234567@customers.example.com"


def test_bad_reference_rejected_locally(no_sleep):
    p, t = make([], no_sleep)
    with pytest.raises(MomoError):
        p.collect(amount=1, phone="0241234567", email="a@b.co", reference="order#1")
    assert t.calls == []


def test_duplicate_reference(no_sleep):
    p, _ = make(
        [
            ("POST /charge", lambda c: (400, {"status": False, "message": "Duplicate Transaction Reference"})),
            (
                "GET /transaction/verify/dup-1",
                lambda c: (
                    200,
                    {"status": True, "data": {"reference": "dup-1", "status": "ongoing", "amount": 300, "metadata": {"momo_ghana": {"phone": "233241234567", "network": "mtn"}}}},
                ),
            ),
        ],
        no_sleep,
    )
    assert p.collect(amount=3, phone="0241234567", email="a@b.co", reference="dup-1").status == "pending"
    with pytest.raises(MomoError) as info:
        p.collect(amount=4, phone="0241234567", email="a@b.co", reference="dup-1")
    assert info.value.code == "DUPLICATE_REFERENCE"


def test_auth_and_config(no_sleep):
    with pytest.raises(MomoError):
        PaystackProvider(secret_key="pk_test_123")
    p, _ = make([("POST /charge", lambda c: (401, {"status": False, "message": "Invalid key"}))], no_sleep)
    with pytest.raises(MomoError) as info:
        p.collect(amount=1, phone="0241234567", email="a@b.co")
    assert info.value.code == "AUTHENTICATION_FAILED"
    assert "sk_test_xxx" not in repr(p)


def test_limited_networks(no_sleep):
    p, _ = make([], no_sleep, networks=("telecel", "at"))
    with pytest.raises(MomoError) as info:
        p.collect(amount=1, phone="0241234567", email="a@b.co")
    assert info.value.code == "UNSUPPORTED_NETWORK"
