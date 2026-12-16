import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

test("Modo Fácil guarda WhatsApp con lada y completa el correo en el paso 1", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome") });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.addInitScript(version => {
      if (window === window.top) localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true } }));
    }, CONSENT_VERSION);
    await page.goto(`http://127.0.0.1:${server.port}/facil?guia=0`);
    expect(await page.inputValue("#f-wa-country")).toBe("mx");
    await page.fill("#f-wa", "+52 55 1234 5678");
    expect(await page.inputValue("#f-wa")).toBe("5512345678");
    await page.fill("#f-email", "ventas");
    expect(await page.locator("#email-domains [role=option]").allTextContents()).toContain("ventas@hotmail.com");
    await page.fill("#f-email", "ventas@out");
    await page.tap("#email-option-0");
    expect(await page.inputValue("#f-email")).toBe("ventas@outlook.com");
    await page.fill("#f-email", "ventas@g");
    await page.press("#f-email", "ArrowDown");
    await page.press("#f-email", "Enter");
    expect(await page.inputValue("#f-email")).toBe("ventas@gmail.com");
    await page.selectOption("#f-wa-country", "gt");
    await page.click("#next-btn");
    expect(await page.locator("#f-wa").isVisible()).toBe(true);
    await page.fill("#f-wa", "2234 5678");
    const saved = page.waitForResponse(r => r.url().endsWith("/v1/sites") && r.request().method() === "POST");
    await page.fill("#f-name", "Pan de prueba");
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().contact).toMatchObject({ whatsapp: "50222345678", email: "ventas@gmail.com" });
    await page.waitForFunction(() => document.querySelector("#save-status")?.textContent === "Guardado");
    await page.reload();
    expect(await page.inputValue("#f-wa-country")).toBe("gt");
    expect(await page.inputValue("#f-wa")).toBe("22345678");
    expect(await page.inputValue("#f-email")).toBe("ventas@gmail.com");
    await page.fill("#f-email", "ventas@mitienda.mx");
    await page.click("#next-btn");
    await page.waitForSelector(".style-grid");
  } finally {
    await browser.close();
    await server.stop(true);
    h.app.close();
    h.db.close();
  }
}, 30000);

