// Punto 10 («Barra inferior para móvil»): QA aislado de la barra #tabbar.
// Levanta la app real con BD :memory: + pagos de fixture (nada se publica afuera,
// ningún pago real) y la abre en Chrome a 320/360/390 px. Comprueba, sin abrir nada:
//   · Portada: las 4 pestañas (Inicio·Comprar·Busco·Mi negocio) visibles y rotuladas,
//     pestaña activa marcada (`aria-current` + filete), sin desborde horizontal.
//   · Un toque por sección: cada pestaña navega en 1 clic y la marca se mueve.
//   · Teclado: al enfocar un campo la barra se aparta (html.tabbar-kb) y regresa al salir.
//   · Savebar del editor: nunca queda debajo de la barra (la barra la levanta encima).
//   · Menú superior intacto: abre y muestra lo secundario (Mis contratos).
//   · Escritorio (1280 px): la barra no existe (display none) y nada cambia.
//   CHROME="...chrome.exe" bun run scripts/ui_tabbar_check.ts [outDir]
// outDir por omisión: ../nav-movil-qa (al lado del repo, junto a RESULTADO.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { harness } from "../tests/helpers";

const OUT = process.argv[2] ?? join(import.meta.dir, "../../nav-movil-qa");
const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
mkdirSync(OUT, { recursive: true });

