"""A dependency-free webhook receiver for Paystack and MTN using http.server.

The same calls work in Flask (request.get_data()), Django (request.body) or FastAPI (await request.body()).

    PAYSTACK_WEBHOOK_SECRET=whsec_... MTN_COLLECTION_SUBSCRIPTION_KEY=... MTN_API_USER=... MTN_API_KEY=... python examples/webhook_server.py
"""

import os
from http.server import BaseHTTPRequestHandler, HTTPServer

from momo_ghana import MomoError, MtnCredentials, MtnMomoProvider, confirm_mtn_callback, verify_paystack_webhook

mtn = MtnMomoProvider(
    environment="sandbox",
    collection=MtnCredentials(
        subscription_key=os.environ.get("MTN_COLLECTION_SUBSCRIPTION_KEY", ""),
        api_user=os.environ.get("MTN_API_USER", ""),
        api_key=os.environ.get("MTN_API_KEY", ""),
    ),
)
KNOWN_REFERENCES: set = set()  # replace with a lookup in your database


class Handler(BaseHTTPRequestHandler):
    def _body(self) -> bytes:
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def do_POST(self) -> None:  # noqa: N802
        body = self._body()
        try:
            if self.path == "/webhooks/paystack":
                event = verify_paystack_webhook(body, dict(self.headers), signing_secret=os.environ.get("PAYSTACK_WEBHOOK_SECRET"))
                print("Verified Paystack event", event["event"])
                self._reply(200)  # then re-verify the transaction before giving value
            elif self.path == "/webhooks/mtn":
                self._reply(200)
                # MTN callbacks are unsigned: ask MTN for the real status.
                result = confirm_mtn_callback(body, mtn.get_status, KNOWN_REFERENCES.__contains__)
                print(f"Payment {result.reference} is {result.status}")
            else:
                self._reply(404)
        except MomoError as error:
            print("Rejected webhook:", error.code)
            self._reply(401 if error.code == "INVALID_SIGNATURE" else 400)

    do_PUT = do_POST  # MTN may call back with PUT

    def _reply(self, status: int) -> None:
        if not getattr(self, "_replied", False):
            self._replied = True
            self.send_response(status)
            self.end_headers()


if __name__ == "__main__":
    print("Listening on http://localhost:3001")
    HTTPServer(("127.0.0.1", 3001), Handler).serve_forever()
