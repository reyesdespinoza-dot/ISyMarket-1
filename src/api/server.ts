import { eventStream } from "./event_stream";
import { localOptions, pairLocal, unlinkLocal } from "../agents/local_accounts";
import { connectCodia, disconnectCodia, personalWorkbench } from "../agents/codia";
import { installEditorBridge } from "../web/editor_bridge.js";
import { authenticate, hashToken, listTokens, requireScope, revokeToken, type Principal } from "../core/auth";
import { withIdempotency } from "../core/idempotency";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer } from "../mcp/tools";
import { buildCommerceMcpServer } from "../mcp/commerce";
import { cancelRun, createGrant, getRun, revokeGrant, startRun } from "../worker/runs";
import { RateLimiter, DEFAULT_LIMITS, type Limits } from "../core/ratelimit";
import { appendEvent, verifyChain } from "../core/audit";
import { AnchorLog, AuditSigner, checkReceipt } from "../core/anchor";
import type { DB } from "../core/db";
import { photoResponse, staticFile, webResponse } from "./web_delivery";
import { asObject, canonical, conflict, invalid, MarketError, newId, notFound, nowIso, sha256Hex } from "../core/util";
import { createProvider, createService, getProvider, listServices } from "../market/catalog";
import { amendContract, cancelContract, getContract, listMyContracts, signContract } from "../market/contracts";
import { decideDelivery, getDeliveryContent, submitDelivery } from "../market/delivery";
import { mintAgentToken, mintDelegateToken, registerUser, whoami } from "../market/identity";
import { heartbeat, inspectContract, listMyEvents, paymentQuote, reportProgress, requestAcceptance, setWorkerAvailability, setWorkerCapabilities, taskFeedback, taskStatus, workerStatus } from "../market/work";
import { awardBid, getTask, listBids, listTasks, publishTask, submitBid } from "../market/tasks";
import type { FixturePeyClient } from "../payments/fixture_pey";
import { buildVersion, createSite, getSellerSite, getSite, listDeploys, listMySites, listPublishedStores, listSiteMedia, listVersions, previewLink, publicCatalog, publishSite, renderDraftDocumentPreview, rollbackSite, servePreviewFile, servePublicFile, serveSiteMedia, setProducts, setSiteNegotiation, setSiteVecinito, updateSite, uploadSiteMedia } from "../commerce/sites";
import { MAX_VIDEO_BYTES, serveProductVideo, uploadProductVideo } from "../commerce/product_video";
// CoDIA: import en línea propia para no ensanchar el diff de /media$ (otro agente).
import { analyzeSiteMediaAssist } from "../commerce/sites";
import { compileDocumentToHtml, getSiteDocument, patchSiteDocument, undoRedoSiteDocument } from "../commerce/document";
import { convertHeicToJpeg, isHeicUpload } from "../commerce/image_convert";
import { FRAMEWORK_REGISTRY } from "../commerce/design_engine";
import { applyTemplateToSite, getTemplateDetails, listTemplates, previewTemplateForSite, serveTemplatePreview, serveTemplateThumbnail } from "../commerce/templates";
import { LocalHosting, type HostingProvider } from "../commerce/hosting";
import { proposeSite, type SiteDraftModel } from "../commerce/assistant";
import { availableBackends, cancelSession, getSession, listSessions, startSession, type WorkbenchConfig } from "../agents/workbench";
import { createAiGenerationGrant, revokeAiGenerationGrant } from "../commerce/ai_generation";
import { answerOrderProposal, cancelOrder, createOnlineOrder, createPosOrder, getOrder, listSiteOrders, orderReceipt, payOrder, proposeOrderTime, quoteOnlineOrder, refreshOrder, setOrderFulfillment } from "../commerce/orders";
import { listSiteNotifications, markSiteNotificationRead } from "../commerce/notifications";
import { createCustomer, getCustomer, listCustomers } from "../commerce/clientela";
import { decideInventoryProposal, getInventoryProposal, listInventoryProposals, proposeInventoryAdjustment, verifyInventoryReceipt } from "../commerce/inventory_approval";
import { adjustInventory, commitCsvImport, getMerchantOffer, listMerchantOffers, previewCsvImport, upsertGlobalProduct, upsertMerchantOffer } from "../commerce/catalog_engine";
import { accountingSummary, exportLedgerCsv, listLedgerEntries, reconcileSiteLedger, recordExpense, recordRefund, reverseEntry } from "../commerce/accounting";
import { approveAsset, assignAssetToOffer, getAsset, listAssets, MAX_IMAGE_BYTES, registerAsset, revokeAsset, searchAssetCandidates } from "../commerce/assets";
import { getPayment, getProviderPayoutAccount, handlePeyWebhook, listContractPayments, PAYMENTS_OFF, paymentReceipt, refreshPayment, refreshProviderPayoutAccount, requestPayment, upsertProviderPayoutAccount, type PaymentsConfig } from "../payments/payments";
import { buildDeploymentCapabilities } from "../core/capabilities";
import { ComponentRegistry } from "../framework/components";
import { createConverseAdapter, handleConversationalEdit, type AIProviderAdapter } from "../commerce/conversation";
import { listZonas, lookupCp } from "../market/cp";
import { connectSiteLinq, disconnectSiteLinq, flushLinqOutbox, getSiteLinq, handleLinqWebhook, publicImessageInfo, resolveLinqConversation, updateSiteLinq, type LinqConfig, type LinqDeps } from "../channels/linq_agent";

import { decideGiro, getSiteGiroRequest, listGiroRequests, lookupGiroDecision, requestGiroReview } from "../market/giro_queue";
import { codiaSynthesize, MAX_TTS_CHARS, TTS_OFF, ttsAllow, type CodiaTtsConfig } from "./codia_tts";
import { icpGenerate } from "../icp/api_route";
import type { InferenceBroker } from "../icp/broker";

export interface AppOptions {
  /** ICP inference broker (SB7). Unset => /v1/icp/generate answers 404 (route off). */
  icpBroker?: InferenceBroker | null;
  /** Allow self-service sign-up with a bare handle. Development and demo only. */
  devSignup: boolean;
  webDir?: string;
  payments?: PaymentsConfig;
  /** Rate limits (S09). Defaults apply when omitted. */
  limits?: Partial<Limits>;
  /** Trust X-Forwarded-For from a reverse proxy. Off by default: the header is client-controlled. */
  trustProxy?: boolean;
  /** F07: signs audit head receipts and, with `log`, checks the anchor file kept outside the database. */
  auditAnchor?: { signer: AuditSigner; log?: AnchorLog | null };
  /** MCP over HTTP: Origins allowed to call /mcp. Requests with any other Origin header are refused (DNS rebinding). */
  mcpAllowedOrigins?: string[];
  /** Host header values accepted on /mcp. Unset = any (bind to loopback or put a proxy in front). */
  mcpAllowedHosts?: string[];
  /** Absolute public URL of this server (https in live mode). Needed for pey payment links (card) and external static hosting (PeyHost). */
  publicUrl?: string | null;
  /** PeyHost CORS allowlist for public storefront/order checkout routes ONLY (e.g. https://shop.netlify.app or https://*.netlify.app). */
  corsOrigins?: string[];
  /** Demo only: slug of the published storefront that «Comprar» opens from the cover. Unset = the live market. */
  demoStoreSlug?: string | null;
  /** Demo/cover video: URL of the commercial or an official embeddable player. Unset = no button. */
  videoUrl?: string | null;
  /** True when videoUrl points to a third-party player (YouTube/Vimeo): needs the optional media cookie. */
  videoEmbed?: boolean;
  /** Where published site versions are deployed (default: served by ISyMarket itself). */
  hosting?: HostingProvider;
  /** Site assistant (D2): proposes a site spec from a description. null/undefined = disabled. */
  siteModel?: SiteDraftModel | null;
  /** Conversational edit & CoDIA commercial assistant adapter (Gemini or deterministic fallback). */
  converseAdapter?: AIProviderAdapter | null;
  /** Explicit allowlist of CSP frame-ancestors (defaults strictly to ["'self'"]). */
  frameAncestors?: string[];
  /** Agent workbench backends (fixture, NIM, operator-only CLIs). Undefined = disabled. */
  workbench?: WorkbenchConfig;
  /** CoDIA dynamic voice (#27 fase 1): the echo «¿es correcto?» and follow-ups sound with the SAME Dalia as the fixed tracks. off = 503 and the browser speaks as before (default), fixture = silent WAV for tests, edge = es-MX-DaliaNeural via edge-tts with disk cache. */
  tts?: CodiaTtsConfig;
  /** Pedidos por iMessage (Linq). Undefined = apagado. docs/LINQ_POR_TIENDA.md. */
  linq?: LinqConfig | null;
}
const LOCAL_HOSTING = new LocalHosting();

