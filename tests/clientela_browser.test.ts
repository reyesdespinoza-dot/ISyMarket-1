import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { compactModule } from "../src/api/web_delivery";
import { harness } from "./helpers";

const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");

// El empaquetador puede eliminar la constante desactivada. Preparar el modo
// de prueba en memoria antes de compactar, sin cambiar la tienda publicada.
function habilitaClientela(body: string): string {
  const flag = /const CLIENTELA_ACTIVA\s*=\s*false;/;
  expect(body).toMatch(flag);
  return body.replace(flag, "const CLIENTELA_ACTIVA = true;");
}

async function abreNavegador(server: any, merchant: any, parchaApp?: (body: string) => string) {
  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.addInitScript(({ token, id, consentVersion }) => {
    localStorage.setItem("ism.current", "panaderia");
    localStorage.setItem("ism.accounts", JSON.stringify({ panaderia: { token, id } }));
    // La capa de primera visita comparte el mismo contrato que la portada: pre-aceptada aquí.
    localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
  }, { token: merchant.token, id: merchant.id, consentVersion: CONSENT_VERSION });
  if (parchaApp) {
    const source = await Bun.file(`${import.meta.dir}/../src/web/app.js`).text();
    const body = Buffer.from(await compactModule(Buffer.from(parchaApp(source))));
    await page.route("**/app.js", route => route.fulfill({ contentType: "text/javascript", body }));
  }
  await page.goto(server.url.href);
  return { browser, page };
}

