import { requireScope, type Principal } from "../core/auth";
import { appendEvent } from "../core/audit";
import type { DB } from "../core/db";
import { canonical, conflict, forbidden, invalid, MarketError, newId, notFound, nowIso, sha256Hex } from "../core/util";
import { actsForProvider } from "../market/catalog";
import { mxnToCents, PeyError, type PeyClient, type PeyTransaction } from "../payments/pey_client";
import type { PaymentsConfig } from "../payments/payments";
import { resolvePayoutEligibility } from "../payments/payout_policy";
import { limitNewLinkInTx, matchesPaidLink, requireNewLinksEnabled, validateChargeFields } from "../payments/link_guard";
import { publishedSnapshot } from "./sites";
import { pushSiteNotificationInTx, resolveSiteNotificationInTx } from "./notifications";
import type { ProductVariantGroup, ShippingSpec } from "./sitegen";
import {
  commitOnlineOrderInventoryInTx,
  extendOnlineOrderReservationInTx,
  releaseOrderInventoryInTx,
  onlineInventoryInTx,
  reserveOrderInventoryInTx,
} from "./catalog_engine";
import { recordOrderBookedInTx, recordOrderCogsInTx, recordOrderPaymentInTx, reverseOrderEntriesInTx } from "./accounting";

/*
 Orders for sites (ONLINE, anonymous buyer) and for the counter (POS, cashier logged in).

 Money: always straight to the merchant, never through ISyMarket. Same payout rules as contracts
 (docs/PAYMENTS.md): OWN_ACCOUNT when the merchant IS the pey account holder, PLATFORM_5_4 only with
 pey's written authorisation and the merchant's own ACTIVE account. A pey payment link (card or
 CoDi, payer's choice on pey's page) cannot name a bank account, so it is offered ONLY on the
 OWN_ACCOUNT route.

 Confirmation: same rule as contracts. Nobody's word counts. A signed webhook, then pey's own
 GET /transaction answering PAID with the exact amount, bound to OUR QR / push / link.

 Online buyers have no account. Creating an order returns a one-time order token; only its hash
 is stored. Viewing the order and requesting QR or LINK payment needs that token; PN additionally
 requires the authenticated merchant. Prices always come from the database: a client-sent price
 is never read.
*/

const ORDER_TOKEN_RE = /^ord_tok_[A-Za-z0-9_-]{32,}$/;
export const MAX_ITEMS = 30;
export const MAX_QTY = 99;
export const MAX_ORDER_CENTS = 5_000_000; // 50,000 MXN per order (operator ceiling, not a pey rule)
export const ONLINE_ORDER_RESERVATION_TTL_MS = 15 * 60_000;
// Hackatón §6: ventana que tiene el comprador para aceptar o rechazar el tiempo propuesto.
export const NEGOTIATION_WINDOW_MS = 15 * 60_000;
// Quick options for the merchant's time picker (custom values are validated 10..240 by the DB too).
export const PREP_QUICK_OPTIONS = [10, 20, 30, 40, 50, 60] as const;

/**
 * Hackatón §10 «¿Para el chesco?»: gratificación voluntaria del comprador en centavos.
 * Sin mínimos, sin sugerencias, sin precarga; vacío = 0. Nunca condiciona el servicio
 * (no toca prioridad, inventario ni negociación) — sólo se suma al total a cobrar.
 */
function parseTipCents(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > MAX_ORDER_CENTS)
    throw invalid(`tip_cents must be an integer of cents between 0 and ${MAX_ORDER_CENTS}`);
  return raw;
}

function newOrderToken() {
  return "ord_tok_" + Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
}

function loadOrder(db: DB, id: string) {
  const o = db.query("SELECT * FROM orders WHERE id = ?").get(id) as Record<string, any> | null;
  if (!o) throw notFound("order not found");
  return o;
}

/** The order token (buyer) or the merchant (provider operator / bound agent) may see an order. */
function canSee(db: DB, o: Record<string, any>, who: { token?: string | null; principal?: Principal | null }): "BUYER" | "MERCHANT" | null {
  if (who.token && ORDER_TOKEN_RE.test(who.token) && sha256Hex("isymarket-order:" + who.token) === o.access_hash) return "BUYER";
  if (who.principal) {
    const site = db.query("SELECT provider_id FROM sites WHERE id = ?").get(o.site_id) as { provider_id: string };
    if (actsForProvider(db, who.principal, site.provider_id)) return "MERCHANT";
  }
  return null;
}

function publicView(db: DB, o: Record<string, any>) {
  const site = db.query("SELECT slug, spec FROM sites WHERE id = ?").get(o.site_id) as { slug: string; spec: string };
  const ver = o.site_version_id ? (db.query("SELECT n, spec FROM site_versions WHERE id = ?").get(o.site_version_id) as { n: number; spec: string } | null) : null;
  const storeName = (JSON.parse(ver?.spec ?? site.spec) as { name: string }).name;
  const pay = db
    .query(
      `SELECT p.id, p.method, p.status, p.amount_cents, p.qr_string, p.qr_image, p.link_url, p.expires_at, p.live, p.payout_route
       FROM order_payments p
       LEFT JOIN order_transactions t ON t.order_payment_id = p.id AND t.role = 'SETTLEMENT' AND ? = 'PAID'
       WHERE p.order_id = ? ORDER BY t.rowid DESC, p.created_at DESC, p.rowid DESC LIMIT 1`,
    )
    .get(o.status, o.id) as Record<string, any> | null;
  const tx = pay ? (db.query("SELECT transaction_id, payment_method, amount_cents, date_paid FROM order_transactions WHERE order_payment_id = ? AND role = 'SETTLEMENT'").get(pay.id) as Record<string, any> | null) : null;
  return {
    id: o.id,
    site_version_id: o.site_version_id ?? null,
    site_version: ver?.n ?? null,
    store: { slug: site.slug, name: storeName },
    channel: o.channel,
    currency: o.currency ?? "MXN",
    items: JSON.parse(o.items),
    subtotal_cents: o.subtotal_cents || o.total_cents,
    discount_cents: o.discount_cents ?? 0,
    tax_cents: o.tax_cents ?? 0,
    shipping_cents: o.shipping_cents ?? 0,
    tip_cents: o.tip_cents ?? 0,
    delivery: typeof o.delivery === "string" && o.delivery ? JSON.parse(o.delivery) : {},
    total_cents: o.total_cents,
    paid_cents: o.paid_cents ?? 0,
    balance_cents: o.status === "OPEN" ? Math.max(0, o.total_cents - (o.paid_cents || 0)) : 0,
    concept: o.concept,
    customer_id: o.customer_id ?? null,
    due_at: o.due_at ?? null,
    reservation_expires_at: o.reservation_expires_at ?? null,
    status: o.status,
    negotiation: negotiationSnapshot(db, o.id),
    stock_approval_required: o.stock_approval_required === 1,
    approval_required: o.approval_required === 1,
    negotiation_required: o.channel === "ONLINE" && (o.stock_approval_required === 1 || o.approval_required === 1 || siteNegotiationRequired(db, o.site_id)),
    fulfillment: (db.query("SELECT status FROM order_fulfillment WHERE order_id = ?").get(o.id) as { status: string } | null)?.status ?? null,
    created_at: o.created_at,
    payment: pay ? { ...pay, live: pay.live === 1, settlement: tx } : null,
  };
}

function siteForOrders(db: DB, slug: string) {
  const s = db.query("SELECT id, slug, provider_id, status, spec, published_version_id FROM sites WHERE slug = ?").get(slug) as Record<string, any> | null;
  if (!s || s.status !== "PUBLISHED" || !s.published_version_id) throw notFound("store not found");
  return s;
}

// ---- Hackatón: negociación de tiempo (Pide. Acuerda. Paga. Recoge.) -------------------------
// Opt-in per store (sites.negotiation_required). Pure reads use negotiationSnapshot; anything
// that writes persistence for expired proposals goes through expireStaleNegotiation*InTx.

function siteNegotiationRequired(db: DB, siteId: string): boolean {
  const s = db.query("SELECT negotiation_required FROM sites WHERE id = ?").get(siteId) as { negotiation_required: number } | null;
  return s?.negotiation_required === 1;
}

/** Pure view of the order's negotiation row. A PROPOSED window past its time reads as EXPIRED. */
function negotiationSnapshot(db: DB, orderId: string) {
  const n = db.query("SELECT status, prep_minutes, proposed_at, expires_at, answered_at FROM order_negotiations WHERE order_id = ?").get(orderId) as
    | { status: string; prep_minutes: number; proposed_at: string; expires_at: string; answered_at: string | null }
    | null;
  if (!n) return null;
  const status = n.status === "PROPOSED" && Date.parse(n.expires_at) <= Date.now() ? "EXPIRED" : n.status;
  return { status, prep_minutes: n.prep_minutes, proposed_at: n.proposed_at, expires_at: n.expires_at, answered_at: n.answered_at ?? null };
}

