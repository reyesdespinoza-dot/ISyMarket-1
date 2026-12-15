// Pedidos por iMessage (Linq) dentro de ISyMarket. docs/LINQ_POR_TIENDA.md, fases 0 a 4.
//
// Reglas que este archivo no rompe (AGENTS.md):
// - Lo que escribe el cliente es dato. El agente es un planificador cerrado y determinista: sólo
//   puede buscar en el catálogo publicado, armar un carrito con precios del servidor, crear un
//   pedido ONLINE, aceptar o rechazar el tiempo que propuso la tienda (como comprador) y pedir a
//   Pey el link de pago. Ninguna frase del cliente cambia precios, montos, tiendas ni permisos.
// - Ninguna acción mueve dinero. El pago sólo se confirma por el webhook firmado de Pey
//   (handlePeyWebhook), igual que en la tienda web; aquí sólo se le cuenta al cliente.
// - Sólo se contesta a quien escribió, en chats 1 a 1. Un chat de grupo, un eco del propio número
//   o un evento sin firma válida no producen respuesta.
// - Nunca se guarda el teléfono o correo del cliente en claro (HMAC por número) ni el texto de sus
//   mensajes. Nunca se imprime una llave, un secreto ni un token.
// - Con «pasa por Studio» (por defecto), ningún pedido por iMessage tiene cobro hasta que la
//   tienda lo acepta en Studio (propone tiempo) y el cliente dice que sí.
import { requireScope, type Principal } from "../core/auth";
import { appendEvent } from "../core/audit";
import type { DB } from "../core/db";
import type { RateLimiter } from "../core/ratelimit";
import { conflict, forbidden, invalid, MarketError, newId, notFound, nowIso, sha256Hex } from "../core/util";
import { actsForProvider } from "../market/catalog";
import { lookupCp, type ZonaCp } from "../market/cp";
import { answerOrderProposal, createOnlineOrder, expireStaleOnlineOrders, getOrder, payOrder, quoteOnlineOrder } from "../commerce/orders";
import { publishedSnapshot } from "../commerce/sites";
import type { ProductRow, SiteSpec } from "../commerce/sitegen";
import type { PaymentsConfig } from "../payments/payments";
import { verifyStandardWebhook, WebhookVerificationError } from "../payments/standard_webhooks";
import { dirname, join } from "node:path";
import { FixtureLinqSubscriber, LinqHttpSubscriber, LinqSender, normalizeHandle, parseInbound, RecordingSender, type LinqInbound, type LinqSenderLike, type LinqSubscriber } from "./linq";
import { configIssues, linqWebhookUrl } from "./linq_readiness";
import { LinqVault } from "./linq_vault";

// ---- Configuración -------------------------------------------------------------------------

export interface LinqConfig {
  /** fixture = nada sale a Linq (RecordingSender). live = API real de Linq. Sin config = apagado. */
  mode: "fixture" | "live";
  vault: LinqVault;
  /** Número compartido de ISyMarket (Fase 1). null = sin número compartido. */
  platformNumber: string | null;
  /** Secreto de firma del webhook del número compartido. null = la ruta compartida contesta 503. */
  platformSecret: string | null;
  platformSender: LinqSenderLike | null;
  /** Remitente para el Linq propio de una tienda (Fase 4), con su llave ya abierta. */
  senderFor(apiKey: string): LinqSenderLike;
  subscriber: LinqSubscriber;
  /** Sólo en fixture: todo lo que «se habría enviado». */
  recorder?: RecordingSender;
}

/** Modo de prueba: nada sale a Linq, las suscripciones son simuladas. */
export function fixtureLinq(o: { platformSecret?: string | null; platformNumber?: string | null; vault?: LinqVault } = {}): LinqConfig {
  const recorder = new RecordingSender();
  return {
    mode: "fixture",
    vault: o.vault ?? LinqVault.ephemeral(),
    platformNumber: o.platformNumber === undefined ? "+15550000000" : o.platformNumber,
    platformSecret: o.platformSecret ?? null,
    platformSender: recorder,
    senderFor: () => recorder,
    subscriber: new FixtureLinqSubscriber(),
    recorder,
  };
}

/**
 * LINQ_MODE=off (por defecto) | fixture | live. La llave maestra vive en ISYMARKET_LINQ_KEY_FILE
 * (por defecto junto a la base, como audit-anchor.key). live exige LINQ_API_KEY y
 * LINQ_WEBHOOK_SECRET del número compartido; nunca se imprimen.
 */
export function linqFromEnv(env: Record<string, string | undefined>, dbPath: string): LinqConfig | null {
  const mode = env.LINQ_MODE ?? "off";
  if (mode === "off") return null;
  if (mode !== "fixture" && mode !== "live") throw new Error("LINQ_MODE must be off, fixture or live");
  if (mode === "live") {
    const errors = configIssues(env);
    if (errors.length) throw new Error(errors.join(" "));
  }
  const vault = dbPath === ":memory:" ? LinqVault.ephemeral() : LinqVault.fromFile(env.ISYMARKET_LINQ_KEY_FILE ?? join(dirname(dbPath), "linq-master.key"));
  const secret = env.LINQ_WEBHOOK_SECRET || null;
  const number = env.LINQ_NUMBER || null;
  if (mode === "fixture") return fixtureLinq({ platformSecret: secret, platformNumber: number ?? undefined, vault });
  const key = env.LINQ_API_KEY!;
  return {
    mode: "live",
    vault,
    platformNumber: number,
    platformSecret: secret,
    platformSender: new LinqSender(key),
    senderFor: (k) => new LinqSender(k),
    subscriber: new LinqHttpSubscriber(),
  };
}

export interface LinqDeps {
  db: DB;
  linq: LinqConfig;
  pay: PaymentsConfig;
  publicUrl: string | null;
  limiter?: RateLimiter | null;
}

const PLATFORM = "PLATFORM";
const channelScope = (linq: LinqConfig, siteId: string | null) =>
  linq.mode + ":" + (siteId ? `SITE:${siteId}` : PLATFORM);
const aadKey = (siteId: string) => `site_linq_connections:${siteId}:api_key`;
const aadSecret = (siteId: string) => `site_linq_connections:${siteId}:webhook_secret`;
const aadToken = (siteId: string, orderId: string) => `linq_order_links:${siteId}:${orderId}`;
const PLATFORM_DAILY_CAP = 2000;
const MAX_ATTEMPTS = 3;
const LINK_TTL_DAYS = 7;

// ---- Ajustes por tienda (Studio) -------------------------------------------------------------

export interface LinqSettings {
  enabled: boolean;
  welcome: string;
  can_order: boolean;
  studio_approval: boolean;
  daily_cap: number;
  zone_cp: string | null;
}

const DEFAULT_SETTINGS: LinqSettings = { enabled: false, welcome: "", can_order: true, studio_approval: true, daily_cap: 200, zone_cp: null };

function settingsFor(db: DB, siteId: string): LinqSettings {
  const r = db.query("SELECT * FROM site_linq_settings WHERE site_id = ?").get(siteId) as Record<string, any> | null;
  if (!r) return { ...DEFAULT_SETTINGS };
  return {
    enabled: r.enabled === 1,
    welcome: r.welcome ?? "",
    can_order: r.can_order === 1,
    studio_approval: r.studio_approval === 1,
    daily_cap: r.daily_cap,
    zone_cp: r.zone_cp ?? null,
  };
}

function ownSite(db: DB, p: Principal, siteId: string, scope: "site:read" | "site:write") {
  requireScope(p, scope);
  if (p.kind !== "human" || p.agentProviderId) throw forbidden("Sólo el comerciante puede gestionar iMessage.");
  const s = db.query("SELECT id, slug, provider_id FROM sites WHERE id = ?").get(siteId) as { id: string; slug: string; provider_id: string } | null;
  if (!s || !actsForProvider(db, p, s.provider_id)) throw notFound("site not found");
  return s;
}

