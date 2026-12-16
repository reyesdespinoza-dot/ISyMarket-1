// pey API client. Only endpoints and fields documented at docs.pey.mx (snapshot:
// docs/pey-openapi.snapshot.json) are used. Amounts on the wire are MXN numbers; inside
// ISyMarket they are integer centavos.

export interface CreateQrInput {
  amountCents: number;
  concept: string; // <= 40 chars
  expirationS: number; // 0 or >= 360
  numRef: string; // ^[0-9]{1,7}$
  bankAccountId?: string;
  metadata: Record<string, string>;
}
export interface CreatePnInput extends Omit<CreateQrInput, "expirationS"> {
  phoneNumber: string; // ^[0-9]{10}$
  expirationS: number; // >= 360
}

export interface CreateLinkInput {
  amountCents: number;
  successUrl: string; // https (pey rejects anything else)
  backUrl: string; // https
  clientReferenceId: string; // <= 255
  metadata: Record<string, string>;
}

/** GET /payment-link/{id}. Card or CoDi, chosen by the payer on pey's hosted page. */
export interface PeyPaymentLink {
  id: string;
  clientReferenceId?: string;
  isMultiplePayments?: boolean;
  amount: number;
  status: "PENDING" | "PROCESSING" | "PAID" | "PARTIAL";
  remainingAmount?: number;
  transactions?: Array<{ transactionId: string; paymentMethod?: string; amount?: number; amountBreakdown?: { base?: number } }>;
}

export interface PeyTransaction {
  id: string;
  status: "PENDING" | "PAID";
  amount: number;
  amountBreakdown?: { base?: number; tip?: number; fee?: number };
  currency?: string;
  paymentMethod?: "CARD" | "CODI";
  payableType?: "PAYMENT_LINK" | "API_CODI_QR" | "API_CODI_PN";
  payableId?: string;
  datePaid?: number;
}

export interface RegisterBankAccountInput {
  alias: string;
  name: string;
  clabe: string;
  entity: "BUSINESS" | "PERSON";
  taxId?: string;
}

export interface PeyBankAccount {
  id: string;
  codiStatus: "PENDING" | "PROCESSING" | "ACTIVE" | "ERROR";
  alias?: string;
  name?: string;
  clabe?: string;
  entity?: "BUSINESS" | "PERSON";
  taxId?: string;
  errorMessage?: string;
}

export interface PeyClient {
  readonly live: boolean; // true only for the real HTTP client
  createQr(i: CreateQrInput): Promise<{ id: string; qrString: string; qrImage: string | null }>;
  createPushNotification(i: CreatePnInput): Promise<{ transactionId: string; codiId: string }>;
  getTransaction(id: string): Promise<PeyTransaction | null>;
  listQrTransactions(idc: string): Promise<PeyTransaction[]>;
  /** Payment links carry no bankAccountId: money goes to the account behind the API key. */
  createPaymentLink(i: CreateLinkInput): Promise<{ id: string; url: string }>;
  getPaymentLink(id: string): Promise<PeyPaymentLink | null>;
  registerBankAccount(i: RegisterBankAccountInput): Promise<PeyBankAccount>;
  getBankAccount(id: string): Promise<PeyBankAccount | null>;
}

export class PeyError extends Error {
  constructor(
    public readonly kind: "REJECTED" | "UNAVAILABLE" | "UNKNOWN_OUTCOME",
    public readonly httpStatus: number | null,
    public readonly peyType: string | null,
    message: string,
  ) {
    super(message);
  }
}

export const centsToMxn = (c: number) => Math.round(c) / 100;
export const mxnToCents = (m: number) => Math.round(m * 100);

