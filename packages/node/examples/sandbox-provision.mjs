// Create an MTN sandbox API user and key from your sandbox subscription key.
//
//   MTN_COLLECTION_SUBSCRIPTION_KEY=... node examples/sandbox-provision.mjs webhook.example.com
import { provisionMtnSandboxUser } from "../dist/src/index.js";

const subscriptionKey = process.env.MTN_COLLECTION_SUBSCRIPTION_KEY;
if (!subscriptionKey) {
  console.error("Set MTN_COLLECTION_SUBSCRIPTION_KEY (from momodeveloper.mtn.com > Profile > Subscriptions)");
  process.exit(1);
}
const { apiUser, apiKey } = await provisionMtnSandboxUser({
  subscriptionKey,
  callbackHost: process.argv[2] ?? "webhook.example.com",
});
console.log(`MTN_API_USER=${apiUser}`);
console.log(`MTN_API_KEY=${apiKey}`);
console.log("Store the key now: MTN cannot show it again.");
