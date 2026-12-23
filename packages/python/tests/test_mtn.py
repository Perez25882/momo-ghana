import base64

import pytest

from momo_ghana import MomoError, MtnCredentials, MtnMomoProvider, provision_mtn_sandbox_user, to_provider_uuid

from .conftest import FakeTransport

CREDS = MtnCredentials(subscription_key="sub-key", api_user="11111111-1111-4111-8111-111111111111", api_key="api-key")


def token_ok(_call):
    return 200, {"access_token": "tok-1", "token_type": "access_token", "expires_in": 3600}


def make(routes, no_sleep, **kwargs):
    transport = FakeTransport(routes)
    return MtnMomoProvider(collection=CREDS, disbursement=CREDS, transport=transport, sleep=no_sleep, **kwargs), transport


def test_collect(no_sleep):
    mtn, t = make([("POST /collection/token/", token_ok), ("POST /collection/v1_0/requesttopay", lambda c: 202)], no_sleep)
    result = mtn.collect(amount="12.5", phone="024 123 4567", reference="ORDER-1", description="Order 1", callback_url="https://hooks.example.com/mtn")
    assert (result.status, result.reference, result.amount, result.currency, result.phone) == ("pending", "ORDER-1", "12.50", "EUR", "233241234567")
    token, rtp = t.calls
    assert token.headers["authorization"] == "Basic " + base64.b64encode(b"11111111-1111-4111-8111-111111111111:api-key").decode()
    assert rtp.url == "https://sandbox.momodeveloper.mtn.com/collection/v1_0/requesttopay"
    assert rtp.headers["x-reference-id"] == to_provider_uuid("ORDER-1")
    assert rtp.headers["x-target-environment"] == "sandbox"
    assert rtp.headers["x-callback-url"] == "https://hooks.example.com/mtn"
    assert rtp.headers["ocp-apim-subscription-key"] == "sub-key"
    assert rtp.body == {
        "amount": "12.50",
        "currency": "EUR",
        "externalId": "ORDER-1",
        "payer": {"partyIdType": "MSISDN", "partyId": "233241234567"},
        "payerMessage": "Order 1",
        "payeeNote": "Order 1",
    }


def test_production_defaults(no_sleep):
    mtn, t = make([("POST /collection/token/", token_ok), ("POST /collection/v1_0/requesttopay", lambda c: 202)], no_sleep, environment="production")
    assert mtn.collect(amount=1, phone="0551234567").currency == "GHS"
    assert t.calls[1].url.startswith("https://proxy.momoapi.mtn.com/")
    assert t.calls[1].headers["x-target-environment"] == "mtnghana"


def test_token_cache_and_refresh(no_sleep):
    now = [1000.0]
    count = [0]

    def token(_c):
        count[0] += 1
        return 200, {"access_token": f"tok-{count[0]}", "expires_in": 3600}

    mtn, _ = make([("POST /collection/token/", token), ("POST /collection/v1_0/requesttopay", lambda c: 202)], no_sleep, clock=lambda: now[0])
    mtn.collect(amount=1, phone="0241234567")
    mtn.collect(amount=1, phone="0241234567")
    assert count[0] == 1
    now[0] += 3550
    mtn.collect(amount=1, phone="0241234567")
    assert count[0] == 2


def test_401_refreshes_once(no_sleep):
    count, attempts = [0], [0]

    def token(_c):
        count[0] += 1
        return 200, {"access_token": f"tok-{count[0]}", "expires_in": 3600}

    def rtp(_c):
        attempts[0] += 1
        return (401, {"message": "expired"}) if attempts[0] == 1 else 202

    mtn, _ = make([("POST /collection/token/", token), ("POST /collection/v1_0/requesttopay", rtp)], no_sleep)
    assert mtn.collect(amount=1, phone="0241234567").status == "pending"
    assert count[0] == 2


def test_bad_credentials(no_sleep):
    mtn, _ = make([("POST /collection/token/", lambda c: (401, {"error": "login_failed"}))], no_sleep)
    with pytest.raises(MomoError) as info:
        mtn.collect(amount=1, phone="0241234567")
    assert info.value.code == "AUTHENTICATION_FAILED"


def test_rejects_other_networks_unless_ported(no_sleep):
    mtn, t = make([("POST /collection/token/", token_ok), ("POST /collection/v1_0/requesttopay", lambda c: 202)], no_sleep)
    with pytest.raises(MomoError) as info:
        mtn.collect(amount=1, phone="0201234567")
    assert info.value.code == "UNSUPPORTED_NETWORK"
    assert t.calls == []
    assert mtn.collect(amount=1, phone="0201234567", network="mtn").phone == "233201234567"