/** Persist the lazy expiry of a PROPOSED window. Runs inside the caller's transaction. */
function expireStaleNegotiationInTx(db: DB, orderId: string) {
  const n = db.query("SELECT expires_at FROM order_negotiations WHERE order_id = ? AND status = 'PROPOSED'").get(orderId) as { expires_at: string } | null;
  if (!n) return;
  const now = nowIso();
  const o = db.query("SELECT status FROM orders WHERE id = ?").get(orderId) as { status: string } | null;
  if (Date.parse(n.expires_at) <= Date.parse(now) || (o && o.status !== "OPEN")) {
    db.query("UPDATE order_negotiations SET status = 'EXPIRED' WHERE order_id = ? AND status = 'PROPOSED'").run(orderId);
    appendEvent(db, { actor: "system", type: "order.time_expired", entity: "order", entityId: orderId, data: { expires_at: n.expires_at } });
  }
}

type CatalogItem = {
  sku: string;
  name: string;
  price_cents: number;
  variants?: ProductVariantGroup[];
  shippable?: boolean;
};

function normalizeVariantSelection(raw: unknown, groups: ProductVariantGroup[] | undefined, sku: string): Record<string, string> | undefined {
  if (!groups || !groups.length) return undefined;
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string" && groups.length === 1) {
    obj = { [groups[0]!.label]: raw };
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  } else {
    throw invalid(`product ${sku} requires selecting: ${groups.map((g) => g.label).join(", ")}`);
  }
  const chosen: Record<string, string> = {};
  for (const g of groups) {
    const val = typeof obj[g.label] === "string" ? (obj[g.label] as string).trim() : "";
    if (!g.options.includes(val)) {
      throw invalid(`product ${sku}: invalid ${g.label} (expected one of: ${g.options.join(", ")})`);
    }
    chosen[g.label] = val;
  }
  return chosen;
}

function normalizeRequestedItems(raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ITEMS) throw invalid(`items must be a list of 1-${MAX_ITEMS}`);
  const rows: Array<{ sku: string; qty: number; variant?: unknown }> = [];
  for (const [i, it] of raw.entries()) {
    const o = (it ?? {}) as Record<string, unknown>;
    const sku = typeof o.sku === "string" ? o.sku : "";
    const qty = o.qty;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sku)) throw invalid(`items[${i}].sku is invalid`);
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw invalid(`items[${i}].qty must be 1-${MAX_QTY}`);
    rows.push({ sku, qty, variant: o.variant });
  }
  return rows;
}

function checkedOrderTotal(cents: number): number {
  if (cents > MAX_ORDER_CENTS) throw invalid(`order total exceeds the per-order ceiling of ${MAX_ORDER_CENTS} cents`);
  return cents;
}

function priceFromCatalog(catalog: CatalogItem[], raw: unknown) {
  const requested = normalizeRequestedItems(raw);
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  const merged = new Map<string, { sku: string; p: CatalogItem; qty: number; variant?: Record<string, string> }>();
  for (const r of requested) {
    const p = bySku.get(r.sku);
    if (!p) throw invalid(`product ${r.sku} is not available`);
    const variant = normalizeVariantSelection(r.variant, p.variants, r.sku);
    const key = variant ? `${r.sku}::${canonical(variant)}` : r.sku;
    const prev = merged.get(key);
    const qty = (prev?.qty ?? 0) + r.qty;
    if (qty > MAX_QTY) throw invalid(`qty for ${r.sku} exceeds ${MAX_QTY}`);
    merged.set(key, { sku: r.sku, p, qty, variant });
  }
  const items = [...merged.values()].map(({ sku, p, qty, variant }) => ({
    sku,
    name: p.name,
    unit_cents: p.price_cents,
    qty,
    line_cents: p.price_cents * qty,
    currency: "MXN",
    ...(variant ? { variant } : {}),
  }));
  const total = checkedOrderTotal(items.reduce((a, b) => a + b.line_cents, 0));
  return { items, total, bySku };
}

function computeDelivery(
  shipping: ShippingSpec | null | undefined,
  rawDelivery: unknown,
  items: Array<{ sku: string; name: string }>,
  bySku: Map<string, CatalogItem>,
  subtotalCents: number,
): { shipping_cents: number; delivery: Record<string, unknown> } {
  if (rawDelivery === undefined || rawDelivery === null) {
    return { shipping_cents: 0, delivery: { mode: "PICKUP" } };
  }
  if (typeof rawDelivery !== "object" || Array.isArray(rawDelivery)) throw invalid("delivery must be an object");
  const d = rawDelivery as Record<string, unknown>;
  const mode = typeof d.mode === "string" ? d.mode.toUpperCase() : "PICKUP";
  if (mode !== "PICKUP" && mode !== "DELIVERY") throw invalid("delivery.mode must be PICKUP or DELIVERY");
  if (mode === "PICKUP") {
    return {
      shipping_cents: 0,
      delivery: { mode: "PICKUP", ...(shipping?.pickup_address ? { pickup_address: shipping.pickup_address } : {}) },
    };
  }
  if (!shipping?.delivery_enabled) throw invalid("home delivery is not enabled for this store");
  for (const it of items) {
    const p = bySku.get(it.sku);
    if (p && p.shippable === false) {
      throw invalid(`${p.name} solo está disponible para recoger en tienda`);
    }
  }
  const address = cleanNote(d.address);
  if (!address || address.length < 5) throw invalid("delivery.address is required for home delivery");
  const zone = cleanNote(d.zone);
  const freeOver = shipping.free_over_cents;
  const shippingCents = freeOver !== null && subtotalCents >= freeOver ? 0 : shipping.flat_fee_cents;
  return {
    shipping_cents: shippingCents,
    delivery: { mode: "DELIVERY", address, ...(zone ? { zone } : {}) },
  };
}

function priceItems(db: DB, siteId: string, raw: unknown) {
  const rows = db.query("SELECT sku, name, price_cents FROM site_products WHERE site_id = ? AND active = 1").all(siteId) as Array<{ sku: string; name: string; price_cents: number }>;
  return priceFromCatalog(rows, raw);
}

const cleanNote = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 280) : "");

function offerTaxRatesBySku(db: DB, siteId: string): Map<string, number> {
  const rows = db.query("SELECT sku, tax_rate_bps FROM merchant_offers WHERE site_id = ?").all(siteId) as Array<{ sku: string; tax_rate_bps: number }>;
  const map = new Map<string, number>();
  for (const r of rows) {
    if (Number.isInteger(r.tax_rate_bps) && r.tax_rate_bps > 0) map.set(r.sku, r.tax_rate_bps);
  }
  return map;
}

function computeInclusiveTaxCents(items: Array<{ sku: string; line_cents: number }>, taxBySku: Map<string, number>): number {
  let tax = 0;
  for (const it of items) {
    const bps = taxBySku.get(it.sku) ?? 0;
    if (bps > 0) tax += Math.round((it.line_cents * bps) / (10_000 + bps));
  }
  return tax;
}

/** Public server-authoritative pre-checkout quote against the immutable published snapshot. */
export function quoteOnlineOrder(db: DB, slug: string, body: Record<string, unknown>) {
  const s = siteForOrders(db, slug);
  const snap = publishedSnapshot(db, s.id, s.published_version_id);
  const { items, total: subtotal, bySku } = priceFromCatalog(snap.products, body.items);
  const { shipping_cents, delivery } = computeDelivery(snap.spec.shipping, body.delivery, items, bySku, subtotal);
  const tax_cents = computeInclusiveTaxCents(items, offerTaxRatesBySku(db, s.id));
  const tip_cents = parseTipCents(body.tip_cents);
  const total_cents = checkedOrderTotal(subtotal + shipping_cents + tip_cents);
  return {
    slug: s.slug,
    site_version_id: snap.versionId,
    published_version: snap.n,
    currency: "MXN",
    items,
    subtotal_cents: subtotal,
    discount_cents: 0,
    tax_cents,
    shipping_cents,
    tip_cents,
    delivery,
    total_cents,
  };
}

export interface OnlineOrderOptions {
  /** Pedidos por iMessage: la tienda debe aceptar en Studio (proponer tiempo) antes de que exista un cobro. */
  approvalRequired?: boolean;
  /** Who the audit log names as the creator (default "public"). Never a user id. */
  actor?: "public" | "linq";
}

