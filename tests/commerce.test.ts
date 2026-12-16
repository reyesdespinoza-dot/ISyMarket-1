import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { verifyChain } from "../src/core/audit";
import { canonical, sha256Hex } from "../src/core/util";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import type { PaymentsConfig } from "../src/payments/payments";
import { sandboxAvailable } from "../src/worker/sandbox";
import { harness, type Client } from "./helpers";

const SECRET = "whsec_" + Buffer.from("isymarket-test-secret-0123456789").toString("base64");
const HAS_SANDBOX = await sandboxAvailable();

function setup(opts: Partial<PaymentsConfig> = {}, publicUrl: string | null = "https://market.example") {
  const pey = new FixturePeyClient();
  const cfg: PaymentsConfig = { mode: "fixture", client: pey, webhookSecret: SECRET, accountOwnerHandle: null, platformAuthorized: false, qrExpirationS: 900, ...opts };
  const h = harness(cfg, { publicUrl });
  return { h, pey, cfg };
}

const SPEC = {
  name: "Tacos Doña Lupe <script>alert(1)</script>",
  tagline: "Pastor, suadero y campechanos",
  about: "Desde 1990 en la colonia.",
  theme: "clean-commerce",
  accent: "#e85d04",
  contact: { whatsapp: "5512345678", email: "lupe@example.mx", address: "Calle 5 #12" },
  faq: [{ q: "¿Hacen envíos?", a: "Sí, en la colonia." }],
};
const PRODUCTS = [
  { sku: "PASTOR", name: "Taco al pastor", price_cents: 2500, category: "Tacos", description: "Con piña" },
  { sku: "SUADERO", name: "Taco de suadero", price_cents: 2800, category: "Tacos" },
  { sku: "AGUA", name: "Agua de horchata", price_cents: 3500, category: "Bebidas" },
];

/** Merchant (who is made the pey account owner unless told otherwise) with a store. */
async function store(env: ReturnType<typeof setup>, opts: { owner?: boolean; publish?: boolean; slug?: string } = {}) {
  const merchant = await env.h.user("lupe" + Math.random().toString(36).slice(2, 8));
  const prov = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Doña Lupe", capabilities: ["tacos"] });
  const slug = opts.slug ?? "tacos-" + Math.random().toString(36).slice(2, 8);
  const site = await merchant.call("POST", "/v1/sites", { provider_id: prov.json.id, slug, ...SPEC });
  expect(site.status).toBe(201);
  const pr = await merchant.call("POST", `/v1/sites/${site.json.id}/products`, { products: PRODUCTS });
  expect(pr.status).toBe(201);
  if (opts.owner !== false) env.cfg.accountOwnerHandle = (env.h.db.query("SELECT handle FROM users WHERE id = ?").get(merchant.id) as { handle: string }).handle;
  if (opts.publish !== false) {
    expect((await merchant.call("POST", `/v1/sites/${site.json.id}/publish`)).status).toBe(201);
  }
  return { merchant, providerId: prov.json.id as string, siteId: site.json.id as string, slug };
}

const buyerCall = (env: ReturnType<typeof setup>, method: string, path: string, token?: string, body?: unknown) =>
  env.h.anon.call(method, path, body, token ? { "x-order-token": token } : {});

async function order(env: ReturnType<typeof setup>, slug: string, items: unknown = [{ sku: "PASTOR", qty: 3 }, { sku: "AGUA", qty: 1 }]) {
  const o = await env.h.anon.call("POST", `/v1/public/stores/${slug}/orders`, { items });
  expect(o.status).toBe(201);
  return { id: o.json.order.id as string, token: o.json.order_token as string, json: o.json };
}

