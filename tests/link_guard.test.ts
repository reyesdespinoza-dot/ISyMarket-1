import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { HttpPeyClient } from "../src/payments/pey_client";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

test("HTTP client accepts only Pey's documented or checkout URL for the returned link ID", async () => {
  const id = "TESTLINK";
  let url = "";
  const local = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ id, url }) });
  try {
    const client = new HttpPeyClient("local-fixture", local.url.origin);
    const create = () => client.createPaymentLink({ amountCents: 7500, clientReferenceId: "order", metadata: {},
      successUrl: "https://example.test/success", backUrl: "https://example.test/back" });
    for (url of ["https://app.pey.mx/payment-link/TESTLINK", "https://app.pey.mx/checkout/payment-link/TESTLINK"]) {
      expect(await create()).toEqual({ id, url });
    }
    for (url of ["https://example.test/payment-link/TESTLINK", "https://app.pey.mx/payment-link/OTHER", ""]) {
      await expect(create()).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
    }
  } finally { local.stop(true); }
});

async function shop(pauseNewLinks: boolean) {
  const client = new FixturePeyClient();
  const h = harness({
    mode: "fixture", client, pauseNewLinks, webhookSecret: "fixture",
    accountOwnerHandle: "horno", platformAuthorized: false, qrExpirationS: 900,
  }, { publicUrl: "https://market.example", webDir: `${import.meta.dir}/../src/web` });
  const merchant = await h.user("horno");
  const provider = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Horno" });
  const site = async (slug: string) => {
    const created = await merchant.call("POST", "/v1/sites", { provider_id: provider.json.id, slug, name: "Panadería" });
    expect(created.status).toBe(201);
    return "/v1/sites/" + created.json.id;
  };
  return { h, merchant, site, client };
}

test("unsettled LINK window is shared across shops on the same account and recovers after expiry", async () => {
  const { h, merchant, site, client } = await shop(false);
  const first = await site("primer-horno");
  const second = await site("otro-horno");
  const pos = async (base: string) => {
    const sale = await merchant.call("POST", base + "/pos-orders", { amount_cents: 7500 });
    expect(sale.status).toBe(201);
    return "/v1/orders/" + sale.json.order.id + "/pay";
  };
  const path = await pos(first);
  expect((await merchant.call("POST", path, { method: "LINK" })).status).toBe(201);
  // Synthetic past records keep the test independent of wall-clock waits and HTTP budgets.
  const past = new Date(Date.now() - 120_000).toISOString();
  const seed = h.db.query(`INSERT INTO order_payments
    (id, order_id, amount_cents, method, payout_route, num_ref, expires_at, status, live, created_at, updated_at)
    SELECT ?, order_id, amount_cents, method, payout_route, num_ref, expires_at, 'FAILED', 0, ?, ?
    FROM order_payments WHERE status = 'REQUESTED'`);
  for (let i = 0; i < 59; i++) seed.run("prior" + i, past, past);
  const other = await pos(second);
  expect((await merchant.call("POST", other, { method: "LINK" })).status).toBe(429);
  expect(client.links.size).toBe(1);
  h.db.query("UPDATE order_payments SET created_at = ? WHERE status='FAILED'").run(new Date(Date.now() - 960_000).toISOString());
  expect((await merchant.call("POST", other, { method: "LINK" })).status).toBe(201);
  expect(client.links.size).toBe(2);
});

test("storefront offers CoDi immediately when new links are paused", async () => {
  const { h, merchant, site, client } = await shop(true);
  const base = await site("horno-local");
  await merchant.call("POST", base + "/products", { products: [{ sku: "PAN", name: "Concha", price_cents: 1500 }] });
  expect((await merchant.call("POST", base + "/publish", {})).status).toBe(201);
  const order = await h.anon.call("POST", "/v1/public/stores/horno-local/orders", { items: [{ sku: "PAN", qty: 1 }] });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(({ version, id, token }) => {
      localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true, analytics: false, media: false } }));
      localStorage.setItem("ism.order." + id, token);
    }, { version: CONSENT_VERSION, id: order.json.order.id, token: order.json.order_token });
    await page.goto(new URL("/pedido/" + order.json.order.id, server.url).href);
    await page.getByText("Pago por enlace en pausa.").waitFor();
    expect(await page.getByRole("button", { name: /Pagar por enlace/ }).count()).toBe(0);
    // Stale storefront: server policy also applies if the browser missed the flag.
    await page.route("**/v1/config", route => route.fulfill({ json: { payments_mode: "fixture" } }));
    await page.reload();
    await page.getByRole("button", { name: /Pagar por enlace/ }).click();
    await page.getByText("Pago por enlace en pausa.").waitFor();
    expect(await page.getByRole("button", { name: /Pagar por enlace/ }).count()).toBe(0);
    await page.getByRole("button", { name: /Pagar con CoDi/ }).click();
    await page.getByText("Este QR es sólo una imagen de prueba.").waitFor();
    expect(client.links.size).toBe(0);
    expect(client.qrs.size).toBe(1);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 15000);

test("merchant can explicitly switch a paused LINK to QR on the same sale", async () => {
  const { h, merchant, site, client } = await shop(true);
  const base = await site("horno-caja");
  await merchant.call("POST", base + "/products", { products: [{ sku: "PAN", name: "Concha", price_cents: 1500 }] });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.addInitScript(({ version, token, id }) => {
      localStorage.setItem("ism.current", "horno");
      localStorage.setItem("ism.accounts", JSON.stringify({ horno: { token, id } }));
      localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true, analytics: false, media: false } }));
    }, { version: CONSENT_VERSION, token: merchant.token, id: merchant.id });
    await page.route("**/v1/config", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), new_links_paused: false } });
    });
    await page.goto(server.url.href);
    await page.locator('nav.main button[data-view="business"]').click();
    await page.getByRole("button", { name: "Abrir editor" }).click();
    await page.getByRole("tab", { name: /Caja y pedidos/ }).click();
    await page.getByRole("button", { name: "Agregar Concha al ticket" }).click();
    await page.getByRole("button", { name: "Link de pago con tarjeta" }).click();
    const fallback = page.getByRole("button", { name: "Cobrar este pedido con QR CoDi" });
    await fallback.waitFor();
    expect(client.qrs.size).toBe(0);
    expect(client.links.size).toBe(0);
    await fallback.click();
    await page.locator("img.qr").waitFor();
    expect(client.qrs.size).toBe(1);
    expect(h.db.query("SELECT total_cents, status FROM orders").all()).toEqual([{ total_cents: 1500, status: "OPEN" }]);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 15000);