test("Siete respuestas de CoDIA llevan directo al contacto obligatorio y a una sola tienda", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome") });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(7000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(version => {
      if (window !== window.top || location.pathname !== "/descubre") return;
      localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true } }));
      localStorage.setItem("ism.descubre.progress.v2", JSON.stringify({ qIndex: 6, answers: {
        what: "Pan artesanal", sloganText: "Pan del día", name: "La Espiga",
        zone: { cp: "06000", municipio: "Cuauhtémoc", estado: "Ciudad de México" },
        customersText: "Vecinos", payments: ["efectivo"], goals: ["pedidos"]
      } }));
    }, CONSENT_VERSION);
    await page.route("**/v1/config", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), payments_mode: "fixture" } });
    });
    await page.goto(`http://127.0.0.1:${server.port}/descubre`);
    await page.waitForSelector("#dz-question");
    expect(await page.locator("#dz-question").innerText()).toContain("lograr");
    expect(h.db.query("SELECT id FROM sites").all()).toHaveLength(0);
    await page.getByText("Prefiero escribir", { exact: true }).click();
    await page.click("#dz-confirm");
    await page.waitForSelector("#f-wa:focus");
    expect(await page.locator("#f-wa").evaluate(input => {
      const rect = input.getBoundingClientRect();
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === input;
    })).toBe(true);
    const url = new URL(page.url());
    expect(url.pathname).toBe("/facil");
    expect(url.searchParams.get("paso")).toBe("1");
    expect(await page.inputValue("#f-name")).toBe("La Espiga");
    expect(await page.inputValue("#f-giro")).toBe("Pan artesanal");
    expect(await page.inputValue("#f-wa")).toBe("");
    expect(await page.inputValue("#f-email")).toBe("");
    await page.click("#next-btn");
    expect(await page.locator("#f-wa:invalid").count()).toBe(1);
    await page.fill("#f-wa", "5512345678");
    await page.click("#top-publish-cta");
    expect(await page.locator("#f-email:invalid").count()).toBe(1);
    await page.fill("#f-email", "ventas@example.org");
    await page.click("#next-btn");
    await page.waitForSelector(".style-grid");
    await page.click("#next-btn");
    await page.waitForSelector(".wizard-catalog-actions");
    expect(await page.locator(".wizard-catalog-button").count()).toBe(4);
    await page.click("#add-service-btn");
    await page.fill("#p-name", "Clase de pan");
    await page.fill("#p-price", "340");
    await page.selectOption("#p-cat", { index: 2 });
    await page.getByText("Guardar servicio", { exact: true }).click();
    await page.waitForSelector("#publish-now-btn");
    expect(new URL(page.url()).searchParams.get("paso")).toBe("4");
    await page.click("#prev-btn");
    await page.click("#add-products-batch-btn");
    await page.fill(".batch-item input[maxlength='80']", "Pan dulce");
    await page.fill(".batch-item input[inputmode=decimal]", "25");
    await page.selectOption(".batch-item select", { index: 2 });
    await page.fill(".batch-item input[type=number]", "4");
    await page.locator(".batch-catalog").getByRole("button", { name: "Guardar", exact: true }).click();
    await page.waitForSelector("#publish-now-btn");
    expect(new URL(page.url()).searchParams.get("paso")).toBe("4");
    await page.reload();
    await page.click("#publish-now-btn");
    await page.waitForSelector("#publish-confirm-title");
    const sites = h.db.query("SELECT id, status, spec FROM sites").all() as { id: string; status: string; spec: string }[];
    expect(sites.length).toBe(1);
    expect(url.searchParams.get("site")).toBe(sites[0]!.id);
    expect(sites[0]!.status).toBe("DRAFT");
    expect(JSON.parse(sites[0]!.spec).contact).toMatchObject({ whatsapp: "525512345678", email: "ventas@example.org" });
    expect(JSON.parse(sites[0]!.spec).contact.address).toContain("06000");
    expect(JSON.parse(sites[0]!.spec).tagline).toBe("Pan del día");
    await page.getByText("Sí, publicar", { exact: true }).click();
    await page.waitForSelector("#published-card");
    await page.getByText("Administrar mi tienda", { exact: true }).click();
    await page.click('[data-edit-section="productos"]');
    expect(await page.locator(".product-row").count()).toBe(2);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
    h.app.close();
    h.db.close();
  }
}, 40000);

