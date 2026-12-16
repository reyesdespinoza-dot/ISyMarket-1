import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { harness } from "./helpers";

/*
 * Puntos 5 y 11 del plan de frontend — verificación en Chrome a 390 y 320 px:
 *   · Punto 5: la fila de «Últimos pedidos» (Mi negocio) abre SU ticket directo en la
 *     Caja al tocarla — un toque, sin buscarlo en la lista. El ticket enfocado muestra
 *     estado e importe del pedido pagado y SOLO las operaciones que ya existían
 *     (moves de cumplimiento): para un pedido ya pagado nunca aparece un botón de
 *     cobro — cobrarlo dos veces es imposible desde ahí.
 *   · Punto 11: un pedido en línea pagado con tiempo aceptado muestra su cuenta
 *     regresiva en la Caja, sobre el ticket de cobro; el plazo sale del servidor
 *     (paid_at + prep_minutes): recargar la página NO lo reinicia.
 *   · Regresión: el cobro normal de mostrador (chips de producto → «Cobrar con QR CoDi»
 *     → QR de Pey en pantalla) sigue intacto con el ticket enfocado y el cronómetro
 *     presentes a ambos anchos.
 * Deja capturas reproducibles en work/ticket-qa/ (mi-negocio-filas y caja con ticket
 * + cronómetro a 390 y 320 px). `bun test tests/ticket_caja_browser.test.ts`
 */

const MIN = 60_000;
const SECRET = "whsec_" + Buffer.from("isymarket-test-secret-ticket-caja").toString("base64");
const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
const SHOT_DIR = process.env.TICKET_SHOT_DIR || "data/browser/ticket";