test.skipIf(!HAS_SANDBOX)("publish materializes the site with the vendored webbench, in the sandbox; served with an opaque-origin CSP", async () => {
  const env = setup();
  const s = await store(env);
  const site = await s.merchant.call("GET", `/v1/sites/${s.siteId}`);
  expect(site.json.status).toBe("PUBLISHED");
  expect(site.json.build_sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(site.json.files.map((f: any) => f.path)).toContain("index.html");
  const res = await env.h.app(new Request(`http://t/s/${s.slug}/`));
  expect(res.status).toBe(200);
  const csp = res.headers.get("content-security-policy")!;
  expect(csp.startsWith("sandbox ")).toBe(true);
  expect(csp).not.toContain("allow-same-origin");
  expect(csp).toContain("connect-src 'none'");
  const html = await res.text();
  expect(html).not.toContain("<script>alert(1)</script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("{{");
  expect(html).toContain(`/tienda/${s.slug}`);
  expect(html).toContain("Taco al pastor");
  // no trailing slash -> redirect; traversal and unknown files -> 404; drafts are not served
  expect((await env.h.app(new Request(`http://t/s/${s.slug}`))).status).toBe(301);
  expect((await env.h.app(new Request(`http://t/s/${s.slug}/../../etc/passwd`))).status).toBe(404);
  expect((await env.h.app(new Request(`http://t/s/${s.slug}/netlify.toml`))).status).toBe(404);
  const draft = await store(env, { publish: false });
  expect((await env.h.app(new Request(`http://t/s/${draft.slug}/`))).status).toBe(404);
});

test("site spec: javascript: images, CSS in the accent, reserved slugs and duplicate slugs are refused", async () => {
  const env = setup();
  const s = await store(env, { publish: false });
  const bad = async (body: Record<string, unknown>) => (await s.merchant.call("POST", "/v1/sites", { provider_id: s.providerId, slug: "x" + Math.random().toString(36).slice(2, 8), ...SPEC, ...body })).status;
  expect(await bad({ accent: "red;} body{display:none" })).toBe(400);
  expect(await bad({ theme: "../../etc" })).toBe(400);
  expect(await bad({ slug: "tienda" })).toBe(400);
  expect(await bad({ slug: s.slug })).toBe(409);
  expect(await bad({ contact: { email: "x<script>@a.b" } })).toBe(400);
  // "<!--<script>" inside inlined JSON would swallow the page's real </script>: refused everywhere
  expect(await bad({ name: "Tacos <!--<script>" })).toBe(400);
  expect(await bad({ faq: [{ q: "x", a: "<!-- y" }] })).toBe(400);
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/products`, { products: [{ sku: "A", name: "a<!--<script>", price_cents: 1000 }] })).status).toBe(400);
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/products`, { products: [{ sku: "A", name: "a", description: "<!--", price_cents: 1000 }] })).status).toBe(400);
  const p = await s.merchant.call("POST", `/v1/sites/${s.siteId}/products`, { products: [{ sku: "A", name: "a", price_cents: 1000, image_url: "javascript:alert(1)" }] });
  expect(p.status).toBe(400);
  const p2 = await s.merchant.call("POST", `/v1/sites/${s.siteId}/products`, { products: [{ sku: "A", name: "a", price_cents: 1000, image_url: "data:image/svg+xml,<svg onload=alert(1)>" }] });
  expect(p2.status).toBe(400);
  // another user cannot see or edit the site
  const other = await env.h.user("intruso" + Math.random().toString(36).slice(2, 6));
  expect((await other.call("GET", `/v1/sites/${s.siteId}`)).status).toBe(404);
  expect((await other.call("POST", `/v1/sites/${s.siteId}/products`, { products: PRODUCTS })).status).toBe(404);
});

test("an agent bound to the store may edit products but can never hold site:publish or payment:write", async () => {
  const env = setup();
  const s = await store(env, { publish: false });
  const bad = await s.merchant.call("POST", "/v1/tokens/agent", { provider_id: s.providerId, scopes: ["site:write", "site:publish"] });
  expect(bad.status).toBe(403);
  const ok = await s.merchant.call("POST", "/v1/tokens/agent", { provider_id: s.providerId, scopes: ["site:write"] });
  expect(ok.status).toBe(201);
  const agent = env.h.client(ok.json.token);
  expect((await agent.call("POST", `/v1/sites/${s.siteId}/products`, { products: PRODUCTS.slice(0, 1) })).status).toBe(201);
  expect((await agent.call("POST", `/v1/sites/${s.siteId}/publish`)).status).toBe(403);
  expect((await agent.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 5000 })).status).toBe(403);
  const order = await s.merchant.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 5000 });
  expect((await agent.call("POST", `/v1/orders/${order.json.order.id}/cancel`)).status).toBe(403);
  expect((await s.merchant.call("GET", `/v1/orders/${order.json.order.id}`)).json.status).toBe("OPEN");
});

test("product updates preserve omitted editor metadata and respect an explicitly cleared stock", async () => {
  const s = await store(setup(), { publish: false });
  const path = `/v1/sites/${s.siteId}/products`;
  const base = PRODUCTS[0]!;
  const service = PRODUCTS[1]!;
  const update = (products: Array<Record<string, unknown>>) => s.merchant.call("POST", path, { products });
  const saved = async () => (await s.merchant.call("GET", `/v1/sites/${s.siteId}`)).json.products;

  expect((await update([{ ...base, kind: "PRODUCT", stock_qty: 4, condition: "USED" }, { ...service, kind: "SERVICE" }])).status).toBe(201);
  expect((await update([{ ...base, price_cents: 2600 }, service])).status).toBe(201);
  const [product, savedService] = await saved();
  expect(product).toMatchObject({ price_cents: 2600, stock_qty: 4, condition: "USED" });
  expect(savedService).toMatchObject({ kind: "SERVICE" });
  expect(savedService).not.toHaveProperty("stock_qty");
  expect(savedService).not.toHaveProperty("condition");

  expect((await update([{ ...base, stock_qty: null, condition: "NEW" }, service])).status).toBe(201);
  const [cleared] = await saved();
  expect(cleared).not.toHaveProperty("stock_qty");
  expect(cleared).not.toHaveProperty("condition");
});