/** Anonymous online order from the store page. Always prices against the live published snapshot. Returns the order token ONCE. */
export function createOnlineOrder(db: DB, slug: string, body: Record<string, unknown>, opts: OnlineOrderOptions = {}) {
  const token = newOrderToken();
  const site = siteForOrders(db, slug);
  // Persist cleanup independently, even when the incoming checkout later fails validation.
  db.transaction(() => expireStaleOnlineOrdersInTx(db, site.id)).immediate();
  return db.transaction(() => {
    const s = siteForOrders(db, slug);
    const snap = publishedSnapshot(db, s.id, s.published_version_id);
    if (typeof body.expected_version_id === "string" && body.expected_version_id !== snap.versionId) {
      throw conflict("store catalog version changed; refresh prices before confirming", "VERSION_MISMATCH");
    }
    if (typeof body.expected_version === "number" && body.expected_version !== snap.n) {
      throw conflict("store catalog version changed; refresh prices before confirming", "VERSION_MISMATCH");
    }
    const { items, total: subtotal, bySku } = priceFromCatalog(snap.products, body.items);
    const { shipping_cents, delivery } = computeDelivery(snap.spec.shipping, body.delivery, items, bySku, subtotal);
    const taxCents = computeInclusiveTaxCents(items, offerTaxRatesBySku(db, s.id));
    const tipCents = parseTipCents(body.tip_cents);
    const total = checkedOrderTotal(subtotal + shipping_cents + tipCents);
    const open = (db.query("SELECT COUNT(*) AS n FROM orders WHERE site_id = ? AND status = 'OPEN' AND created_at > ?").get(s.id, new Date(Date.now() - 3600_000).toISOString()) as { n: number }).n;
    if (open >= 500) throw new MarketError(429, "STORE_BUSY", "too many open orders for this store; try again later");
    const id = newId("ord");
    const now = nowIso();
    const reservationExpiresAt = new Date(Date.now() + ONLINE_ORDER_RESERVATION_TTL_MS).toISOString();
    db.query(
      `INSERT INTO orders (id, site_id, site_version_id, channel, currency, items, subtotal_cents, discount_cents, tax_cents, shipping_cents, tip_cents, delivery, total_cents, concept, note, access_hash, status, created_by, reservation_expires_at, inventory_costs, created_at, updated_at)
       VALUES (?,?,?,'ONLINE','MXN',?,?,0,?,?,?,?,?,?,?,?,'OPEN',NULL,?,'[]',?,?)`,
    ).run(id, s.id, snap.versionId, JSON.stringify(items), subtotal, taxCents, shipping_cents, tipCents, JSON.stringify(delivery), total, `${snap.spec.name}`.slice(0, 30), cleanNote(body.note), sha256Hex("isymarket-order:" + token), reservationExpiresAt, now, now);
    const { costInfo, tracked } = onlineInventoryInTx(db, s.id, items);
    db.query("UPDATE orders SET inventory_costs = ?, stock_approval_required = ?, approval_required = ? WHERE id = ?").run(JSON.stringify(costInfo), tracked ? 1 : 0, opts.approvalRequired ? 1 : 0, id);
    // Hackatón §4: «¡Te están tocando!» nace con la solicitud; sólo una respuesta
    // efectiva del comerciante (o la muerte de la solicitud) la resuelve.
    pushSiteNotificationInTx(db, s.id, id, "ORDER_REQUEST");
    appendEvent(db, {
      actor: opts.actor ?? "public",
      type: "order.created",
      entity: "order",
      entityId: id,
      data: {
        site_id: s.id,
        site_version_id: snap.versionId,
        channel: "ONLINE",
        subtotal_cents: subtotal,
        tax_cents: taxCents,
        shipping_cents,
        tip_cents: tipCents,
        total_cents: total,
        stock_approval_required: tracked,
        approval_required: !!opts.approvalRequired,
        reservation_expires_at: reservationExpiresAt,
      },
    });
    return { order: publicView(db, loadOrder(db, id)), order_token: token };
  }).immediate();
}

/** Counter sale: the cashier types an amount (or picks products). Needs a human session with payment:write. */
export function createPosOrder(db: DB, p: Principal, siteId: string, body: Record<string, unknown>) {
  requireScope(p, "payment:write");
  const token = newOrderToken();
  return db.transaction(() => {
    const s = db.query("SELECT id, slug, provider_id, status, spec, published_version_id FROM sites WHERE id = ?").get(siteId) as Record<string, any> | null;
    if (!s || !actsForProvider(db, p, s.provider_id)) throw notFound("site not found");
    expireStaleOnlineOrdersInTx(db, s.id);
    let items: unknown[];
    let total: number;
    if (body.items !== undefined) ({ items, total } = priceItems(db, s.id, body.items));
    else {
      const amount = body.amount_cents;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 100 || amount > MAX_ORDER_CENTS) throw invalid("amount_cents must be an integer 100..5000000");
      total = amount;
      items = [{ sku: "CAJA", name: cleanNote(body.concept) || "Venta en mostrador", unit_cents: amount, qty: 1, line_cents: amount, currency: "MXN" }];
    }
    const id = newId("ord");
    const now = nowIso();
    const costInfo = body.items !== undefined
      ? reserveOrderInventoryInTx(db, s.id, id, items as Array<{ sku: string; qty: number }>, p.userId)
      : [];
    const concept = (cleanNote(body.concept) || (JSON.parse(s.spec) as { name: string }).name).slice(0, 30);
    // Fiado (compose FASE 1): una anotación en la libreta es un pedido POS con clienta (y fecha
    // prometida opcional). La fecha es palabra, no estado de dinero: nunca vence en cobro.
    const customerId = body.customer_id == null ? null : String(body.customer_id);
    let dueAt: string | null = null;
    if (body.due_at != null && String(body.due_at) !== "") {
      const d = new Date(String(body.due_at));
      if (Number.isNaN(d.getTime())) throw invalid("due_at debe ser una fecha ISO");
      dueAt = d.toISOString();
    }
    if (customerId) {
      const known = db.query("SELECT 1 FROM customer_accounts WHERE id = ? AND site_id = ?").get(customerId, s.id);
      if (!known) throw invalid("esa clienta no es de esta tienda");
    }
    db.query(
      `INSERT INTO orders (id, site_id, site_version_id, channel, currency, items, subtotal_cents, discount_cents, tax_cents, total_cents, concept, note, access_hash, status, created_by, customer_id, due_at, created_at, updated_at)
       VALUES (?,?,?,'POS','MXN',?,?,0,0,?,?,?,?,'OPEN',?,?,?,?,?)`,
    ).run(id, s.id, s.published_version_id ?? null, JSON.stringify(items), total, total, concept, cleanNote(body.note), sha256Hex("isymarket-order:" + token), p.userId, customerId, dueAt, now, now);
    recordOrderBookedInTx(db, s.id, s.provider_id, id, total, 0, p.userId);
    if (costInfo.length) recordOrderCogsInTx(db, s.id, s.provider_id, id, costInfo, p.userId);
    appendEvent(db, { actor: p.userId, type: "order.created", entity: "order", entityId: id, data: { site_id: s.id, site_version_id: s.published_version_id ?? null, channel: "POS", total_cents: total, customer_id: customerId, due_at: dueAt } });
    return { order: publicView(db, loadOrder(db, id)), order_token: token };
  }).immediate();
}

export function getOrder(db: DB, id: string, who: { token?: string | null; principal?: Principal | null }) {
  const o = loadOrder(db, id);
  const role = canSee(db, o, who);
  if (!role) throw notFound("order not found");
  if (role === "MERCHANT") requireScope(who.principal!, "site:read");
  return publicView(db, o);
}

export function listSiteOrders(db: DB, p: Principal, siteId: string) {
  requireScope(p, "site:read");
  const s = db.query("SELECT provider_id FROM sites WHERE id = ?").get(siteId) as { provider_id: string } | null;
  if (!s || !actsForProvider(db, p, s.provider_id)) throw notFound("site not found");
  return db
    .query(
      `SELECT o.id, o.channel, o.total_cents, o.concept, o.status, o.stock_approval_required, o.approval_required, o.customer_id, o.due_at, o.created_at,
              n.status AS negotiation_status, n.prep_minutes, f.status AS fulfillment_status,
              EXISTS (SELECT 1 FROM linq_order_links l WHERE l.order_id = o.id) AS via_imessage,
              CASE WHEN o.status = 'PAID' THEN o.updated_at END AS paid_at
       FROM orders o
       LEFT JOIN order_negotiations n ON n.order_id = o.id
       LEFT JOIN order_fulfillment f ON f.order_id = o.id
       WHERE o.site_id = ? ORDER BY o.created_at DESC, o.rowid DESC LIMIT 200`,
    )
    .all(siteId);
}

function merchantRoute(db: DB, cfg: PaymentsConfig, siteId: string): { route: "OWN_ACCOUNT" | "PLATFORM_5_4"; bankAccountId?: string } {
  const s = db.query("SELECT s.provider_id, p.operator_user_id FROM sites s JOIN providers p ON p.id = s.provider_id WHERE s.id = ?").get(siteId) as {
    provider_id: string;
    operator_user_id: string;
  };
  const result = resolvePayoutEligibility(db, cfg, s.operator_user_id, s.provider_id);
  if (!result.eligible || result.route === "NONE") throw conflict(result.reason!, "PAYOUT_NOT_ELIGIBLE");
  return { route: result.route, ...(result.bankAccountId ? { bankAccountId: result.bankAccountId } : {}) };
}

