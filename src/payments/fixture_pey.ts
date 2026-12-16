import { centsToMxn, type CreateLinkInput, type CreatePnInput, type CreateQrInput, type PeyBankAccount, type PeyClient, type PeyPaymentLink, type PeyTransaction, type RegisterBankAccountInput, PeyError } from "./pey_client";
import { isValidClabe } from "./clabe";
import { signStandardWebhook } from "./standard_webhooks";

/**
 * FIXTURE pey: an in-memory stand-in that follows the documented behaviour of the real API
 * (QR payable more than once until it expires, push notifications with a transactionId,
 * transactions PENDING -> PAID, webhooks signed with Standard Webhooks). It moves no money.
 * `live` is false, and the server pins a database to fixture mode so its records can never be
 * mixed with real ones.
 */
export class FixturePeyClient implements PeyClient {
  readonly live = false;
  private n = 0;
  readonly qrs = new Map<string, CreateQrInput & { createdAt: number }>();
  readonly pns = new Map<string, CreatePnInput>();
  readonly txs = new Map<string, PeyTransaction & { qr?: string; link?: string }>();
  readonly links = new Map<string, CreateLinkInput & { status: PeyPaymentLink["status"] }>();
  readonly bankAccounts = new Map<string, PeyBankAccount>();
  /** Test hooks: make the next create call fail in a given way. */
  failNext: null | "REJECTED" | "UNKNOWN_OUTCOME" = null;
  unavailable = false;

  private id(prefix: string) {
    return `${prefix}${Date.now().toString(36)}${(++this.n).toString(36).padStart(6, "0")}`.toUpperCase();
  }

  private maybeFail() {
    const f = this.failNext;
    this.failNext = null;
    if (f === "REJECTED") throw new PeyError("REJECTED", 400, "INVALID_PARAMETER", "fixture rejection");
    if (f === "UNKNOWN_OUTCOME") throw new PeyError("UNKNOWN_OUTCOME", null, null, "fixture timeout");
  }

  async createQr(i: CreateQrInput) {
    this.maybeFail();
    if (i.expirationS !== 0 && i.expirationS < 360) throw new PeyError("REJECTED", 400, "INVALID_PARAMETER", "Expiration must be 0 (no expiration) or at least 360 seconds (6 minutes)");
    if (i.concept.length > 40 || !/^[0-9]{1,7}$/.test(i.numRef)) throw new PeyError("REJECTED", 400, "INVALID_PARAMETER", "bad concept/numRef");
    const id = this.id("fxqr");
    this.qrs.set(id, { ...i, createdAt: Date.now() });
    const qrString = `FIXTURE-CODI|${id}|${centsToMxn(i.amountCents).toFixed(2)}|${i.numRef}`;
    return { id, qrString, qrImage: fixtureQrSvgDataUri(qrString) };
  }

  async createPushNotification(i: CreatePnInput) {
    this.maybeFail();
    const transactionId = this.id("fxtx");
    this.pns.set(transactionId, i);
    this.txs.set(transactionId, { id: transactionId, status: "PENDING", amount: centsToMxn(i.amountCents), currency: "MXN", paymentMethod: "CODI", payableType: "API_CODI_PN" });
    return { transactionId, codiId: "0".repeat(20) };
  }

  async getTransaction(id: string) {
    if (this.unavailable) throw new PeyError("UNAVAILABLE", 503, "SERVICE_UNAVAILABLE", "fixture unavailable");
    return this.txs.get(id) ?? null;
  }

  async listQrTransactions(idc: string) {
    if (this.unavailable) throw new PeyError("UNAVAILABLE", 503, "SERVICE_UNAVAILABLE", "fixture unavailable");
    return [...this.txs.values()].filter((t) => t.qr === idc);
  }

