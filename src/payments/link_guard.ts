import { appendEvent } from "../core/audit";
import type { DB } from "../core/db";
import { invalid, MarketError } from "../core/util";
import type { PeyPaymentLink, PeyTransaction } from "./pey_client";

// Card details belong only on the hosted page. Never echo unknown keys or values.
export function validateChargeFields(body: Record<string, unknown>, source: "order" | "contract") {
  for (const key of Object.keys(body)) {
    if (key === "method" || (key === "amount_cents" && typeof body[key] === "number")) continue;
    // Legacy contract clients echo terms. Only the signed version supplies the actual values.
    if (source === "contract" && (key === "beneficiary_user_id" || key === "amount") && typeof body[key] === "string") continue;
    if (key === "phone_number" && body.method === "PN" && typeof body.phone_number === "string") continue;
    throw invalid("Solicitud de cobro inválida. Ingresa los datos de tarjeta únicamente en Pey.");
  }
}

export function requireNewLinksEnabled(paused?: boolean) {
  if (paused) throw new MarketError(503, "LINK_PAUSED", "Los enlaces están en pausa. Puedes elegir CoDi.");
}

// Starting policy for small stores. All links in this database share one Pey account.
// Count reservations, including concurrent creates and failed attempts, never page views.
const minute = 60_000;
const windowMs = 15 * minute;
export function limitNewLinkInTx(db: DB, siteId: string, orderId: string, now: number): boolean {
  const since = (duration: number) => new Date(now - duration).toISOString();
  const row = db.query(`
    SELECT COUNT(*) AS account,
      COUNT(*) FILTER (WHERE o.site_id = ? AND p.created_at > ?) AS site,
      COUNT(*) FILTER (WHERE p.order_id = ?) AS retries
    FROM order_payments p JOIN orders o ON o.id = p.order_id
    WHERE p.method = 'LINK' AND p.status <> 'CONFIRMED' AND p.created_at > ?
  `).get(siteId, since(minute), orderId, since(windowMs)) as {account: number; site: number; retries: number};
  const reason = row.retries >= 3 ? "order" : row.site >= 12 ? "site" : row.account >= 60 ? "account" : null;
  if (!reason) return false;

  // One audit sample per affected site per minute. No card data or buyer identifiers.
  const last = db.query(`SELECT at FROM events WHERE entity='site' AND entity_id=?
    AND type='payment.link_limited' ORDER BY seq DESC LIMIT 1`).get(siteId) as {at: string} | null;
  if (!last || last.at <= since(minute)) {
    appendEvent(db, { actor: "system", type: "payment.link_limited", entity: "site", entityId: siteId, data: { reason } });
  }
  return true;
}

function cents(value: unknown) {
  if (typeof value !== "number" || value <= 0) return null;
  const n = Math.round(value * 100);
  return Number.isSafeInteger(n) && n / 100 === value ? n : null;
}

// Link and transaction are independent provider reads. Neither a return URL nor
// the webhook body is evidence of settlement. Compare the base before card fees.
export function matchesPaidLink(link: PeyPaymentLink | null, linkId: string, requestId: string,
  requestedCents: number, tx: PeyTransaction, transactionId: string): boolean {
  if (!link || link.id !== linkId || link.status !== "PAID" || cents(link.amount) !== requestedCents) return false;
  if ((link.isMultiplePayments != null && link.isMultiplePayments !== false) || (link.remainingAmount != null && link.remainingAmount !== 0)) return false;
  if (link.clientReferenceId != null && link.clientReferenceId !== requestId) return false;
  if (tx.status !== "PAID" || tx.id !== transactionId || tx.currency !== "MXN" || tx.payableType !== "PAYMENT_LINK") return false;
  if (tx.payableId != null && tx.payableId !== linkId) return false;
  if (tx.paymentMethod !== "CARD" && tx.paymentMethod !== "CODI") return false;
  const total = cents(tx.amount);
  const base = cents(tx.amountBreakdown == null ? tx.amount : tx.amountBreakdown.base);
  if (total === null || base === null || total < base) return false;
  const item = Array.isArray(link.transactions) && link.transactions.find(t => t?.transactionId === transactionId);
  return !!item && (item.paymentMethod == null || item.paymentMethod === tx.paymentMethod)
    && (item.amountBreakdown?.base == null || cents(item.amountBreakdown.base) === base);
}
