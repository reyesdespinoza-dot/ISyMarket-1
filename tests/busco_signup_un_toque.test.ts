// Punto 44: alta de un toque. Desde el formulario de «Busco» sin cuenta, el botón
// «Crear cuenta y publicar» abre un diálogo sin campos; un «Continuar» crea la cuenta
// con nombre provisional y publica SIN re-pintar el formulario: nada de lo escrito se
// pierde. Cancelar deja todo como estaba.
import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

test("Busco: cuenta de un toque desde el formulario, sin perder lo escrito", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: process.env.CHROME ||
    (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome") });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(7000);
    await page.addInitScript((version) => {
      // Sin cuenta: «Mis contratos» vive en el panel «Mi cuenta» (punto 45); aquí se prueba el alta.
      localStorage.setItem("ism.accounts", "{}");
      localStorage.setItem("ism.current", "");
      localStorage.setItem("ism.consent", JSON.stringify({ version, privacy: true }));
    }, CONSENT_VERSION);
    await page.goto(server.url.href);
    await page.locator(".im-cover").waitFor();
    await page.locator('#tabbar [data-view="publish"]').click();
    await page.locator('input[name="title"]').waitFor();

    // Sin cuenta el botón invita a crear la cuenta; no hay «Publicar» todavía.
    expect(await page.getByRole("button", { name: "Publicar lo que busco" }).count()).toBe(0);
    const createBtn = page.getByRole("button", { name: "Crear cuenta y publicar" });
    expect(await createBtn.isVisible()).toBe(true);

    // Llenar el formulario ANTES de crear la cuenta.
    await page.fill('input[name="title"]', "Bicicleta rodada 26");
    await page.fill('textarea[name="description"]', "Urbana, para trayectos cortos.");
    await page.fill('input[name="budget"]', "2500");
    await page.fill('input[name="deadline"]', "2027-01-15");
    await page.locator('label.busco-chip', { hasText: "Usado (medio)" }).click();
    await page.locator('label.busco-chip', { hasText: "Yo voy por él" }).click();
    await page.fill('textarea[name="criteria"]', "Frenos y luces funcionando.");

    // Punto 44: el diálogo ya no pide nombre de cuenta (cero formulario).
    await createBtn.click();
    const dialog = page.locator("dialog.demo-signup");
    await dialog.waitFor();
    expect(await dialog.getByRole("textbox").count()).toBe(0);
    expect(await dialog.innerText()).toContain("Crear tu cuenta");

    // Cancelar: el formulario y el botón quedan intactos.
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    expect(await page.locator("dialog.demo-signup").count()).toBe(0);
    expect(await page.locator('input[name="title"]').inputValue()).toBe("Bicicleta rodada 26");
    expect(await createBtn.isVisible()).toBe(true);

    // «Continuar»: crea la cuenta (comprador_xxxx) y publica en la misma pantalla.
    await createBtn.click();
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Continuar" }).click();
    await page.getByText("Se publicó tu búsqueda").waitFor();
    await page.getByRole("heading", { name: "Bicicleta rodada 26" }).waitFor();
    await page.getByText(/publicado por @comprador_/).waitFor();
    // La cuenta nueva queda seleccionada: el header muestra el usuario (8 letras) y
    // en su título está el handle completo (punto 46, ya no hay selector «Sin cuenta»).
    expect(await page.locator("#account-entry").getAttribute("title")).toMatch(/^@comprador_/);
    expect((await page.locator("#account-entry").innerText()).length).toBeLessThanOrEqual(8);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 70000);