function expireStaleOrderPaymentRowsInTx(db: DB, orderId: string, now: string) {
  const stale = db
    .query(
      `SELECT id FROM order_payments WHERE order_id = ? AND status IN ('REQUESTED','AWAITING_BANK','UNKNOWN','CREATING') AND expires_at < ?
       AND NOT EXISTS (SELECT 1 FROM order_transactions t WHERE t.order_payment_id = order_payments.id AND t.role = 'SETTLEMENT')`,
    )
    .all(orderId, now) as Array<{ id: string }>;
  for (const s of stale) {
    db.query("UPDATE order_payments SET status = 'EXPIRED', updated_at = ? WHERE id = ?").run(now, s.id);
    appendEvent(db, { actor: "system", type: "order.payment_expired", entity: "order", entityId: orderId, data: { order_payment_id: s.id } });
  }
}

/** Close and release an abandoned anonymous hold in the same immediate parent transaction. */
function expireOnlineOrderIfDueInTx(db: DB, orderId: string, now: string): boolean {
  const o = loadOrder(db, orderId);
  if (o.channel !== "ONLINE" || o.status !== "OPEN" || (o.paid_cents ?? 0) > 0 || !o.reservation_expires_at) return false;
  if (Date.parse(o.reservation_expires_at) > Date.parse(now)) return false;

  expireStaleOrderPaymentRowsInTx(db, orderId, now);
  const active = db
    .query(
      `SELECT MAX(expires_at) AS expires_at FROM order_payments
       WHERE order_id = ? AND status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN') AND expires_at >= ?`,
    )
    .get(orderId, now) as { expires_at: string | null };
  if (active.expires_at) {
    db.query("UPDATE orders SET reservation_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'OPEN'").run(active.expires_at, now, orderId);
    extendOnlineOrderReservationInTx(db, orderId, active.expires_at);
    return false;
  }

  db.query("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ? AND status = 'OPEN' AND paid_cents = 0").run(now, orderId);
  releaseOrderInventoryInTx(db, o.site_id, orderId, "system");
  const site = db.query("SELECT provider_id FROM sites WHERE id = ?").get(o.site_id) as { provider_id: string };
  // Legacy ONLINE orders were booked at creation; compensating reversals keep their history intact.
  reverseOrderEntriesInTx(db, o.site_id, site.provider_id, orderId, "system");
  appendEvent(db, {
    actor: "system",
    type: "order.expired",
    entity: "order",
    entityId: orderId,
    data: { reservation_expires_at: o.reservation_expires_at },
  });
  // §4: la solicitud expiró — la campana deja de sonar. Sin sonido 05: la retención
  // vencida no es un rechazo, y el comprador puede volver a mandar su solicitud.
  resolveSiteNotificationInTx(db, orderId, "ORDER_REQUEST");
  return true;
}

function expireStaleOnlineOrdersInTx(db: DB, siteId: string) {
  const now = nowIso();
  const stale = db
    .query(
      `SELECT id FROM orders
       WHERE site_id = ? AND channel = 'ONLINE' AND status = 'OPEN' AND paid_cents = 0
         AND reservation_expires_at IS NOT NULL AND reservation_expires_at <= ?`,
    )
    .all(siteId, now) as Array<{ id: string }>;
  for (const o of stale) expireOnlineOrderIfDueInTx(db, o.id, now);
  // Hackatón: propuestas vencidas (ventana de 15 min) o huérfanas (pedido ya cerrado) expiran aquí.
  const staleNeg = db
    .query(
      `SELECT n.order_id FROM order_negotiations n JOIN orders o ON o.id = n.order_id
       WHERE o.site_id = ? AND n.status = 'PROPOSED' AND (n.expires_at <= ? OR o.status != 'OPEN')`,
    )
    .all(siteId, now) as Array<{ order_id: string }>;
  for (const r of staleNeg) expireStaleNegotiationInTx(db, r.order_id);
}

/** Persist due expiries for one store. Background sweepers (iMessage follow-up) call this. */
export function expireStaleOnlineOrders(db: DB, siteId: string) {
  db.transaction(() => expireStaleOnlineOrdersInTx(db, siteId)).immediate();
}

function expireStaleOrderPayments(db: DB, orderId: string) {
  const now = nowIso();
  expireStaleOrderPaymentRowsInTx(db, orderId, now);
  expireOnlineOrderIfDueInTx(db, orderId, now);
  expireStaleNegotiationInTx(db, orderId);
}

function requireClient(cfg: PaymentsConfig): PeyClient {
  if (cfg.mode === "off" || !cfg.client) throw new MarketError(503, "PAYMENTS_DISABLED", "payments are not configured on this server");
  if ((cfg.mode === "live") !== cfg.client.live) throw new Error("payments mode and client disagree");
  return cfg.client;
}

export interface CommerceUrls {
  /** Absolute public base URL (https in live mode); payment links redirect back here. */
  publicBaseUrl: string | null;
}

