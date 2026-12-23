// Charge a test wallet in MTN's sandbox and wait for the result.
//
//   npm run build
//   MTN_COLLECTION_SUBSCRIPTION_KEY=... MTN_API_USER=... MTN_API_KEY=... node examples/sandbox-collect.mjs 0241234567
//
// No API user yet? Run examples/sandbox-provision.mjs first.
import { MomoClient, MtnMomoProvider, isMomoError } from "../dist/src/index.js";

const phone = process.argv[2] ?? "0241234567";

const mtn = new MtnMomoProvider({
  environment: "sandbox",
  collection: {
    subscriptionKey: requireEnv("MTN_COLLECTION_SUBSCRIPTION_KEY"),
    apiUser: requireEnv("MTN_API_USER"),
    apiKey: requireEnv("MTN_API_KEY"),
  },
});
const client = new MomoClient({ providers: { mtn } });

try {
  const payment = await client.collect({ amount: "5.00", phone, network: "mtn", description: "Sandbox test" });
  console.log(`Prompt sent. Reference ${payment.reference}, status ${payment.status}`);
  const final = await client.waitForCompletion(payment.reference, { network: "mtn", intervalMs: 3000, timeoutMs: 60000 });
  console.log(`Final status: ${final.status}${final.failureReason ? ` (${final.failureReason})` : ""}`);
} catch (error) {
  if (isMomoError(error)) console.error(`${error.code}: ${error.message}`);
  else throw error;
  process.exitCode = 1;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}`);
    process.exit(1);
  }
  return value;
}
