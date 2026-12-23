import { MomoError } from "./errors.js";
import { parsePhone } from "./phone.js";
import type { CollectRequest, DisburseRequest, Network, PaymentProvider, PaymentResult } from "./types.js";

export interface MomoClientOptions {
  /**
   * Which provider handles each network. You can mix them, for example MTN direct for MTN
   * wallets and Paystack for Telecel and AT.
   */
  providers: Partial<Record<Network, PaymentProvider>>;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface WaitOptions {
  network: Network;
  /** Time between status checks. Default 5000 ms. */
  intervalMs?: number;
  /** Give up after this long and return the last (pending) result. Default 180000 ms, Paystack's approval window. */
  timeoutMs?: number;
  /** Stop when this returns true. Defaults to stopping on "successful" or "failed". */
  isDone?: (result: PaymentResult) => boolean;
}

/** Routes each payment to the right provider based on the customer's network. */
export class MomoClient {
  private readonly providers: Partial<Record<Network, PaymentProvider>>;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: MomoClientOptions) {
    if (!options?.providers || Object.keys(options.providers).length === 0) {
      throw new MomoError("INVALID_REQUEST", "Configure at least one provider");
    }
    for (const [network, provider] of Object.entries(options.providers) as [Network, PaymentProvider][]) {
      if (provider && !provider.networks.includes(network)) {
        throw new MomoError("INVALID_REQUEST", `Provider "${provider.name}" does not support the ${network} network`);
      }
    }
    this.providers = { ...options.providers };
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Networks that have a provider configured. */
  get networks(): Network[] {
    return (Object.keys(this.providers) as Network[]).filter((network) => this.providers[network]);
  }

  /** The provider configured for a network. */
  providerFor(network: Network): PaymentProvider {
    const provider = this.providers[network];
    if (!provider) {
      throw new MomoError("UNSUPPORTED_NETWORK", `No provider configured for ${network}`);
    }
    return provider;
  }

  /** Charge a customer's wallet. The network comes from `request.network` or the number's prefix. */
  async collect(request: CollectRequest): Promise<PaymentResult> {
    const network = this.resolveNetwork(request.phone, request.network);
    return this.providerFor(network).collect({ ...request, network });
  }

  async getStatus(reference: string, options: { network: Network }): Promise<PaymentResult> {
    return this.providerFor(options.network).getStatus(reference);
  }

  async submitOtp(reference: string, otp: string, options: { network: Network }): Promise<PaymentResult> {
    const provider = this.providerFor(options.network);
    if (!provider.submitOtp) {
      throw new MomoError("NOT_SUPPORTED", `Provider "${provider.name}" does not use OTPs`, { provider: provider.name });
    }
    return provider.submitOtp(reference, otp);
  }

  async disburse(request: DisburseRequest): Promise<PaymentResult> {
    const network = this.resolveNetwork(request.phone, request.network);
    const provider = this.providerFor(network);
    if (!provider.disburse) {
      throw new MomoError("NOT_SUPPORTED", `Provider "${provider.name}" does not support payouts yet`, { provider: provider.name });
    }
    return provider.disburse({ ...request, network });
  }

  async getDisbursementStatus(reference: string, options: { network: Network }): Promise<PaymentResult> {
    const provider = this.providerFor(options.network);
    if (!provider.getDisbursementStatus) {
      throw new MomoError("NOT_SUPPORTED", `Provider "${provider.name}" does not support payouts yet`, { provider: provider.name });
    }
    return provider.getDisbursementStatus(reference);
  }

  /**
   * Poll until a payment finishes or the timeout passes. Prefer webhooks in production;
   * this is for scripts, CLIs and as a fallback when a webhook does not arrive.
   */
  async waitForCompletion(reference: string, options: WaitOptions): Promise<PaymentResult> {
    const interval = options.intervalMs ?? 5_000;
    const timeout = options.timeoutMs ?? 180_000;
    const isDone = options.isDone ?? ((r: PaymentResult) => r.status === "successful" || r.status === "failed");
    let waited = 0;
    let result = await this.getStatus(reference, { network: options.network });
    while (!isDone(result) && waited + interval <= timeout) {
      await this.sleep(interval);
      waited += interval;
      result = await this.getStatus(reference, { network: options.network });
    }
    return result;
  }

  private resolveNetwork(phone: string, network?: Network): Network {
    if (network) return network;
    const detected = parsePhone(phone).network;
    if (!detected) {
      throw new MomoError("UNSUPPORTED_NETWORK", `Could not tell the mobile money network for ${phone}. Pass \`network\`.`);
    }
    return detected;
  }
}