export class HttpPeyClient implements PeyClient {
  readonly live = true;
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.pey.mx",
    private readonly timeoutMs = 15_000,
  ) {
    if (!apiKey) throw new Error("PEY_API_KEY missing");
  }

  private async req(method: string, path: string, body?: unknown, mutating = false): Promise<{ status: number; json: any }> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, {
        method,
        redirect: "error",
        headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", accept: "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      // For a POST we cannot know whether pey created the resource: the caller must not assume either way.
      throw new PeyError(mutating ? "UNKNOWN_OUTCOME" : "UNAVAILABLE", null, null, `network error: ${(e as Error).name}`);
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* keep null */
    }
    if (res.status >= 500 && mutating) throw new PeyError("UNKNOWN_OUTCOME", res.status, json?.error?.type ?? null, "pey 5xx on a create call");
    if (res.status >= 500 || res.status === 429) throw new PeyError("UNAVAILABLE", res.status, json?.error?.type ?? null, json?.error?.message ?? "pey unavailable");
    return { status: res.status, json };
  }

  async createQr(i: CreateQrInput) {
    const r = await this.req(
      "POST",
      "/codi/qr",
      { amount: centsToMxn(i.amountCents), concept: i.concept, expiration: i.expirationS, numRef: i.numRef, generateImage: true, bankAccountId: i.bankAccountId, metadata: i.metadata },
      true,
    );
    if (r.status !== 201 && r.status !== 200) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, r.json?.error?.message ?? "QR rejected");
    return { id: String(r.json.id), qrString: String(r.json.qrString), qrImage: r.json.qrImage ?? null };
  }

  async createPushNotification(i: CreatePnInput) {
    const r = await this.req(
      "POST",
      "/codi/pn",
      { amount: centsToMxn(i.amountCents), phoneNumber: i.phoneNumber, concept: i.concept, expiration: i.expirationS, numRef: i.numRef, bankAccountId: i.bankAccountId, metadata: i.metadata },
      true,
    );
    if (r.status !== 200 && r.status !== 201) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, r.json?.error?.message ?? "push rejected");
    return { transactionId: String(r.json.transactionId), codiId: String(r.json.codiId) };
  }

  async getTransaction(id: string) {
    const r = await this.req("GET", `/transaction/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, "transaction lookup failed");
    return r.json as PeyTransaction;
  }

  async listQrTransactions(idc: string) {
    const out: PeyTransaction[] = [];
    let next: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q: string = next ? `?nextToken=${encodeURIComponent(next)}` : "";
      const r = await this.req("GET", `/transaction/codi/qr/${encodeURIComponent(idc)}${q}`);
      if (r.status === 404) return out;
      if (r.status !== 200) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, "QR transactions lookup failed");
      out.push(...(r.json.items ?? []));
      next = r.json.nextToken ?? null;
      if (!next) break;
    }
    return out;
  }

  async createPaymentLink(i: CreateLinkInput) {
    const r = await this.req(
      "POST",
      "/payment-link/create",
      { amount: centsToMxn(i.amountCents), successUrl: i.successUrl, backUrl: i.backUrl, hasTip: false, clientReferenceId: i.clientReferenceId, metadata: i.metadata, isMultiplePayments: false },
      true,
    );
    if (r.status !== 200 && r.status !== 201) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, r.json?.error?.message ?? "payment link rejected");
    const { id, url } = r.json ?? {};
    if (typeof id !== "string" || !/^[A-Za-z0-9]+$/.test(id) ||
        (url !== `https://app.pey.mx/checkout/payment-link/${id}` && url !== `https://app.pey.mx/payment-link/${id}`)) {
      // A charge may exist already. Never publish an untrusted URL or create a duplicate.
      throw new PeyError("UNKNOWN_OUTCOME", r.status, null, "unrecognized payment link");
    }
    return { id, url };
  }

  async getPaymentLink(id: string) {
    const r = await this.req("GET", `/payment-link/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, "payment link lookup failed");
    return r.json as PeyPaymentLink;
  }

  async registerBankAccount(i: RegisterBankAccountInput): Promise<PeyBankAccount> {
    const r = await this.req(
      "POST",
      "/bank-account",
      { alias: i.alias, name: i.name, clabe: i.clabe, entity: i.entity, ...(i.taxId ? { taxId: i.taxId } : {}) },
      true,
    );
    if (r.status !== 200 && r.status !== 201) {
      throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, r.json?.error?.message ?? "bank account rejected");
    }
    return {
      id: String(r.json.id),
      codiStatus: (r.json.codiStatus as PeyBankAccount["codiStatus"]) ?? "PENDING",
      ...(typeof r.json.alias === "string" ? { alias: r.json.alias } : {}),
      ...(typeof r.json.name === "string" ? { name: r.json.name } : {}),
      ...(typeof r.json.clabe === "string" ? { clabe: r.json.clabe } : {}),
      ...(r.json.entity === "BUSINESS" || r.json.entity === "PERSON" ? { entity: r.json.entity } : {}),
      ...(typeof r.json.taxId === "string" ? { taxId: r.json.taxId } : {}),
      ...(r.json.errorMessage ? { errorMessage: String(r.json.errorMessage) } : {}),
    };
  }

  async getBankAccount(id: string): Promise<PeyBankAccount | null> {
    const r = await this.req("GET", `/bank-account/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new PeyError("REJECTED", r.status, r.json?.error?.type ?? null, "bank account lookup failed");
    const status = typeof r.json?.codiStatus === "string" ? r.json.codiStatus.toUpperCase() : "";
    if (typeof r.json?.id !== "string" || r.json.id.toUpperCase() !== id.toUpperCase() || !["PENDING","PROCESSING","ACTIVE","ERROR"].includes(status))
      throw new PeyError("UNAVAILABLE", r.status, null, "invalid bank account response");
    return {
      id: r.json.id,
      codiStatus: status,
      ...(typeof r.json.alias === "string" ? { alias: r.json.alias } : {}),
      ...(typeof r.json.name === "string" ? { name: r.json.name } : {}),
      ...(typeof r.json.clabe === "string" ? { clabe: r.json.clabe } : {}),
      ...(r.json.entity === "BUSINESS" || r.json.entity === "PERSON" ? { entity: r.json.entity } : {}),
      ...(typeof r.json.taxId === "string" ? { taxId: r.json.taxId } : {}),
      ...(r.json.errorMessage ? { errorMessage: String(r.json.errorMessage) } : {}),
    };
  }
}