test("Desde CoDIA se usa el catálogo de Modo Fácil y Guardar avanza a Cobros", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome") });
  try {
    const u = await h.user("catalogocodia");
    const provider = await u.call("POST", "/v1/providers", { display_name: "Pan Sol", kind: "HUMAN", capabilities: ["commerce"] });
    const providerId = provider.json.id;
    const site = await u.call("POST", "/v1/sites", { provider_id: providerId, slug: "pan-sol", name: "Pan Sol" });
    const siteId = site.json.id;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    // Recrear el comprobante de alta de la sesión. El sitio y el guardado usan la API de prueba.
    const other = await h.user("otratienda");
    await page.addInitScript(({ siteId, account, version, otherToken }) => {
      if (window !== window.top || location.pathname.startsWith("/s/")) return;
      localStorage.setItem("ism.current", "otratienda");
      localStorage.setItem("ism.accounts", JSON.stringify({ otratienda: { token: otherToken } }));
      localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true } }));
      localStorage.setItem("ism.studio.v1", JSON.stringify({ account, activeSiteId: siteId }));
      sessionStorage.setItem("ism.descubre.created.v1", JSON.stringify({ siteId, answers: { what: "Pan" } }));
    }, { siteId, account: { token: u.token, providerId }, version: CONSENT_VERSION, otherToken: other.token });
    await page.goto(`http://127.0.0.1:${server.port}/descubre?tienda=${siteId}`);
    await page.click('.dz-created-actions a[href*="seccion=productos"]');
    await page.waitForSelector(".edit-panel .wizard-catalog-actions");
    expect(await page.locator(".wizard-catalog-button").evaluateAll(buttons => buttons.map(b => b.querySelectorAll("i").length))).toEqual([1, 1, 5, 5]);
    expect(await page.locator(".product-form, .batch-item").count()).toBe(0);
    await page.click('[data-edit-section="perfil"]');
    await page.click("#pf-save-btn");
    await page.waitForSelector(".edit-panel .wizard-catalog-actions");
    expect(await page.locator("#pf-save-btn").count()).toBe(0);
    for (const type of ["product", "service"]) {
      await page.click("#add-" + type + "-btn");
      expect(await page.locator("#p-cat").evaluate(e => e.hasAttribute("required"))).toBe(true);
      expect(await page.locator("#p-stock").isVisible()).toBe(type === "product");
      expect(await page.locator("#p-stock").evaluate(e => e.hasAttribute("required"))).toBe(type === "product");
      await page.locator(".product-form").getByText("Cancelar", { exact: true }).click();
    }
    await page.click("#add-services-batch-btn");
    expect(await page.locator(".batch-item input[type=number]").count()).toBe(0);
    await page.getByText("Cancelar lote", { exact: true }).click();
    await page.click("#add-products-batch-btn");
    const save = page.locator(".batch-catalog").getByRole("button", { name: "Guardar", exact: true });
    await save.click();
    expect(await page.locator(".batch-catalog").innerText()).toContain("Completa los campos");
    await page.fill(".batch-item input[maxlength='80']", "Pan dulce");
    await page.fill(".batch-item input[inputmode=decimal]", "25");
    await page.selectOption(".batch-item select", { index: 2 });
    await page.fill(".batch-item input[type=number]", "4");
    await page.fill(".batch-item input[maxlength='64']", "REF-12");
    await page.locator(".batch-delivery button").first().click();
    await save.click();
    await page.waitForSelector('[data-edit-section="cobro"].on');
    expect(new URL(page.url()).searchParams.get("seccion")).toBe("cobro");
    await page.click('[data-edit-section="productos"]');
    expect(await page.locator(".product-row").innerText()).toContain("REF-12");
    expect(await page.locator(".product-row").innerText()).toContain("A domicilio");
    await page.click('[data-edit-section="contacto"]');
    await page.fill('input[name="email"]', "ventas@example.org");
    await page.fill('input[name="whatsapp"]', "525512345678");
    await page.getByText("Guardar contacto", { exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#save-status")?.textContent === "Guardado");
    const updated = await u.call("GET", "/v1/sites/" + siteId);
    expect(updated.json.spec.contact.email).toBe("ventas@example.org");
    expect(updated.json.spec.contact.whatsapp).toBe("525512345678");
    await page.click('[data-edit-section="perfil"]');
    await page.click(".profile-style summary");
    expect(await page.locator(".market-art-grid button").count()).toBe(5);
    await page.locator(".profile-style .style-grid").first().locator("button").nth(1).click();
    await page.locator(".profile-style .style-grid").last().getByText("Grandes").click();
    await page.getByText("Agregar zona de entrega", { exact: true }).click();
    const savedZone = page.waitForResponse(r => r.url().endsWith("/spec") && r.request().postData()?.includes("06000") === true);
    await page.getByLabel("CP de 5 dígitos").fill("06000");
    expect((await savedZone).ok()).toBe(true);
    await page.waitForFunction(() => document.querySelector("#save-status")?.textContent === "Guardado");
    await page.reload();
    await page.click(".profile-style summary");
    expect(await page.locator(".profile-style .style-grid").first().locator(".on").innerText()).toContain("Cálido");
    expect(await page.locator(".profile-style .style-grid").last().locator(".on").innerText()).toContain("Grandes");
    expect(await page.getByLabel("CP de 5 dígitos").inputValue()).toBe("06000");
    expect(await page.evaluate(() => localStorage.getItem("ism.current"))).toBe("otratienda");
    await page.route("**/spec", route => route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } }), { times: 1 });
    await page.click("#pf-save-btn");
    await page.locator(".edit-panel [role=alert]").filter({ hasText: "La sesión venció" }).waitFor();
    const published = page.waitForResponse(r => r.url().endsWith("/publish"));
    await page.click("#pf-save-btn");
    expect((await published).ok()).toBe(true);
    await page.goto(`http://127.0.0.1:${server.port}/s/pan-sol/`);
    expect(await page.locator("#productos").innerText()).toContain("Pan dulce");
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
    h.app.close();
    h.db.close();
  }
}, 30000);