/** Ask pey for a charge on an OPEN order. One open charge per order; a second call returns it. */
export async function payOrder(db: DB, cfg: PaymentsConfig, urls: CommerceUrls, orderId: string, who: { token?: string | null; principal?: Principal | null }, body: Record<string, unknown>) {
  const client = requireClient(cfg);
  validateChargeFields(body, "order");
  const method = body.method === undefined ? "QR" : body.method;
  if (method !== "QR" && method !== "PN" && method !== "LINK") throw invalid("method must be QR, PN or LINK");
  const phone = method === "PN" ? String(body.phone_number ?? "") : "";
  if (method === "PN" && !/^[0-9]{10}$/.test(phone)) throw invalid("phone_number must be 10 digits");
  if (method === "LINK") {
    if (!urls.publicBaseUrl) throw conflict("card payments need ISYMARKET_PUBLIC_URL (https) configured", "LINK_NOT_CONFIGURED");
    if (cfg.mode === "live" && !urls.publicBaseUrl.startsWith("https://")) throw conflict("pey payment links require an https public URL", "LINK_NOT_CONFIGURED");
  }
  const created = db.transaction(() => {
    let o = loadOrder(db, orderId);
    const role = canSee(db, o, who);
    if (!role) throw notFound("order not found");
    if (role === "MERCHANT") requireScope(who.principal!, "payment:write");
    if (method === "PN" && role !== "MERCHANT") throw new MarketError(403, "FORBIDDEN", "PN payments require an authenticated merchant");
    expireStaleOrderPayments(db, orderId);
    o = loadOrder(db, orderId);
    // Return a closed marker so expiry commits before the API raises the state conflict outside
    // this transaction. Throwing here would roll back the inventory release.
    if (o.status !== "OPEN") return { closed: String(o.status) };
    // Hackatón §6D: en tiendas con negociación prendida, el cobro sólo existe DESPUÉS de que el
    // comprador aceptó el tiempo propuesto. Antes de eso no hay QR, ni push, ni link — nada.
    if (o.channel === "ONLINE" && (o.stock_approval_required === 1 || o.approval_required === 1 || siteNegotiationRequired(db, o.site_id))) {
      expireStaleNegotiationInTx(db, orderId);
      const neg = db.query("SELECT status FROM order_negotiations WHERE order_id = ?").get(orderId) as { status: string } | null;
      if (!neg || neg.status !== "ACCEPTED") return { blocked: "NEGOTIATION_REQUIRED" };
    }
    // Abono (compose FASE 2): the charge amount is chosen against the outstanding balance, never
    // against the order total. Default = everything she still owes; the server caps it there.
    const remaining = o.total_cents - (o.paid_cents || 0);
    if (remaining <= 0) throw conflict("nothing left to charge on this order", "INVALID_STATE");
    const requestedAmount = body.amount_cents === undefined ? remaining : body.amount_cents;
    if (typeof requestedAmount !== "number" || !Number.isInteger(requestedAmount)) throw invalid("amount_cents must be an integer");
    if (requestedAmount < 1 || requestedAmount > remaining) throw invalid(`amount_cents must be 1..${remaining}`); // pey acepta el centavo de la demo; el techo es el saldo real
    // One intent in flight; settled abonos (CONFIRMED) are history and never block the next one.
    const open = db.query("SELECT id, status FROM order_payments WHERE order_id = ? AND status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN')").get(orderId) as
      | { id: string; status: string }
      | null;
    if (open) return { existing: open.id };
    const route = merchantRoute(db, cfg, o.site_id);
    if (method === "LINK" && route.route !== "OWN_ACCOUNT") {
      throw conflict("pey payment links cannot target the store's own account; card payments are only available when the store is the pey account holder", "LINK_NOT_ELIGIBLE");
    }
    if (method === "LINK") {
      requireNewLinksEnabled(cfg.pauseNewLinks);
      if (role !== "MERCHANT" && requestedAmount !== remaining) {
        throw invalid("El enlace del comprador debe cubrir el saldo pendiente. Pide al comercio que prepare un abono.");
      }
      if (limitNewLinkInTx(db, o.site_id, orderId, Date.now())) return { limited: true };
    }
    const id = newId("opy");
    const n = (db.query("SELECT COUNT(*) AS n FROM order_payments").get() as { n: number }).n + 1;
    const numRef = String(5_000_000 + (n % 5_000_000));
    const now = nowIso();
    // Links have no documented expiry; we stop offering ours after 24 h and re-check pey before trusting any state.
    const ttl = method === "LINK" ? 86_400 : cfg.qrExpirationS;
    const expires = new Date(Date.now() + ttl * 1000).toISOString();
    db.query(
      `INSERT INTO order_payments (id, order_id, amount_cents, method, payout_route, bank_account_id, num_ref, expires_at, status, live, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,'CREATING',?,?,?)`,
    ).run(id, orderId, requestedAmount, method, route.route, route.bankAccountId ?? null, numRef, expires, client.live ? 1 : 0, now, now);
    if (o.channel === "ONLINE") {
      db.query("UPDATE orders SET reservation_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'OPEN'").run(expires, now, orderId);
      extendOnlineOrderReservationInTx(db, orderId, expires);
    }
    appendEvent(db, { actor: role === "MERCHANT" ? who.principal!.userId : "buyer", type: "order.payment_requested", entity: "order", entityId: orderId, data: { order_payment_id: id, method, amount_cents: requestedAmount, outstanding_before_cents: remaining, payout_route: route.route, live: client.live } });
    return {
      id,
      numRef,
      amount: requestedAmount,
      concept: String(o.concept),
      bankAccountId: route.bankAccountId,
      previousReservationExpiresAt: o.reservation_expires_at as string | null,
    };
  }).immediate();

  if ("closed" in created) throw conflict(`order is ${created.closed}`, created.closed === "PAID" ? "ALREADY_PAID" : "INVALID_STATE");
  if ("blocked" in created) throw conflict("el comprador debe aceptar el tiempo de preparación antes de que exista un cobro", "NEGOTIATION_REQUIRED");
  if ("limited" in created) throw new MarketError(429, "LINK_LIMITED", "Enlace temporalmente no disponible. Puedes elegir CoDi.");
  if ("existing" in created) return getOrder(db, orderId, who);

  const metadata = { order_payment_id: created.id, order_id: orderId };
  const concept = `${created.concept} ${orderId.slice(-6)}`.slice(0, 40);
  try {
    if (method === "QR") {
      const r = await client.createQr({ amountCents: created.amount, concept, expirationS: cfg.qrExpirationS, numRef: created.numRef, bankAccountId: created.bankAccountId, metadata });
      db.transaction(() => {
        const saved = db.query("UPDATE order_payments SET status = 'REQUESTED', pey_qr_id = ?, qr_string = ?, qr_image = ?, updated_at = ? WHERE id = ? AND status = 'CREATING'").run(r.id, r.qrString, r.qrImage, nowIso(), created.id);
        if (saved.changes === 1) appendEvent(db, { actor: "pey", type: "order.payment_ready", entity: "order", entityId: orderId, data: { order_payment_id: created.id, method, pey_qr_id: r.id } });
      }).immediate();
    } else if (method === "PN") {
      const r = await client.createPushNotification({ amountCents: created.amount, concept, expirationS: Math.max(360, cfg.qrExpirationS), numRef: created.numRef, bankAccountId: created.bankAccountId, metadata, phoneNumber: phone });
      db.transaction(() => {
        const saved = db.query("UPDATE order_payments SET status = 'REQUESTED', pey_transaction_id = ?, updated_at = ? WHERE id = ? AND status = 'CREATING'").run(r.transactionId, nowIso(), created.id);
        if (saved.changes === 1) appendEvent(db, { actor: "pey", type: "order.payment_ready", entity: "order", entityId: orderId, data: { order_payment_id: created.id, method, pey_transaction_id: r.transactionId } });
      }).immediate();
    } else {
      const back = `${urls.publicBaseUrl!.replace(/\/$/, "")}/pedido/${orderId}`;
      const r = await client.createPaymentLink({ amountCents: created.amount, successUrl: back + "?pagado=1", backUrl: back, clientReferenceId: created.id, metadata });
      db.transaction(() => {
        const saved = db.query("UPDATE order_payments SET status = 'REQUESTED', pey_link_id = ?, link_url = ?, updated_at = ? WHERE id = ? AND status = 'CREATING'").run(r.id, r.url, nowIso(), created.id);
        if (saved.changes === 1) appendEvent(db, { actor: "pey", type: "order.payment_ready", entity: "order", entityId: orderId, data: { order_payment_id: created.id, method, pey_link_id: r.id } });
      }).immediate();
    }
  } catch (e) {
    const pe = e instanceof PeyError ? e : new PeyError("UNKNOWN_OUTCOME", null, null, String(e));
    const st = pe.kind === "UNKNOWN_OUTCOME" ? "UNKNOWN" : "FAILED";
    db.transaction(() => {
      db.query("UPDATE order_payments SET status = ?, failure = ?, updated_at = ? WHERE id = ? AND status = 'CREATING'").run(st, `${pe.kind} ${pe.httpStatus ?? ""} ${pe.peyType ?? ""}`.trim(), nowIso(), created.id);
      // A definitive provider rejection may be retried, but retries cannot prolong an unpaid hold.
      if (st === "FAILED" && created.previousReservationExpiresAt) {
        db.query("UPDATE orders SET reservation_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'OPEN'").run(
          created.previousReservationExpiresAt,
          nowIso(),
          orderId,
        );
        extendOnlineOrderReservationInTx(db, orderId, created.previousReservationExpiresAt);
      }
      appendEvent(db, { actor: "system", type: `order.payment_${st.toLowerCase()}`, entity: "order", entityId: orderId, data: { order_payment_id: created.id, kind: pe.kind } });
    }).immediate();
    if (st === "FAILED") throw new MarketError(502, "PEY_REJECTED",
      method === "LINK" ? "Pey no pudo crear el enlace de pago." : `pey refused the charge: ${pe.message}`);
  }
  return getOrder(db, orderId, who);
}

function anomaly(db: DB, orderPaymentId: string | null, kind: string, detail: string) {
  db.query("INSERT INTO order_anomalies (id, order_payment_id, kind, detail, created_at) VALUES (?,?,?,?,?)").run(newId("anm"), orderPaymentId, kind, detail, nowIso());
  appendEvent(db, { actor: "system", type: "order.payment_anomaly", entity: "order_payment", entityId: orderPaymentId ?? "unmatched", data: { kind, detail } });
}

export type OrderOutcome = "CONFIRMED" | "EXTRA" | "PENDING" | "REJECTED" | "ALREADY";

const EXPECTED_TYPE = { QR: "API_CODI_QR", PN: "API_CODI_PN", LINK: "PAYMENT_LINK" } as const;

interface OrderTransactionEvidence {
  transactionId: string;
  tx: PeyTransaction | null;
  bound: boolean;
}

async function inspectOrderTransaction(client: PeyClient, req: Record<string, any>, transactionId: string, recoveredProviderId?: string): Promise<OrderTransactionEvidence> {
  const tx: PeyTransaction | null = transactionId ? await client.getTransaction(transactionId) : null;
  let bound = true;
  if (tx && req.method === "QR") bound = (await client.listQrTransactions(recoveredProviderId ?? req.pey_qr_id)).some((t) => t.id === transactionId);
  if (tx && req.method === "LINK") {
    const linkId = recoveredProviderId ?? req.pey_link_id;
    const link = await client.getPaymentLink(linkId);
    bound = matchesPaidLink(link, linkId, req.id, req.amount_cents, tx, transactionId);
  }
  return { transactionId, tx, bound };
}