test("public store directory lists the published names and skips drafts", async () => {
  const env = setup();
  const live = await store(env, { slug: "directorio-tacos" });
  const draft = await store(env, { slug: "directorio-borrador", publish: false });
  await live.merchant.call("POST", `/v1/sites/${live.siteId}/spec`, { ...SPEC, name: "Nombre todavía en borrador" });

  const response = await env.h.anon.call("GET", "/v1/public/stores");
  expect(response.status).toBe(200);
  // El directorio publica nombre/eslogan/urls de la versión en línea; logo_url y
  // cover_url viajan ya (nulos sin fotos). Otras facetas (categories, types) son
  // trabajo en curso ajeno: no se congelan aquí, sólo se garantiza este contrato.
  const listing = response.json.find((x: any) => x.slug === live.slug);
  expect(response.json.length).toBe(1);
  expect(listing).toMatchObject({
    name: SPEC.name, tagline: SPEC.tagline,
    logo_url: null, cover_url: null, order_url: `/tienda/${live.slug}`,
  });
  expect(response.json.some((site: { slug: string }) => site.slug === draft.slug)).toBe(false);
});

test("public store directory: the browse facets (kind and categories) come from the live snapshot and never from drafts", async () => {
  const env = setup();
  const tacos = await store(env, { slug: "directorio-facetos" });

  // Solo servicios: otra tienda publica dos servicios en categorías distintas.
  const oficios = await env.h.user("oficios" + Math.random().toString(36).slice(2, 8));
  const prov = await oficios.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Cuidados Luz María", capabilities: ["cuidado"] });
  const site = await oficios.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: "directorio-oficios", ...SPEC, name: "Cuidados Luz María" });
  expect(site.status).toBe(201);
  expect((await oficios.call("POST", `/v1/sites/${site.json.id}/products`, { products: [
    { sku: "MASAJE", name: "Masaje relajante 60 min", price_cents: 45000, category: "Masaje", kind: "SERVICE" },
    { sku: "ACOMPANIA", name: "Acompañamiento de personas adultas", price_cents: 30000, category: "Cuidado personal", kind: "SERVICE" },
  ] })).status).toBe(201);
  expect((await oficios.call("POST", `/v1/sites/${site.json.id}/publish`)).status).toBe(201);

  const dir = async () => (await env.h.anon.call("GET", "/v1/public/stores")).json;
  // Productos: PRODUCT con las categorías publicadas (en el orden del snapshot).
  expect((await dir()).find((s: any) => s.slug === tacos.slug)).toMatchObject({
    types: ["PRODUCT"], categories: { PRODUCT: ["Tacos", "Bebidas"], SERVICE: [] },
  });
  // Servicios: SERVICE, sin facetas de producto.
  expect((await dir()).find((s: any) => s.slug === "directorio-oficios")).toMatchObject({
    types: ["SERVICE"], categories: { PRODUCT: [], SERVICE: ["Masaje", "Cuidado personal"] },
  });

  // Mixta: publicar también un servicio hace a la tienda visible en ambos tipos.
  expect((await tacos.merchant.call("POST", `/v1/sites/${tacos.siteId}/products`, { products: [...PRODUCTS, { sku: "CATERING", name: "Catering para evento", price_cents: 900000, category: "Catering", kind: "SERVICE" }] })).status).toBe(201);
  expect((await tacos.merchant.call("POST", `/v1/sites/${tacos.siteId}/publish`)).status).toBe(201);
  expect((await dir()).find((s: any) => s.slug === tacos.slug)).toMatchObject({
    types: ["PRODUCT", "SERVICE"], categories: { PRODUCT: ["Tacos", "Bebidas"], SERVICE: ["Catering"] },
  });

  // El borrador nunca fila: quitar el servicio SIN publicar deja las facetas públicas
  // intactas; al republicar sin él, SERVICE desaparece del directorio.
  expect((await tacos.merchant.call("POST", `/v1/sites/${tacos.siteId}/products`, { products: PRODUCTS })).status).toBe(201);
  expect((await dir()).find((s: any) => s.slug === tacos.slug).types).toEqual(["PRODUCT", "SERVICE"]);
  expect((await tacos.merchant.call("POST", `/v1/sites/${tacos.siteId}/publish`)).status).toBe(201);
  expect((await dir()).find((s: any) => s.slug === tacos.slug).types).toEqual(["PRODUCT"]);

  // Tienda VACÍA: publicada sin catálogo -> sigue siendo una tienda real del
  // directorio, pero sus facetas son [] y [] (ningún tipo, ninguna categoría):
  // Comprar no la ofrece ni como productos ni como servicios.
  const vaciaUser = await env.h.user("vacia" + Math.random().toString(36).slice(2, 8));
  const vprov = await vaciaUser.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Tienda Sin Catalogo", capabilities: ["demo"] });
  const vsite = await vaciaUser.call("POST", "/v1/sites", { provider_id: vprov.json.id, slug: "directorio-vacia", ...SPEC, name: "Tienda Sin Catalogo" });
  expect(vsite.status).toBe(201);
  expect((await vaciaUser.call("POST", `/v1/sites/${vsite.json.id}/publish`)).status).toBe(201);
  expect((await dir()).find((s: any) => s.slug === "directorio-vacia"))
    .toMatchObject({ types: [], categories: { PRODUCT: [], SERVICE: [] } });
});