  async createPaymentLink(i: CreateLinkInput) {
    this.maybeFail();
    if (!(i.amountCents > 0)) throw new PeyError("REJECTED", 400, "INVALID_AMOUNT", "Amount must be greater than 0");
    if (i.clientReferenceId.length > 255) throw new PeyError("REJECTED", 400, "INVALID_CLIENT_REFERENCE_ID", "clientReferenceId too long");
    // pey requires https; the fixture also accepts http so a laptop demo works. Live mode never reaches here.
    if (!/^https?:\/\//.test(i.successUrl) || !/^https?:\/\//.test(i.backUrl)) throw new PeyError("REJECTED", 400, "INVALID_URL", "Success URL and back URL must use HTTPS");
    const id = this.id("fxpl");
    this.links.set(id, { ...i, status: "PENDING" });
    return { id, url: `fixture://pey/payment-link/${id}` };
  }

  async getPaymentLink(id: string): Promise<PeyPaymentLink | null> {
    if (this.unavailable) throw new PeyError("UNAVAILABLE", 503, "SERVICE_UNAVAILABLE", "fixture unavailable");
    const l = this.links.get(id);
    if (!l) return null;
    const txs = [...this.txs.values()].filter((t) => t.link === id && t.status === "PAID");
    return {
      id, clientReferenceId: l.clientReferenceId, isMultiplePayments: false,
      amount: centsToMxn(l.amountCents), status: l.status, remainingAmount: l.status === "PAID" ? 0 : centsToMxn(l.amountCents),
      transactions: txs.map((t) => ({ transactionId: t.id, paymentMethod: t.paymentMethod, amount: t.amount, amountBreakdown: t.amountBreakdown })),
    };
  }

  async registerBankAccount(i: RegisterBankAccountInput): Promise<PeyBankAccount> {
    this.maybeFail();
    if (!isValidClabe(i.clabe)) throw new PeyError("REJECTED", 400, "INVALID_CLABE", "clabe is not valid");
    const acct: PeyBankAccount = {
      id: this.id("fxba"),
      alias: i.alias,
      name: i.name,
      clabe: i.clabe,
      entity: i.entity,
      ...(i.taxId ? { taxId: i.taxId } : {}),
      codiStatus: "PENDING",
    };
    this.bankAccounts.set(acct.id, acct);
    return acct;
  }

  async getBankAccount(id: string): Promise<PeyBankAccount | null> {
    if (this.unavailable) throw new PeyError("UNAVAILABLE", 503, "SERVICE_UNAVAILABLE", "fixture unavailable");
    return this.bankAccounts.get(id) ?? null;
  }

  activateBankAccount(id: string, status: PeyBankAccount["codiStatus"] = "ACTIVE") {
    const existing = this.bankAccounts.get(id) ?? { id, codiStatus: status };
    existing.codiStatus = status;
    this.bankAccounts.set(id, existing);
    return existing;
  }

  /** Simulate a payer completing pey's hosted page (CARD by default). Returns the webhook pey would send. */
  payLink(linkId: string, secret: string, opts: { method?: "CARD" | "CODI"; amountCents?: number; webhookId?: string } = {}) {
    const l = this.links.get(linkId);
    if (!l) throw new Error("unknown fixture payment link");
    const cents = opts.amountCents ?? l.amountCents;
    const tx: PeyTransaction & { link?: string } = {
      id: this.id("fxtx"), status: "PAID", amount: centsToMxn(cents), amountBreakdown: { base: centsToMxn(cents), tip: 0, fee: 0 },
      currency: "MXN", paymentMethod: opts.method ?? "CARD", payableType: "PAYMENT_LINK", payableId: linkId, datePaid: Math.floor(Date.now() / 1000), link: linkId,
    };
    this.txs.set(tx.id, tx);
    l.status = "PAID";
    const event = {
      apiKeyId: "FIXTURE", type: "payment_link.status_updated", paymentLinkId: linkId, status: "PAID", clientReferenceId: l.clientReferenceId, remainingAmount: 0,
      transactions: [{ transactionId: tx.id, paymentMethod: tx.paymentMethod, datePaid: tx.datePaid, amount: tx.amount, amountBreakdown: tx.amountBreakdown, metadata: { externalMetadata: l.metadata } }],
    };
    return { transactionId: tx.id, ...this.webhook(event, secret, opts.webhookId) };
  }

  /** Simulate the payer's bank paying a QR. Returns the webhook pey would send. */
  payQr(idc: string, secret: string, opts: { amountCents?: number; webhookId?: string; at?: number } = {}) {
    const qr = this.qrs.get(idc);
    if (!qr) throw new Error("unknown fixture QR");
    if (qr.expirationS && Date.now() > qr.createdAt + qr.expirationS * 1000) throw new Error("fixture QR expired");
    const cents = opts.amountCents ?? qr.amountCents;
    const tx: PeyTransaction & { qr?: string } = {
      id: this.id("fxtx"), status: "PAID", amount: centsToMxn(cents), amountBreakdown: { base: centsToMxn(cents), tip: 0, fee: 0 },
      currency: "MXN", paymentMethod: "CODI", payableType: "API_CODI_QR", datePaid: Math.floor(Date.now() / 1000), qr: idc,
    };
    this.txs.set(tx.id, tx);
    const event = {
      type: "codi.qr.payment_received", amount: tx.amount, apiKeyId: "FIXTURE", bankAccountId: qr.bankAccountId, codiQrId: idc,
      concept: qr.concept, datePaid: tx.datePaid, metadata: { externalMetadata: qr.metadata }, numRef: qr.numRef, transactionId: tx.id,
    };
    return { transactionId: tx.id, ...this.webhook(event, secret, opts.webhookId, opts.at) };
  }

  /** Simulate the payer approving a push notification. */
  payPn(transactionId: string, secret: string, opts: { webhookId?: string; at?: number } = {}) {
    const pn = this.pns.get(transactionId);
    const tx = this.txs.get(transactionId);
    if (!pn || !tx) throw new Error("unknown fixture push notification");
    tx.status = "PAID";
    tx.datePaid = Math.floor(Date.now() / 1000);
    tx.amountBreakdown = { base: tx.amount, tip: 0, fee: 0 };
    const event = {
      type: "codi.pn.payment_received", amount: tx.amount, apiKeyId: "FIXTURE", bankAccountId: pn.bankAccountId, concept: pn.concept,
      datePaid: tx.datePaid, metadata: { externalMetadata: pn.metadata }, numRef: pn.numRef, transactionId,
    };
    return { transactionId, ...this.webhook(event, secret, opts.webhookId, opts.at) };
  }

  webhook(event: unknown, secret: string, webhookId?: string, at?: number) {
    const body = JSON.stringify(event);
    const id = webhookId ?? `msg_${crypto.randomUUID().replaceAll("-", "")}`;
    const ts = at ?? Math.floor(Date.now() / 1000);
    const headers = new Headers({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signStandardWebhook(secret, id, ts, body), "content-type": "application/json" });
    return { body, headers };
  }
}

/** A clearly-labelled placeholder image: fixture QRs are not scannable by any bank app. */
function fixtureQrSvgDataUri(text: string): string {
  const cells: string[] = [];
  let h = 2166136261;
  for (let i = 0; i < 21 * 21; i++) {
    h = Math.imul(h ^ text.charCodeAt(i % text.length) ^ i, 16777619) >>> 0;
    if (h & 1) cells.push(`<rect x="${(i % 21) * 10 + 10}" y="${Math.floor(i / 21) * 10 + 10}" width="10" height="10"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 230 260"><rect width="230" height="260" fill="#fff"/><g fill="#999">${cells.join("")}</g><text x="115" y="250" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#b00">FIXTURE · NO ES COBRO REAL</text></svg>`;
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}