test("Caja conserva el ticket al fallar y Mi clientela renueva y confirma el abono elegido (fiado habilitado)", async () => {
  const h = harness({
    mode: "fixture", client: new FixturePeyClient(), webhookSecret: "whsec_" + Buffer.from("isymarket-test-secret-clientela").toString("base64"),
    accountOwnerHandle: "panaderia", platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });
  const merchant = await h.user("panaderia");
  const provider = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Panadería" });
  const site = await merchant.call("POST", "/v1/sites", { provider_id: provider.json.id, slug: "panaderia-local", name: "Panadería" });
  const base = `/v1/sites/${site.json.id}`;
  await merchant.call("POST", base + "/products", { products: [{ sku: "PAN", name: "Pan", price_cents: 2500 }] });
  const customer = await merchant.call("POST", base + "/customers", { display_name: "Lupe" });
  const debt = await merchant.call("POST", base + "/pos-orders", { customer_id: customer.json.id, amount_cents: 30000 });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  // Se enciende la libreta parcheando la constante del encargado de navegación,
  // antes de abrir la página para que el módulo cargue ya con el fiado visible.
  const { browser, page } = await abreNavegador(server, merchant, habilitaClientela);
  try {
    await page.locator('nav.main button[data-view="business"]').click();
    await page.getByRole("button", { name: "Abrir editor" }).click();
    await page.getByRole("tab", { name: /Caja y pedidos/ }).click();
    await page.getByRole("button", { name: "Agregar Pan al ticket" }).click();
    const charge = page.getByRole("button", { name: "Cobrar con QR CoDi" });
    await page.route("**/pos-orders", route => route.fulfill({ status: 503, json: { error: { message: "Fallo temporal" } } }), { times: 1 });
    await charge.click();
    await page.getByText("Fallo temporal", { exact: true }).waitFor();
    await charge.click();
    await page.locator("img.qr").waitFor();
    expect(h.db.query("SELECT COUNT(*) AS n FROM orders WHERE total_cents = 2500").get()).toEqual({ n: 1 });

    await page.getByRole("tab", { name: "Mi clientela" }).click();
    await page.getByRole("button", { name: /Lupe/ }).click();
    // La fecha de cada anotación es un <time>, no el texto «[object HTMLTimeElement]».
    await page.locator(".cl-fiado-main .meta time").first().waitFor();
    expect(await page.locator("#view").innerText()).not.toContain("[object");
    await page.getByRole("button", { name: "Cobrar", exact: true }).click();
    await page.getByRole("spinbutton").fill("50");
    await page.getByRole("button", { name: "Cobrar", exact: true }).click();
    const panel = page.locator(".cl-charge");
    await panel.locator("img.qr").waitFor();
    h.db.query("UPDATE order_payments SET expires_at='2000-01-01T00:00:00Z' WHERE order_id=?").run(debt.json.order.id);
    await panel.getByText("Consultar a pey").click();
    await panel.getByText("Generar código nuevo").click();
    await panel.locator("img.qr").waitFor();
    expect(h.db.query("SELECT amount_cents FROM order_payments WHERE order_id=?").all(debt.json.order.id))
      .toEqual([{ amount_cents: 5000 }, { amount_cents: 5000 }]);
    await panel.getByText("Simular pago (modo prueba)").click();
    await panel.getByText(/Abono de .*50.*confirmado.*250/).waitFor();
    await panel.getByText("Volver a la libreta").click();
    await page.getByRole("button", { name: "Pedir abono" }).click();
    expect(await page.getByRole("spinbutton").inputValue()).toBe("250.00");
  } finally {
    // Windows: browser.close() puede tardar ~20 s; el timeout del test da margen para
    // que el finally cierre ordenado y no queden procesos colgando.
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 120_000);

test("Con la clientela apagada, la Caja enseña tres pasos y no se ofrece nada del fiado", async () => {
  const h = harness({
    mode: "fixture", client: new FixturePeyClient(), webhookSecret: "whsec_" + Buffer.from("isymarket-test-secret-clientela-off").toString("base64"),
    accountOwnerHandle: "panaderia", platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });
  const merchant = await h.user("panaderia");
  const provider = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Panadería" });
  const site = await merchant.call("POST", "/v1/sites", { provider_id: provider.json.id, slug: "panaderia-off", name: "Panadería" });
  const base = `/v1/sites/${site.json.id}`;
  await merchant.call("POST", base + "/products", { products: [{ sku: "PAN", name: "Pan", price_cents: 2500 }] });
  // El fiado sigue vivo en el servidor (dato intacto); la pantalla sólo deja de ofrecerlo.
  const customer = await merchant.call("POST", base + "/customers", { display_name: "Angela" });
  await merchant.call("POST", base + "/pos-orders", { customer_id: customer.json.id, amount_cents: 30000 });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const { browser, page } = await abreNavegador(server, merchant);
  try {
    // Mi negocio: sin la tarjeta «Mi clientela» ni la cifra «Por cobrar».
    await page.locator('nav.main button[data-view="business"]').click();
    // Las cifras viven plegadas en «Resumen de ventas» (operaciones primero):
    // se abre el pliegue para poder comprobarlas.
    await page.getByText("Resumen de ventas").click();
    await page.getByText("Vendido en total").waitFor();
    const panel = await page.locator("#view").innerText();
    expect(panel).not.toContain("te deben");
    expect(panel).not.toContain("Por cobrar");

    await page.getByRole("button", { name: "Abrir editor" }).click();
    await page.getByRole("tab", { name: /Caja y pedidos/ }).click();
    // Tres pasos cortos, en su momento.
    await page.getByText("1 · Elige o escribe el monto").waitFor();
    expect(await page.getByText("2 · Genera un QR de prueba").count()).toBe(1);
    // Nada ligado al fiado: sin selector de clienta, sin «Anotar en su cuenta».
    expect(await page.getByLabel("¿A quién le anotas la venta?").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Anotar en su cuenta" }).count()).toBe(0);
    expect(await page.getByText("Fecha prometida").count()).toBe(0);
    // El cobro CoDi normal sigue intacto y sin prometer el pago antes de Pey.
    await page.getByRole("button", { name: "Agregar Pan al ticket" }).click();
    await page.getByRole("button", { name: "Cobrar con QR CoDi" }).click();
    await page.locator("img.qr").waitFor();
    await page.getByText("3 · Simula el pago sin mover dinero").waitFor();
    await page.getByRole("button", { name: "Simular pago (modo prueba)" }).click();
    await page.getByText("Pago simulado · modo prueba").waitFor();
    expect(await page.getByText("Pago confirmado por Pey", { exact: true }).count()).toBe(0);
    // El pedido de mostrador pendiente (el fiado sembrado) sigue visible: sólo se
    // aparta el fiado, no los pedidos esperando cobro ni sus estados.
    expect(await page.getByText("Mostrador").count()).toBeGreaterThan(0);

    // Libro y derechos: sin «Por cobrar»; lo demás del libro sigue igual.
    await page.getByRole("tab", { name: /Libro y derechos/ }).click();
    await page.getByText("Vendido (pedidos)").waitFor();
    const libro = await page.locator("#view").innerText();
    expect(libro).not.toContain("Por cobrar");
    expect(libro).toContain("Cobrado simulado");
  } finally {
    // Windows: browser.close() puede tardar ~20 s; margen para cerrar ordenado.
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 120_000);
