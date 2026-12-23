// A dependency-free webhook receiver for Paystack and MTN, using node:http.
// The same pattern works in Express (use express.raw() for the Paystack route) or Fastify.
//
//   PAYSTACK_WEBHOOK_SECRET=whsec_... MTN_COLLECTION_SUBSCRIPTION_KEY=... MTN_API_USER=... MTN_API_KEY=... node examples/webhook-server.mjs
import { createServer } from "node:http";
import { MtnMomoProvider, confirmMtnCallback, isMomoError, verifyPaystackWebhook } from "../dist/src/index.js";

const mtn = new MtnMomoProvider({
  environment: "sandbox",
  collection: {
    subscriptionKey: process.env.MTN_COLLECTION_SUBSCRIPTION_KEY ?? "",
    apiUser: process.env.MTN_API_USER ?? "",
    apiKey: process.env.MTN_API_KEY ?? "",
  },
});

// Replace with a lookup in your own database.
const knownReferences = new Set();
const fulfil = (result) => console.log(`Payment ${result.reference} is ${result.status}`);

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks);

  try {
    if (req.method === "POST" && req.url === "/webhooks/paystack") {
      const event = verifyPaystackWebhook(rawBody, req.headers, { signingSecret: process.env.PAYSTACK_WEBHOOK_SECRET });
      console.log(`Verified Paystack event ${event.event}`);
      // Acknowledge fast, then re-verify the transaction before giving value.
      res.writeHead(200).end();
      return;
    }
    // MTN calls back with PUT or POST depending on the product; accept both.
    if ((req.method === "PUT" || req.method === "POST") && req.url === "/webhooks/mtn") {
      res.writeHead(200).end();
      // MTN callbacks are unsigned: ask MTN for the real status instead of trusting the body.
      const result = await confirmMtnCallback(rawBody, (ref) => mtn.getStatus(ref), (ref) => knownReferences.has(ref));
      fulfil(result);
      return;
    }
    res.writeHead(404).end();
  } catch (error) {
    if (isMomoError(error)) {
      console.warn(`Rejected webhook: ${error.code}`);
      if (!res.headersSent) res.writeHead(error.code === "INVALID_SIGNATURE" ? 401 : 400).end();
    } else {
      console.error(error);
      if (!res.headersSent) res.writeHead(500).end();
    }
  }
}).listen(3000, () => console.log("Listening on http://localhost:3000"));