/** The only code path that can mark an order PAID. Must run inside the caller's transaction. */
function applyOrderTransaction(db: DB, orderPaymentId: string, evidence: OrderTransactionEvidence): OrderOutcome {
  const { transactionId, tx, bound } = evidence;
  const cur = db.query("SELECT * FROM order_payments WHERE id = ?").get(orderPaymentId) as Record<string, any>;
  if (db.query("SELECT 1 FROM order_transactions WHERE transaction_id = ?").get(transactionId)) return "ALREADY";
  if (!tx) {
    anomaly(db, orderPaymentId, "TRANSACTION_NOT_FOUND", `pey has no transaction ${transactionId} for this API key`);
    return "REJECTED";
  }
  if (tx.status !== "PAID") {
    if (["CREATING", "REQUESTED", "UNKNOWN"].includes(cur.status)) {
      db.query("UPDATE order_payments SET status = 'AWAITING_BANK', updated_at = ? WHERE id = ?").run(nowIso(), orderPaymentId);
      appendEvent(db, { actor: "pey", type: "order.payment_awaiting_bank", entity: "order", entityId: cur.order_id, data: { order_payment_id: orderPaymentId, transaction_id: transactionId } });
    }
    return "PENDING";
  }
  const method = cur.method as keyof typeof EXPECTED_TYPE;
  const problems: string[] = [];
  if (tx.id !== transactionId) problems.push("transaction id mismatch");
  if (method !== "LINK" && tx.paymentMethod && tx.paymentMethod !== "CODI") problems.push(`paymentMethod ${tx.paymentMethod}`);
  if (method === "LINK" && tx.paymentMethod && tx.paymentMethod !== "CODI" && tx.paymentMethod !== "CARD") problems.push(`paymentMethod ${tx.paymentMethod}`);
  if (tx.payableType && tx.payableType !== EXPECTED_TYPE[method]) problems.push(`payableType ${tx.payableType}`);
  if (tx.currency && tx.currency !== "MXN") problems.push(`currency ${tx.currency}`);
  if (!bound) problems.push(`inconsistent ${method} settlement evidence`);
  if (method === "PN" && cur.pey_transaction_id !== transactionId) problems.push("transaction is not our push notification");
  if (problems.length) {
    anomaly(db, orderPaymentId, "TRANSACTION_MISMATCH", problems.join("; "));
    return "REJECTED";
  }
  const paidCents = mxnToCents(tx.amountBreakdown?.base ?? tx.amount);
  const now = nowIso();
  const ord = db
    .query(
      `SELECT o.total_cents, o.paid_cents, o.status, o.channel, o.site_id, o.discount_cents, o.inventory_costs, s.provider_id
       FROM orders o JOIN sites s ON s.id = o.site_id WHERE o.id = ?`,
    )
    .get(cur.order_id) as {
    total_cents: number;
    paid_cents: number;
    status: string;
    channel: string;
    site_id: string;
    provider_id: string;
    discount_cents: number;
    inventory_costs: string;
  };
  // Money arriving after the order closed (late QR on a CANCELLED or PAID order) matched a real
  // charge, so the payment happened — but it has no open obligation to settle against. It stays in
  // review exactly like the surplus; it is never booked against a reversed tab.
  if (ord.status !== "OPEN") {
    db.query("INSERT INTO order_transactions (transaction_id, order_payment_id, role, amount_cents, payment_method, date_paid, verified_at) VALUES (?,?,'EXTRA',?,?,?,?)").run(transactionId, orderPaymentId, paidCents, tx.paymentMethod ?? "CODI", tx.datePaid ?? null, now);
    anomaly(db, orderPaymentId, "PAYMENT_AFTER_CLOSE", `transaction ${transactionId} paid ${paidCents} centavos; the order is ${ord.status}: the money stays in review`);
    return "EXTRA";
  }
  const remaining = Math.max(0, ord.total_cents - (ord.paid_cents || 0));
  const hasSettlement = db.query("SELECT 1 FROM order_transactions WHERE order_payment_id = ? AND role = 'SETTLEMENT'").get(orderPaymentId);
  if (hasSettlement) {
    db.query("INSERT INTO order_transactions (transaction_id, order_payment_id, role, amount_cents, payment_method, date_paid, verified_at) VALUES (?,?,'EXTRA',?,?,?,?)").run(transactionId, orderPaymentId, paidCents, tx.paymentMethod ?? "?", tx.datePaid ?? null, now);
    anomaly(db, orderPaymentId, "EXTRA_PAYMENT", `transaction ${transactionId} paid ${paidCents} centavos on an already-settled charge`);
    return "EXTRA";
  }
  if (paidCents !== cur.amount_cents) {
    db.query("INSERT INTO order_transactions (transaction_id, order_payment_id, role, amount_cents, payment_method, date_paid, verified_at) VALUES (?,?,'EXTRA',?,?,?,?)").run(transactionId, orderPaymentId, paidCents, tx.paymentMethod ?? "?", tx.datePaid ?? null, now);
    anomaly(db, orderPaymentId, "AMOUNT_MISMATCH", `transaction ${transactionId} paid ${paidCents} centavos; the charge asked for ${cur.amount_cents}`);
    return "EXTRA";
  }
  // Abono guard: a settlement that cannot belong to this order's outstanding balance (a late
  // payment racing a newer abono) stays in review — recorded, never credited, no virtual saldo.
  if (paidCents > remaining) {
    db.query("INSERT INTO order_transactions (transaction_id, order_payment_id, role, amount_cents, payment_method, date_paid, verified_at) VALUES (?,?,'EXTRA',?,?,?,?)").run(transactionId, orderPaymentId, paidCents, tx.paymentMethod ?? "CODI", tx.datePaid ?? null, now);
    anomaly(db, orderPaymentId, "SURPLUS_PAYMENT", `transaction ${transactionId} paid ${paidCents} centavos; the outstanding balance was ${remaining}: the surplus stays in review, it is not credited`);
    return "EXTRA";
  }
  const newPaidCents = (ord.paid_cents || 0) + paidCents;
  db.query("INSERT INTO order_transactions (transaction_id, order_payment_id, role, amount_cents, payment_method, date_paid, verified_at) VALUES (?,?,'SETTLEMENT',?,?,?,?)").run(transactionId, orderPaymentId, paidCents, tx.paymentMethod ?? "CODI", tx.datePaid ?? null, now);
  db.query("UPDATE order_payments SET status = 'CONFIRMED', updated_at = ? WHERE id = ?").run(now, orderPaymentId);
  db.query("UPDATE orders SET paid_cents = ?, updated_at = ? WHERE id = ?").run(newPaidCents, now, cur.order_id);
  if (newPaidCents >= ord.total_cents) db.query("UPDATE orders SET status = 'PAID', updated_at = ? WHERE id = ? AND status = 'OPEN'").run(now, cur.order_id);
  if (ord.channel === "ONLINE") {
    const committed = commitOnlineOrderInventoryInTx(db, cur.order_id, "pey");
    recordOrderBookedInTx(db, ord.site_id, ord.provider_id, cur.order_id, ord.total_cents, ord.discount_cents, "pey");
    recordOrderCogsInTx(db, ord.site_id, ord.provider_id, cur.order_id, JSON.parse(ord.inventory_costs || "[]"), "pey");
    if (committed > 0) {
      appendEvent(db, { actor: "pey", type: "order.inventory_committed", entity: "order", entityId: cur.order_id, data: { reservation_count: committed } });
    }
  }
  recordOrderPaymentInTx(db, ord.site_id, ord.provider_id, cur.order_id, transactionId, paidCents, cur.live === 1, "pey");
  appendEvent(db, { actor: "pey", type: "order.paid", entity: "order", entityId: cur.order_id, data: { order_payment_id: orderPaymentId, transaction_id: transactionId, amount_cents: paidCents, paid_total_cents: newPaidCents, outstanding_after_cents: Math.max(0, ord.total_cents - newPaidCents), payment_method: tx.paymentMethod ?? "CODI", live: cur.live === 1 } });
  // §8: «¡Cayó la lana!» UNA sola vez por venta confirmada — digital o presencial (POS).
  // La fila es idempotente (UNIQUE order_id+kind): reintentos del webhook no duplican sonido.
  if (newPaidCents >= ord.total_cents) {
    resolveSiteNotificationInTx(db, cur.order_id, "ORDER_REQUEST");
    pushSiteNotificationInTx(db, ord.site_id, cur.order_id, "SALE_CONFIRMED");
  }
  return "CONFIRMED";
}

async function verifyOrderTx(db: DB, client: PeyClient, orderPaymentId: string, transactionId: string): Promise<OrderOutcome> {
  const req = db.query("SELECT * FROM order_payments WHERE id = ?").get(orderPaymentId) as Record<string, any>;
  const evidence = await inspectOrderTransaction(client, req, transactionId);
  return db.transaction(() => applyOrderTransaction(db, orderPaymentId, evidence)).immediate();
}

interface OrderReferenceRecovery {
  method: "QR" | "PN" | "LINK";
  value: string;
  orderId: string;
}

function recoverOrderReferenceInTx(db: DB, orderPaymentId: string, recovery: OrderReferenceRecovery) {
  const saved = recovery.method === "QR"
    ? db.query("UPDATE order_payments SET pey_qr_id = ?, status = 'REQUESTED', updated_at = ? WHERE id = ? AND status IN ('CREATING','UNKNOWN') AND pey_qr_id IS NULL").run(recovery.value, nowIso(), orderPaymentId)
    : recovery.method === "PN"
      ? db.query("UPDATE order_payments SET pey_transaction_id = ?, status = 'REQUESTED', updated_at = ? WHERE id = ? AND status IN ('CREATING','UNKNOWN') AND pey_transaction_id IS NULL").run(recovery.value, nowIso(), orderPaymentId)
      : db.query("UPDATE order_payments SET pey_link_id = ?, status = 'REQUESTED', updated_at = ? WHERE id = ? AND status IN ('CREATING','UNKNOWN') AND pey_link_id IS NULL").run(recovery.value, nowIso(), orderPaymentId);
  const current = db.query(
    recovery.method === "QR"
      ? "SELECT pey_qr_id AS provider_id FROM order_payments WHERE id = ?"
      : recovery.method === "PN"
        ? "SELECT pey_transaction_id AS provider_id FROM order_payments WHERE id = ?"
        : "SELECT pey_link_id AS provider_id FROM order_payments WHERE id = ?",
  ).get(orderPaymentId) as { provider_id: string | null } | null;
  if (current?.provider_id !== recovery.value) throw new Error("order provider reference recovery lost a concurrent update");
  if (saved.changes === 1) {
    appendEvent(db, { actor: "pey", type: "order.payment_recovered", entity: "order", entityId: recovery.orderId, data: { order_payment_id: orderPaymentId, method: recovery.method, provider_reference: recovery.value } });
  }
}