def test_status_mapping(no_sleep):
    bodies = {
        to_provider_uuid("A"): {"amount": "5", "currency": "EUR", "financialTransactionId": "987", "payer": {"partyId": "233241234567"}, "status": "SUCCESSFUL"},
        to_provider_uuid("B"): {"amount": "5", "currency": "EUR", "payer": {"partyId": "233241234567"}, "status": "PENDING"},
        to_provider_uuid("C"): {"amount": "5", "currency": "EUR", "payer": {"partyId": "233241234567"}, "status": "FAILED", "reason": "APPROVAL_REJECTED"},
        to_provider_uuid("D"): {"amount": "5", "currency": "EUR", "payer": {"partyId": "233241234567"}, "status": "FAILED", "reason": {"code": "NOT_ENOUGH_FUNDS"}},
    }
    mtn, _ = make([("POST /collection/token/", token_ok), ("GET /collection/v1_0/requesttopay/[^/]+", lambda c: (200, bodies[c.url.rsplit("/", 1)[1]]))], no_sleep)
    a = mtn.get_status("A")
    assert (a.status, a.provider_transaction_id, a.amount) == ("successful", "987", "5.00")
    assert mtn.get_status("B").status == "pending"
    assert mtn.get_status("C").failure_reason == "APPROVAL_REJECTED"
    assert mtn.get_status("D").failure_reason == "NOT_ENOUGH_FUNDS"


def test_duplicate_reference(no_sleep):
    xref = to_provider_uuid("ORDER-9")
    mtn, _ = make(
        [
            ("POST /collection/token/", token_ok),
            ("POST /collection/v1_0/requesttopay", lambda c: (409, {"code": "RESOURCE_ALREADY_EXIST"})),
            (f"GET /collection/v1_0/requesttopay/{xref}", lambda c: (200, {"amount": "20", "currency": "EUR", "payer": {"partyId": "233241234567"}, "status": "PENDING"})),
        ],
        no_sleep,
    )
    assert mtn.collect(amount="20", phone="0241234567", reference="ORDER-9").status == "pending"
    with pytest.raises(MomoError) as info:
        mtn.collect(amount="21", phone="0241234567", reference="ORDER-9")
    assert info.value.code == "DUPLICATE_REFERENCE"


def test_retries_network_errors_and_5xx(no_sleep):
    attempts = [0]

    def rtp(_c):
        attempts[0] += 1
        if attempts[0] == 1:
            return ConnectionResetError("reset")
        if attempts[0] == 2:
            return 503, {"code": "SERVICE_UNAVAILABLE"}
        return 202

    mtn, _ = make([("POST /collection/token/", token_ok), ("POST /collection/v1_0/requesttopay", rtp)], no_sleep)
    assert mtn.collect(amount=1, phone="0241234567", reference="R-1").status == "pending"
    assert attempts[0] == 3


def test_typed_errors(no_sleep):
    mtn, _ = make(
        [("POST /collection/token/", token_ok), ("POST /collection/v1_0/requesttopay", lambda c: (400, {"code": "INVALID_CURRENCY", "message": "Currency not supported."}))],
        no_sleep,
    )
    with pytest.raises(MomoError) as info:
        mtn.collect(amount=1, phone="0241234567", currency="USD")
    e = info.value
    assert (e.code, e.provider_code, e.http_status, e.retryable) == ("INVALID_REQUEST", "INVALID_CURRENCY", 400, False)


def test_disburse_balance_account(no_sleep):
    mtn, t = make(
        [
            ("POST /disbursement/token/", token_ok),
            ("POST /collection/token/", token_ok),
            ("POST /disbursement/v1_0/transfer", lambda c: 202),
            ("GET /disbursement/v1_0/transfer/[^/]+", lambda c: (200, {"amount": "3", "currency": "EUR", "payee": {"partyId": "233541234567"}, "status": "SUCCESSFUL"})),
            ("GET /collection/v1_0/account/balance", lambda c: (200, {"availableBalance": "1000", "currency": "EUR"})),
            ("GET /collection/v1_0/accountholder/msisdn/233241234567/active", lambda c: (200, {"result": True})),
        ],
        no_sleep,
    )
    assert mtn.disburse(amount=3, phone="0541234567", reference="P1").status == "pending"
    assert t.calls[1].body["payee"] == {"partyIdType": "MSISDN", "partyId": "233541234567"}
    assert mtn.get_disbursement_status("P1").status == "successful"
    assert mtn.get_balance()["available_balance"] == "1000"
    assert mtn.is_account_active("+233 24 123 4567") is True


def test_repr_hides_secrets(no_sleep):
    mtn, _ = make([], no_sleep)
    assert "api-key" not in repr(mtn)
    assert "api-key" not in repr(CREDS)


def test_provision_sandbox_user():
    t = FakeTransport(
        [
            ("POST /v1_0/apiuser", lambda c: 201),
            ("POST /v1_0/apiuser/[^/]+/apikey", lambda c: (201, {"apiKey": "generated-key"})),
        ]
    )
    user = provision_mtn_sandbox_user(subscription_key="sandbox-sub", callback_host="hooks.example.com", transport=t)
    assert user["api_key"] == "generated-key"
    assert t.calls[0].headers["x-reference-id"] == user["api_user"]
    assert t.calls[0].body == {"providerCallbackHost": "hooks.example.com"}