test("published avatar and cover reach Comprar only in their safe public forms", async () => {
  const env = setup();
  const s = await store(env, { slug: "directorio-media" });
  // Un logo https público viaja al directorio y al catálogo de la ficha.
  const upd = await s.merchant.call("POST", `/v1/sites/${s.siteId}/spec`, { ...SPEC, logo_url: "https://cdn.example.mx/logo.png" });
  expect(upd.status).toBeLessThan(300);
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/publish`)).status).toBe(201);
  const dir = await env.h.anon.call("GET", "/v1/public/stores");
  const listing = dir.json.find((x: any) => x.slug === s.slug);
  expect(listing.logo_url).toBe("https://cdn.example.mx/logo.png");
  // La portada del documento compilado (cover_url) existe como campo; sin hero en el
  // fixture llega null y nunca inventa una imagen.
  expect(listing.cover_url).toBe(null);
  const cat = await env.h.anon.call("GET", `/v1/public/stores/${s.slug}`);
  expect(cat.json.logo_url).toBe("https://cdn.example.mx/logo.png");
  expect(cat.json.cover_url).toBe(null);
  // Valores inseguros no se aceptan al escribir y jamás llegan al comprador.
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/spec`, { ...SPEC, logo_url: "javascript:alert(1)" })).status).toBe(400);
  const after = await env.h.anon.call("GET", "/v1/public/stores");
  expect(JSON.stringify(after.json)).not.toContain("javascript:");
});