/**
 * Called by the pey webhook handler for events that matched no contract payment. Returns null when
 * the event is not ours either. Throws when pey cannot be asked (the webhook then answers 500 and
 * its receipt stays retryable).
 */
export async function handleCommerceEvent(
  db: DB,
  client: PeyClient,
  ev: Record<string, any>,
  complete?: (outcomes: OrderOutcome[]) => void,
): Promise<{ outcomes: OrderOutcome[] } | null> {
  const linkMeta = Array.isArray(ev.transactions)
    ? ev.transactions.map((t: any) => t?.metadata?.externalMetadata ?? t?.metadata).find((m: unknown) => m && typeof m === "object")
    : null;
  const meta = ev.metadata?.externalMetadata ?? ev.metadata ?? linkMeta ?? {};
  const find = (sql: string, v: unknown) => (typeof v === "string" && v ? (db.query(sql).get(v) as { id: string } | null)?.id ?? null : null);
  let id: string | null = null;
  let providerId: string | undefined;
  let recovery: OrderReferenceRecovery | null = null;
  let txIds: string[] = [];
  if (ev.type === "codi.qr.payment_received") {
    id = find("SELECT id FROM order_payments WHERE pey_qr_id = ?", ev.codiQrId);
    providerId = typeof ev.codiQrId === "string" && ev.codiQrId ? ev.codiQrId : undefined;
    txIds = [String(ev.transactionId ?? "")];
  } else if (ev.type === "codi.pn.payment_received") {
    id = find("SELECT id FROM order_payments WHERE pey_transaction_id = ?", ev.transactionId);
    providerId = typeof ev.transactionId === "string" && ev.transactionId ? ev.transactionId : undefined;
    txIds = [String(ev.transactionId ?? "")];
  } else if (ev.type === "payment_link.status_updated") {
    id = find("SELECT id FROM order_payments WHERE pey_link_id = ?", ev.paymentLinkId);
    providerId = typeof ev.paymentLinkId === "string" && ev.paymentLinkId ? ev.paymentLinkId : undefined;
    txIds = Array.isArray(ev.transactions) ? ev.transactions.map((t: any) => String(t?.transactionId ?? "")).filter(Boolean) : [];
  }
  // A resource created before a crash/timeout is adopted only through the complete metadata we issued.
  if (!id && typeof meta.order_payment_id === "string") {
    const r = db.query("SELECT id, order_id, status, method FROM order_payments WHERE id = ?").get(meta.order_payment_id) as { id: string; order_id: string; status: string; method: string } | null;
    if (r && ["CREATING", "UNKNOWN"].includes(r.status) && meta.order_id === r.order_id && providerId) {
      const expectedMethod = ev.type === "codi.qr.payment_received" ? "QR" : ev.type === "codi.pn.payment_received" ? "PN" : ev.type === "payment_link.status_updated" ? "LINK" : null;
      if (!expectedMethod || r.method !== expectedMethod) return null;
      id = r.id;
      recovery = { method: expectedMethod, value: providerId, orderId: r.order_id };
    }
  }
  if (!id) return null;
  const req = db.query("SELECT * FROM order_payments WHERE id = ?").get(id) as Record<string, any>;
  const evidence: OrderTransactionEvidence[] = [];
  for (const transactionId of txIds) evidence.push(await inspectOrderTransaction(client, req, transactionId, recovery?.value));
  return db.transaction(() => {
    if (recovery) recoverOrderReferenceInTx(db, id!, recovery);
    const outcomes = evidence.length ? evidence.map((item) => applyOrderTransaction(db, id!, item)) : ["PENDING" as const];
    complete?.(outcomes);
    return { outcomes };
  }).immediate();
}