/** GET /v1/sites/:id/linq — lo que Studio muestra. Nunca devuelve una llave ni un secreto. */
export function getSiteLinq(deps: LinqDeps | null, p: Principal, siteId: string) {
  const { db } = requireDeps(deps, p);
  const s = ownSite(db, p, siteId, "site:read");
  const zone = db.query("SELECT vecinito_enabled, vecinito_hours, negotiation_required FROM sites WHERE id=?").get(siteId) as {vecinito_enabled:number; vecinito_hours:string|null; negotiation_required:number};
  const recent = db.query(`SELECT o.id, o.items, o.status, o.total_cents, o.approval_required, o.stock_approval_required,
      n.status AS negotiation, n.prep_minutes, f.status AS fulfillment
    FROM linq_order_links l JOIN orders o ON o.id=l.order_id AND o.site_id=l.site_id
    LEFT JOIN order_negotiations n ON n.order_id=o.id
    LEFT JOIN order_fulfillment f ON f.order_id=o.id
    WHERE l.site_id=? ORDER BY (o.status='OPEN' OR (o.status='PAID' AND COALESCE(f.status,'')!='DELIVERED')) DESC,
      o.created_at DESC, o.rowid DESC LIMIT 20`).all(siteId) as Array<Record<string, any>>;
  const conn = db.query("SELECT key_hint, linq_number, status, created_at FROM site_linq_connections WHERE site_id = ?").get(siteId) as Record<string, any> | null;
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const conversations = (db.query("SELECT COUNT(*) AS n FROM linq_conversations WHERE site_id = ?").get(siteId) as { n: number }).n;
  const orders7d = (db.query("SELECT COUNT(*) AS n FROM linq_order_links WHERE site_id = ? AND created_at > ?").get(siteId, week) as { n: number }).n;
  const sent24h = (db.query("SELECT COUNT(*) AS n FROM linq_outbox WHERE site_id = ? AND status = 'SENT' AND sent_at > ?").get(siteId, since) as { n: number }).n;
  const needsHuman = db
    .query("SELECT id, needs_human_at FROM linq_conversations WHERE site_id = ? AND needs_human_at IS NOT NULL AND blocked = 0 AND scope IN (?,?) ORDER BY needs_human_at DESC LIMIT 20")
    .all(siteId, channelScope(deps!.linq, null), channelScope(deps!.linq, siteId)) as Array<{ id: string; needs_human_at: string }>;
  return {
    site_id: siteId,
    mode: deps!.linq.mode,
    settings: settingsFor(db, siteId),
    hours: zone.vecinito_hours, nearby: !!zone.vecinito_enabled,
    orders: recent.map(o => ({ ...o, items: JSON.parse(o.items).map(({name, qty}: {name:string; qty:number}) => ({name, qty})),
      must_approve: !!(zone.negotiation_required || o.approval_required || o.stock_approval_required) })),
    shared_number: deps!.linq.platformNumber ? { number: deps!.linq.platformNumber, text: `tienda:${s.slug}` } : null,
    own_connection: conn ? { status: conn.status, key_hint: conn.key_hint, linq_number: conn.linq_number || null, connected_at: conn.created_at } : null,
    stats: { conversations, orders_7d: orders7d, sent_24h: sent24h },
    needs_human: needsHuman.map((c) => ({ conversation_id: c.id, since: c.needs_human_at })),
  };
}

function requireDeps(deps: LinqDeps | null, _p?: Principal): LinqDeps {
  if (!deps) throw new MarketError(503, "LINQ_DISABLED", "los pedidos por iMessage no están configurados en este servidor");
  return deps;
}