test("la fila de Últimos pedidos abre su ticket en Caja; el cronómetro vive junto al cobro y recargar no lo reinicia (390 y 320 px)", async () => {
  // ------- semilla: una tienda con un pedido en línea pagado, 20 min aceptados -------
  // El «pago» (orders.updated_at, que la lista expone como paid_at) se corre 2 min atrás:
  // quedan ~18 de 20 → tono verde (ok) y margen holgado antes del amarillo.
  const peyFixture = new FixturePeyClient();
  const h = harness({
    mode: "fixture", client: peyFixture, webhookSecret: SECRET, accountOwnerHandle: "ticketcaja", platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });
  const merchant = await h.user("ticketcaja");
  const provider = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Ticket Caja", capabilities: ["comida"] });
  const site = await merchant.call("POST", "/v1/sites", { provider_id: provider.json.id, slug: "ticket-caja", name: "Ticket Caja" });
  const base = `/v1/sites/${site.json.id}`;
  await merchant.call("POST", base + "/products", { products: [{ sku: "CAFE", name: "Café de olla", price_cents: 3000 }] });
  await merchant.call("POST", base + "/publish", {});
  await merchant.call("POST", base + "/negotiation", { negotiation_required: true });

  const o = await h.anon.call("POST", "/v1/public/stores/ticket-caja/orders", { items: [{ sku: "CAFE", qty: 1 }] });
  expect(o.status).toBe(201);
  const orderId = o.json.order.id as string, token = o.json.order_token as string;
  expect((await merchant.call("POST", `/v1/orders/${orderId}/propose-time`, { prep_minutes: 20 })).status).toBe(201);
  expect((await h.anon.call("POST", `/v1/orders/${orderId}/answer`, { accept: true }, { "x-order-token": token })).status).toBe(201);
  const p = await h.anon.call("POST", `/v1/orders/${orderId}/pay`, { method: "QR" }, { "x-order-token": token });
  expect(p.status).toBe(201);
  const qrId = (h.db.query("SELECT pey_qr_id FROM order_payments WHERE id = ?").get(p.json.payment.id) as { pey_qr_id: string }).pey_qr_id;
  const hook = peyFixture.payQr(qrId, SECRET);
  const wh = await h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: hook.headers, body: hook.body }));
  expect(wh.status).toBe(200);
  h.db.query("UPDATE orders SET updated_at = ? WHERE id = ?").run(new Date(Date.now() - 2 * MIN).toISOString(), orderId);

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const widths: number[] = [390, 320];
    for (let i = 0; i < widths.length; i++) {
      const width = widths[i]!;
      const context = await browser.newContext({ viewport: { width, height: 700 } });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.addInitScript(({ token: t, id, consentVersion }) => {
        localStorage.setItem("ism.current", "ticketcaja");
        localStorage.setItem("ism.accounts", JSON.stringify({ ticketcaja: { token: t, id } }));
        localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
      }, { token: merchant.token, id: merchant.id, consentVersion: CONSENT_VERSION });
      await page.goto(server.url.href);
      // En móvil (<1020 px) el nav vive tras «Menú»: abrir el panel e ir a «Mi negocio».
      const toBusiness = async () => {
        await page.locator("#menu-toggle").click();
        await page.locator('nav.main button[data-view="business"]').click();
      };
      await toBusiness();

      // ---------- Punto 5: la fila del pedido pagado es un botón con su id ----------
      const row = page.locator(`.dash-orders .dash-order-row[data-order="${orderId}"]`);
      await row.waitFor();
      expect(await row.count()).toBe(1);
      expect(await row.getAttribute("aria-label")).toContain("30.00 MXN");
      await page.locator(".dash-orders").screenshot({ path: `${SHOT_DIR}/mi-negocio-filas-${width}px.png` });

      // Un toque: la Caja abre con SU ticket, sin buscarlo en la lista de pedidos.
      await row.click();
      const focus = page.locator(".till-focus");
      await focus.waitFor();
      const focusLabel = await focus.getAttribute("aria-label");
      expect(focusLabel).toContain(String(orderId));
      // El ticket enfocado lee estado e importe del pedido pagado, sin ofrecer cobro:
      // cobrar dos veces el mismo pedido es imposible desde aquí.
      expect(await focus.locator(".chip", { hasText: "Pagado" }).count()).toBe(1);
      expect(await focus.textContent()).toContain("30.00 MXN");
      expect(await focus.locator("button", { hasText: "Cobrar" }).count()).toBe(0);
      // Sólo la operación que ya existía: el move de cumplimiento (orderCell).
      const fulfillmentButton = i === 0 ? "Empezar a preparar" : "Marcar listo";
      expect(await focus.locator("button", { hasText: fulfillmentButton }).count()).toBe(1);

      // ---------- Punto 11: el cronómetro vive en la Caja, al lado del cobro ----------
      const bar = page.locator(`.till-crono .crono-bar[title="Pedido ${orderId}"]`);
      await bar.waitFor();
      expect((await bar.getAttribute("class")) ?? "").toContain("crono-ok"); // ~18 min restantes: verde
      const readClock = () => page.evaluate(() => {
        const b = document.querySelector<HTMLElement>(".till-crono .crono-bar")!;
        return {
          clock: (b.querySelector(".crono-clock") as HTMLElement).textContent ?? "",
          caption: ((b.querySelector(".crono-caption") as HTMLElement)?.textContent ?? "").trim(),
        };
      });
      const toSec = (time: string) => {
        const [m = 0, s = 0] = time.split(":").map(Number);
        return m * 60 + s;
      };
      const first = await readClock();
      expect(first.caption).toBe("Restantes");
      const secs = toSec(first.clock);
      expect(secs).toBeGreaterThan(15 * 60); // dentro de la ventana verde: no se reinició a 20:00 ni se congeló
      expect(secs).toBeLessThanOrEqual(20 * 60);

      // Captura de la Caja con el ticket enfocado y el cronómetro al lado del cobro.
      await page.locator(".till-crono").screenshot({ path: `${SHOT_DIR}/caja-ticket-crono-${width}px.png` });

      // Recargar NO reinicia el plazo: sigue al tiempo REAL del servidor (paid_at + 20 min).
      // Tras la recarga la app arranca en «Mercado»: volver a «Mi negocio» y reabrir la Caja.
      const t0 = performance.now();
      await page.reload();
      await toBusiness();
      await page.locator(`.dash-orders .dash-order-row[data-order="${orderId}"]`).click();
      await page.locator(`.till-crono .crono-bar[title="Pedido ${orderId}"]`).waitFor();
      const t1 = performance.now();
      const after = await readClock();
      const drifted = Math.abs((secs - toSec(after.clock)) - Math.round((t1 - t0) / 1000));
      expect(drifted).toBeLessThanOrEqual(3); // mismo plazo del servidor, ni reinicio ni salto

      // El check de PAID del ticket sigue igual tras la recarga (y tampoco hay cobro).
      await page.locator(".till-focus").waitFor();
      expect(await page.locator(".till-focus button", { hasText: "Cobrar" }).count()).toBe(0);

      // Actuar desde el ticket enfocado mantiene la vista: repaint con el move aplicado.
      // En 320 px el move «Marcar listo» saca la barra (READY ya no es pendiente).
      await page.locator(".till-focus button", { hasText: fulfillmentButton }).click();
      if (i === 0) {
        await page.locator(".till-focus button", { hasText: "Marcar listo" }).waitFor();
        await page.locator(`.till-crono .crono-bar[title="Pedido ${orderId}"]`).waitFor(); // PREPARING sigue corriendo
        expect(await page.locator(".till-focus button", { hasText: "Cobrar" }).count()).toBe(0);
      } else {
        await page.locator(".till-focus button", { hasText: "Marcar entregado" }).waitFor();
        expect(await page.locator(".till-crono .crono-bar").count()).toBe(0); // READY: la barra se apaga
      }

      // ---------- Regresión: el cobro de mostrador normal sigue intacto ----------
      await page.locator(".till .quick button").first().click(); // chip del producto
      expect(await page.locator(".till .lines").textContent()).toContain("1 × Café de olla");
      await page.locator("button", { hasText: "Cobrar con QR CoDi" }).click();
      await page.locator('img.qr[alt="QR CoDi"]').waitFor(); // el QR de Pey aparece
      const steps = await page.locator(".till").textContent();
      expect(steps).toContain("3 · Simula el pago sin mover dinero");
      expect(steps).not.toContain("Pago confirmado por Pey");
      expect(steps).not.toContain("Consultar a Pey");

      await context.close();
    }
  } finally {
    await browser.close();
    server.stop(true);
  }
}, 240_000);