test("online order: anonymous, prices from the server, token required to see it", async () => {
  const env = setup();
  const s = await store(env);
  const o = await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "PASTOR", qty: 2, price_cents: 1, unit_cents: 1 }, { sku: "PASTOR", qty: 1 }], total_cents: 1 });
  expect(o.status).toBe(201);
  expect(o.json.order.total_cents).toBe(7500); // 3 x 2500, the client's 1 centavo is never read
  expect(o.json.order_token).toMatch(/^ord_tok_/);
  expect(JSON.stringify(env.h.db.query("SELECT * FROM orders").all())).not.toContain(o.json.order_token);
  const id = o.json.order.id;
  expect((await env.h.anon.call("GET", `/v1/orders/${id}`)).status).toBe(404);
  expect((await buyerCall(env, "GET", `/v1/orders/${id}`, "ord_tok_" + "A".repeat(32))).status).toBe(404);
  expect((await buyerCall(env, "GET", `/v1/orders/${id}`, o.json.order_token)).status).toBe(200);
  expect((await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "NOPE", qty: 1 }] })).status).toBe(400);
  expect((await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "PASTOR", qty: 0 }] })).status).toBe(400);
  expect((await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "PASTOR", qty: 100 }] })).status).toBe(400);
  const draft = await store(env, { publish: false });
  expect((await env.h.anon.call("POST", `/v1/public/stores/${draft.slug}/orders`, { items: [{ sku: "PASTOR", qty: 1 }] })).status).toBe(404);
  // deactivated products in the draft stay live until published; once published they cannot be ordered
  await s.merchant.call("POST", `/v1/sites/${s.siteId}/products`, { products: PRODUCTS.slice(1) });
  expect((await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "PASTOR", qty: 1 }] })).status).toBe(201);
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/publish`)).status).toBe(201);
  expect((await env.h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "PASTOR", qty: 1 }] })).status).toBe(400);
  const cat = await env.h.anon.call("GET", `/v1/public/stores/${s.slug}`);
  expect(cat.json.products.map((p: any) => p.sku)).toEqual(["SUADERO", "AGUA"]);
});

test("CoDi QR: order -> QR to the merchant's own account -> signed webhook -> pey PAID -> order PAID, receipt", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const p = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(p.status).toBe(201);
  expect(p.json.payment.status).toBe("REQUESTED");
  expect(p.json.payment.payout_route).toBe("OWN_ACCOUNT");
  expect(p.json.payment.amount_cents).toBe(11000);
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM events WHERE type = 'order.payment_ready' AND entity_id = ?").get(o.id)).toEqual({ n: 1 });
  // a second request returns the same charge, never a second QR
  const again = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(again.json.payment.id).toBe(p.json.payment.id);
  expect(env.pey.qrs.size).toBe(1);
  const row = env.h.db.query("SELECT pey_qr_id FROM order_payments WHERE id = ?").get(p.json.payment.id) as { pey_qr_id: string };
  const hook = env.pey.payQr(row.pey_qr_id, SECRET);
  const wh = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: hook.headers, body: hook.body }));
  expect(wh.status).toBe(200);
  expect(((await wh.json()) as any).outcome).toBe("CONFIRMED");
  expect(env.h.db.query("SELECT status FROM webhook_receipts WHERE webhook_id = ?").get(hook.headers.get("webhook-id"))).toEqual({ status: "PROCESSED" });
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM events WHERE type = 'webhook.processed' AND entity_id = ?").get(hook.headers.get("webhook-id"))).toEqual({ n: 1 });
  const after = await buyerCall(env, "GET", `/v1/orders/${o.id}`, o.token);
  expect(after.json.status).toBe("PAID");
  expect(after.json.payment.settlement.transaction_id).toBe(hook.transactionId);
  // replaying the same webhook changes nothing
  const replay = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: hook.headers, body: hook.body }));
  expect(((await replay.json()) as any).duplicate).toBe(true);
  const rc = await buyerCall(env, "GET", `/v1/orders/${o.id}/receipt`, o.token);
  expect(rc.json.receipt_sha256).toBe(sha256Hex(canonical(rc.json.receipt)));
  expect(rc.json.receipt.total_cents).toBe(11000);
  expect((await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" })).status).toBe(409);
  // the merchant sees it in the store's order list
  const list = await s.merchant.call("GET", `/v1/sites/${s.siteId}/orders`);
  expect(list.json[0].status).toBe("PAID");
  expect(verifyChain(env.h.db).ok).toBe(true);
});

test("online order tokens cannot send CoDi pushes, while QR checkout remains available", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);

  const denied = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "PN", phone_number: "5598765432" });
  expect(denied.status).toBe(403);
  expect(denied.json.error.code).toBe("FORBIDDEN");
  expect(env.pey.pns.size).toBe(0);
  expect((env.h.db.query("SELECT COUNT(*) AS n FROM order_payments WHERE order_id = ?").get(o.id) as { n: number }).n).toBe(0);

  const qr = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(qr.status).toBe(201);
  expect(qr.json.payment.method).toBe("QR");
  expect(env.pey.qrs.size).toBe(1);
});

test("order payment recovery requires the complete server metadata binding", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  env.pey.failNext = "UNKNOWN_OUTCOME";
  const pending = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(pending.json.payment.status).toBe("UNKNOWN");

  const bad = await env.pey.createQr({ amountCents: 11000, concept: "Pedido", expirationS: 900, numRef: "5000001", metadata: { order_payment_id: pending.json.payment.id } });
  const badHook = env.pey.payQr(bad.id, SECRET);
  const rejected = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: badHook.headers, body: badHook.body }));
  expect(((await rejected.json()) as any).matched).toBe(false);
  expect((await buyerCall(env, "GET", `/v1/orders/${o.id}`, o.token)).json.payment.status).toBe("UNKNOWN");

  const good = await env.pey.createQr({ amountCents: 11000, concept: "Pedido", expirationS: 900, numRef: "5000001", metadata: { order_payment_id: pending.json.payment.id, order_id: o.id } });
  const goodHook = env.pey.payQr(good.id, SECRET);
  const recovered = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: goodHook.headers, body: goodHook.body }));
  expect(((await recovered.json()) as any).outcome).toBe("CONFIRMED");
  expect((await buyerCall(env, "GET", `/v1/orders/${o.id}`, o.token)).json.status).toBe("PAID");
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM events WHERE type = 'order.payment_recovered' AND entity_id = ?").get(o.id)).toEqual({ n: 1 });
});

test("forged webhook, wrong amount and a second payment never mark an order paid", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const p = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  const qr = (env.h.db.query("SELECT pey_qr_id FROM order_payments WHERE id = ?").get(p.json.payment.id) as { pey_qr_id: string }).pey_qr_id;
  // a made-up "payment received" with the wrong secret: refused at the signature
  const fake = { type: "codi.qr.payment_received", amount: 110, codiQrId: qr, transactionId: "FAKE_TX_1", metadata: {} };
  const forged = env.pey.webhook(fake, "whsec_" + Buffer.from("not-the-secret-not-the-secret!!").toString("base64"));
  const f = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: forged.headers, body: forged.body }));
  expect(f.status).toBe(401);
  // even correctly signed, a transaction pey does not know is rejected
  const unknown = env.pey.webhook(fake, SECRET);
  const u = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: unknown.headers, body: unknown.body }));
  expect(((await u.json()) as any).outcome).toBe("REJECTED");
  const wrong = env.pey.payQr(qr, SECRET, { amountCents: 100 });
  const w = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: wrong.headers, body: wrong.body }));
  expect(((await w.json()) as any).outcome).toBe("EXTRA");
  expect((await buyerCall(env, "GET", `/v1/orders/${o.id}`, o.token)).json.status).toBe("OPEN");
  const anomalies = env.h.db.query("SELECT kind FROM order_anomalies").all() as Array<{ kind: string }>;
  expect(anomalies.map((a) => a.kind)).toContain("AMOUNT_MISMATCH");
  expect(anomalies.map((a) => a.kind)).toContain("TRANSACTION_NOT_FOUND");
  // refresh (a lost webhook) asks pey and finds no correct payment either
  const r = await buyerCall(env, "POST", `/v1/orders/${o.id}/refresh`, o.token);
  expect(r.json.status).toBe("OPEN");
});

test("card via pey payment link: only on the merchant's own account; webhook + GET link + GET transaction", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const p = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "LINK" });
  expect(p.status).toBe(201);
  expect(p.json.payment.method).toBe("LINK");
  expect(p.json.payment.link_url).toMatch(/^fixture:\/\/pey\/payment-link\//);
  const link = [...env.pey.links.values()][0]!;
  expect(link.successUrl).toBe(`https://market.example/pedido/${o.id}?pagado=1`);
  expect(link.amountCents).toBe(11000);
  const paid = await buyerCall(env, "POST", `/v1/dev/fixture/orders/${o.id}/pay`, o.token, {});
  expect(paid.json.webhook.outcome).toBe("CONFIRMED");
  expect(paid.json.order.status).toBe("PAID");
  expect(paid.json.order.payment.settlement.payment_method).toBe("CARD");

  // a transaction that pey lists under SOME OTHER link is rejected for ours
  const o2 = await order(env, s.slug);
  await buyerCall(env, "POST", `/v1/orders/${o2.id}/pay`, o2.token, { method: "LINK" });
  const ours = (env.h.db.query("SELECT pey_link_id FROM order_payments WHERE order_id = ?").get(o2.id) as { pey_link_id: string }).pey_link_id;
  const stranger = await env.pey.createPaymentLink({ amountCents: 11000, successUrl: "https://x/s", backUrl: "https://x/b", clientReferenceId: "other", metadata: {} });
  const foreign = env.pey.payLink(stranger.id, SECRET);
  const ev = JSON.parse(foreign.body);
  ev.paymentLinkId = ours; // claims to be ours
  const forged = env.pey.webhook(ev, SECRET);
  const fw = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: forged.headers, body: forged.body }));
  expect(((await fw.json()) as any).outcome).toBe("REJECTED");
  expect((await buyerCall(env, "GET", `/v1/orders/${o2.id}`, o2.token)).json.status).toBe("OPEN");
});