/** POST /v1/sites/:id/linq — prende/apaga y ajusta. Campos ausentes = sin cambio. */
export function updateSiteLinq(deps: LinqDeps | null, p: Principal, siteId: string, body: Record<string, unknown>) {
  const { db } = requireDeps(deps, p);
  ownSite(db, p, siteId, "site:write");
  if (body.hours !== undefined && (typeof body.hours !== "string" || body.hours.length > 120)) throw invalid("Horario de hasta 120 caracteres");
  const cur = settingsFor(db, siteId);
  const next: LinqSettings = { ...cur };
  for (const k of ["enabled", "can_order", "studio_approval"] as const) {
    if (body[k] === undefined) continue;
    if (typeof body[k] !== "boolean") throw invalid(`${k} debe ser true o false`);
    next[k] = body[k] as boolean;
  }
  if (body.welcome !== undefined) {
    if (typeof body.welcome !== "string") throw invalid("welcome debe ser texto");
    next.welcome = body.welcome.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 280);
  }
  if (body.daily_cap !== undefined) {
    const n = body.daily_cap;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 10 || n > 2000) throw invalid("daily_cap debe ser un entero 10..2000");
    next.daily_cap = n;
  }
  if (body.zone_cp !== undefined) {
    if (body.zone_cp === null || body.zone_cp === "") next.zone_cp = null;
    else {
      const z = lookupCp(String(body.zone_cp)); // 400 / 404 honesto si no existe
      next.zone_cp = z.cp;
    }
  }
  const now = nowIso();
  db.transaction(() => {
    if (typeof body.hours === "string") db.query("UPDATE sites SET vecinito_hours=?, updated_at=? WHERE id=?").run(body.hours.trim() || null, now, siteId);
    db.query(
      `INSERT INTO site_linq_settings (site_id, enabled, welcome, can_order, studio_approval, daily_cap, zone_cp, updated_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(site_id) DO UPDATE SET enabled = excluded.enabled, welcome = excluded.welcome, can_order = excluded.can_order,
         studio_approval = excluded.studio_approval, daily_cap = excluded.daily_cap, zone_cp = excluded.zone_cp,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).run(siteId, next.enabled ? 1 : 0, next.welcome, next.can_order ? 1 : 0, next.studio_approval ? 1 : 0, next.daily_cap, next.zone_cp, p.userId, now);
    appendEvent(db, {
      actor: p.userId,
      type: "site.linq_settings_updated",
      entity: "site",
      entityId: siteId,
      data: { enabled: next.enabled, can_order: next.can_order, studio_approval: next.studio_approval, daily_cap: next.daily_cap, zone_cp: next.zone_cp },
    });
  }).immediate();
  return getSiteLinq(deps, p, siteId);
}

// Reject duplicate subscriptions before making a provider call, including simultaneous clicks.
const connecting = new WeakMap<DB, Set<string>>();
function assertLineFree(db: DB, siteId: string, number: string) {
  if (db.query("SELECT 1 FROM site_linq_connections WHERE status='ACTIVE' AND (site_id=? OR linq_number=?)").get(siteId, number))
    throw conflict("La tienda o el número ya tiene una conexión activa.", "LINQ_CONNECTED");
}

/**
 * POST /v1/sites/:id/linq/connect — Fase 4: la tienda conecta su propio Linq. Sólo una persona
 * (no un agente). La llave se usa una vez para crear la suscripción y se guarda sellada; nunca
 * vuelve a salir del servidor, ni en esta respuesta (sólo los últimos 4 caracteres).
 */
export async function connectSiteLinq(deps: LinqDeps | null, p: Principal, siteId: string, body: Record<string, unknown>) {
  const d = requireDeps(deps, p);
  const { db, linq } = d;
  ownSite(db, p, siteId, "site:write");
  if (p.kind !== "human") throw forbidden("sólo la persona dueña de la tienda conecta su Linq");
  const apiKey = typeof body.api_key === "string" ? body.api_key.trim() : "";
  if (apiKey.length < 10 || apiKey.length > 400 || /\s/.test(apiKey)) throw invalid("api_key no parece una llave de Linq");
  const number = typeof body.linq_number === "string" ? body.linq_number.replace(/[\s-]/g, "") : "";
  if (!/^\+[1-9][0-9]{9,14}$/.test(number)) throw invalid("linq_number debe ser un teléfono");
  const base = (d.publicUrl ?? "").replace(/\/$/, "");
  let u: URL | null = null;
  try {
    u = base ? new URL(base) : null;
  } catch {
    u = null;
  }
  const local = !!u && u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  if (!u || (u.protocol !== "https:" && !(local && linq.mode === "fixture"))) {
    throw conflict("conectar Linq necesita ISYMARKET_PUBLIC_URL con https para recibir los mensajes", "LINQ_NOT_CONFIGURED");
  }
  const pending = connecting.get(db) ?? new Set<string>();
  if (number === linq.platformNumber || pending.has(number) || pending.has(siteId))
    throw conflict("Esa línea o tienda está en uso. Para el número compartido solo activa el canal.", "LINQ_CONNECTED");
  assertLineFree(db, siteId, number);
  connecting.set(db, pending);
  pending.add(number);
  pending.add(siteId);
  try {
    let sub: { id: string; signingSecret: string };
    try {
      sub = await linq.subscriber.subscribe(apiKey, linqWebhookUrl(base, siteId), number);
    } catch {
      // El detalle de Linq puede repetir la llave: no se propaga.
      throw new MarketError(502, "LINQ_REJECTED", "Linq no aceptó la llave o no creó la suscripción");
    }
    const now = nowIso();
    db.transaction(() => {
      assertLineFree(db, siteId, number);
      db.query(
        `INSERT INTO site_linq_connections (site_id, sealed_api_key, sealed_webhook_secret, key_hint, linq_number, subscription_id, status, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,'ACTIVE',?,?,?)
         ON CONFLICT(site_id) DO UPDATE SET sealed_api_key = excluded.sealed_api_key, sealed_webhook_secret = excluded.sealed_webhook_secret,
           key_hint = excluded.key_hint, linq_number = excluded.linq_number, subscription_id = excluded.subscription_id, status = 'ACTIVE',
           created_by = excluded.created_by, updated_at = excluded.updated_at`,
      ).run(siteId, linq.vault.seal(apiKey, linq.mode + aadKey(siteId)), linq.vault.seal(sub.signingSecret, linq.mode + aadSecret(siteId)), apiKey.slice(-4), number, sub.id.slice(0, 120), p.userId, now, now);
      appendEvent(db, { actor: p.userId, type: "site.linq_connected", entity: "site", entityId: siteId, data: { key_hint: apiKey.slice(-4), mock: linq.subscriber.mock } });
    }).immediate();
  } finally {
    pending.delete(number);
    pending.delete(siteId);
  }
  return getSiteLinq(d, p, siteId);
}

export function disconnectSiteLinq(deps: LinqDeps | null, p: Principal, siteId: string) {
  const d = requireDeps(deps, p);
  ownSite(d.db, p, siteId, "site:write");
  d.db.transaction(() => {
    const r = d.db.query("UPDATE site_linq_connections SET status = 'DISABLED', updated_at = ? WHERE site_id = ? AND status = 'ACTIVE'").run(nowIso(), siteId);
    if (r.changes) appendEvent(d.db, { actor: p.userId, type: "site.linq_disconnected", entity: "site", entityId: siteId });
  }).immediate();
  return getSiteLinq(d, p, siteId);
}

export function resolveLinqConversation(deps: LinqDeps | null, p: Principal, siteId: string, conversationId: string, body: Record<string, unknown>) {
  const d = requireDeps(deps, p);
  ownSite(d.db, p, siteId, "site:write");
  const reply = typeof body.reply === "string" ? body.reply.trim() : "";
  if (reply.length > 500) throw invalid("El mensaje admite hasta 500 caracteres.");
  d.db.transaction(() => {
    const r = d.db.query("UPDATE linq_conversations SET needs_human_at = NULL, updated_at = ? WHERE id = ? AND site_id = ? AND needs_human_at IS NOT NULL AND blocked = 0 AND scope IN (?,?)")
      .run(nowIso(), conversationId, siteId, channelScope(d.linq, null), channelScope(d.linq, siteId));
    if (!r.changes) throw notFound("conversation not found");
    if (reply) {
      const store = loadStore(d.db, { id:siteId });
      if (!store?.settings.enabled) throw conflict("El canal está desactivado", "LINQ_DISABLED");
      enqueueInTx(d, { id: conversationId }, siteId, store.spec.name + " · " + reply);
    }
    appendEvent(d.db, { actor: p.userId, type: "linq.handoff_resolved", entity: "site", entityId: siteId, data: { conversation_id: conversationId } });
  }).immediate();
  return { conversation_id: conversationId, resolved: true };
}

/** Para la tienda pública: el botón «Pide por iMessage». Sólo si la tienda lo prendió. */
export function publicImessageInfo(deps: LinqDeps | null, slug: string) {
  if (!deps || deps.linq.mode !== "live") return { available: false };
  const s = deps.db.query("SELECT id, slug, status FROM sites WHERE slug = ?").get(slug) as { id: string; slug: string; status: string } | null;
  if (!s || s.status !== "PUBLISHED") throw notFound("store not found");
  if (!settingsFor(deps.db, s.id).enabled) return { available: false };
  const own = deps.db.query("SELECT linq_number FROM site_linq_connections WHERE site_id = ? AND status = 'ACTIVE'").get(s.id) as { linq_number: string } | null;
  if (own?.linq_number) return { available: true, number: own.linq_number, text: "Hola" };
  if (deps.linq.platformNumber) return { available: true, number: deps.linq.platformNumber, text: `tienda:${s.slug}` };
  return { available: false };
}

// ---- Webhook de entrada -----------------------------------------------------------------------

const inFlight = new Map<string, Promise<unknown>>();
type Receipt = "RECEIVED" | "PROCESSED" | "IGNORED" | "FAILED";

function startReceipt(db: DB, webhookId: string, bodySha: string): Receipt | null {
  return db.transaction(() => {
    const prior = db.query("SELECT status FROM webhook_receipts WHERE webhook_id = ?").get(webhookId) as { status: Receipt } | null;
    if (prior) {
      if (prior.status === "FAILED") db.query("UPDATE webhook_receipts SET status='RECEIVED' WHERE webhook_id=?").run(webhookId);
      return prior.status;
    }
    const now = nowIso();
    db.query("INSERT INTO webhook_receipts (webhook_id, type, body_sha256, status, received_at, updated_at) VALUES (?, 'linq.message', ?, 'RECEIVED', ?, ?)").run(webhookId, bodySha, now, now);
    return null;
  }).immediate();
}

function finishReceipt(db: DB, webhookId: string, status: Receipt, detail: string) {
  db.query("UPDATE webhook_receipts SET status = ?, detail = ?, updated_at = ? WHERE webhook_id = ?").run(status, detail.slice(0, 200), nowIso(), webhookId);
}

/**
 * POST /v1/webhooks/linq (número compartido) y /v1/webhooks/linq/:site_id (Linq propio).
 * Firma inválida = 401. Todo lo demás contesta 200 (Linq no reintenta lo que ya decidimos no
 * contestar). Nunca registra texto, teléfonos ni llaves.
 */
export async function handleLinqWebhook(deps: LinqDeps | null, siteId: string | null, rawBody: string, headers: Headers): Promise<{ status: number; body: unknown }> {
  if (!deps) return { status: 503, body: { error: "linq disabled" } };
  const { db, linq } = deps;
  let secret: string | null = null;
  let expectedLine = linq.platformNumber;
  if (siteId === null) secret = linq.platformSecret;
  else {
    const c = db.query("SELECT sealed_webhook_secret, linq_number FROM site_linq_connections WHERE site_id = ? AND status = 'ACTIVE'").get(siteId) as { sealed_webhook_secret: Uint8Array; linq_number: string } | null;
    if (!c) return { status: 404, body: { error: "not found" } };
    try {
      expectedLine = c.linq_number;
      secret = linq.vault.open(c.sealed_webhook_secret, linq.mode + aadSecret(siteId));
    } catch {
      return { status: 503, body: { error: "linq connection unreadable" } };
    }
  }
  if (!secret) return { status: 503, body: { error: "linq disabled" } };
  let webhookId: string;
  try {
    webhookId = verifyStandardWebhook(secret, rawBody, { id: headers.get("webhook-id"), timestamp: headers.get("webhook-timestamp"), signature: headers.get("webhook-signature") }).id;
  } catch (e) {
    if (e instanceof WebhookVerificationError) return { status: 401, body: { error: "invalid signature" } };
    throw e;
  }
  let ev: unknown;
  try {
    ev = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "invalid JSON" } };
  }
  const scope = channelScope(linq, siteId);
  const receiptId = `linq:${scope}:${sha256Hex(webhookId)}`;
  const prior = startReceipt(db, receiptId, sha256Hex(rawBody));
  if (prior && prior !== "FAILED") return { status: 200, body: { ok: true, duplicate: true } };
  const ignore = (why: string) => {
    finishReceipt(db, receiptId, "IGNORED", why);
    return { status: 200, body: { ok: true, ignored: why } };
  };
  const inb = parseInbound(ev);
  if (!inb) return ignore("event_type");
  if (inb.fromMe) return ignore("own_message");
  if (expectedLine && inb.owner && normalizeHandle(inb.owner) !== normalizeHandle(expectedLine))
    return ignore("wrong_line");
  // Sólo chats 1 a 1. Si Linq no dice que NO es grupo, no contestamos (falla cerrado).
  if (inb.isGroup !== false) return ignore("group_chat");
  if (!inb.text || !inb.sender || !/^[0-9a-fA-F-]{8,64}$/.test(inb.chatId)) return ignore("empty");
  if (siteId && !settingsFor(db, siteId).enabled) return ignore("store_disabled");
  const senderHash = linq.vault.handleHash(scope, normalizeHandle(inb.sender));
  if (!RE_STOP.test(normText(inb.text)) && deps.limiter && deps.limiter.hit("linqSender", senderHash)) return ignore("rate_limited");
  // Serialize overlapping webhook deliveries for one buyer across async Pey calls.
  const previous = inFlight.get(senderHash) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => handleInbound(deps, scope, siteId, senderHash, inb));
  inFlight.set(senderHash, next);
  try {
    const action = await next;
    finishReceipt(db, receiptId, "PROCESSED", action);
    return { status: 200, body: { ok: true } };
  } catch (e) {
    finishReceipt(db, receiptId, "FAILED", e instanceof MarketError ? e.code : "error");
    if (!(e instanceof MarketError)) console.error("[linq] inbound handling failed:", e instanceof Error ? e.name : "error");
    return { status: 200, body: { ok: true, failed: true } };
  } finally {
    if (inFlight.get(senderHash) === next) inFlight.delete(senderHash);
  }
}

// ---- Conversación -------------------------------------------------------------------------

interface CartLine {
  sku: string;
  qty: number;
}
interface ConvState {
  site?: string; // slug elegido (número compartido)
  cart?: CartLine[];
  version?: string;
  awaiting?: "confirm" | "cp" | null;
  query?: string; // búsqueda que espera un CP
  cp?: string;
  order?: string; // último pedido armado por aquí
}
interface Conv {
  id: string;
  scope: string;
  chat_id: string;
  site_id: string | null;
  state: ConvState;
  blocked: boolean;
  greeted_at: string | null;
  needs_human_at: string | null;
}

function loadOrCreateConv(db: DB, vault: LinqVault, scope: string, siteId: string | null, senderHash: string, chatId: string): Conv {
  return db.transaction(() => {
    const now = nowIso();
    let r = db.query("SELECT * FROM linq_conversations WHERE scope = ? AND sender_hash = ?").get(scope, senderHash) as Record<string, any> | null;
    if (!r) {
      const id = newId("lqc");
      db.query(
        "INSERT INTO linq_conversations (id, scope, sender_hash, chat_id, site_id, state, last_inbound_at, created_at, updated_at) VALUES (?,?,?,?,?,'{}',?,?,?)",
      ).run(id, scope, senderHash, chatId, siteId, now, now, now);
      appendEvent(db, { actor: "linq", type: "linq.conversation_started", entity: "linq_conversation", entityId: id, data: { scope: scope.endsWith(PLATFORM) ? PLATFORM : "SITE", site_id: siteId } });
      r = db.query("SELECT * FROM linq_conversations WHERE id = ?").get(id) as Record<string, any>;
    } else {
      db.query("UPDATE linq_conversations SET chat_id = ?, last_inbound_at = ?, updated_at = ? WHERE id = ?").run(chatId, now, now, r.id);
    }
    const state: ConvState = r.state === "{}" ? {} :
      JSON.parse(vault.open(Buffer.from(r.state, "base64"), `conversation:${scope}:${r.id}`));
    return { id: r.id, scope: r.scope, chat_id: chatId, site_id: r.site_id ?? null, state, blocked: r.blocked === 1, greeted_at: r.greeted_at ?? null, needs_human_at: r.needs_human_at ?? null };
  }).immediate();
}

function enqueueInTx(deps: LinqDeps, conv: Pick<Conv, "id">, siteId: string | null, body: string) {
  const text = body.trim().slice(0, 2000);
  if (!text) return;
  const id = newId("lqo");
  const sealed = deps.linq.vault.seal(text, "outbox:" + deps.linq.mode + ":" + id);
  deps.db.query("INSERT INTO linq_outbox (id, conversation_id, site_id, body, status, created_at) VALUES (?,?,?,?,'QUEUED',?)")
    .run(id, conv.id, siteId, sealed, nowIso());
}

// ---- Texto ----------------------------------------------------------------------------------

export function normText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[¿?¡!.,;()"'“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(
  "a al algo alguien ahi aqui aparta apartame apartar buenas buenos busco cerca como compra comprar con cual cuanto cuanta cuantos cuantas cuesta cuestan da dame das de del dias donde el en encargar es esta este favor hay hola la las le les lleva llevo lo los mandame me mi mis noches o ordenar para pedir pide pideme plis por porfa precio precios quien quiero quisiera que se sera si son su tardes te tendra tendran tendras tiene tienen tienes tienda tiendas tu un una uno unos unas vende venden y ya pza pzas pieza piezas cp codigo postal estoy vivo mas porfavor gracias".split(" "),
);
const NUM_WORDS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, docena: 12 };

function forms(w: string): string[] {
  const out = [w];
  if (w.length > 3 && w.endsWith("s")) out.push(w.slice(0, -1));
  if (w.length > 4 && w.endsWith("es")) out.push(w.slice(0, -2));
  return out;
}
function termsOf(textNorm: string): string[] {
  return textNorm
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w) && !(w in NUM_WORDS));
}
function sameWord(a: string, b: string) {
  const fb = forms(b);
  return forms(a).some((x) => fb.includes(x));
}

const fmt = (cents: number) => "$" + (cents / 100).toLocaleString("es-MX", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const shortId = (orderId: string) => "#" + orderId.slice(-6).toUpperCase();

// ---- Catálogo -------------------------------------------------------------------------------

interface Store {
  id: string;
  slug: string;
  spec: SiteSpec;
  products: Array<ProductRow & { available: boolean }>;
  vecinito: boolean;
  hours: string | null;
  settings: LinqSettings;
}

function loadStore(db: DB, where: { id?: string; slug?: string }): Store | null {
  const s = (where.id
    ? db.query("SELECT id, slug, status, published_version_id, vecinito_enabled, vecinito_hours FROM sites WHERE id = ?").get(where.id)
    : db.query("SELECT id, slug, status, published_version_id, vecinito_enabled, vecinito_hours FROM sites WHERE slug = ?").get(where.slug ?? "")) as Record<string, any> | null;
  if (!s || s.status !== "PUBLISHED" || !s.published_version_id) return null;
  let snap: ReturnType<typeof publishedSnapshot>;
  try {
    snap = publishedSnapshot(db, s.id, s.published_version_id);
  } catch {
    return null;
  }
  const offers = new Map(
    (db.query("SELECT sku, track_inventory, stock_qty, available FROM merchant_offers WHERE site_id = ?").all(s.id) as Array<{ sku: string; track_inventory: number; stock_qty: number; available: number }>).map((o) => [o.sku, o]),
  );
  const products = snap.products.map((p) => {
    const o = offers.get(p.sku);
    const available = o ? o.available === 1 && (o.track_inventory !== 1 || o.stock_qty > 0) : (p.stock_qty == null || p.stock_qty > 0);
    return { ...p, available };
  });
  return { id: s.id, slug: s.slug, spec: snap.spec, products, vecinito: s.vecinito_enabled === 1, hours: s.vecinito_hours ?? null, settings: settingsFor(db, s.id) };
}

function searchProducts(store: Store, terms: string[]) {
  if (!terms.length) return [];
  const scored = store.products.map((p) => {
    const name = normText(p.name).split(" ");
    const rest = normText(`${p.category} ${p.description}`).split(" ");
    let score = 0;
    for (const t of terms) {
      if (name.some((w) => sameWord(w, t))) score += 2;
      else if (rest.some((w) => sameWord(w, t))) score += 1;
    }
    return { p, score };
  });
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name)).map((x) => x.p);
}

/** «2 papas y un refresco» -> líneas. Cada segmento elige UN producto del catálogo publicado. */
function parseCart(store: Store, textNorm: string): { lines: CartLine[]; missing: string[]; variants: string[] } {
  const lines: CartLine[] = [];
  const missing: string[] = [];
  const variants: string[] = [];
  for (const seg of textNorm.split(/,| y | e | mas |\+/)) {
    const words = seg.trim().split(" ").filter(Boolean);
    if (!words.length) continue;
    let qty = 1;
    for (const w of words) {
      if (/^\d+$/.test(w)) {
        qty = Number(w);
        break;
      }
      if (Object.hasOwn(NUM_WORDS, w)) {
        qty = NUM_WORDS[w]!;
        break;
      }
    }
    const terms = termsOf(seg);
    if (!terms.length) continue;
    const hit = searchProducts(store, terms)[0];
    if (!hit) {
      missing.push(terms.join(" "));
      continue;
    }
    if (!hit.available) {
      missing.push(hit.name);
      continue;
    }
    if (hit.variants && hit.variants.length) {
      variants.push(hit.name);
      continue;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      missing.push(hit.name + " (usa de 1 a 99 piezas)");
      continue;
    }
    const prev = lines.find((l) => l.sku === hit.sku);
    if (prev) prev.qty = Math.min(99, prev.qty + qty);
    else lines.push({ sku: hit.sku, qty });
  }
  return { lines: lines.slice(0, 10), missing, variants };
}

function storeUrl(deps: LinqDeps, slug: string) {
  return deps.publicUrl ? `${deps.publicUrl.replace(/\/$/, "")}/tienda/${slug}` : null;
}

// ---- Planificador ---------------------------------------------------------------------------

const RE_STOP = /^(baja|stop|alto|unsubscribe|cancelar mensajes)$/;
const RE_START = /^(alta|start|reanudar)$/;
const RE_YES = /^(si|sii+|sip|va|vale|ok|okay|dale|acepto|confirmo|confirmar|de acuerdo|claro|perfecto|sale)(?: por favor| gracias)?$/;
const RE_NO = /^(no|nel|nop|rechazo|mejor no)(?: gracias)?$/;
const RE_ORDER = /\b(quiero|quisiera|aparta|apartame|apartar|pideme|pide|pedir|dame|me das|mandame|ordenar|encargar|comprar|me llevo|llevo|ordena)\b/;
const RE_NEARBY = /\b(cerca|cercana|cercanas|cercano|que tienda|quien tiene|quien vende|donde hay|donde venden|donde compro|por mi zona|por aqui)\b/;
const RE_HUMAN = /\b(hablar con|una persona|humano|alguien de la tienda|atencion|queja)\b/;
const RE_PAY = /\b(pagar|pago|link|liga|cobro|como pago)\b/;
const RE_STATUS = /\b(estado|mi pedido|como va|ya esta|status|seguimiento)\b/;
const RE_HOURS = /\b(horario|abren|cierran|a que hora|abierto)\b/;
const RE_HELP = /^(ayuda|menu|help|opciones|info|hola|buenas|buenos dias|buenas tardes|buenas noches|que tal)$/;
const RE_SWITCH = /\b(cambiar tienda|otra tienda|salir de la tienda)\b/;
const RE_SELECT = /^tienda[: ]\s*([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$/;
const RE_CANCEL = /^(cancelar|cancela|olvidalo|borra|borrar)\b/;

async function handleInbound(deps: LinqDeps, scope: string, scopeSiteId: string | null, senderHash: string, inb: LinqInbound): Promise<string> {
  const { db } = deps;
  const conv = loadOrCreateConv(db, deps.linq.vault, scope, scopeSiteId, senderHash, inb.chatId);
  const t = normText(inb.text);
  const replies: string[] = [];
  let action = "reply";
  const st = conv.state;
  const patch: { blocked?: boolean; site_id?: string | null; greeted?: boolean; needsHuman?: boolean } = {};

  const commit = () => {
    db.transaction(() => {
      const now = nowIso();
      db.query(
        `UPDATE linq_conversations SET state = ?, site_id = ?, blocked = ?, greeted_at = COALESCE(?, greeted_at),
           needs_human_at = CASE WHEN ? THEN NULL WHEN ? THEN ? WHEN site_id IS NOT ? THEN NULL ELSE needs_human_at END, updated_at = ? WHERE id = ?`,
      ).run(
        Buffer.from(deps.linq.vault.seal(JSON.stringify(st), `conversation:${scope}:${conv.id}`)).toString("base64"),
        patch.site_id !== undefined ? patch.site_id : conv.site_id,
        (patch.blocked ?? conv.blocked) ? 1 : 0,
        patch.greeted ? now : null,
        patch.blocked ? 1 : 0,
        patch.needsHuman ? 1 : 0,
        now,
        patch.site_id !== undefined ? patch.site_id : conv.site_id,
        now,
        conv.id,
      );
      const siteId = patch.site_id !== undefined ? patch.site_id : conv.site_id;
      for (const r of replies) enqueueInTx(deps, conv, siteId, r);
      appendEvent(db, { actor: "linq", type: "linq.inbound_handled", entity: "linq_conversation", entityId: conv.id, data: { action, replies: replies.length } });
    }).immediate();
    return action;
  };

  // 1) Bajas: siempre primero. Bloqueado = silencio salvo ALTA.
  if (RE_STOP.test(t)) {
    st.cart = undefined;
    st.awaiting = null;
    patch.blocked = true;
    patch.site_id = scopeSiteId;
    st.site = undefined;
    st.order = undefined;
    action = "stop";
    return commit();
  }
  if (conv.blocked) {
    if (!RE_START.test(t)) {
      action = "blocked";
      return commit();
    }
    patch.blocked = false;
    action = "start";
  }

  // 2) ¿De qué tienda hablamos?
  let store: Store | null = null;
  if (scopeSiteId) store = loadStore(db, { id: scopeSiteId });
  else {
    const sel = RE_SELECT.exec(t);
    if (sel) {
      const s = loadStore(db, { slug: sel[1]! });
      if (!s || !s.settings.enabled) {
        replies.push("No encontré esa tienda o no recibe pedidos por iMessage. Revisa el nombre que viene en su página.");
        action = "select_unknown";
        return commit();
      }
      st.site = s.slug;
      st.cart = undefined;
      const pending = db.query(`SELECT l.order_id FROM linq_order_links l JOIN orders o ON o.id=l.order_id
        WHERE l.site_id=? AND l.conversation_id=? AND o.status IN ('OPEN','PAID')
        ORDER BY (o.status='OPEN') DESC, l.rowid DESC LIMIT 1`).get(s.id, conv.id) as {order_id:string} | null;
      st.order = pending?.order_id;
      if (pending) replies.push("Tienes un pedido aquí. Escribe «mi pedido» para consultarlo.");
      st.awaiting = null;
      patch.site_id = s.id;
      replies.push(welcome(deps, s));
      patch.greeted = true;
      action = "select";
      return commit();
    }
    if (RE_SWITCH.test(t)) {
      st.site = undefined;
      st.order = undefined;
      st.cart = undefined;
      st.awaiting = null;
      patch.site_id = null;
      replies.push("Listo. Dime qué buscas y tu código postal, o escribe «tienda:nombre» si ya conoces la tienda.");
      action = "switch";
      return commit();
    }
    if (st.site) {
      store = loadStore(db, { slug: st.site });
      if (!store || !store.settings.enabled) {
        st.site = undefined;
        st.order = undefined;
        st.cart = undefined;
        st.awaiting = null;
        patch.site_id = null;
        replies.push("Esa tienda ya no recibe pedidos por iMessage. Dime qué buscas y tu código postal y te digo quién lo tiene cerca.");
        action = "store_gone";
        return commit();
      }
    }
  }
  if (scopeSiteId && !store) {
    action = "store_unpublished";
    return commit();
  }

  // 3) Hablar con la tienda: se marca en Studio y se da el contacto público de la tienda.
  if (store && RE_HUMAN.test(t)) {
    patch.needsHuman = true;
    const c = store.spec.contact ?? { whatsapp: "", phone: "", email: "", address: "" };
    const ways = [c.whatsapp && `WhatsApp ${c.whatsapp}`, c.phone && `teléfono ${c.phone}`, c.email && `correo ${c.email}`].filter(Boolean).join(", ");
    replies.push(`Le avisé a ${store.spec.name} en su panel para que te atienda una persona.${ways ? ` También puedes contactarla por ${ways}.` : ""}`);
    action = "handoff";
    return commit();
  }

  // 4) Un pedido vivo manda: sí/no a la propuesta, pagar, estado.
  if (store && st.order && st.awaiting !== "confirm") {
    const handled = await handleOrderTurn(deps, conv, store, st.order, t, replies);
    if (handled) {
      action = handled;
      return commit();
    }
  }

  // 5) Carrito esperando confirmación.
  if (store && st.awaiting === "confirm" && st.cart?.length) {
    if (RE_YES.test(t)) {
      action = await placeOrder(deps, conv, store, st, replies);
      return commit();
    }
    if (RE_NO.test(t) || RE_CANCEL.test(t)) {
      st.cart = undefined;
      st.awaiting = null;
      replies.push("Sin problema, no armé nada. Pregúntame lo que necesites.");
      action = "cart_dropped";
      return commit();
    }
    if (/^(si|no)\b/.test(t)) {
      replies.push("No confirmé el pedido. Responde solo SÍ para confirmarlo o NO para descartarlo.");
      action = "clarify";
      return commit();
    }
  }
  if (RE_CANCEL.test(t) && st.cart?.length) {
    st.cart = undefined;
    st.awaiting = null;
    replies.push("Listo, borré el pedido que estábamos armando.");
    action = "cart_dropped";
    return commit();
  }

  // 6) Sin tienda (número compartido): búsqueda cercana por CP.
  if (!store) {
    const cpMatch = /\b(\d{5})\b/.exec(t);
    if (cpMatch) st.cp = cpMatch[1];
    let terms = termsOf(t.replace(/\b\d{5}\b/g, " "));
    if (!terms.length && st.awaiting === "cp" && st.query && cpMatch) terms = st.query.split(" ");
    if (!terms.length && cpMatch && st.cp) {
      replies.push(nearby(deps, st.cp, []));
      action = "cp";
      return commit();
    }
    if (terms.length) {
      if (!st.cp) {
        st.query = terms.join(" ").slice(0, 120);
        st.awaiting = "cp";
        replies.push("¿En qué código postal estás? Con eso te digo qué tienda cercana lo tiene.");
        action = "ask_cp";
        return commit();
      }
      replies.push(nearby(deps, st.cp, terms));
      st.awaiting = null;
      st.query = undefined;
      action = "nearby";
      return commit();
    }
    if (!conv.greeted_at || Date.now() - Date.parse(conv.greeted_at) > 86_400_000 || RE_HELP.test(t) || action === "start") {
      replies.push(
        "Hola, soy el asistente automático de pedidos de ISyMarket. Dime qué buscas y tu código postal (por ejemplo «papas 06700») y te digo qué tienda cercana lo tiene. Si ya conoces la tienda, escribe «tienda:nombre». Escribe BAJA para no recibir mensajes.",
      );
      patch.greeted = true;
      action = "intro";
    } else action = "silent";
    return commit();
  }

  // 7) Con tienda.
  const restarted = action === "start";
  if (RE_HELP.test(t) || restarted || !conv.greeted_at) {
    replies.push(welcome(deps, store));
    patch.greeted = true;
    action = "welcome";
    if (RE_HELP.test(t) || restarted) return commit();
  }
  if (RE_HOURS.test(t)) {
    replies.push(store.hours ? `${store.spec.name} atiende: ${store.hours}.` : `${store.spec.name} no publicó su horario; escribe «hablar con la tienda» y te contactan.`);
    action = "hours";
    return commit();
  }
  if (!scopeSiteId && (RE_NEARBY.test(t) || st.awaiting === "cp" && /\b\d{5}\b/.test(t))) {
    const cp = /\b(\d{5})\b/.exec(t)?.[1] || st.cp;
    const terms = termsOf(t);
    if (!cp) {
      st.query = terms.join(" ").slice(0,120);
      st.awaiting = "cp";
      replies.push("¿En qué código postal buscas?");
      action = "ask_cp";
      return commit();
    }
    st.cp = cp;
    replies.push(nearby(deps, cp, terms.length ? terms : st.query?.split(" ") ?? []));
    st.awaiting = null;
    st.query = undefined;
    action = "nearby";
    return commit();
  }
  if (RE_ORDER.test(t)) {
    if (st.order && db.query("SELECT 1 FROM orders WHERE site_id=? AND id=? AND status='OPEN'").get(store.id,st.order)) {
      replies.push("Ya hay un pedido pendiente. Escribe «mi pedido» para ver su estado.");
      action = "pending_order";
      return commit();
    }
    action = buildCart(deps, store, st, normText(inb.text.replace(/[,;]/g, " y ")), replies);
    return commit();
  }
  const terms = termsOf(t);
  if (terms.length) {
    const hits = searchProducts(store, terms).slice(0, 4);
    if (!hits.length) {
      replies.push(`No encontré «${terms.join(" ").slice(0, 40)}» en el catálogo de ${store.spec.name}.${storeUrl(deps, store.slug) ? ` Puedes ver todo aquí: ${storeUrl(deps, store.slug)}` : ""}`);
      action = "search_none";
    } else {
      const lines = hits.map((p) => `- ${p.name}: ${fmt(p.price_cents)}${p.available ? "" : " (agotado por ahora)"}`);
      replies.push(`En ${store.spec.name} encontré:\n${lines.join("\n")}${store.settings.can_order ? "\nPara pedir, escribe por ejemplo «quiero 2 " + normText(hits[0]!.name).split(" ")[0] + "»." : ""}`);
      action = "search";
    }
    return commit();
  }
  if (action === "welcome") return commit();
  replies.push(`No te entendí. Puedes preguntar por un producto${store.settings.can_order ? ", pedir algo" : ""}, escribir HORARIO, o «hablar con la tienda».`);
  action = "fallback";
  return commit();
}

function welcome(deps: LinqDeps, s: Store): string {
  if (s.settings.welcome) return `${s.settings.welcome}\n(Asistente automático. Escribe BAJA para no recibir mensajes.)`;
  const url = storeUrl(deps, s.slug);
  return `Hola, soy el asistente automático de ${s.spec.name} en ISyMarket. Pregúntame por productos y precios${s.settings.can_order ? ", o pídeme algo (por ejemplo «quiero 2 tortas»)" : ""}.${url ? ` Catálogo: ${url}` : ""} Escribe BAJA para no recibir mensajes.`;
}

// vecinito_hours is free text. Only advertise stores with an explicit
// daily interval in Mexico City time, or a 24/7 schedule.
export function openForPickup(hours: string | null, now = new Date()) {
  if (!hours) return false;
  if (/^(24\/7|24\s*h(?:oras)?)$/i.test(hours.trim())) return true;
  const match = /^(?:diario\s+)?([01]?\d|2[0-3]):([0-5]\d)\s*(?:-|–|a)\s*([01]?\d|2[0-3]):([0-5]\d)$/i.exec(hours.trim());
  if (!match) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Mexico_City", hour: "2-digit", minute: "2-digit" }).format(now).split(":");
  const t = Number(parts[0])*60 + Number(parts[1]);
  const a = Number(match[1])*60 + Number(match[2]);
  const b = Number(match[3])*60 + Number(match[4]);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

function nearby(deps: LinqDeps, cp: string, terms: string[]): string {
  let zone: ZonaCp;
  try {
    zone = lookupCp(cp);
  } catch {
    return "No reconozco ese código postal. Revísalo y mándamelo otra vez (5 dígitos).";
  }
  if (!terms.length) return `Anotado tu CP ${zone.cp} (${zone.municipio}). ¿Qué producto buscas?`;
  const rows = deps.db
    .query(
      `SELECT s.slug, l.zone_cp FROM sites s JOIN site_linq_settings l ON l.site_id = s.id
       WHERE s.status = 'PUBLISHED' AND s.vecinito_enabled = 1 AND l.enabled = 1 AND l.zone_cp IS NOT NULL`,
    )
    .all() as Array<{ slug: string; zone_cp: string }>;
  const found: Array<{ s: Store; p: ProductRow; same: boolean }> = [];
  for (const r of rows) {
    let z: ZonaCp;
    try {
      z = lookupCp(r.zone_cp);
    } catch {
      continue;
    }
    if (z.c_estado !== zone.c_estado || z.municipio !== zone.municipio) continue;
    const s = loadStore(deps.db, { slug: r.slug });
    if (!s || !openForPickup(s.hours)) continue;
    const hit = searchProducts(s, terms).find((p) => p.available);
    if (hit) found.push({ s, p: hit, same: r.zone_cp === zone.cp });
  }
  found.sort((a, b) => Number(b.same) - Number(a.same) || a.p.price_cents - b.p.price_cents);
  const top = found.slice(0, 3);
  if (!top.length) return `No encontré «${terms.join(" ").slice(0, 40)}» en tiendas de ${zone.municipio} que reciban pedidos por iMessage. Prueba con otra palabra.`;
  const lines = top.map((x, i) => `${i + 1}. ${x.s.spec.name}: ${x.p.name} ${fmt(x.p.price_cents)}${x.s.vecinito ? " (entrega vecinito)" : ""}. Escribe «tienda:${x.s.slug}»`);
  return `Cerca de ti (${zone.municipio}) lo tienen:\n${lines.join("\n")}`;
}

function buildCart(deps: LinqDeps, store: Store, st: ConvState, t: string, replies: string[]): string {
  st.cart = undefined;
  st.awaiting = null;
  if (!store.settings.can_order) {
    const url = storeUrl(deps, store.slug);
    replies.push(`Por aquí ${store.spec.name} sólo contesta dudas.${url ? ` Para pedir entra a ${url}` : ""}`);
    return "order_disabled";
  }
  const { lines, missing, variants } = parseCart(store, t);
  const url = storeUrl(deps, store.slug);
  if (variants.length && !lines.length) {
    replies.push(`${variants.join(", ")} tiene opciones (tamaño, sabor...). Para elegirlas pide desde la página: ${url ?? "la página de la tienda"}`);
    return "variants";
  }
  if (!lines.length) {
    replies.push(missing.length ? `No tengo disponible: ${missing.join(", ").slice(0, 120)}. Pregúntame qué hay.` : "¿Qué te gustaría pedir? Por ejemplo «quiero 2 tortas».");
    return "cart_empty";
  }
  let quote: ReturnType<typeof quoteOnlineOrder>;
  try {
    quote = quoteOnlineOrder(deps.db, store.slug, { items: lines });
  } catch (e) {
    if (e instanceof MarketError) {
      replies.push("No pude armar ese pedido con el catálogo actual. Pregúntame qué hay disponible.");
      return "cart_invalid";
    }
    throw e;
  }
  st.cart = lines;
  st.version = quote.site_version_id;
  st.awaiting = "confirm";
  const detail = quote.items.map((it) => `- ${it.qty} x ${it.name}: ${fmt(it.line_cents)}`).join("\n");
  const notes = [
    missing.length ? `No incluí: ${missing.join(", ").slice(0, 100)} (no lo encontré o está agotado).` : "",
    variants.length ? `${variants.join(", ")} tiene opciones: pídelo desde la página.` : "",
    store.settings.studio_approval ? "La tienda lo revisa antes de cobrarte; no se cobra nada todavía." : "",
  ].filter(Boolean);
  replies.push(`Tu pedido en ${store.spec.name} (recoger en tienda):\n${detail}\nTotal ${fmt(quote.total_cents)} MXN.${notes.length ? "\n" + notes.join("\n") : ""}\n¿Lo confirmo? Responde SÍ o NO.`);
  return "cart";
}

async function placeOrder(deps: LinqDeps, conv: Conv, store: Store, st: ConvState, replies: string[]): Promise<string> {
  const { db, linq } = deps;
  let created: ReturnType<typeof createOnlineOrder>;
  try {
    if (!store.settings.can_order) throw conflict("Pedido no disponible", "ORDER_DISABLED");
    if (!st.version) throw conflict("Catálogo actualizado", "VERSION_MISMATCH");
    created = db.transaction(() => {
      const result = createOnlineOrder(db, store.slug, { items: st.cart, expected_version_id: st.version }, { approvalRequired: store.settings.studio_approval, actor: "linq" });
      const order = result.order;
      const now = nowIso();
      db.query("INSERT INTO linq_order_links (order_id, conversation_id, site_id, sealed_token, notified, created_at, updated_at) VALUES (?,?,?,?, 'REQUESTED', ?, ?)").run(
        order.id,
        conv.id,
        store.id,
        linq.vault.seal(result.order_token, aadToken(store.id, order.id)),
        now,
        now,
      );
      appendEvent(db, { actor: "linq", type: "linq.order_linked", entity: "order", entityId: order.id, data: { conversation_id: conv.id, approval_required: store.settings.studio_approval } });
      return result;
    }).immediate();
  } catch (e) {
    if (!(e instanceof MarketError)) throw e;
    st.cart = undefined;
    st.awaiting = null;
    replies.push(e.code === "ORDER_DISABLED" ? "La tienda solo responde consultas por ahora." : e.code === "VERSION_MISMATCH" ? "La tienda acaba de cambiar su catálogo. Pídeme otra vez lo que quieres." : "No pude crear el pedido ahora. Intenta de nuevo en un momento.");
    return "order_failed";
  }
  const order = created.order;
  st.cart = undefined;
  st.awaiting = null;
  st.order = order.id;
  if (order.negotiation_required) {
    replies.push(`Listo, mandé tu pedido ${shortId(order.id)} a ${store.spec.name} por ${fmt(order.total_cents)} MXN. En cuanto lo acepte te digo en cuánto tiempo estará y te mando el link de pago. Todavía no se cobra nada.`);
    return "order_requested";
  }
  // Sin «pasa por Studio» y sin inventario controlado: el link sale de una vez.
  const text = await paymentText(deps, order.id, created.order_token, store);
  if (advance(deps, conv, store.id, order.id, "REQUESTED", "LINK", [`Listo, tu pedido ${shortId(order.id)} quedó apartado.\n${text}`])) return "order_link";
  return "order_created";
}

/** Texto con el link de pago de Pey (o la página del pedido si Pey no da link). */
async function paymentText(deps: LinqDeps, orderId: string, token: string, store: Store): Promise<string> {
  const base = deps.publicUrl?.replace(/\/$/, "") ?? null;
  const page = base ? `${base}/pedido/${orderId}` : null;
  let link: string | null = null;
  let total = 0;
  if (deps.pay.mode !== "off" && deps.pay.client && !(deps.linq.mode === "fixture" && deps.pay.mode === "live")) {
    try {
      const v = (await payOrder(deps.db, deps.pay, { publicBaseUrl: deps.publicUrl }, orderId, { token }, { method: "LINK" })) as Record<string, any>;
      total = v.balance_cents ?? v.total_cents ?? 0;
      if (v.payment?.method === "LINK" && typeof v.payment.link_url === "string") link = v.payment.link_url;
    } catch (e) {
      if (!(e instanceof MarketError)) throw e;
      if (e.code === "ALREADY_PAID") return `Tu pedido ${shortId(orderId)} ya está pagado.`;
    }
  }
  if (!total) {
    try {
      const v = getOrder(deps.db, orderId, { token }) as Record<string, any>;
      total = v.balance_cents ?? 0;
    } catch {}
  }
  const test = deps.pay.mode !== "live" ? " Es modo de prueba: no se cobra dinero real." : "";
  const amount = total ? ` (${fmt(total)} MXN)` : "";
  if (link) return `Paga tu pedido ${shortId(orderId)}${amount} con este link de Pey: ${link}\nTe confirmo aquí en cuanto Pey avise del pago.${test}`;
  if (page) return `Paga tu pedido ${shortId(orderId)}${amount} aquí: ${page}#t=${token}\nTe confirmo aquí en cuanto Pey avise del pago.${test}`;
  return `${store.spec.name} te dirá cómo pagar tu pedido ${shortId(orderId)}${amount}.`;
}

/** Compare-and-set del último estado contado al cliente: nunca se cuenta dos veces. */
function advance(deps: LinqDeps, conv: Pick<Conv, "id">, siteId: string, orderId: string, from: string | null, to: string, bodies: string[], done = false): boolean {
  const { db } = deps;
  return db.transaction(() => {
    const r =
      from === null
        ? db.query("UPDATE linq_order_links SET notified = ?, done = ?, updated_at = ? WHERE order_id = ? AND notified != ?").run(to, done ? 1 : 0, nowIso(), orderId, to)
        : db.query("UPDATE linq_order_links SET notified = ?, done = ?, updated_at = ? WHERE order_id = ? AND notified = ?").run(to, done ? 1 : 0, nowIso(), orderId, from);
    if (r.changes !== 1) return false;
    for (const body of bodies) enqueueInTx(deps, conv, siteId, body);
    appendEvent(db, { actor: "linq", type: "linq.order_update_queued", entity: "order", entityId: orderId, data: { state: to.split(":")[0], done } });
    return true;
  }).immediate();
}

function linkRow(db: DB, orderId: string) {
  return db.query("SELECT * FROM linq_order_links WHERE order_id = ?").get(orderId) as
    | { order_id: string; conversation_id: string; site_id: string; sealed_token: Uint8Array; notified: string; done: number; created_at: string }
    | null;
}

function tokenOf(deps: LinqDeps, row: { site_id: string; order_id: string; sealed_token: Uint8Array }): string {
  return deps.linq.vault.open(row.sealed_token, aadToken(row.site_id, row.order_id));
}

/** Turno con un pedido vivo. Devuelve la acción o null si el texto no es sobre el pedido. */
async function handleOrderTurn(deps: LinqDeps, conv: Conv, store: Store, orderId: string, t: string, replies: string[]): Promise<string | null> {
  const row = linkRow(deps.db, orderId);
  if (!row || row.site_id !== store.id || row.conversation_id !== conv.id) return null;
  const token = tokenOf(deps, row);
  let v: Record<string, any>;
  try {
    v = getOrder(deps.db, orderId, { token }) as Record<string, any>;
  } catch {
    return null;
  }
  const neg = v.negotiation as { status: string; prep_minutes: number; proposed_at: string } | null;
  if (v.status === "OPEN" && neg?.status === "PROPOSED" && (RE_YES.test(t) || RE_NO.test(t) || RE_CANCEL.test(t))) {
    const accept = RE_YES.test(t);
    try {
      answerOrderProposal(deps.db, orderId, { token }, { accept });
    } catch (e) {
      if (!(e instanceof MarketError)) throw e;
      replies.push(e.code === "PROPOSAL_EXPIRED" ? "Esa propuesta ya venció. Le aviso a la tienda si la vuelve a mandar." : "No pude registrar tu respuesta; intenta otra vez.");
      return "answer_failed";
    }
    if (!accept) {
      advance(deps, conv, store.id, orderId, null, "CANCELLED", [`Listo, cancelé tu pedido ${shortId(orderId)}. No se cobró nada.`], true);
      conv.state.order = undefined;
      return "proposal_rejected";
    }
    const text = await paymentText(deps, orderId, token, store);
    advance(deps, conv, store.id, orderId, null, "LINK", [`Perfecto: estará listo ${neg.prep_minutes} min después de pagar.\n${text}`]);
    return "proposal_accepted";
  }
  if (v.status === "OPEN" && RE_PAY.test(t)) {
    if (v.negotiation_required && neg?.status !== "ACCEPTED") {
      replies.push(`Tu pedido ${shortId(orderId)} espera a que ${store.spec.name} lo acepte. Te mando el link en cuanto lo haga.`);
      return "pay_wait";
    }
    replies.push(await paymentText(deps, orderId, token, store));
    return "pay_link";
  }
  if (RE_STATUS.test(t)) {
    replies.push(statusText(v, store));
    return "status";
  }
  return null;
}

function statusText(v: Record<string, any>, store: Store): string {
  const id = shortId(v.id);
  if (v.status === "CANCELLED") return `Tu pedido ${id} se canceló. No se cobró nada.`;
  if (v.status === "PAID") {
    const f = v.fulfillment as string | null;
    if (f === "DELIVERED") return `Tu pedido ${id} ya se entregó.`;
    if (f === "READY") return `Tu pedido ${id} está listo para recoger${store.spec.shipping?.pickup_address ? ` en ${store.spec.shipping.pickup_address}` : ""}.`;
    return `Tu pedido ${id} está pagado y ${store.spec.name} lo está preparando.`;
  }
  const neg = v.negotiation as { status: string; prep_minutes: number } | null;
  if (neg?.status === "PROPOSED") return `${store.spec.name} propone tenerlo listo ${neg.prep_minutes} min después de pagar. ¿Te parece? Responde SÍ o NO.`;
  if (v.negotiation_required && neg?.status !== "ACCEPTED") return `Tu pedido ${id} espera a que ${store.spec.name} lo acepte.`;
  return `Tu pedido ${id} espera el pago. Escribe PAGAR para recibir el link.`;
}

// ---- Seguimiento en segundo plano -------------------------------------------------------------

const sweepCursor = new WeakMap<DB, number>();
const PAID_RANK: Record<string, number> = { PAID: 1, READY: 2, DELIVERED: 3 };

/**
 * Cuenta al cliente lo que pasó con sus pedidos: la tienda propuso tiempo, pago confirmado por
 * Pey, listo, entregado, cancelado. Lo confirmado sale SIEMPRE de la base (que sólo el webhook
 * verificado de Pey marca como PAID), nunca de un mensaje.
 */
export async function linqTick(deps: LinqDeps | null): Promise<{ queued: number; sent: number }> {
  if (!deps) return { queued: 0, sent: 0 };
  const { db } = deps;
  let queued = 0;
  // Rotate across active orders even if the first 200 never change status.
  const rows = db.query(`SELECT l.*, l.rowid AS cursor FROM linq_order_links l
    JOIN linq_conversations c ON c.id=l.conversation_id
    WHERE l.done=0 AND l.rowid>? AND c.scope LIKE ? ORDER BY l.rowid LIMIT 200`)
    .all(sweepCursor.get(db) ?? 0, deps.linq.mode + ":%") as Array<NonNullable<ReturnType<typeof linkRow>> & {cursor:number}>;
  sweepCursor.set(db, rows.length === 200 ? rows.at(-1)!.cursor : 0);
  for (const siteId of new Set(rows.map((r) => r.site_id))) {
    try {
      expireStaleOnlineOrders(db, siteId);
    } catch {}
  }
  for (const row of rows) {
    try {
      if (await tickOrder(deps, row)) queued++;
    } catch (e) {
      console.error("[linq] order follow-up failed:", e instanceof Error ? e.name : "error");
    }
  }
  const sent = await flushLinqOutbox(deps);
  return { queued, sent };
}

async function tickOrder(deps: LinqDeps, row: NonNullable<ReturnType<typeof linkRow>>): Promise<boolean> {
  const { db } = deps;
  const conv = { id: row.conversation_id };
  const store = loadStore(db, { id: row.site_id });
  const chat = db.query("SELECT site_id FROM linq_conversations WHERE id=? AND blocked=0").get(row.conversation_id) as {site_id:string|null} | null;
  if (!store?.settings.enabled || !chat) return false;
  const old = Date.now() - Date.parse(row.created_at) > LINK_TTL_DAYS * 86_400_000;
  const token = tokenOf(deps, row);
  const v = getOrder(db, row.order_id, { token }) as Record<string, any>;
  const id = shortId(row.order_id);
  const name = store?.spec.name ?? "La tienda";
  if (v.status === "CANCELLED") {
    return advance(deps, conv, row.site_id, row.order_id, row.notified, "CANCELLED", [`Tu pedido ${id} se canceló (venció o la tienda no lo pudo tomar). No se cobró nada.`], true);
  }
  if (v.status === "PAID") {
    const f = (v.fulfillment as string | null) ?? "PAID";
    const target = PAID_RANK[f] ? f : "PAID";
    const have = PAID_RANK[row.notified] ?? 0;
    if (have >= PAID_RANK[target]!) {
      if (target === "DELIVERED" || old) db.query("UPDATE linq_order_links SET done = 1 WHERE order_id = ?").run(row.order_id);
      return false;
    }
    const bodies: string[] = [];
    if (have < 1) {
      const pickup = store.spec.shipping?.pickup_address;
      const receipt = deps.publicUrl?.startsWith("https://")
        ? `\nVer comprobante: ${deps.publicUrl.replace(/\/$/, "")}/pedido/${row.order_id}#t=${token}` : "";
      bodies.push(`Pago confirmado por Pey: ${fmt(v.paid_cents || v.total_cents)} MXN por tu pedido ${id}. ${name} ya lo tiene en su panel${pickup ? `; recoges en ${pickup}` : ""}. ${target === "PAID" ? "Te aviso cuando esté listo." : ""}${receipt}`);
    }
    if (PAID_RANK[target]! >= 2 && have < 2) bodies.push(`Tu pedido ${id} está listo para recoger.`);
    if (target === "DELIVERED") bodies.push(`Tu pedido ${id} se entregó. Gracias por comprar en ${name}.`);
    return advance(deps, conv, row.site_id, row.order_id, row.notified, target, bodies, target === "DELIVERED");
  }
  // OPEN
  const neg = v.negotiation as { status: string; prep_minutes: number; proposed_at: string; expires_at: string } | null;
  if (neg?.status === "PROPOSED") {
    // Avoid asking for a bare “sí” while another shop is selected.
    if (chat.site_id !== row.site_id) return false;
    const key = `PROPOSED:${neg.proposed_at}`;
    if (row.notified === key) return false;
    const mins = Math.max(1, Math.round((Date.parse(neg.expires_at) - Date.now()) / 60_000));
    return advance(deps, conv, row.site_id, row.order_id, row.notified, key, [
      `${name} aceptó tu pedido ${id}: estará listo ${neg.prep_minutes} min después de pagar. ¿Te parece? Responde SÍ o NO (tienes ${mins} min).`,
    ]);
  }
  if (neg?.status === "EXPIRED") {
    const key = `EXPIRED:${neg.proposed_at}`;
    if (row.notified === key) return false;
    return advance(deps, conv, row.site_id, row.order_id, row.notified, key, [`La propuesta de ${name} para tu pedido ${id} venció sin respuesta. Si la vuelve a mandar te aviso.`]);
  }
  const canPay = !v.negotiation_required || neg?.status === "ACCEPTED";
  if (canPay && row.notified !== "LINK" && store) {
    const text = await paymentText(deps, row.order_id, token, store);
    return advance(deps, conv, row.site_id, row.order_id, row.notified, "LINK", [text]);
  }
  if (old) db.query("UPDATE linq_order_links SET done = 1 WHERE order_id = ?").run(row.order_id);
  return false;
}

// ---- Salida ---------------------------------------------------------------------------------

const flushing = new WeakSet<DB>();

/** Envía lo encolado. Tope diario por tienda; hasta 3 intentos; en prueba nada sale a Linq. */
export async function flushLinqOutbox(deps: LinqDeps | null): Promise<number> {
  if (!deps || flushing.has(deps.db)) return 0;
  const { db, linq } = deps;
  flushing.add(db);
  let sent = 0;
  try {
    const rows = db
      .query(
        `SELECT o.id, o.site_id, o.body, o.attempts, c.chat_id, c.scope FROM linq_outbox o
         JOIN linq_conversations c ON c.id = o.conversation_id WHERE o.status = 'QUEUED' AND c.scope LIKE ? ORDER BY o.created_at, o.rowid LIMIT 50`,
      )
      .all(linq.mode + ":%") as Array<{ id: string; site_id: string | null; body: Uint8Array; attempts: number; chat_id: string; scope: string }>;
    const since = new Date(Date.now() - 86_400_000).toISOString();
    for (const r of rows) {
      const finish = (status: "SENT" | "FAILED" | "SKIPPED" | "QUEUED", detail: string, mock = false) =>
        db.transaction(() => {
          db.query("UPDATE linq_outbox SET status = ?, detail = ?, attempts = attempts + ?, mock = ?, sent_at = CASE WHEN ? = 'SENT' THEN ? ELSE sent_at END WHERE id = ?").run(
            status,
            detail.slice(0, 80),
            status === "SKIPPED" ? 0 : 1,
            mock ? 1 : 0,
            status,
            nowIso(),
            r.id,
          );
          if (status !== "QUEUED") appendEvent(db, { actor: "linq", type: `linq.outbound_${status.toLowerCase()}`, entity: "linq_outbox", entityId: r.id, data: { detail: detail.slice(0, 40), mock } });
        }).immediate();
      if (r.site_id && !settingsFor(db,r.site_id).enabled) {
        finish("SKIPPED", "disabled");
        continue;
      }
      if (db.query("SELECT 1 FROM linq_conversations c JOIN linq_outbox o ON o.conversation_id=c.id WHERE o.id=? AND c.blocked=1").get(r.id)) {
        finish("SKIPPED", "opted_out");
        continue;
      }
      const cap = r.site_id ? settingsFor(db, r.site_id).daily_cap : PLATFORM_DAILY_CAP;
      const used = r.site_id
        ? (db.query("SELECT COUNT(*) AS n FROM linq_outbox WHERE site_id = ? AND status = 'SENT' AND sent_at > ?").get(r.site_id, since) as { n: number }).n
        : (db.query("SELECT COUNT(*) AS n FROM linq_outbox WHERE site_id IS NULL AND status = 'SENT' AND sent_at > ?").get(since) as { n: number }).n;
      if (used >= cap) {
        finish("SKIPPED", "daily_cap");
        continue;
      }
      let sender: LinqSenderLike | null = null;
      if (r.scope === channelScope(linq, null)) sender = linq.platformSender;
      else {
        const siteId = r.scope.slice((linq.mode + ":SITE:").length);
        const c = db.query("SELECT sealed_api_key FROM site_linq_connections WHERE site_id = ? AND status = 'ACTIVE'").get(siteId) as { sealed_api_key: Uint8Array } | null;
        if (c) {
          try {
            sender = linq.senderFor(linq.vault.open(c.sealed_api_key, linq.mode + aadKey(siteId)));
          } catch {
            sender = null;
          }
        }
      }
      if (!sender) {
        finish("FAILED", "no_sender");
        continue;
      }
      let body: string;
      try { body = linq.vault.open(r.body, "outbox:" + linq.mode + ":" + r.id); }
      catch { finish("FAILED", "unreadable"); continue; }
      const res = await sender.send(r.chat_id, body);
      if (res.ok) {
        finish("SENT", res.mock ? "mock" : "ok", !!res.mock || sender.mock);
        sent++;
      } else finish(r.attempts + 1 >= MAX_ATTEMPTS ? "FAILED" : "QUEUED", res.error);
    }
  } finally {
    flushing.delete(db);
  }
  return sent;
}