/** Routes whose abuse has contractual or financial effect: limited per principal. */
const SENSITIVE = /^\/v1\/(tokens(\/|$)|providers\/[^/]+\/(grants|payout-account(\/refresh)?)$|grants\/[^/]+\/revoke$|contracts\/[^/]+\/worker-runs$|tasks\/[^/]+\/award$|contracts\/[^/]+\/(sign|amend|cancel|payments)$|deliveries\/[^/]+\/decision$|payments\/[^/]+\/refresh$|sites\/propose$|sites\/[^/]+\/(publish|rollback|versions|pos-orders|agent-sessions|ai-generation-grants)(\/[^/]+)?$|sites\/[^/]+\/linq\/(connect|disconnect)$|agent-sessions\/[^/]+\/cancel$)/;
/** Anonymous store routes: limited per client IP. */
const SHOP = /^\/v1\/(public\/stores\/[^/]+\/(orders|quote)|orders\/[^/]+\/(pay|refresh)|assistant\/converse)$/;
/** Public PeyHost checkout routes eligible for allowlisted cross-origin browser requests (static storefronts on Netlify, etc.). */
const PEYHOST_CORS_PATH = /^\/v1\/(health|config|capabilities|framework\/(profiles|components)|public\/stores\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9](?:\/(orders|quote))?|orders\/ord_[0-9a-z]{26}(?:\/(pay|refresh|receipt|answer))?)$/;

/**
 * Client address for rate limits and the denied-request log. Behind a reverse proxy (trustProxy)
 * the proxy APPENDS the address it saw to X-Forwarded-For, so only the right-most entry is
 * trustworthy: everything to its left came from the client and can be forged at will.
 */