test("card link is refused on the platform (5.4) route and without a public https URL", async () => {
  const env = setup({ platformAuthorized: true });
  const s = await store(env, { owner: false });
  env.h.db.query("INSERT INTO payout_accounts (provider_id, pey_bank_account_id, holder_name, clabe_last4, codi_status, owner_verified, updated_at) VALUES (?,?,?,?,?,1,?)").run(s.providerId, "BA_LUPE", "Lupe", "1234", "ACTIVE", new Date().toISOString());
  const o = await order(env, s.slug);
  const l = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "LINK" });
  expect(l.status).toBe(409);
  expect(l.json.error.code).toBe("LINK_NOT_ELIGIBLE");
  const q = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(q.json.payment.payout_route).toBe("PLATFORM_5_4");
  expect([...env.pey.qrs.values()][0]!.bankAccountId).toBe("BA_LUPE");

  const env2 = setup({}, null);
  const s2 = await store(env2);
  const o2 = await order(env2, s2.slug);
  expect((await buyerCall(env2, "POST", `/v1/orders/${o2.id}/pay`, o2.token, { method: "LINK" })).json.error.code).toBe("LINK_NOT_CONFIGURED");
});

test("a store whose owner is not the pey account holder cannot charge (terms §3.3)", async () => {
  const env = setup();
  const s = await store(env, { owner: false });
  const o = await order(env, s.slug);
  const p = await buyerCall(env, "POST", `/v1/orders/${o.id}/pay`, o.token, { method: "QR" });
  expect(p.status).toBe(409);
  expect(p.json.error.code).toBe("PAYOUT_NOT_ELIGIBLE");
  expect(env.pey.qrs.size).toBe(0);
});