type Row = { id: string; ok: boolean; detail: string };
const results: Row[] = [];
const check = (id: string, ok: boolean, detail = "") => {
  results.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}${detail ? " — " + detail : ""}`);
};

const h = harness({
  mode: "fixture", client: new FixturePeyClient(),
  webhookSecret: "whsec_" + Buffer.from("isymarket-tabbar-qa-secret").toString("base64"),
  accountOwnerHandle: "tabqa", platformAuthorized: false, qrExpirationS: 900,
}, { webDir: join(import.meta.dir, "../src/web") });
const merchant = await h.user("tabqa");
const prov = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Barra QA" });
const site = await merchant.call("POST", "/v1/sites", {
  provider_id: prov.json.id, slug: "barra-qa", name: "Barra QA",
  tagline: "Fixture del QA de la barra", about: "Sólo pruebas.",
  theme: "clean-commerce", accent: "#e85d04",
  contact: { whatsapp: "5512345678", email: "qa@example.mx", address: "Calle 5 #12" },
});
await merchant.call("POST", `/v1/sites/${site.json.id}/products`, { products: [{ sku: "QA", name: "Producto QA", price_cents: 1500, category: "Varios" }] });
await merchant.call("POST", `/v1/sites/${site.json.id}/publish`);

const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  // Un solo mundo por ancho: sesión sembrada (mismo mecanismo que los tests del repo),
  // dialogues auto-aceptados (el leaveGuard del editor pregunta al salir) y página
  // sin errores de consola: la barra no puede romper el arranque.
  const mkPage = async (width: number, height = 720) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await page.addInitScript(({ token, id, current, consentVersion }) => {
      localStorage.setItem("ism.current", current);
      localStorage.setItem("ism.accounts", JSON.stringify({ [current]: { token, id } }));
      localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
    }, { token: merchant.token, id: merchant.id, current: "tabqa", consentVersion: CONSENT_VERSION });
    return { context, page, errors };
  };
  const overflow = (page: any) => page.evaluate(() => {
    const de = document.documentElement;
    return { sw: de.scrollWidth, vw: de.clientWidth, worse: [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > de.clientWidth + 1).slice(0, 3).map((el) => el.className || el.tagName) };
  });
  const activeTab = (page: any) => page.evaluate(() => document.querySelector("#tabbar button[aria-current='page']")?.textContent?.trim() ?? null);
  const tabbarBox = (page: any) => page.evaluate(() => {
    const t = document.querySelector("#tabbar");
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: r.x, top: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight };
  });

  const TABS = ["Inicio", "Comprar", "Busco", "Mi negocio"];
  for (const width of [320, 360, 390]) {
    const { context, page, errors } = await mkPage(width);
    const tag = `${width}px`;
    try {
      // ---- Portada sin abrir nada ----
      await page.goto(server.url.href);
      await page.locator("#tabbar").waitFor();
      const labels = (await page.locator("#tabbar button").allTextContents()).map((s) => s.trim());
      check(`[${tag}] portada: 4 pestañas rotuladas en orden`, JSON.stringify(labels) === JSON.stringify(TABS), labels.join("·"));
      const box = await tabbarBox(page);
      check(`[${tag}] portada: barra fija al pie, ancho completo`, !!box && Math.abs(box.x) < 1 && Math.abs(box.w - width) < 1, `x=${box?.x} w=${box?.w}`);
      check(`[${tag}] portada: alto táctil ≥44px`, !!box && box.h >= 44, `h=${box?.h}`);
      const btns = await page.locator("#tabbar button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
      const allInside = btns.every((r: any) => r.left >= -0.5 && r.right <= width + 0.5);
      check(`[${tag}] portada: pestañas enteras dentro del viewport (sin cortes)`, allInside, btns.map((r: any) => Math.round(r.left) + ".." + Math.round(r.right)).join(" "));
      // etiqueta (no el icono): el span de texto manda
      const labelPx = await page.locator('#tabbar button[data-view="publish"] span:last-child').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      check(`[${tag}] portada: etiqueta legible (≥11px)`, labelPx >= 11, `${labelPx}px`);
      check(`[${tag}] portada: Inicio marcado activo (aria-current)`, (await activeTab(page)) === "Inicio", await activeTab(page));
      const ov0 = await overflow(page);
      check(`[${tag}] portada: sin desborde horizontal`, ov0.sw <= ov0.vw, `sw=${ov0.sw} vw=${ov0.vw}`);
      await page.screenshot({ path: join(OUT, `portada-${width}.png`) });

      // ---- Portada → Busco en 1 toque ----
      await page.locator('#tabbar button[data-view="publish"]').click();
      await page.waitForFunction(() => document.body.innerText.includes("Publicar"));
      check(`[${tag}] 1 toque Portada→Busco`, true, `ruta activa=${await activeTab(page)}`);
      check(`[${tag}] Busco: marca en la pestaña`, (await activeTab(page)) === "Busco", await activeTab(page));
      const ov1 = await overflow(page);
      check(`[${tag}] Busco: sin desborde horizontal`, ov1.sw <= ov1.vw, `sw=${ov1.sw} vw=${ov1.vw}`);
      await page.screenshot({ path: join(OUT, `busco-${width}.png`) });

      // ---- Comprar + teclado ----
      await page.locator('#tabbar button[data-view="stores"]').click();
      await page.locator(".store-browse-kind").first().waitFor();
      await page.locator(".store-browse-kind", { hasText: "Productos" }).click();
      await page.locator(".store-browse-filter input[type=search]").waitFor();
      check(`[${tag}] 1 toque a Comprar (paso tipo→lista)`, (await activeTab(page)) === "Comprar", await activeTab(page));
      // Teclado: al enfocar el filtro la barra se aparta; al salir vuelve.
      await page.locator(".store-browse-filter input[type=search]").click();
      await page.waitForTimeout(80);
      const kbOn = await page.evaluate(() => document.documentElement.classList.contains("tabbar-kb") && getComputedStyle(document.querySelector("#tabbar")!).display === "none");
      await page.screenshot({ path: join(OUT, `teclado-${width}.png`) });
      await page.locator(".page-head, h2, h1").first().click();
      await page.waitForTimeout(500);
      const kbOff = await page.evaluate(() => !document.documentElement.classList.contains("tabbar-kb") && getComputedStyle(document.querySelector("#tabbar")!).display !== "none");
      check(`[${tag}] teclado: barra apartada al escribir y de vuelta al salir`, kbOn && kbOff, `on=${kbOn} off=${kbOff}`);
      const ov2 = await overflow(page);
      check(`[${tag}] Comprar: sin desborde horizontal`, ov2.sw <= ov2.vw, `sw=${ov2.sw} vw=${ov2.vw}`);
      await page.screenshot({ path: join(OUT, `comprar-${width}.png`) });

      // ---- Mi negocio + savebar del editor ----
      await page.locator('#tabbar button[data-view="business"]').click();
      await page.getByRole("group", { name: "Acciones de tu tienda" }).waitFor();
      check(`[${tag}] 1 toque a Mi negocio`, (await activeTab(page)) === "Mi negocio", await activeTab(page));
      // Las cifras se muestran al desplegar el resumen, incluso sin pedidos.
      await page.locator("summary", { hasText: "Resumen de ventas" }).click();
      await page.getByText("Cobrado en modo prueba").waitFor();
      await page.screenshot({ path: join(OUT, `negocio-${width}.png`) });
      await page.getByRole("button", { name: "Abrir editor" }).click();
      await page.getByRole("tab", { name: /Catálogo/ }).click();
      await page.getByRole("button", { name: "Agregar producto" }).click();
      const sb = page.locator(".savebar:not([hidden])");
      await sb.waitFor();
      // Sale del campo (blur directo: el mismo focusout) para volver a pintar la barra y medir.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.waitForTimeout(500);
      const geom = await page.evaluate(() => {
        const save = document.querySelector(".savebar:not([hidden])")?.getBoundingClientRect();
        const bar = document.querySelector("#tabbar")?.getBoundingClientRect();
        return { saveTop: save?.top ?? -1, saveBottom: save?.bottom ?? -1, barTop: bar?.top ?? -1 };
      });
      check(`[${tag}] savebar visible, encima de la barra (no tapada)`, geom.saveBottom <= geom.barTop + 1, `save..${Math.round(geom.saveBottom)} < barra↑${Math.round(geom.barTop)}`);
      await page.screenshot({ path: join(OUT, `savebar-${width}.png`) });
      const ov3 = await overflow(page);
      check(`[${tag}] Mi negocio/editor: sin desborde horizontal`, ov3.sw <= ov3.vw, `sw=${ov3.sw} vw=${ov3.vw}`);

      // ---- Menú superior sigue mandando en lo secundario ----
      // (los items de sección del menú son <button>, no <a>)
      await page.locator("#menu-toggle").click();
      await page.locator('#app-menu button[data-view="contracts"]', { hasText: "Mis contratos" }).waitFor();
      const menuOk = await page.locator("#app-menu").isVisible();
      check(`[${tag}] Menú abre con lo secundario (Mis contratos)`, menuOk);
      await page.screenshot({ path: join(OUT, `menu-${width}.png`) });

      check(`[${tag}] cero errores de página`, errors.length === 0, errors.join(" | ").slice(0, 300));
    } finally {
      await context.close();
    }
  }

  // ---- Escritorio: la barra no existe y nada se movió ----
  const { context: dctx, page: dpage, errors: derrors } = await mkPage(1280, 800);
  try {
    await dpage.goto(server.url.href);
    await dpage.locator("#cover-title").waitFor();
    const desk = await dpage.evaluate(() => ({
      tabbar: getComputedStyle(document.querySelector("#tabbar")!).display,
      navViews: Array.from(document.querySelectorAll<HTMLButtonElement>("nav.main button"), b => b.dataset.view).join(","),
      padBottom: getComputedStyle(document.querySelector("main#view")!).paddingBottom,
    }));
    check("[1280px] escritorio: barra escondida (display:none)", desk.tabbar === "none", desk.tabbar);
    check("[1280px] escritorio: menú superior íntegro con servicios", desk.navViews === "market,publish,contracts,business,provider", desk.navViews);
    const pb = parseFloat(desk.padBottom);
    check("[1280px] escritorio: sin redefiniciones de padding de la barra", pb < 40, `${desk.padBottom}`);
    const ov = await overflow(dpage);
    check("[1280px] escritorio: sin desborde horizontal", ov.sw <= ov.vw, `sw=${ov.sw} vw=${ov.vw}`);
    await dpage.screenshot({ path: join(OUT, "escritorio-1280.png") });
    check("[1280px] cero errores de página", derrors.length === 0, derrors.join(" | ").slice(0, 300));
  } finally {
    await dctx.close();
  }
} finally {
  await browser.close();
  server.stop(true);
  h.db.close();
}

const failing = results.filter((r) => !r.ok);
writeFileSync(join(OUT, "tabbar_qa.json"), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
console.log(`\n${results.length - failing.length}/${results.length} comprobaciones OK — evidencia en ${OUT}`);
if (failing.length) process.exit(1);
