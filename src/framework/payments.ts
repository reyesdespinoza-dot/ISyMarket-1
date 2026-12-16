import type { DB } from "../core/db";
import { conflict, invalid } from "../core/util";
import { requireNewLinksEnabled } from "../payments/link_guard";
import type { PaymentsConfig, PaymentsMode } from "../payments/payments";
import { resolvePayoutEligibility } from "../payments/payout_policy";
import { verifyStandardWebhook } from "../payments/standard_webhooks";
import type { PeyClient, PeyTransaction } from "../payments/pey_client";

/*
 Payment Adapter Interface v1 (`isymarket.payment-adapter/v1`).

 Decouples ISyMarket's commerce core from any single payment rail while strictly preserving the
 platform's non-custodial, server-verified settlement invariants:
   - No adapter can confirm a payment on client testimony alone.
   - Confirmation requires cryptographic webhook verification + authoritative provider lookup.
   - Payout eligibility checks (e.g. Pey API terms §3.3 / §5.4) remain explicit and enforceable.
*/

export interface PaymentAdapterCapabilities {
  id: string;
  display_name: string;
  mode: PaymentsMode;
  live: boolean;
  currencies: readonly string[];
  methods: readonly ("QR" | "PN" | "LINK")[];
  non_custodial: true;
  requires_authoritative_recheck: true;
}

export interface PayoutEligibilityResult {
  eligible: boolean;
  route: "OWN_ACCOUNT" | "PLATFORM_5_4" | "NONE";
  bankAccountId?: string;
  reason?: string;
}

export interface ChargeCreateInput {
  method: "QR" | "PN" | "LINK";
  amountCents: number;
  concept: string;
  expirationS: number;
  numRef: string;
  bankAccountId?: string;
  phoneNumber?: string;
  returnUrl?: string;
  metadata: Record<string, string>;
}

export interface ChargeCreateResult {
  externalId: string;
  qrString?: string;
  qrImage?: string;
  checkoutUrl?: string;
}

export interface WebhookVerifyResult {
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

export interface PaymentAdapter {
  readonly id: string;
  capabilities(): PaymentAdapterCapabilities;
  validatePayoutEligibility(db: DB, beneficiaryUserId: string, providerId: string): PayoutEligibilityResult;
  createCharge(input: ChargeCreateInput): Promise<ChargeCreateResult>;
  verifyWebhook(rawBody: string, headers: Record<string, string | undefined>): WebhookVerifyResult;
  fetchAuthoritativeStatus(transactionId: string): Promise<PeyTransaction | null>;
}

/** Built-in Pey / CoDi adapter wrapping the existing PeyClient and §3.3 / §5.4 compliance rules. */
export class PeyPaymentAdapter implements PaymentAdapter {
  readonly id = "pey";
  constructor(private readonly cfg: PaymentsConfig) {}

  capabilities(): PaymentAdapterCapabilities {
    const enabled = this.cfg.mode !== "off" && Boolean(this.cfg.client);
    return {
      id: this.id,
      display_name: "pey (CoDi & Payment Link)",
      mode: this.cfg.mode,
      live: this.cfg.mode === "live",
      currencies: ["MXN"],
      methods: !enabled ? [] : this.cfg.pauseNewLinks ? ["QR", "PN"] : ["QR", "PN", "LINK"],
      non_custodial: true,
      requires_authoritative_recheck: true,
    };
  }

  validatePayoutEligibility(db: DB, beneficiaryUserId: string, providerId: string): PayoutEligibilityResult {
    return resolvePayoutEligibility(db, this.cfg, beneficiaryUserId, providerId);
  }

  private requireClient(): PeyClient {
    if (this.cfg.mode === "off" || !this.cfg.client) {
      throw conflict("payments adapter 'pey' is disabled", "PAYMENTS_DISABLED");
    }
    return this.cfg.client;
  }

  async createCharge(input: ChargeCreateInput): Promise<ChargeCreateResult> {
    const client = this.requireClient();
    if (input.method === "QR") {
      const r = await client.createQr({
        amountCents: input.amountCents,
        concept: input.concept,
        expirationS: input.expirationS,
        numRef: input.numRef,
        bankAccountId: input.bankAccountId,
        metadata: input.metadata,
      });
      return { externalId: r.id, qrString: r.qrString, qrImage: r.qrImage ?? undefined };
    }
    if (input.method === "PN") {
      if (!input.phoneNumber) throw invalid("phoneNumber required for PN charge");
      const r = await client.createPushNotification({
        amountCents: input.amountCents,
        concept: input.concept,
        expirationS: Math.max(360, input.expirationS),
        numRef: input.numRef,
        bankAccountId: input.bankAccountId,
        phoneNumber: input.phoneNumber,
        metadata: input.metadata,
      });
      return { externalId: r.transactionId };
    }
    if (input.method === "LINK") {
      requireNewLinksEnabled(this.cfg.pauseNewLinks);
      if (!input.returnUrl) throw invalid("returnUrl required for LINK charge");
      const r = await client.createPaymentLink({
        amountCents: input.amountCents,
        successUrl: input.returnUrl,
        backUrl: input.returnUrl,
        clientReferenceId: input.numRef,
        metadata: input.metadata,
      });
      return { externalId: r.id, checkoutUrl: r.url };
    }
    throw invalid(`unsupported charge method: ${String(input.method)}`);
  }

  verifyWebhook(rawBody: string, headers: Record<string, string | undefined>): WebhookVerifyResult {
    const h = {
      id: headers["webhook-id"] ?? headers["svix-id"] ?? null,
      timestamp: headers["webhook-timestamp"] ?? headers["svix-timestamp"] ?? null,
      signature: headers["webhook-signature"] ?? headers["svix-signature"] ?? null,
    };
    const verified = verifyStandardWebhook(this.cfg.webhookSecret, rawBody, h);
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    return {
      eventId: verified.id,
      eventType: String(parsed.type ?? parsed.event ?? "unknown"),
      payload: parsed,
    };
  }

  async fetchAuthoritativeStatus(transactionId: string): Promise<PeyTransaction | null> {
    return this.requireClient().getTransaction(transactionId);
  }
}

export class PaymentAdapterRegistry {
  private readonly adapters = new Map<string, PaymentAdapter>();

  register(adapter: PaymentAdapter) {
    if (!/^[a-z0-9_-]{2,32}$/.test(adapter.id)) {
      throw invalid(`invalid payment adapter id: ${adapter.id}`);
    }
    this.adapters.set(adapter.id, adapter);
    return adapter.capabilities();
  }

  get(id: string): PaymentAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): PaymentAdapterCapabilities[] {
    return [...this.adapters.values()].map((a) => a.capabilities());
  }
}