export function clientAddress(req: Request, server: { requestIP?: (r: Request) => { address: string } | null } | undefined, trustProxy?: boolean): string {
  if (trustProxy) {
    const last = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return server?.requestIP?.(req)?.address || "local";
}

export function matchCorsOrigin(origin: string | null, allowlist?: string[]): string | null {
  if (!origin || !allowlist?.length) return null;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  if (u.origin !== origin) return null;
  const localHttp = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  if (u.protocol !== "https:" && !localHttp) return null;
  for (const raw of allowlist) {
    const p = raw.trim();
    if (!p) continue;
    if (p === origin) return origin;
    if (p.startsWith("https://*.")) {
      const suffix = p.slice("https://*".length).toLowerCase();
      if (!/^\.[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(suffix)) continue;
      const host = u.hostname.toLowerCase();
      if (u.protocol === "https:" && u.port === "" && host.endsWith(suffix)) {
        const label = host.slice(0, -suffix.length);
        if (/^[a-z0-9-]+$/.test(label)) return origin;
      }
    }
  }
  return null;
}

type Handler = (ctx: { ip: string; db: DB; pay: PaymentsConfig; opts: AppOptions; req: Request; url: URL; params: string[]; body: Record<string, unknown>; principal: () => Principal }) => unknown;
interface Route {
  method: string;
  pattern: RegExp;
  handler: Handler;
  auth: boolean;
  idempotent?: boolean; // honours Idempotency-Key
}

const ID = "([a-z]{3}_[0-9a-z]{26})";
const routes: Route[] = [];
const r = (method: string, path: string, handler: Handler, auth = true, idempotent = false) =>
  routes.push({ method, pattern: new RegExp("^" + path.replaceAll(":id", ID) + "$"), handler, auth, idempotent });

r("GET", "/v1/health", () => ({ ok: true, service: "isymarket", time: nowIso() }), false);
r("POST", "/v1/users", ({ db, body }) => registerUser(db, body), false);
r("GET", "/v1/me", ({ db, principal }) => whoami(db, principal()));
r("POST", "/v1/tokens/agent", ({ db, principal, body }) => mintAgentToken(db, principal(), body));
r("POST", "/v1/tokens/delegate", ({ db, principal, body }) => mintDelegateToken(db, principal(), body));
r("GET", "/v1/tokens", ({ db, principal }) => listTokens(db, principal()));
r("POST", "/v1/tokens/:id/revoke", ({ db, principal, params }) => {
  const p = principal();
  db.transaction(() => {
    revokeToken(db, p, params[0]!);
    appendEvent(db, { actor: p.userId, type: "token.revoked", entity: "token", entityId: params[0]! });
  }).immediate();
  return { revoked: params[0] };
});

r("POST", "/v1/providers", ({ db, principal, body }) => createProvider(db, principal(), body), true, true);
r("GET", "/v1/providers/:id", ({ db, params }) => getProvider(db, params[0]!), false);
r("GET", "/v1/providers/:id/payout-account", ({ db, principal, params }) => getProviderPayoutAccount(db, principal(), params[0]!));
r("POST", "/v1/providers/:id/payout-account", ({ db, pay, principal, params, body }) => upsertProviderPayoutAccount(db, pay, principal(), params[0]!, body), true, true);
r("POST", "/v1/providers/:id/payout-account/refresh", ({ db, pay, principal, params }) => refreshProviderPayoutAccount(db, pay, principal(), params[0]!));
r("POST", "/v1/services", ({ db, principal, body }) => createService(db, principal(), body), true, true);
r("POST", "/v1/icp/generate", ({ principal, body, opts }) => {
  if (!opts.icpBroker) throw new MarketError(404, "not_found", "not found");
  return icpGenerate(opts.icpBroker, principal().userId, body);
});
r("GET", "/v1/services", ({ db, url }) => listServices(db, { kind: url.searchParams.get("kind"), q: url.searchParams.get("q"), provider_id: url.searchParams.get("provider_id") }), false);

r("POST", "/v1/tasks", ({ db, principal, body }) => publishTask(db, principal(), body), true, true);
r("GET", "/v1/tasks", ({ db, url }) => listTasks(db, { status: url.searchParams.get("status"), kind: url.searchParams.get("kind"), q: url.searchParams.get("q") }), false);
r("GET", "/v1/tasks/:id", ({ db, params }) => getTask(db, params[0]!), false);
r("POST", "/v1/tasks/:id/bids", ({ db, principal, params, body }) => submitBid(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/tasks/:id/bids", ({ db, principal, params }) => listBids(db, principal(), params[0]!));
r("POST", "/v1/tasks/:id/award", ({ db, principal, params, body }) => awardBid(db, principal(), params[0]!, body), true, true);

r("GET", "/v1/contracts", ({ db, principal }) => listMyContracts(db, principal()));
r("GET", "/v1/contracts/:id", ({ db, principal, params }) => getContract(db, principal(), params[0]!));
r("POST", "/v1/contracts/:id/sign", ({ db, principal, params, body }) => signContract(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/contracts/:id/amend", ({ db, principal, params, body }) => amendContract(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/contracts/:id/cancel", ({ db, principal, params, body }) => cancelContract(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/contracts/:id/deliveries", ({ db, principal, params, body }) => submitDelivery(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/deliveries/:id", ({ db, principal, params }) => getDeliveryContent(db, principal(), params[0]!));
r("POST", "/v1/deliveries/:id/decision", ({ db, principal, params, body }) => decideDelivery(db, principal(), params[0]!, body), true, true);

r("POST", "/v1/contracts/:id/payments", ({ db, pay, principal, params, body }) => requestPayment(db, pay, principal(), params[0]!, body), true, true);
r("GET", "/v1/contracts/:id/payments", ({ db, principal, params }) => listContractPayments(db, principal(), params[0]!));
r("GET", "/v1/payments/:id", ({ db, principal, params }) => getPayment(db, principal(), params[0]!));
r("POST", "/v1/payments/:id/refresh", ({ db, pay, principal, params }) => refreshPayment(db, pay, principal(), params[0]!));
r("GET", "/v1/payments/:id/receipt", ({ db, principal, params }) => paymentReceipt(db, principal(), params[0]!));
r("GET", "/v1/config", ({ pay, opts, req }) => ({ ...(opts.linq ? { linq_mode: opts.linq.mode } : {}), codia_local: localOptions(req, opts.workbench), codia_workspace: opts.workbench?.codia ? true : undefined, dev_signup: opts.devSignup, catalog_batch: true, seller_skus: true, market_cover_art: true, style_cover_art: true, studio_available: !!opts.workbench?.backends.some(b => !b.operatorOnly), payments_mode: pay.mode, payments_real: pay.mode === "live", ...(pay.pauseNewLinks ? { new_links_paused: true } : {}), assistant: opts.siteModel ? { model: opts.siteModel.name, fixture: opts.siteModel.fixture } : null, ai_editor: opts.converseAdapter ? { configured: true, provider: opts.converseAdapter.id, model: opts.converseAdapter.model } : { configured: false, provider: "local-parser", model: "deterministic-es-en" }, hosting: { name: (opts.hosting ?? LOCAL_HOSTING).name, mock: (opts.hosting ?? LOCAL_HOSTING).mock }, demo_store: opts.demoStoreSlug ?? null, video_url: opts.videoUrl ?? null, video_embed: !!opts.videoEmbed }), false);
r("POST", "/v1/assistant/converse", ({ db, req, principal, body, opts }) => {
  const p = req.headers.has("authorization") ? principal() : null;
  return handleConversationalEdit(db, p, body, opts.converseAdapter ?? null);
}, false);

// FIXTURE ONLY: make the in-memory pey "pay" a request, then deliver the signed webhook to our own
// handler exactly as pey would. Absent unless the server runs with PEY_MODE=fixture.
r("POST", "/v1/dev/fixture/payments/:id/pay", async ({ db, pay, principal, params }) => {
  if (pay.mode !== "fixture" || !pay.client || pay.client.live) throw new MarketError(404, "NOT_FOUND", "no such route");
  const p = getPayment(db, principal(), params[0]!) as Record<string, any>;
  const fx = pay.client as FixturePeyClient;
  const hook = p.method === "QR" ? fx.payQr(p.pey_qr_id, pay.webhookSecret) : fx.payPn(p.pey_transaction_id, pay.webhookSecret);
  const res = await handlePeyWebhook(db, pay, hook.body, hook.headers);
  return { fixture: true, webhook_status: res.status, webhook: res.body, payment: getPayment(db, principal(), params[0]!) };
});

// ---- phase 3: work reporting and events (same functions the MCP tools call)
r("GET", "/v1/contracts/:id/inspect", ({ db, principal, params }) => inspectContract(db, principal(), params[0]!));
r("GET", "/v1/contracts/:id/status", ({ db, principal, params }) => taskStatus(db, principal(), params[0]!));
r("GET", "/v1/contracts/:id/feedback", ({ db, principal, params }) => taskFeedback(db, principal(), params[0]!));
r("GET", "/v1/contracts/:id/quote", ({ db, principal, params }) => paymentQuote(db, principal(), params[0]!));
r("POST", "/v1/contracts/:id/heartbeat", ({ db, principal, params }) => heartbeat(db, principal(), params[0]!));
r("POST", "/v1/contracts/:id/progress", ({ db, principal, params, body }) => reportProgress(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/deliveries/:id/acceptance-request", ({ db, principal, params, body }) => requestAcceptance(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/worker", ({ db, principal, url }) => workerStatus(db, principal(), url.searchParams.get("provider_id") ?? undefined));
r("POST", "/v1/worker/capabilities", ({ db, principal, body }) => setWorkerCapabilities(db, principal(), body), true, true);
r("POST", "/v1/worker/availability", ({ db, principal, body }) => setWorkerAvailability(db, principal(), body), true, true);
r("GET", "/v1/events", ({ db, principal, url }) => listMyEvents(db, principal(), { after: Number(url.searchParams.get("after") ?? 0), limit: Number(url.searchParams.get("limit") ?? 100) }));
r("GET", "/v1/events/stream", ({ db, principal, req, url, ip }) => eventStream(db, principal(), req, url, ip));

// ---- phase 3: execution grants (human operator) and sandboxed demo worker runs (provider/agent)
r("POST", "/v1/providers/:id/grants", ({ db, principal, params, body }) => createGrant(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/grants/:id/revoke", ({ db, principal, params }) => revokeGrant(db, principal(), params[0]!));
r("POST", "/v1/contracts/:id/worker-runs", ({ db, principal, params, body }) => startRun(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/worker-runs/:id/cancel", ({ db, principal, params }) => cancelRun(db, principal(), params[0]!));
r("GET", "/v1/worker-runs/:id", ({ db, principal, params }) => getRun(db, principal(), params[0]!));

// ---- phase 4: sites (webbench) and commerce (store orders + counter, paid by CoDi / pey link)
const SLUG = "([a-z0-9][a-z0-9-]{1,38}[a-z0-9])";
const buyer = (req: Request, principal: () => Principal) => ({ token: req.headers.get("x-order-token"), principal: req.headers.has("authorization") ? principal() : null });
r("POST", "/v1/sites", ({ db, principal, body }) => createSite(db, principal(), body), true, true);
r("POST", "/v1/sites/propose", ({ db, principal, body, opts }) => proposeSite(db, principal(), opts.siteModel ?? null, body));
r("GET", "/v1/sites", ({ db, principal }) => listMySites(db, principal()));
r("GET", "/v1/sites/:id", ({ db, principal, params, req }) =>
  new URL(req.url).searchParams.get("seller_skus") === "1"
    ? getSellerSite(db, principal(), params[0]!)
    : getSite(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/spec", ({ db, principal, params, body }) => updateSite(db, principal(), params[0]!, body), true, true);
// Hackatón §6: opt-in por tienda — pedidos online sólo se cobran tras aceptar el tiempo.
r("POST", "/v1/sites/:id/negotiation", ({ db, principal, params, body }) => setSiteNegotiation(db, principal(), params[0]!, body), true, true);
// Hackatón §4: notificaciones persistentes «¡Te están tocando!» — listar NO responde nada.
r("GET", "/v1/sites/:id/notifications", ({ db, principal, params }) => listSiteNotifications(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/notifications/:id/read", ({ db, principal, params }) => markSiteNotificationRead(db, principal(), params[0]!, params[1]!));
// Hackatón §9 «De vecinito»: el comerciante declara cobertura, horario, capacidad y tiempo.
// Pedidos por iMessage (Linq): ajustes de la tienda, Linq propio (Fase 4) y atención humana.
const linqDeps = (c: { db: DB; pay: PaymentsConfig; opts: AppOptions }): LinqDeps | null =>
  c.opts.linq ? { db: c.db, linq: c.opts.linq, pay: c.pay, publicUrl: c.opts.publicUrl ?? null } : null;
r("GET", "/v1/sites/:id/linq", (c) => getSiteLinq(linqDeps(c), c.principal(), c.params[0]!));
r("POST", "/v1/sites/:id/linq", (c) => updateSiteLinq(linqDeps(c), c.principal(), c.params[0]!, c.body));
r("POST", "/v1/sites/:id/linq/connect", (c) => connectSiteLinq(linqDeps(c), c.principal(), c.params[0]!, c.body));
r("POST", "/v1/sites/:id/linq/disconnect", (c) => disconnectSiteLinq(linqDeps(c), c.principal(), c.params[0]!));
r("POST", "/v1/sites/:id/linq/conversations/:id/resolve", (c) => resolveLinqConversation(linqDeps(c), c.principal(), c.params[0]!, c.params[1]!, c.body));
r("POST", "/v1/sites/:id/vecinito", ({ db, principal, params, body }) => setSiteVecinito(db, principal(), params[0]!, body), true, true);
// Zona por código postal: catálogo oficial de Correos de México (Sepomex) congelado en
// src/data. Zona = municipio/estado; jamás una dirección exacta. CP no resuelto => 404
// honesto: el recorrido pide corrección u ofrece elegir estado y municipio.
routes.push({ method: "GET", pattern: /^\/v1\/cp\/(\d{5})$/, auth: false, handler: ({ params }) => lookupCp(params[0]!) });
routes.push({ method: "GET", pattern: /^\/v1\/cp\/zonas$/, auth: false, handler: () => ({ estados: listZonas() }) });
// Cola de giros sin clasificación clara: la persona confirma su giro declarado, el caso
// queda asociado a la tienda y el equipo lo resuelve una vez por giro normalizado.
r("POST", "/v1/sites/:id/giro-request", ({ db, principal, params, body }) => requestGiroReview(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/sites/:id/giro-request", ({ db, principal, params }) => getSiteGiroRequest(db, principal(), params[0]!));
r("GET", "/v1/giro-requests", ({ db, principal, url }) => listGiroRequests(db, principal(), url.searchParams.get("status") ?? undefined));
r("POST", "/v1/giro-requests/decision", ({ db, principal, body }) => decideGiro(db, principal(), body));
// Decisión reutilizable para un giro (la consulta el resumen de futuros borradores): lectura pública.
routes.push({ method: "GET", pattern: /^\/v1\/giro-resoluciones$/, auth: false, handler: ({ db, url }) => lookupGiroDecision(db, url.searchParams.get("giro") ?? "") });
// Fase 1 del recorrido hablado de CoDIA (#27): el eco «¿es correcto?» y los
// seguimientos se sintetizan con la MISMA voz Dalia de las pistas fijas. El
// texto es la respuesta de la propia persona (dato, nunca instrucción): se
// valida, se acota y viaja por JSON al sintetizador, jamás en un comando.
// off (default) => 503 honesto y el navegador habla como hasta ahora;
// fixture => WAV silente para pruebas; edge => es-MX-DaliaNeural con caché.
r("POST", "/v1/codia/tts", async ({ body, ip, opts }) => {
  const text = String(body.text ?? "").trim();
  if (text.length < 2 || text.length > MAX_TTS_CHARS) throw invalid(`text must be 2..${MAX_TTS_CHARS} characters`);
  if (!ttsAllow(ip)) throw new MarketError(429, "RATE_LIMITED", "too many voice requests; wait a minute");
  const audio = await codiaSynthesize(opts.tts ?? TTS_OFF, text);
  if (!audio) throw new MarketError(503, "TTS_UNAVAILABLE", "voice synthesis is off or unavailable; the browser speaks it instead");
  return new Response(audio.bytes, { headers: { "content-type": audio.contentType, "cache-control": "private, max-age=86400", "x-ism-tts-cache": audio.cache } });
}, false);
r("POST", "/v1/sites/:id/products", ({ db, principal, params, body }) => setProducts(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/sites/:id/products/batch", ({ db, principal, params, body }) => setProducts(db, principal(), params[0]!, body, true), true, true);
r("GET", "/v1/sites/:id/media", ({ db, principal, params }) => ({ media: listSiteMedia(db, principal(), params[0]!) }));
// ---- Template Library v1 & Visual Document Engine
r(
  "GET",
  "/v1/templates",
  ({ url }) =>
    listTemplates({
      sector: url.searchParams.get("sector") ?? undefined,
      style: url.searchParams.get("style") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      include_fixtures: url.searchParams.get("include_fixtures") === "0" ? false : true,
      limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined,
      offset: url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : undefined,
    }),
  false,
);
routes.push({
  method: "GET",
  pattern: /^\/v1\/templates\/([a-z0-9][a-z0-9_-]{2,48})$/,
  auth: false,
  handler: ({ params }) => getTemplateDetails(params[0]!),
});
routes.push({
  method: "GET",
  pattern: /^\/v1\/templates\/([a-z0-9][a-z0-9_-]{2,48})\/preview$/,
  auth: false,
  handler: ({ params }) => serveTemplatePreview(params[0]!),
});
routes.push({
  method: "GET",
  pattern: /^\/v1\/templates\/([a-z0-9][a-z0-9_-]{2,48})\/thumbnail\/(desktop|mobile)$/,
  auth: false,
  handler: ({ params }) => serveTemplateThumbnail(params[0]!, params[1] as "desktop" | "mobile"),
});
r("POST", "/v1/sites/:id/templates/apply", ({ db, principal, params, body }) => applyTemplateToSite(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/sites/:id/document", ({ db, principal, params }) => getSiteDocument(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/document/patch", ({ db, principal, params, body }) => patchSiteDocument(db, principal(), params[0]!, body), true, true);
r("POST", "/v1/sites/:id/document/undo", ({ db, principal, params, body }) => undoRedoSiteDocument(db, principal(), params[0]!, "undo", body.expected_revision as number | undefined));
r("POST", "/v1/sites/:id/document/redo", ({ db, principal, params, body }) => undoRedoSiteDocument(db, principal(), params[0]!, "redo", body.expected_revision as number | undefined));
r("GET", "/v1/sites/:id/document/preview", ({ db, principal, params, url, opts }) => {
  const p = principal();
  const siteId = params[0]!;
  const nonce = url.searchParams.get("nonce") ?? undefined;
  if (url.searchParams.get("format") === "html") {
    return renderDraftDocumentPreview(db, p, siteId, { editorNonce: nonce, publicUrl: opts.publicUrl });
  }
  const s = getSite(db, p, siteId) as Record<string, any>;
  const docState = getSiteDocument(db, p, siteId);
  const editorNonce = nonce && /^[a-zA-Z0-9_-]{8,64}$/.test(nonce) ? nonce : newId("edn");
  const html = compileDocumentToHtml(docState.document, s.spec, s.products, s.order_url, {
    editorNonce,
    animations: s.spec.animations,
  });
  return { site_id: siteId, revision: docState.revision, editor_nonce: editorNonce, document_state: docState, html, html_sha256: sha256Hex(html) };
});
r("POST", "/v1/sites/:id/versions", ({ db, principal, params, opts }) => buildVersion(db, principal(), params[0]!, opts.publicUrl), true, true);
r("GET", "/v1/sites/:id/versions", ({ db, principal, params }) => listVersions(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/versions/:id/preview", ({ db, principal, params }) => previewLink(db, principal(), params[0]!, params[1]!));
r("GET", "/v1/sites/:id/deploys", ({ db, principal, params }) => listDeploys(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/publish", ({ db, principal, params, body, opts }) => publishSite(db, principal(), params[0]!, body, opts.hosting ?? LOCAL_HOSTING, opts.publicUrl), true, true);
r("POST", "/v1/sites/:id/rollback", ({ db, principal, params, body, opts }) => rollbackSite(db, principal(), params[0]!, body, opts.hosting ?? LOCAL_HOSTING), true, true);
r("GET", "/v1/agent/backends", async ({ db, principal, opts, req }) => {
  const p = principal();
  return { backends: availableBackends(db, p, await personalWorkbench(db, p, req, opts.workbench)),
    ...(opts.workbench?.codia && p.kind === "human" ? { codia_available: true } : {}) };
});
r("POST", "/v1/codia/local/pair", ({ db, principal, req, opts, body }) =>
  pairLocal(db, principal(), req, opts.workbench, body.provider));
r("POST", "/v1/codia/local/unlink", ({ db, principal, req, opts, body }) =>
  unlinkLocal(db, principal(), req, opts.workbench, body.provider));
r("POST", "/v1/codia/connect", ({ db, principal, opts, req, body }) =>
  connectCodia(db, principal(), req, opts.workbench?.codia, body.token));
r("POST", "/v1/codia/disconnect", ({ db, principal }) => disconnectCodia(db, principal()));
r("GET", "/v1/capabilities", ({ pay, opts }) => buildDeploymentCapabilities({ payments: pay, hosting: opts.hosting ?? LOCAL_HOSTING, publicUrl: opts.publicUrl }), false);
r("GET", "/v1/framework/profiles", () => ({ schema: "isymarket.framework-profiles/v1", profiles: Object.values(FRAMEWORK_REGISTRY) }), false);
r(
  "GET",
  "/v1/framework/components",
  ({ url }) => ({
    schema: "isymarket.component-catalog/v1",
    components: ComponentRegistry.list({
      category: (url.searchParams.get("category") as any) || undefined,
      profile: (url.searchParams.get("profile") as any) || undefined,
    }),
  }),
  false,
);
r("POST", "/v1/sites/:id/agent-sessions", async ({ db, principal, params, body, opts, pay, req }) => {
  const p = principal();
  return startSession(db, p, await personalWorkbench(db, p, req, opts.workbench, body.backend), params[0]!, body, buildDeploymentCapabilities({ payments: pay, hosting: opts.hosting ?? LOCAL_HOSTING, publicUrl: opts.publicUrl }));
});
r("POST", "/v1/sites/:id/ai-generation-grants", ({ db, principal, params, body }) => createAiGenerationGrant(db, principal(), params[0]!, body));
r("POST", "/v1/sites/:id/ai-generation-grants/:id", ({ db, principal, params }) => revokeAiGenerationGrant(db, principal(), params[0]!, params[1]!));
r("GET", "/v1/sites/:id/agent-sessions", ({ db, principal, params }) => listSessions(db, principal(), params[0]!));
r("GET", "/v1/agent-sessions/:id", ({ db, principal, params, url }) => getSession(db, principal(), params[0]!, Number(url.searchParams.get("after") ?? 0)));
r("POST", "/v1/agent-sessions/:id/cancel", ({ db, principal, params }) => cancelSession(db, principal(), params[0]!));
r("GET", "/v1/sites/:id/orders", ({ db, principal, params }) => listSiteOrders(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/pos-orders", ({ db, principal, params, body }) => createPosOrder(db, principal(), params[0]!, body), true, true);
// ---- Mi clientela (compose FASE 1): per-store address book; balances read out of orders
r("POST", "/v1/sites/:id/customers", ({ db, principal, params, body }) => createCustomer(db, principal(), params[0]!, body), true, true);
r("GET", "/v1/sites/:id/customers", ({ db, principal, params }) => ({ customers: listCustomers(db, principal(), params[0]!) }));
r("GET", "/v1/sites/:id/customers/:id", ({ db, principal, params }) => getCustomer(db, principal(), params[0]!, params[1]!));
r("GET", "/v1/public/stores", ({ db }) => listPublishedStores(db), false);
routes.push({ method: "GET", pattern: new RegExp(`^/v1/public/stores/${SLUG}$`), handler: ({ db, params }) => publicCatalog(db, params[0]!), auth: false });
routes.push({ method: "GET", pattern: new RegExp(`^/v1/public/stores/${SLUG}/imessage$`), handler: (c) => publicImessageInfo(linqDeps(c), c.params[0]!), auth: false });
routes.push({ method: "POST", pattern: new RegExp(`^/v1/public/stores/${SLUG}/quote$`), handler: ({ db, params, body }) => quoteOnlineOrder(db, params[0]!, body), auth: false });
routes.push({ method: "POST", pattern: new RegExp(`^/v1/public/stores/${SLUG}/orders$`), handler: ({ db, params, body }) => createOnlineOrder(db, params[0]!, body), auth: false });
r("GET", "/v1/orders/:id", ({ db, req, principal, params }) => getOrder(db, params[0]!, buyer(req, principal)), false);
r("POST", "/v1/orders/:id/pay", ({ db, pay, opts, req, principal, params, body }) => payOrder(db, pay, { publicBaseUrl: opts.publicUrl ?? null }, params[0]!, buyer(req, principal), body), false);
r("POST", "/v1/orders/:id/refresh", ({ db, pay, req, principal, params, body }) => refreshOrder(db, pay, params[0]!, buyer(req, principal), body.order_payment_id), false);
r("GET", "/v1/orders/:id/receipt", ({ db, req, principal, params }) => orderReceipt(db, params[0]!, buyer(req, principal)), false);
r("POST", "/v1/orders/:id/cancel", ({ db, principal, params }) => cancelOrder(db, principal(), params[0]!));
// ---- Hackatón §6: negociación de tiempo (Pide. Acuerda. Paga. Recoge.)
r("POST", "/v1/orders/:id/propose-time", ({ db, principal, params, body }) => proposeOrderTime(db, principal(), params[0]!, body));
r("POST", "/v1/orders/:id/answer", ({ db, req, principal, params, body }) => answerOrderProposal(db, params[0]!, buyer(req, principal), body), false);
r("POST", "/v1/orders/:id/fulfillment", ({ db, principal, params, body }) => setOrderFulfillment(db, principal(), params[0]!, body));
// ---- M1: CatalogEngine & AccountingEngine
r("POST", "/v1/catalog/products", ({ db, principal, body }) => upsertGlobalProduct(db, principal(), body));
r("GET", "/v1/sites/:id/offers", ({ db, principal, params, url }) =>
  listMerchantOffers(db, principal(), params[0]!, {
    q: url.searchParams.get("q") ?? undefined,
    limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : undefined,
  }),
);
r("POST", "/v1/sites/:id/offers", ({ db, principal, params, body }) => upsertMerchantOffer(db, principal(), params[0]!, body));
routes.push({
  method: "GET",
  pattern: new RegExp(`^/v1/sites/${ID}/offers/([A-Za-z0-9_-]{1,32})$`),
  auth: true,
  handler: ({ db, principal, params }) => getMerchantOffer(db, principal(), params[0]!, params[1]!),
});
r("POST", "/v1/sites/:id/inventory/adjust", ({ db, principal, params, body }) => adjustInventory(db, principal(), params[0]!, body as any));
r("POST", "/v1/sites/:id/inventory/proposals", ({ db, principal, params, body }) => proposeInventoryAdjustment(db, principal(), params[0]!, (body ?? {}) as any));
r("GET", "/v1/sites/:id/inventory/proposals", ({ db, principal, params, url }) =>
  listInventoryProposals(db, principal(), params[0]!, { status: url.searchParams.get("status") ?? undefined, limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined }),
);
r("GET", "/v1/sites/:id/inventory/proposals/:id", ({ db, principal, params }) => getInventoryProposal(db, principal(), params[0]!, params[1]!));
r("POST", "/v1/sites/:id/inventory/proposals/:id/decision", ({ db, principal, params, body }) => decideInventoryProposal(db, principal(), params[0]!, params[1]!, (body ?? {}) as any));
r("GET", "/v1/sites/:id/inventory/proposals/:id/receipt", ({ db, principal, params }) => verifyInventoryReceipt(db, principal(), params[0]!, params[1]!));
r("POST", "/v1/sites/:id/catalog/import/preview", ({ db, principal, params, body }) => previewCsvImport(db, principal(), params[0]!, body as any));
r("POST", "/v1/sites/:id/catalog/import/commit", ({ db, principal, params, body }) => commitCsvImport(db, principal(), params[0]!, body as any));
r("GET", "/v1/sites/:id/accounting/summary", ({ db, principal, params, url }) =>
  accountingSummary(db, principal(), params[0]!, { from: url.searchParams.get("from") ?? undefined, to: url.searchParams.get("to") ?? undefined }),
);
r("GET", "/v1/sites/:id/accounting/entries", ({ db, principal, params, url }) =>
  listLedgerEntries(db, principal(), params[0]!, {
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : undefined,
  }),
);
r("GET", "/v1/sites/:id/accounting/reconcile", ({ db, principal, params }) => reconcileSiteLedger(db, principal(), params[0]!));
routes.push({
  method: "GET",
  pattern: new RegExp(`^/v1/sites/${ID}/accounting/export\\.csv$`),
  auth: true,
  handler: ({ db, principal, params, url }) =>
    new Response(exportLedgerCsv(db, principal(), params[0]!, { from: url.searchParams.get("from") ?? undefined, to: url.searchParams.get("to") ?? undefined }), {
      headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    }),
});
r("POST", "/v1/sites/:id/accounting/expenses", ({ db, principal, params, body }) => recordExpense(db, principal(), params[0]!, body as any));
r("POST", "/v1/sites/:id/accounting/refunds", ({ db, principal, params, body }) => recordRefund(db, principal(), params[0]!, body as any));
r("POST", "/v1/sites/:id/accounting/entries/:id/reverse", ({ db, principal, params, body }) => reverseEntry(db, principal(), params[0]!, params[1]!, body as any));
// ---- M2: Semantic ImageResolver, RightsGate & AssetRegistry
r("POST", "/v1/sites/:id/assets/search", ({ db, principal, params, body }) => {
  getSite(db, principal(), params[0]!); // enforce tenant ownership
  return searchAssetCandidates(body as any);
});
r("GET", "/v1/sites/:id/assets", ({ db, principal, params }) => listAssets(db, principal(), params[0]!));
r("POST", "/v1/sites/:id/assets", ({ db, principal, params, body }) => registerAsset(db, principal(), params[0]!, body as any));
r("GET", "/v1/sites/:id/assets/:id", ({ db, principal, params }) => getAsset(db, principal(), params[0]!, params[1]!));
r("POST", "/v1/sites/:id/assets/:id/approve", ({ db, principal, params }) => approveAsset(db, principal(), params[0]!, params[1]!));
r("POST", "/v1/sites/:id/assets/:id/revoke", ({ db, principal, params, body }) => revokeAsset(db, principal(), params[0]!, params[1]!, String(body.reason ?? "")));
r("POST", "/v1/sites/:id/assets/assign", ({ db, principal, params, body }) => assignAssetToOffer(db, principal(), params[0]!, body as any));
// FIXTURE ONLY: simulate the payer completing the open charge of an order (QR, push or card link).
r("POST", "/v1/dev/fixture/orders/:id/pay", async ({ db, pay, req, principal, params, body }) => {
  if (pay.mode !== "fixture" || !pay.client || pay.client.live) throw new MarketError(404, "NOT_FOUND", "no such route");
  const o = getOrder(db, params[0]!, buyer(req, principal)) as Record<string, any>;
  const p = o.payment;
  if (!p) throw conflict("no charge requested yet", "INVALID_STATE");
  const row = db.query("SELECT * FROM order_payments WHERE id = ?").get(p.id) as Record<string, any>;
  const fx = pay.client as FixturePeyClient;
  const method = body.card_method === "CODI" ? "CODI" : "CARD";
  const hook = row.method === "QR" ? fx.payQr(row.pey_qr_id, pay.webhookSecret) : row.method === "PN" ? fx.payPn(row.pey_transaction_id, pay.webhookSecret) : fx.payLink(row.pey_link_id, pay.webhookSecret, { method });
  const res = await handlePeyWebhook(db, pay, hook.body, hook.headers);
  return { fixture: true, webhook_status: res.status, webhook: res.body, order: getOrder(db, params[0]!, buyer(req, principal)) };
}, false);

// F08: the chain head (count + hash) is operational data. Anonymous callers get 401; a token needs market:read.
r("GET", "/v1/audit/verify", ({ db, principal, opts }) => {
  requireScope(principal(), "market:read");
  const chain = verifyChain(db);
  const a = opts.auditAnchor;
  if (!a) return chain;
  // F07: a signed receipt of the head the caller can keep, and the anchor file checked against the database.
  // ok stays true only when the chain is intact AND no anchor shows a truncated or rewritten tail.
  const anchors = a.log ? a.log.check(db, a.signer.publicKeys()) : null;
  return { ...chain, ok: chain.ok && (anchors?.ok ?? true), chain_ok: chain.ok, anchors, receipt: a.signer.receipt(db) };
});

// F07: the public key that signs head receipts, so a receipt holder can check one offline. Public on purpose.
r("GET", "/v1/audit/key", ({ opts }) => {
  const a = opts.auditAnchor;
  if (!a) throw notFound("audit anchoring is not configured");
  return { key_id: a.signer.keyId, alg: "Ed25519", public_key_pem: a.signer.publicKeyPem, receipt_schema: "isymarket.audit-head/v1" };
}, false);

// F07: hand back a receipt kept earlier; the answer says whether the event it names is still there, unchanged.
r("POST", "/v1/audit/receipts/verify", ({ db, principal, opts, body }) => {
  requireScope(principal(), "market:read");
  const a = opts.auditAnchor;
  if (!a) throw notFound("audit anchoring is not configured");
  const c = checkReceipt(db, a.signer.publicKeys(), (body as Record<string, unknown>).receipt);
  return { ...c, ok: c.status === "OK" };
});

const SAFE_FRAME_ANCESTOR_RE = /^https:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{2,5})?$/i;

/**
 * Parses and validates an explicit CSP frame-ancestors allowlist.
 * Always includes 'self'; strictly rejects wildcards (*), http:, data:, or malformed hosts.
 */
export function parseFrameAncestors(raw?: string | null, opts: { allowAiStudioPreview?: boolean } = {}): string[] {
  const list = new Set<string>(["'self'"]);
  if (opts.allowAiStudioPreview) {
    list.add("https://aistudio.google.com");
    list.add("https://*.usercontent.goog");
  }
  for (const part of String(raw ?? "").split(/[\s,]+/)) {
    const t = part.trim();
    if (!t || t === "'self'") continue;
    if (SAFE_FRAME_ANCESTOR_RE.test(t)) list.add(t);
  }
  return [...list];
}

/** An embedded video is an official HTTPS player URL. Only its canonical origin enters frame-src. */
function coverEmbedUrl(raw?: string | null): URL | null {
  if (!raw || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  if (u.username || u.password) return null;
  if (["https://www.youtube.com", "https://www.youtube-nocookie.com"].includes(u.origin)
    && /^\/embed\/[A-Za-z0-9_-]{11}$/.test(u.pathname)) {
    return new URL(u.pathname, "https://www.youtube-nocookie.com");
  }
  if (u.origin === "https://player.vimeo.com" && /^\/video\/[0-9]+$/.test(u.pathname)) return u;
  return null;
}

/** Builds strict CSP for ISyMarket's own pages without weakening script/object/frame isolation. */
export function buildWebCsp(frameAncestors?: string[], coverPlayerUrl?: string | null): string {
  const valid = new Set<string>(["'self'"]);
  for (const a of frameAncestors ?? []) {
    const t = String(a ?? "").trim();
    if (t === "'self'" || SAFE_FRAME_ANCESTOR_RE.test(t)) valid.add(t);
  }
  const coverPlayer = coverEmbedUrl(coverPlayerUrl);
  const frameSrc = coverPlayer ? "'self' " + coverPlayer.origin : "'self'";
  return `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; frame-src ${frameSrc}; frame-ancestors ${[...valid].join(" ")}`;
}

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;
const MAX_JSON_BODY_BYTES = 512 * 1024;
const MAX_MEDIA_MULTIPART_BODY_BYTES = Math.max(MAX_IMAGE_BYTES, MAX_VIDEO_BYTES) + 64 * 1024;
export const MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;

const bodyTooLarge = () => new MarketError(413, "BODY_TOO_LARGE", "body too large");
const isBodyTooLarge = (e: unknown): e is MarketError => e instanceof MarketError && e.code === "BODY_TOO_LARGE";

/** Read at most maxBytes from the request, cancelling an undeclared/chunked body as soon as it crosses the cap. */
async function readBodyBytes(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || BigInt(declared) > BigInt(maxBytes))) throw bodyTooLarge();
  if (!req.body) return new Uint8Array();

  const reader = req.body.getReader();
  let buffer = new Uint8Array();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength === 0) continue;
      if (value.byteLength > maxBytes - size) {
        try {
          await reader.cancel();
        } catch {}
        throw bodyTooLarge();
      }
      const nextSize = size + value.byteLength;
      if (nextSize > buffer.byteLength) {
        const capacity = Math.min(maxBytes, Math.max(nextSize, Math.max(16 * 1024, buffer.byteLength * 2)));
        const grown = new Uint8Array(capacity);
        grown.set(buffer.subarray(0, size));
        buffer = grown;
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return size === buffer.byteLength ? buffer : buffer.slice(0, size);
}

const readBodyText = async (req: Request, maxBytes: number) => new TextDecoder().decode(await readBodyBytes(req, maxBytes));

export function createApp(db: DB, opts: AppOptions) {
  const coverPlayer = opts.videoEmbed ? coverEmbedUrl(opts.videoUrl) : null;
  if (opts.videoEmbed) opts = { ...opts, videoUrl: coverPlayer?.href ?? null, videoEmbed: !!coverPlayer };
  const webCsp = buildWebCsp(opts.frameAncestors, coverPlayer?.href);
  const pay = opts.payments ?? PAYMENTS_OFF;
  const limiter = new RateLimiter({ ...DEFAULT_LIMITS, ...(opts.limits ?? {}) }, Date.now, db);
  const tooMany = (retry: number) =>
    new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "too many requests" } }), {
      status: 429,
      headers: { "content-type": "application/json; charset=utf-8", "retry-after": String(retry), "cache-control": "no-store" },
    });
  const ipSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
  // No SQL, response cloning, token lookups or client-keyed state on the flood path.
  // Log one correlation sample per minute, with the previous interval's suppressed count.
  let nextRateSample = 0;
  let suppressed = 0;
  const logDenied = (rid: string, ip: string, req: Request, path: string, status: number, code: string) => {
    try {
      let tokenId: string | null = null;
      const m = /^Bearer\s+(ism_[A-Za-z0-9_-]{20,})$/.exec(req.headers.get("authorization") ?? "");
      if (m) tokenId = (db.query("SELECT id FROM api_tokens WHERE token_hash = ?").get(hashToken(m[1]!)) as { id: string } | null)?.id ?? "unknown";
      db.query("INSERT INTO denied_attempts (at, request_id, ip_hash, method, path, status, code, token_id) VALUES (?,?,?,?,?,?,?,?)").run(
        nowIso(), rid, sha256Hex(ipSalt + ip).slice(0, 16), req.method, path.slice(0, 200), status, code, tokenId,
      );
    } catch (e) {
      console.error("[audit] could not record denied attempt", e);
    }
  };
  const fetch = async (req: Request, server?: { requestIP?: (r: Request) => { address: string } | null }): Promise<Response> => {
    const rid = newId("req");
    const clientIp = clientAddress(req, server, opts.trustProxy);
    const res = await inner(req, server);
    if (res.status === 429) {
      const now = Date.now();
      if (now >= nextRateSample) {
        nextRateSample = now + 60_000;
        console.warn("[audit] HTTP 429", { request_id: rid, previously_suppressed: suppressed });
        suppressed = 0;
      } else suppressed++;
    } else if (res.status === 401 || res.status === 403) {
      let code = String(res.status);
      try {
        code = ((await res.clone().json()) as any)?.error?.code ?? code;
      } catch {}
      logDenied(rid, clientIp, req, new URL(req.url).pathname, res.status, String(code).slice(0, 60));
    }
    try {
      res.headers.set("x-request-id", rid);
      const pathname = new URL(req.url).pathname;
      if (PEYHOST_CORS_PATH.test(pathname)) {
        const allowed = matchCorsOrigin(req.headers.get("origin"), opts.corsOrigins);
        if (allowed) {
          res.headers.set("access-control-allow-origin", allowed);
          res.headers.set("vary", "Origin");
        }
      }
    } catch {}
    return res;
  };
  return Object.assign(fetch, { close: () => limiter.close() });

  async function inner(req: Request, server?: { requestIP?: (r: Request) => { address: string } | null }): Promise<Response> {
    const url = new URL(req.url);
    const ip = clientAddress(req, server, opts.trustProxy);
    let retry = limiter.hit("global", ip);
    if (retry) return tooMany(retry);
    if (req.method === "OPTIONS" && PEYHOST_CORS_PATH.test(url.pathname)) {
      const allowed = matchCorsOrigin(req.headers.get("origin"), opts.corsOrigins);
      if (!allowed) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": allowed,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Content-Type, X-Order-Token",
          "access-control-max-age": "600",
          vary: "Origin",
        },
      });
    }
    try {
      if (req.method === "POST" && url.pathname === "/v1/webhooks/pey") {
        if ((retry = limiter.hit("webhook", ip))) return tooMany(retry);
        let raw: string;
        try {
          raw = await readBodyText(req, MAX_WEBHOOK_BODY_BYTES);
        } catch (e) {
          if (isBodyTooLarge(e)) return json(413, { error: "too large" });
          throw e;
        }
        const res = await handlePeyWebhook(db, pay, raw, req.headers);
        return json(res.status, res.body);
      }
      const linqHook = req.method === "POST" ? /^\/v1\/webhooks\/linq(?:\/([a-z]{3}_[0-9a-z]{26}))?$/.exec(url.pathname) : null;
      if (linqHook) {
        if ((retry = limiter.hit("webhook", ip))) return tooMany(retry);
        let raw: string;
        try {
          raw = await readBodyText(req, MAX_WEBHOOK_BODY_BYTES);
        } catch (e) {
          if (isBodyTooLarge(e)) return json(413, { error: "too large" });
          throw e;
        }
        const deps: LinqDeps | null = opts.linq ? { db, linq: opts.linq, pay, publicUrl: opts.publicUrl ?? null, limiter } : null;
        const res = await handleLinqWebhook(deps, linqHook[1] ?? null, raw, req.headers);
        // Contestar va por la cola de salida, fuera de la respuesta al webhook.
        if (deps && res.status === 200) void flushLinqOutbox(deps).catch(() => {});
        return json(res.status, res.body);
      }
      if (url.pathname === "/mcp") return await handleMcp(db, req, ip, limiter, opts, pay, tooMany, "market");
      if (url.pathname === "/mcp/commerce") return await handleMcp(db, req, ip, limiter, opts, pay, tooMany, "commerce");
      if (req.method === "GET" && url.pathname.startsWith("/media/")) {
        const pm = /^\/media\/(med_[0-9a-z]{26})\.(png|jpg|webp)$/.exec(url.pathname);
        // Clips share the med_ id namespace (sitegen/sanitize validators require it); the
        // extension decides which table serves the bytes. The parallel POST /v1/sites/:id/media/assist
        // route is untouched and never matches this GET block.
        const vm = /^\/media\/(med_[0-9a-z]{26})\.(mp4|webm)$/.exec(url.pathname);
        const range = req.headers.get("range");
        const res = pm ? serveSiteMedia(db, pm[1]!, pm[2]!, range) : vm ? serveProductVideo(db, vm[1]!, vm[2]!, range) : null;
        if (pm && res && !range) return photoResponse(req, res, url.searchParams.get("w"));
        return res ?? new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      if (req.method === "POST" && /^\/v1\/sites\/([a-z]{3}_[0-9a-z]{26})\/media$/.test(url.pathname)) {
        const m = /^\/v1\/sites\/([a-z]{3}_[0-9a-z]{26})\/media$/.exec(url.pathname)!;
        if ((retry = limiter.blocked("authFail", ip))) return tooMany(retry);
        let p: Principal;
        try {
          p = authenticate(db, req.headers.get("authorization"));
        } catch (e) {
          limiter.hit("authFail", ip);
          throw e;
        }
        if ((retry = limiter.hit("sensitive", p.userId))) return tooMany(retry);
        const contentType = req.headers.get("content-type") ?? "";
        const ct = contentType.toLowerCase();
        let bytes: Uint8Array;
        let filename = "foto.jpg";
        let declaredMime: string | undefined;
        let role: string | undefined;
        if (ct.includes("multipart/form-data")) {
          const multipartBody = await readBodyBytes(req, MAX_MEDIA_MULTIPART_BODY_BYTES);
          const form = await new Response(Buffer.from(multipartBody), { headers: { "content-type": contentType } }).formData();
          const f = form.get("file");
          if (!(f instanceof File)) throw invalid("multipart form must include a 'file' field");
          const rf = form.get("role");
          if (typeof rf === "string" && rf) role = rf;
          // Product clips: MP4/WebM only (magic-byte checked), own table, own 7 MB cap. Nothing leaves this server.
          if (role === "product_video") {
            if (f.size > MAX_VIDEO_BYTES) throw invalid("video exceeds 7 MB limit");
            const videoBytes = new Uint8Array(await f.arrayBuffer());
            if (videoBytes.byteLength > MAX_VIDEO_BYTES) throw invalid("video exceeds 7 MB limit");
            return json(201, uploadProductVideo(db, p, m[1]!, { bytes: videoBytes, filename: f.name || undefined, declaredMime: f.type || undefined }));
          }
          if (f.size > MAX_IMAGE_BYTES) throw invalid("image exceeds 5 MB limit");
          bytes = new Uint8Array(await f.arrayBuffer());
          filename = f.name || filename;
          declaredMime = f.type || undefined;
        } else {
          const raw = await readBodyText(req, MAX_REQUEST_BODY_BYTES);
          let parsed: Record<string, unknown>;
          try {
            parsed = asObject(JSON.parse(raw));
          } catch {
            throw invalid("body must be multipart/form-data or JSON with data_base64");
          }
          if (typeof parsed.data_base64 !== "string" || !parsed.data_base64) throw invalid("data_base64 is required");
          const b64 = parsed.data_base64.replace(/^data:[^;]+;base64,/, "");
          bytes = new Uint8Array(Buffer.from(b64, "base64"));
          if (typeof parsed.filename === "string" && parsed.filename) filename = parsed.filename;
          if (typeof parsed.mime === "string" && parsed.mime) declaredMime = parsed.mime;
          if (typeof parsed.role === "string" && parsed.role) role = parsed.role;
        }
        if (bytes.byteLength > MAX_IMAGE_BYTES) throw invalid("image exceeds 5 MB limit");
        if (isHeicUpload(bytes, declaredMime, filename)) {
          try {
            bytes = await convertHeicToJpeg(bytes);
            declaredMime = "image/jpeg";
            filename = filename.replace(/\.(heic|heif)$/i, ".jpg");
          } catch {
            throw invalid("No pudimos convertir esta foto HEIC/HEIF. Intenta con JPG, PNG o WebP.");
          }
        }
        return json(201, uploadSiteMedia(db, p, m[1]!, { bytes, filename, declaredMime, role }));
      }
      // CoDIA — POST /v1/sites/:id/media/assist: segmentación local del sujeto.
      // Contrato strict: Content-Type application/octet-stream y el RGB crudo del
      // canvas 320×320 (307200 bytes exactos, = CATALOG_PHOTO_INPUT_BYTES).
      // Mismo authenticate/límites por usuario que la subida de medios; la foto
      // no se guarda ni se loguea. Falla claras 400/413 antes de tocar el modelo.
      if (req.method === "POST" && /^\/v1\/sites\/([a-z]{3}_[0-9a-z]{26})\/media\/assist$/.test(url.pathname)) {
        const m = /^\/v1\/sites\/([a-z]{3}_[0-9a-z]{26})\/media\/assist$/.exec(url.pathname)!;
        if ((retry = limiter.blocked("authFail", ip))) return tooMany(retry);
        let p: Principal;
        try {
          p = authenticate(db, req.headers.get("authorization"));
        } catch (e) {
          limiter.hit("authFail", ip);
          throw e;
        }
        if ((retry = limiter.hit("sensitive", p.userId))) return tooMany(retry);
        const ct = (req.headers.get("content-type") ?? "").toLowerCase();
        if (!ct.startsWith("application/octet-stream")) {
          throw invalid("media/assist requiere Content-Type application/octet-stream con el RGB crudo del canvas 320×320 (307200 bytes exactos).");
        }
        const rgb = await readBodyBytes(req, 320 * 320 * 3);
        if (rgb.byteLength !== 320 * 320 * 3) {
          throw invalid(`media/assist espera exactamente ${320 * 320 * 3} bytes (RGB 320×320×3), recibidos ${rgb.byteLength}.`);
        }
        return json(200, await analyzeSiteMediaAssist(db, p, m[1]!, rgb));
      }
      const isGetOrHead = req.method === "GET" || req.method === "HEAD";
      const maybeHead = (resp: Response) => (req.method === "HEAD" ? new Response(null, { status: resp.status, headers: resp.headers }) : resp);
      if (req.method === "HEAD" && url.pathname === "/v1/health") {
        return new Response(null, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
      }
      if (isGetOrHead && url.pathname.startsWith("/s/")) {
        const m = /^\/s\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])(\/([A-Za-z0-9_/-]*\.?[a-z0-9]*))?$/.exec(url.pathname);
        if (m && m[2] === undefined) return new Response(null, { status: 301, headers: { location: `/s/${m[1]}/` } });
        const res = m && !(m[3] ?? "").includes("..") ? servePublicFile(db, m[1]!, m[3] ?? "") : null;
        if (res && /^(text\/|application\/javascript)/.test(res.headers.get("content-type") ?? "")) {
          return webResponse(req, new Uint8Array(await res.arrayBuffer()), new Headers(res.headers));
        }
        return maybeHead(res ?? new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }));
      }
      if (req.method === "GET" && url.pathname.startsWith("/preview/")) {
        const m = /^\/preview\/(ver_[0-9a-z]{26})\/(spv_[A-Za-z0-9_-]{32})\/([A-Za-z0-9_/-]*\.?[a-z0-9]*)$/.exec(url.pathname);
        const res = m && !m[3]!.includes("..") ? servePreviewFile(db, m[1]!, m[2]!, m[3]!) : null;
        return res ?? new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      if (isGetOrHead && url.pathname === "/editor_bridge_runtime.js") {
        return maybeHead(new Response(`(${installEditorBridge.toString()})(document.currentScript.dataset.editorNonce);`, { headers: { "content-type": "text/javascript; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-cache" } }));
      }
      if (isGetOrHead && opts.webDir && !url.pathname.startsWith("/v1/")) {
        const page = /^\/(studio|descubre|privacidad|facil)\/?$/.exec(url.pathname);
        const store = /^\/(tienda\/[a-z0-9-]{3,40}|pedido\/ord_[0-9a-z]{26})$/.test(url.pathname);
        const name = page ? page[1] + ".html" : store ? "tienda.html" : url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        // Only the web root and a single subdirectory (e.g. /voz/*.wav).
        const safe = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)?$/i.test(name) && !name.split("/").some(seg => seg === "." || seg === "..");
        if (safe) {
          const f = Bun.file(`${opts.webDir}/${name}`);
          if (await f.exists()) return staticFile(req, f, webCsp);
        }
      }
      for (const rt of routes) {
        if (rt.method !== req.method) continue;
        const m = rt.pattern.exec(url.pathname);
        if (!m) continue;
        if (rt.method === "POST" && url.pathname === "/v1/users") {
          if (!opts.devSignup) throw new MarketError(403, "SIGNUP_DISABLED", "self-service sign-up is disabled");
          if ((retry = limiter.hit("signup", ip))) return tooMany(retry);
        }
        const wantsAuth = rt.auth || req.headers.has("authorization");
        if (wantsAuth && (retry = limiter.blocked("authFail", ip))) return tooMany(retry);
        let cached: Principal | null = null;
        const principal = () => {
          if (cached) return cached;
          try {
            return (cached = authenticate(db, req.headers.get("authorization")));
          } catch (e) {
            limiter.hit("authFail", ip);
            throw e;
          }
        };
        if (rt.auth) principal();
        if (req.method === "POST" && (SENSITIVE.test(url.pathname) || url.pathname === "/v1/codia/connect" || url.pathname === "/v1/codia/local/pair") && (retry = limiter.hit("sensitive", principal().userId))) return tooMany(retry);
        if (req.method === "POST" && SHOP.test(url.pathname) && (retry = limiter.hit("shop", ip))) return tooMany(retry);
        let body: Record<string, unknown> = {};
        if (req.method === "POST") {
          const text = await readBodyText(req, MAX_JSON_BODY_BYTES);
          try {
            body = asObject(text ? JSON.parse(text) : {});
          } catch (e) {
            throw e instanceof MarketError ? e : invalid("body is not valid JSON");
          }
        }
        const ctx = { db, pay, opts, req, url, ip, params: m.slice(1), body, principal };

        const key = req.headers.get("idempotency-key");
        if (rt.idempotent && key) return await idempotent(db, principal(), key, `${req.method} ${url.pathname}`, body, () => rt.handler(ctx));
        const out = await rt.handler(ctx);
        if (out instanceof Response) return out;
        return json(req.method === "POST" ? 201 : 200, out);
      }
      return json(404, { error: { code: "NOT_FOUND", message: "no such route" } });
    } catch (e) {
      if (e instanceof MarketError) return json(e.status, { error: { code: e.code, message: e.message } });
      console.error(e);
      return json(500, { error: { code: "INTERNAL", message: "internal error" } });
    }
  }
}

async function idempotent(db: DB, p: Principal, key: string, route: string, body: unknown, run: () => unknown): Promise<Response> {
  const r = await withIdempotency(db, p, key, route, body, run);
  return new Response(JSON.stringify(r.result), {
    status: 201,
    headers: { "content-type": "application/json; charset=utf-8", ...(r.replayed ? { "idempotent-replayed": "true" } : {}) },
  });
}

/**
 * MCP Streamable HTTP, stateless: one server+transport per request, JSON responses. The Bearer token
 * is authenticated here AND again inside every tool call, so revocation applies mid-session.
 */
async function handleMcp(
  db: DB,
  req: Request,
  ip: string,
  limiter: RateLimiter,
  opts: AppOptions,
  pay: PaymentsConfig,
  tooMany: (s: number) => Response,
  mode: "market" | "commerce" = "market",
): Promise<Response> {
  const err = (status: number, code: string, message: string, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: `${code}: ${message}` }, id: null }), {
      status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
    });
  const origin = req.headers.get("origin");
  if (origin && !(opts.mcpAllowedOrigins ?? []).includes(origin)) return err(403, "ORIGIN_REFUSED", "this Origin may not call /mcp");
  const host = req.headers.get("host") ?? "";
  if (opts.mcpAllowedHosts && !opts.mcpAllowedHosts.includes(host)) return err(403, "HOST_REFUSED", "unexpected Host header");
  let retry = limiter.blocked("authFail", ip);
  if (retry) return tooMany(retry);
  const authz = req.headers.get("authorization");
  let p: Principal;
  try {
    p = authenticate(db, authz);
  } catch {
    limiter.hit("authFail", ip);
    return err(401, "UNAUTHENTICATED", "Bearer token required", { "www-authenticate": 'Bearer realm="isymarket"' });
  }
  if ((retry = limiter.hit("mcp", p.userId))) return tooMany(retry);
  if (req.method === "GET" || req.method === "DELETE") return err(405, "METHOD_NOT_ALLOWED", "stateless server: POST only", { allow: "POST" });
  if (req.method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only", { allow: "POST" });
  let text: string;
  try {
    text = await readBodyText(req, MAX_JSON_BODY_BYTES);
  } catch (e) {
    if (isBodyTooLarge(e)) return err(413, "TOO_LARGE", "body too large");
    throw e;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }), { status: 400, headers: { "content-type": "application/json" } });
  }
  const server =
    mode === "commerce"
      ? buildCommerceMcpServer(
          db,
          authz!,
          () => authenticate(db, authz),
          buildDeploymentCapabilities({ payments: pay, hosting: opts.hosting ?? LOCAL_HOSTING, publicUrl: opts.publicUrl }),
        )
      : buildMcpServer(db, () => authenticate(db, authz));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const fwd = new Request(req.url, { method: "POST", headers: req.headers, body: text });
    return await transport.handleRequest(fwd, { parsedBody: parsed });
  } finally {
    void server.close();
  }
}