import { compileDocumentToHtml, migrateSpecToDocument } from "../src/commerce/document";
import { canonical, sha256Hex } from "../src/core/util";

test("Catálogo publicado, canales públicos, pedidos y accesos del dueño son independientes", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const u = await h.user("catalogoprueba");
    const provider = await u.call("POST", "/v1/providers", { display_name: "Sol", kind: "HUMAN", capabilities: ["commerce"] });
    const slug = "sol-catalogo";
    const site = await u.call("POST", "/v1/sites", { provider_id: provider.json.id, slug, name: "Sol",
      contact: { email: "pedidos@example.org", phone: "5512345678", whatsapp: "525512345678" } });
    const id = site.json.id;
    const saved = await u.call("POST", `/v1/sites/${id}/products/batch`, { products: [
      { sku: "A", name: "Pan dulce", price_cents: 2500, seller_sku: "NO-PUBLICAR" },
      { sku: "B", name: "Curso de pan", kind: "SERVICE", price_cents: 45000 }
    ] });
    expect(saved.status).toBe(201);
    const spec = site.json.spec;
    const products = saved.json.products;
    const html = compileDocumentToHtml(migrateSpecToDocument(spec), spec, products, "/tienda/" + slug);
    expect(html).toContain('class="ism-buy" href="/#comprar"');
    expect(html).not.toContain("NO-PUBLICAR");
    // Simular una versión anterior con enlaces duplicados sin publicar ni usar el servicio de hosting.
    const version = "ver_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26);
    const bytes = new TextEncoder().encode(html.replace('href="/#comprar"', 'href="/tienda/' + slug + '"'));
    h.db.query("INSERT INTO site_versions (id, site_id, n, spec, products, build_sha256, build_ms, created_by, created_at) VALUES (?,?,1,?,?,?,0,?,?)")
      .run(version, id, canonical(spec), canonical(products), sha256Hex(bytes), u.id, new Date().toISOString());
    h.db.query("INSERT INTO site_version_files (version_id, path, mime, content, sha256) VALUES (?,?,?,?,?)")
      .run(version, "index.html", "text/html; charset=utf-8", bytes, sha256Hex(bytes));
    h.db.query("UPDATE sites SET status = 'PUBLISHED', published_version_id = ? WHERE id = ?").run(version, id);
    await u.call("POST", `/v1/sites/${id}/spec`, { ...spec, contact: { email: "borrador@example.org" } });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4500);
    await page.addInitScript(version => {
      try { localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true } })); } catch {}
    }, CONSENT_VERSION);
    const base = `http://127.0.0.1:${server.port}`;
    await page.goto(base + "/s/" + slug + "/");
    expect(await page.locator("#productos").innerText()).toContain("Curso de pan");
    expect(await page.locator("#contacto").innerText()).toContain("pedidos@example.org");
    await page.click(".ism-buy");
    await page.waitForURL(base + "/#comprar");
    await page.goto(base + "/s/" + slug + "/");
    await page.getByText("Hacer pedido", { exact: true }).last().click();
    await page.waitForSelector("#shop .prod .qty");
    expect(page.url()).toBe(base + "/tienda/" + slug);
    expect(await page.locator("#shop .prod .qty").count()).toBe(2);
    expect(await page.locator("#contacto").innerText()).toContain("pedidos@example.org");
    expect(await page.locator("#contacto").innerText()).not.toContain("borrador");
    expect(await page.locator(".shop-owner a").count()).toBe(0);
    await page.getByLabel("Agregar Curso de pan").click();
    expect(await page.locator(".cart").innerText()).toContain("450.00");
    await page.evaluate(token => localStorage.setItem("ism.studio.v1", JSON.stringify({ account: { token, handle: "catalogoprueba" } })), u.token);
    await page.reload();
    await page.waitForSelector(".shop-owner a");
    await page.getByText("Caja y pedidos", { exact: true }).click();
    await page.getByText("Caja y pedidos", { exact: true }).first().waitFor();
    await page.goto(base + "/tienda/" + slug);
    await page.getByText("Productos y servicios", { exact: true }).first().click();
    expect(new URL(page.url()).searchParams.get("site")).toBe(id);
  } finally {
    await browser.close();
    await server.stop(true);
    h.app.close();
    h.db.close();
  }
}, 30000);