test("counter (caja): cashier types an amount, sends a CoDi push to the customer's phone; paid only after pey confirms", async () => {
  const env = setup();
  const s = await store(env);
  const pos = await s.merchant.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 18950, concept: "Comida mesa 4" });
  expect(pos.status).toBe(201);
  expect(pos.json.order.channel).toBe("POS");
  const id = pos.json.order.id;
  const pn = await s.merchant.call("POST", `/v1/orders/${id}/pay`, { method: "PN", phone_number: "5598765432" });
  expect(pn.status).toBe(201);
  expect(pn.json.payment.method).toBe("PN");
  expect([...env.pey.pns.values()][0]!.phoneNumber).toBe("5598765432");
  expect((await s.merchant.call("GET", `/v1/orders/${id}`)).json.status).toBe("OPEN");
  const paid = await s.merchant.call("POST", `/v1/dev/fixture/orders/${id}/pay`, {});
  expect(paid.json.order.status).toBe("PAID");
  // other users cannot ring up sales on this store; bad amounts are refused
  const other = await env.h.user("otro" + Math.random().toString(36).slice(2, 6));
  expect((await other.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 1000 })).status).toBe(404);
  expect((await s.merchant.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 50 })).status).toBe(400);
  // cancel: only OPEN orders without a payment in flight
  const c = await s.merchant.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 1000 });
  expect((await s.merchant.call("POST", `/v1/orders/${c.json.order.id}/cancel`)).json.status).toBe("CANCELLED");
  expect((await s.merchant.call("POST", `/v1/orders/${id}/cancel`)).status).toBe(409);
});

test("anonymous store actions are rate limited per IP", async () => {
  const pey = new FixturePeyClient();
  const cfg: PaymentsConfig = { mode: "fixture", client: pey, webhookSecret: SECRET, accountOwnerHandle: null, platformAuthorized: false, qrExpirationS: 900 };
  const h = harness(cfg, { limits: { shop: { max: 3, windowS: 60 } } });
  const env = { h, pey, cfg };
  const s = await store(env, { publish: true });
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await h.anon.call("POST", `/v1/public/stores/${s.slug}/orders`, { items: [{ sku: "AGUA", qty: 1 }] })).status);
  expect(codes).toEqual([201, 201, 201, 429, 429]);
});

test("store page routes serve the market's own page with the strict CSP", async () => {
  const env = setup();
  const { createApp } = await import("../src/api/server");
  const app = createApp(env.h.db, { devSignup: false, webDir: fileURLToPath(new URL("../src/web", import.meta.url)) });
  const r = await app(new Request("http://t/tienda/tacos-lupe"));
  expect(r.status).toBe(200);
  expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
  expect(await r.text()).toContain("tienda.js");
  expect((await app(new Request("http://t/pedido/ord_" + "0".repeat(26)))).status).toBe(200);
});

export type { Client };

test("LINK rejects card fields without echo, accepts only the outstanding balance from a buyer and preserves merchant abonos", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const path = `/v1/orders/${o.id}/pay`;
  for (const extra of [{ cvv: "private_marker" }, { card: { number: "private_marker" } }, { amount_cents: 100 }]) {
    const r = await buyerCall(env, "POST", path, o.token, { method: "LINK", ...extra });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).not.toContain("private_marker");
  }
  expect(env.pey.links.size).toBe(0);
  expect(env.h.db.query("SELECT 1 FROM events WHERE data LIKE '%private_marker%'").get()).toBeNull();
  const abono = await s.merchant.call("POST", path, { method: "LINK", amount_cents: 2500 });
  expect(abono.json.payment.amount_cents).toBe(2500);
  expect(env.pey.links.size).toBe(1);
});

