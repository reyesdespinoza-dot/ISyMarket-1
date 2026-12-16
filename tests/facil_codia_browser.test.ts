import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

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
    await page.addInitScript(({ siteId, account, version }) => {
      if (window !== window.top) return;
      localStorage.setItem("ism.consent", JSON.stringify({ version, terms: true, cookies: { essential: true } }));
      localStorage.setItem("ism.studio.v1", JSON.stringify({ account, activeSiteId: siteId }));
      sessionStorage.setItem("ism.descubre.created.v1", JSON.stringify({ siteId, answers: { what: "Pan" } }));
    }, { siteId, account: { token: u.token, providerId }, version: CONSENT_VERSION });
    await page.goto(`http://127.0.0.1:${server.port}/descubre?tienda=${siteId}`);
    await page.click('.dz-created-actions a[href*="seccion=productos"]');
    await page.waitForSelector(".edit-panel .wizard-catalog-actions");
    expect(await page.locator(".wizard-catalog-button").evaluateAll(buttons => buttons.map(b => b.querySelectorAll("i").length))).toEqual([1, 1, 5, 5]);
    expect(await page.locator(".product-form, .batch-item").count()).toBe(0);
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
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
    h.app.close();
    h.db.close();
  }
}, 30000);
