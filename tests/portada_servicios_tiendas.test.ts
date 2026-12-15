import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

test("Menú sin «Ofrecer servicios» y cambio de tienda con sesiones independientes", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const first = await h.user("primera");
  const second = await h.user("segunda");
  const empty = await h.user("vacia");
  async function create(user: typeof first, slug: string, name: string) {
    const provider = await user.call("POST", "/v1/providers", { kind: "HUMAN", display_name: name });
    const site = await user.call("POST", "/v1/sites", { provider_id: provider.json.id, slug, name });
    expect(site.status).toBe(201);
    return site.json.id as string;
  }
  const a = await create(first, "pan-centro", "Pan");
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME ||
    (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome") });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(7000);
    await page.addInitScript(({ accounts, version }) => {
      if (window !== window.top) return;
      localStorage.setItem("ism.accounts", JSON.stringify(accounts));
      localStorage.setItem("ism.current", "primera");
      localStorage.setItem("ism.consent", JSON.stringify({ version, privacy: true }));
    }, { accounts: { primera: { token: first.token }, segunda: { token: second.token },
      vacia: { token: empty.token }, vencida: { token: "invalid" } }, version: CONSENT_VERSION });
    await page.goto(server.url.href);
    await page.locator(".im-cover").waitFor();
    await page.click("#menu-toggle");
    // Puntos 42/43: el menú ya no ofrece «Ofrecer servicios»; «Studio IA» se llama
    // «Estudio CoDIA IA». Punto 45: «Mis contratos» vive dentro del panel «Mi cuenta»;
    // el menú principal lista «Mi cuenta» para todas las sesiones (cuenta o no).
    expect(await page.getByRole("button", { name: "Ofrecer servicios" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Mi cuenta" }).isVisible()).toBe(true);
    const studioLabels = await page.locator('#app-menu a[href="/studio"]').allInnerTexts();
    expect(studioLabels.length).toBe(2);
    for (const label of studioLabels) expect(label).toContain("Estudio CoDIA IA");
    const business = page.locator('#tabbar [data-view="business"]');
    await business.click();
    await page.locator(".dash-store").waitFor();
    const picker = page.getByRole("combobox", { name: "Cambiar tienda" });
    expect(await picker.isVisible()).toBe(false);
    const b = await create(first, "pan-norte", "Pan Norte");
    const c = await create(second, "pan-sur", "Pan");
    await business.click();
    await picker.locator(`option[value="${c}"]`).waitFor({ state: "attached" });
    expect(await picker.locator("option").count()).toBe(3);
    expect(await picker.innerText()).toContain("@segunda");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await picker.selectOption(b);
    await page.locator(".dash-store", { hasText: "Pan Norte" }).waitFor();
    await picker.selectOption(c);
    await page.locator(".dash-slug", { hasText: "/pan-sur" }).waitFor();
    expect(await page.locator("#account").inputValue()).toBe("segunda");
    await picker.locator(`option[value="${a}"]`).waitFor({ state: "attached" });
    await page.route("**/v1/sites", route => route.request().headers().authorization === "Bearer " + first.token
      ? route.fulfill({ status: 401, json: {} }) : route.continue());
    await picker.selectOption(a);
    await page.getByText(/No se pudo abrir esa tienda/).waitFor();
    expect(await page.locator("#account").inputValue()).toBe("segunda");
    await page.locator(".dash-slug", { hasText: "/pan-sur" }).waitFor();
    expect(await picker.isVisible()).toBe(false);
    // Punto 45: «Mis contratos» ya no vive en el menú principal (vive en el panel
    // «Mi cuenta»); el menú muestra «Mi cuenta» sea o no la sesión «Sin cuenta».
    await page.click("#menu-toggle");
    await page.locator("#account").selectOption("");
    await page.click("#menu-toggle");
    expect(await page.getByRole("button", { name: "Mis contratos" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Mi cuenta" }).isVisible()).toBe(true);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 60000);