test("LINK rejection retries are bounded, audited once and never disable QR", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const path = `/v1/orders/${o.id}/pay`;
  const charge = (method: string) => buyerCall(env, "POST", path, o.token, { method });
  for (let i = 0; i < 3; i++) {
    env.pey.failNext = "REJECTED";
    expect((await charge("LINK")).status).toBe(502);
  }
  for (let i = 0; i < 2; i++) {
    const r = await charge("LINK");
    expect(r.status).toBe(429);
    expect(r.json.error.code).toBe("LINK_LIMITED");
  }
  expect(env.pey.links.size).toBe(0);
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM order_payments").get()).toEqual({ n: 3 });
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM events WHERE type='payment.link_limited'").get()).toEqual({ n: 1 });
  expect((await charge("QR")).json.payment.method).toBe("QR");
  expect(verifyChain(env.h.db).ok).toBe(true);
});

test("LINK reservations share a sliding store budget, including simultaneous orders, and preserve idempotency", async () => {
  const env = setup();
  const s = await store(env, { publish: false });
  const ids: string[] = [];
  for (let i = 0; i < 13; i++) {
    const r = await s.merchant.call("POST", `/v1/sites/${s.siteId}/pos-orders`, { amount_cents: 7500 });
    ids.push(r.json.order.id);
  }
  const issue = (id: string) => s.merchant.call("POST", `/v1/orders/${id}/pay`, { method: "LINK" });
  const results = await Promise.all(ids.map(issue));
  expect(results.filter(r => r.status === 201)).toHaveLength(12);
  const blocked = ids[results.findIndex(r => r.status === 429)]!;
  expect(blocked).toBeTruthy();
  const active = ids[results.findIndex(r => r.status === 201)]!;
  expect((await issue(active)).status).toBe(201);
  expect(env.pey.links.size).toBe(12);
  env.h.db.query("UPDATE order_payments SET created_at = ?").run(new Date(Date.now() - 61_000).toISOString());
  expect((await issue(blocked)).status).toBe(201);
  expect(env.pey.links.size).toBe(13);
});

test("pausing LINK keeps existing settlements and CoDi available, rejects incomplete provider evidence", async () => {
  const env = setup();
  const s = await store(env);
  const o = await order(env, s.slug);
  const second = await order(env, s.slug);
  const path = `/v1/orders/${o.id}`;
  const initial = await buyerCall(env, "POST", path + "/pay", o.token, { method: "LINK" });
  expect(initial.status).toBe(201);
  env.cfg.pauseNewLinks = true;
  const nextPath = `/v1/orders/${second.id}/pay`;
  expect((await buyerCall(env, "POST", nextPath, second.token, { method: "LINK" })).status).toBe(503);
  expect((await buyerCall(env, "POST", nextPath, second.token, { method: "QR" })).status).toBe(201);
  expect(env.pey.links.size).toBe(1);
  const id = [...env.pey.links.keys()][0]!;
  const event = env.pey.payLink(id, SECRET);
  const get = env.pey.getPaymentLink.bind(env.pey);
  const tx = [...env.pey.txs.values()][0]!;
  const refresh = () => buyerCall(env, "POST", path + "/refresh", o.token, {});
  env.pey.getPaymentLink = async key => ({ ...(await get(key))!, clientReferenceId: "other" });
  const response = await env.h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: event.headers, body: event.body }));
  expect((await response.json() as any).outcome).toBe("REJECTED");
  for (const change of [{ id: "other" }, { status: "PARTIAL" as const }, { remainingAmount: 1 }, { amount: 10 }, { isMultiplePayments: true }]) {
    env.pey.getPaymentLink = async key => ({ ...(await get(key))!, ...change });
    expect((await refresh()).json.status).toBe("OPEN");
  }
  env.pey.getPaymentLink = get;
  const original = env.pey.getTransaction.bind(env.pey);
  for (const change of [{ id: "other" }, { currency: undefined }, { payableId: "other" }, { paymentMethod: undefined }, { amount: 0 }]) {
    env.pey.getTransaction = async () => ({ ...tx, ...change });
    expect((await refresh()).json.status).toBe("OPEN");
  }
  expect((await buyerCall(env, "GET", path + "/receipt", o.token)).status).toBe(409);
  env.pey.getTransaction = original;
  tx.amount += 2.50; // Provider fee does not inflate the posted sale.
  tx.amountBreakdown!.fee = 2.50;
  expect((await refresh()).json.status).toBe("PAID");
  expect((await refresh()).json.paid_cents).toBe(11000);
  expect(env.h.db.query("SELECT COUNT(*) AS n FROM order_transactions").get()).toEqual({ n: 1 });
  expect(verifyChain(env.h.db).ok).toBe(true);
});