/** Buyer or merchant asks the server to re-check pey (lost webhook). Never trusts the caller's word. */
export async function refreshOrder(db: DB, cfg: PaymentsConfig, orderId: string, who: { token?: string | null; principal?: Principal | null }, orderPaymentId?: unknown) {
  const client = requireClient(cfg);
  getOrder(db, orderId, who); // authorisation
  if (orderPaymentId !== undefined && (typeof orderPaymentId !== "string" || !orderPaymentId)) throw invalid("order_payment_id must be a nonempty string");
  const pay = (orderPaymentId === undefined
    ? db.query("SELECT * FROM order_payments WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(orderId)
    : db.query("SELECT * FROM order_payments WHERE id = ? AND order_id = ?").get(orderPaymentId, orderId)) as Record<string, any> | null;
  if (orderPaymentId !== undefined) {
    if (!pay) throw notFound("order payment not found");
    if (!pay.pey_qr_id && !pay.pey_transaction_id && !pay.pey_link_id) throw conflict("this attempt has no Pey reference to refresh", "PAYMENT_REFERENCE_UNAVAILABLE");
  }
  if (pay) {
    if (pay.method === "PN" && pay.pey_transaction_id) await verifyOrderTx(db, client, pay.id, pay.pey_transaction_id);
    if (pay.method === "QR" && pay.pey_qr_id) for (const t of await client.listQrTransactions(pay.pey_qr_id)) if (t.status === "PAID") await verifyOrderTx(db, client, pay.id, t.id);
    if (pay.method === "LINK" && pay.pey_link_id) {
      const link = await client.getPaymentLink(pay.pey_link_id);
      for (const t of link?.transactions ?? []) await verifyOrderTx(db, client, pay.id, t.transactionId);
    }
  }
  db.transaction(() => expireStaleOrderPayments(db, orderId)).immediate();
  return getOrder(db, orderId, who);
}

/** A human merchant cancels an unpaid order. A confirmed payment can never be cancelled here. */
export function cancelOrder(db: DB, p: Principal, orderId: string) {
  if (p.kind !== "human" || p.agentProviderId) throw forbidden("only a human merchant may cancel orders");
  requireScope(p, "payment:write");
  return db.transaction(() => {
    const o = loadOrder(db, orderId);
    if (canSee(db, o, { principal: p }) !== "MERCHANT") throw notFound("order not found");
    if (o.status !== "OPEN") throw conflict(`order is ${o.status}`, "INVALID_STATE");
    const live = db.query("SELECT 1 FROM order_payments WHERE order_id = ? AND status IN ('AWAITING_BANK','CONFIRMED')").get(orderId);
    if (live) throw conflict("a payment is being settled for this order", "INVALID_STATE");
    // A tab with settled abonos is financial history, not a disposable draft: it stays until a
    // refund policy exists (compose FASE 2: sobrantes y reversiones requieren revisión, no borrado).
    if ((o.paid_cents ?? 0) > 0) throw conflict("this order already has settled payments; cancelling it requires a refund policy", "INVALID_STATE");
    db.query("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(nowIso(), orderId);
    const siteRow = db.query("SELECT provider_id FROM sites WHERE id = ?").get(o.site_id) as { provider_id: string };
    releaseOrderInventoryInTx(db, o.site_id, orderId, p.userId);
    reverseOrderEntriesInTx(db, o.site_id, siteRow.provider_id, orderId, p.userId);
    appendEvent(db, { actor: p.userId, type: "order.cancelled", entity: "order", entityId: orderId });
    // §4: la solicitud murió — la campana deja de sonar aunque nadie la abriera.
    resolveSiteNotificationInTx(db, orderId, "ORDER_REQUEST");
    return getOrder(db, orderId, { principal: p });
  }).immediate();
}

// ---- Hackatón §6: solicitud -> tiempo propuesto -> aceptar/rechazar -> cobro ------------------

/**
 * El comerciante propone un tiempo de preparación para un pedido ONLINE abierto.
 * El comprador tiene NEGOTIATION_WINDOW_MS para responder; la propuesta no mueve dinero.
 * La ventana vive dentro de la retención de inventario: se estira para que la respuesta
 * no muera antes de que el comprador conteste.
 */
export function proposeOrderTime(db: DB, p: Principal, orderId: string, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  const minutes = body.prep_minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 10 || minutes > 240) {
    throw invalid(`prep_minutes debe ser un entero 10..240 (rápidos: ${PREP_QUICK_OPTIONS.join(", ")})`);
  }
  return db.transaction(() => {
    const o = loadOrder(db, orderId);
    if (canSee(db, o, { principal: p }) !== "MERCHANT") throw notFound("order not found");
    if (o.channel !== "ONLINE") throw conflict("la venta en mostrador es cara a cara: no negocia tiempo de preparación", "INVALID_STATE");
    if (o.status !== "OPEN") throw conflict(`el pedido está ${o.status}`, "INVALID_STATE");
    if (o.approval_required && p.kind !== "human") throw forbidden("only the merchant can approve an iMessage order");
    expireStaleNegotiationInTx(db, orderId);
    const cur = db.query("SELECT status FROM order_negotiations WHERE order_id = ?").get(orderId) as { status: string } | null;
    if (cur?.status === "PROPOSED") throw conflict("ya hay una propuesta esperando la respuesta del comprador", "INVALID_STATE");
    if (cur?.status === "ACCEPTED") throw conflict("el comprador ya aceptó un tiempo; cobra o prepara el pedido", "INVALID_STATE");
    const now = nowIso();
    const expires = new Date(Date.now() + NEGOTIATION_WINDOW_MS).toISOString();
    db.query(
      `INSERT INTO order_negotiations (order_id, status, prep_minutes, proposed_by, proposed_at, expires_at) VALUES (?, 'PROPOSED', ?, ?, ?, ?)
       ON CONFLICT(order_id) DO UPDATE SET status = 'PROPOSED', prep_minutes = excluded.prep_minutes,
         proposed_by = excluded.proposed_by, proposed_at = excluded.proposed_at, expires_at = excluded.expires_at, answered_at = NULL`,
    ).run(orderId, minutes, p.userId, now, expires);
    // The answer window must fit inside the buyer's inventory hold, or acceptance could die with the hold.
    const hold = new Date(Date.parse(expires) + 60_000).toISOString();
    if (o.stock_approval_required === 1) {
      if (p.kind !== "human") throw forbidden("only the merchant can reserve tracked stock");
      if (Date.parse(o.reservation_expires_at) <= Date.now()) throw conflict("order expired", "INVALID_STATE");
      if (!cur) {
        const { tracked } = onlineInventoryInTx(db, o.site_id, JSON.parse(o.items), { orderId, expiresAt: hold, actor: p.userId });
        if (!tracked) throw conflict("inventory policy changed, request a fresh checkout", "VERSION_MISMATCH");
        appendEvent(db, { actor: p.userId, type: "order.inventory_reserved", entity: "order", entityId: orderId, data: { expires_at: hold } });
      }
    }
    if (!o.reservation_expires_at || Date.parse(hold) > Date.parse(o.reservation_expires_at)) {
      db.query("UPDATE orders SET reservation_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'OPEN'").run(hold, now, orderId);
      extendOnlineOrderReservationInTx(db, orderId, hold);
    }
    appendEvent(db, { actor: p.userId, type: "order.time_proposed", entity: "order", entityId: orderId, data: { prep_minutes: minutes, expires_at: expires } });
    // §4: el comerciante RESPONDIÓ efectivamente — la campana y el sonido se detienen.
    resolveSiteNotificationInTx(db, orderId, "ORDER_REQUEST");
    return { order_id: orderId, ...negotiationSnapshot(db, orderId)! };
  }).immediate();
}

/**
 * El comprador responde la propuesta (§6C). Aceptar habilita el cobro; rechazar termina la
 * solicitud SIN dinero: el pedido se cancela, el inventario se libera y el comerciante queda
 * notificado de la operación no concretada. Sólo el token del pedido (BUYER) responde.
 */
export function answerOrderProposal(db: DB, orderId: string, who: { token?: string | null; principal?: Principal | null }, body: Record<string, unknown>) {
  const accept = body.accept;
  if (typeof accept !== "boolean") throw invalid("accept debe ser true o false");
  return db.transaction(() => {
    const o = loadOrder(db, orderId);
    const role = canSee(db, o, who);
    if (!role) throw notFound("order not found");
    if (role !== "BUYER") throw forbidden("sólo el comprador puede aceptar o rechazar el tiempo propuesto");
    if (o.status !== "OPEN") throw conflict(`el pedido está ${o.status}`, "INVALID_STATE");
    // Double-guard: with the payOrder gate this cannot exist, but a settlement can never be
    // contradicted by a negotiation answer.
    const live = db.query("SELECT 1 FROM order_payments WHERE order_id = ? AND status IN ('AWAITING_BANK','CONFIRMED')").get(orderId);
    if (live) throw conflict("hay un cobro en curso para este pedido", "INVALID_STATE");
    const neg = db.query("SELECT * FROM order_negotiations WHERE order_id = ?").get(orderId) as
      | { status: string; expires_at: string }
      | null;
    if (!neg || neg.status !== "PROPOSED") throw conflict("no hay una propuesta viva que responder", "INVALID_STATE");
    const now = nowIso();
    if (Date.parse(neg.expires_at) <= Date.parse(now)) {
      // No write here: a throw inside this transaction would roll it back. The site-wide sweeper
      // (expireStaleOnlineOrdersInTx) persists EXPIRED; negotiationSnapshot already reports it.
      throw conflict("la propuesta ya expiró", "PROPOSAL_EXPIRED");
    }
    if (accept) {
      db.query("UPDATE order_negotiations SET status = 'ACCEPTED', answered_at = ? WHERE order_id = ? AND status = 'PROPOSED'").run(now, orderId);
      appendEvent(db, { actor: "buyer", type: "order.time_accepted", entity: "order", entityId: orderId });
      return getOrder(db, orderId, who);
    }
    db.query("UPDATE order_negotiations SET status = 'REJECTED', answered_at = ? WHERE order_id = ? AND status = 'PROPOSED'").run(now, orderId);
    db.query("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ? AND status = 'OPEN'").run(now, orderId);
    const siteRow = db.query("SELECT provider_id FROM sites WHERE id = ?").get(o.site_id) as { provider_id: string };
    releaseOrderInventoryInTx(db, o.site_id, orderId, "buyer");
    reverseOrderEntriesInTx(db, o.site_id, siteRow.provider_id, orderId, "buyer");
    appendEvent(db, { actor: "buyer", type: "order.time_rejected", entity: "order", entityId: orderId, data: { not_concluded: true } });
    // §8: operación no concretada (05) — sin dinero, sonando UNA sola vez.
    resolveSiteNotificationInTx(db, orderId, "ORDER_REQUEST");
    pushSiteNotificationInTx(db, o.site_id, orderId, "NOT_CONCLUDED");
    return getOrder(db, orderId, who);
  }).immediate();
}

/**
 * §6E: preparación y entrega. El comerciante mueve un pedido PAGADO por los estados físicos
 * PREPARING -> READY -> DELIVERED (idempotentes, sin brincos: no se entrega lo no listado).
 * Nunca contradice el dinero: orders.status queda intocado.
 */
export function setOrderFulfillment(db: DB, p: Principal, orderId: string, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  const status = String(body.status ?? "");
  if (status !== "PREPARING" && status !== "READY" && status !== "DELIVERED") throw invalid("status debe ser PREPARING, READY o DELIVERED");
  return db.transaction(() => {
    const o = loadOrder(db, orderId);
    if (canSee(db, o, { principal: p }) !== "MERCHANT") throw notFound("order not found");
    if (o.status !== "PAID") throw conflict("sólo los pedidos con pago confirmado se preparan o entregan", "INVALID_STATE");
    const cur = db.query("SELECT status FROM order_fulfillment WHERE order_id = ?").get(orderId) as { status: string } | null;
    if (cur?.status === status) return { order_id: orderId, status, unchanged: true };
    const previousStatus = { PREPARING: null, READY: "PREPARING", DELIVERED: "READY" }[status];
    if ((cur?.status ?? null) !== previousStatus) throw conflict("el estado de entrega debe avanzar de preparación a listo y después a entregado", "INVALID_STATE");
    const now = nowIso();
    db.query(
      `INSERT INTO order_fulfillment (order_id, status, set_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(order_id) DO UPDATE SET status = excluded.status, set_by = excluded.set_by, updated_at = excluded.updated_at`,
    ).run(orderId, status, p.userId, now);
    appendEvent(db, { actor: p.userId, type: "order.fulfillment_updated", entity: "order", entityId: orderId, data: { status, previous: cur?.status ?? null } });
    return { order_id: orderId, status, previous: cur?.status ?? null };
  }).immediate();
}

/** Deterministic receipt for a paid order. */
export function orderReceipt(db: DB, orderId: string, who: { token?: string | null; principal?: Principal | null }) {
  const v = getOrder(db, orderId, who) as ReturnType<typeof publicView> & { payment: Record<string, any> | null };
  if (v.status !== "PAID" || !v.payment?.settlement) throw conflict("receipts exist only for paid orders", "INVALID_STATE");
  const settlements = db.query(
    `SELECT t.transaction_id, t.amount_cents, t.payment_method, t.date_paid, p.method, p.payout_route
     FROM order_payments p JOIN order_transactions t ON t.order_payment_id = p.id
     WHERE p.order_id = ? AND t.role = 'SETTLEMENT' ORDER BY t.rowid`,
  ).all(orderId);
  const receipt = {
    schema: "isymarket.order-receipt/v1",
    live: v.payment.live,
    order_id: v.id,
    store: v.store.slug,
    items: v.items,
    total_cents: v.total_cents,
    currency: "MXN",
    method: v.payment.method,
    payout_route: v.payment.payout_route,
    pey: { transaction_id: v.payment.settlement.transaction_id, payment_method: v.payment.settlement.payment_method, date_paid: v.payment.settlement.date_paid },
    // Existing single-payment receipts keep the same canonical content and digest.
    ...(settlements.length > 1 ? { settlements } : {}),
  };
  return { receipt, receipt_sha256: sha256Hex(canonical(receipt)) };
}
