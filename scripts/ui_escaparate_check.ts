// Run locally with an in-memory store. Optional argument: new directory for screenshots.
import { strict as assert } from "node:assert";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { harness } from "../tests/helpers";
import { acceptFirstVisitNotice } from "./ui_accept_notice";

const out = process.argv[2];
if (out) mkdirSync(out);
const h = harness(undefined, { webDir: join(import.meta.dir, "../src/web"),
  workbench: { dbPath: ":memory:", backends: [], operatorHandles: [], codia: {
    id: "agtch_localtest", pollMs: 1, request: async (_url, init) => {
      const headers = new Headers(init.headers);
      if (headers.get("authorization") !== "Bearer fake-studio-test-only") return new Response(null, { status: 401 });
      return init.method === "POST"
        ? Response.json({ agent_trigger_run_id: "apirun_test" }, { status: 202 })
        : Response.json({ id: "apirun_test", api_trigger_id: "agtch_localtest", status: "completed" });
    },
  } },
});
const account = await h.user("escaparate");
const provider = await account.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Jacaranda" });
const store = await account.call("POST", "/v1/sites", {
  provider_id: provider.json.id, name: "Jacaranda", slug: "jacaranda", tagline: "Flores de temporada",
});
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => h.app(req) });
const url = server.url.origin;
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  headless: true, args: ["--enable-unsafe-swiftshader"] });
try {
  const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: "reduce" });
  const errors: string[] = [];
  const files: string[] = [];
  p.on("pageerror", err => errors.push(err.message));
  p.on("request", req => files.push(new URL(req.url()).pathname));
  p.setDefaultTimeout(15000);
  async function picture(name: string) {
    await p.evaluate(() => document.fonts.ready);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflows");
    if (out) await p.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
  }

  // Even a stalled marketplace request must not block the cover or consent.
  let releaseFeed!: () => void;
  const gate = new Promise<void>(resolve => { releaseFeed = resolve; });
  await p.route("**/v1/tasks", async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  await p.goto(url + "/");
  await acceptFirstVisitNotice(p);
  await p.locator(".im-caption").waitFor();
  await p.waitForFunction(() => document.querySelector<HTMLImageElement>(".im-print img")?.naturalWidth);
  await p.getByText("Cargando encargos y servicios…").waitFor();
  releaseFeed();
  await p.locator(".im-market-head").waitFor();
  await picture("inicio");
  assert.equal(files.filter(path => path === "/font-fraunces-text.woff2").length, 1);
  assert(!files.includes("/font-fraunces.woff2"));
  assert(!files.includes("/showcase.js"));
  assert(!files.includes("/colecciones.js"));
  await p.getByText("Flores", { exact: true }).first().click();
  await p.getByText("Ver catálogo 3D", { exact: true }).click();
  await p.locator(".im-print .vitrina.ready").waitFor();
  assert(files.includes("/colecciones.js"));
  assert.equal(await p.locator(".im-choices [aria-pressed=true]").innerText(), "Flores");
  assert.equal(await p.locator(".im-print .vitrina").getAttribute("data-mode"), "3d:estático");
  await picture("catalogo-3d");
  await p.getByText("Ver ilustración", { exact: true }).click();
  await p.setViewportSize({ width: 360, height: 880 });
  await picture("movil");
  await p.getByText("Discos", { exact: true }).first().click();
  await p.locator(".im-caption a").click();
  await p.locator('#preview-stage[data-theme="technical-dark"]').waitFor({ state: "attached" });
  console.log("OK React gallery, on-demand WebGL with reduced motion, mobile style link");

  await p.setViewportSize({ width: 1360, height: 900 });
  const patched = () => p.waitForResponse(r => r.url().endsWith("/document/patch") && r.request().method() === "POST");
  const initial = patched();
  await p.locator("#f-name").fill("Café Sol");
  await p.locator("#f-giro").fill("Panad");
  await p.locator("#f-giro-options [role=option]").first().click();
  await p.locator("#f-wa").fill("5500000000");
  await p.locator("#f-email").fill("sol@example.test");
  await p.locator("#next-btn").click();
  await p.locator('#preview-stage[data-theme="technical-dark"]').waitFor();
  assert.equal((await initial).status(), 201);
  const recolor = patched();
  await p.getByText("Cálido artesanal", { exact: true }).click();
  await p.getByRole("button", { name: "Tienda local", exact: true }).click();
  const frame = p.frameLocator("#live-preview-frame");
  await frame.locator(".print-cover").waitFor();
  const chosenArt = await p.locator(".market-art-grid [aria-pressed=true] img").getAttribute("src");
  assert(chosenArt);
  await p.waitForFunction(src => document.querySelector<HTMLIFrameElement>("#live-preview-frame")?.srcdoc.includes(src), chosenArt);
  const changed = await recolor;
  assert.equal(changed.status(), 201);
  const doc = (await changed.json()).document;
  assert.equal(doc.tokens["color-bg"], "#faf7f2");
  await picture("modo-facil");

  const chooser = p.waitForEvent("filechooser");
  await p.getByRole("button", { name: "Agregar foto de portada" }).click();
  await (await chooser).setFiles(join(import.meta.dir, "../src/web/codi-logo-oficial.png"));
  const upload = patched();
  await p.getByRole("button", { name: "Guardar foto", exact: true }).click();
  const updated = await upload;
  assert.equal(updated.status(), 201);
  const hero = (document: { root: { children: Array<{ id: string; props: { image_url: string } }> } }) =>
    document.root.children.find(n => n.id === "hero_main")!.props;
  assert.match(hero((await updated.json()).document).image_url, /^\/media\//);
  await frame.locator("figure.cover img").waitFor();
  await p.reload();
  await p.locator("#next-btn").click();
  await frame.locator("figure.cover img").waitFor();
  const removed = patched();
  await p.getByRole("button", { name: "Quitar foto de portada", exact: true }).click();
  assert.equal(hero((await (await removed).json()).document).image_url, "");
  await frame.locator(".print-cover").waitFor();
  console.log("OK saved palette, custom cover upload and restore illustration");
  await p.goto(url + "/facil?estilo=technical-dark");
  assert.equal(await p.locator("#f-name").inputValue(), "Café Sol");
  assert.equal(await p.locator("#preview-stage").getAttribute("data-theme"), "editorial-luxury");
  console.log("OK Modo Fácil presets and saved draft take precedence on resume");

  await p.evaluate(({ token, id, providerId }) => {
    localStorage.setItem("ism.studio.v1", JSON.stringify({ account: { token, handle: "Jacaranda", providerId }, activeSiteId: id }));
  }, { token: account.token, id: store.json.id, providerId: provider.json.id });
  await p.goto(url + "/facil?editar=1&site=" + store.json.id);
  await p.getByRole("link", { name: "Edita tu página con CoDiA" }).waitFor();
  await p.frameLocator("#live-preview-frame").getByText("Jacaranda", { exact: true }).first().waitFor();
  await picture("editar-codia");
  await p.getByRole("link", { name: "Edita tu página con CoDiA" }).click();
  await p.getByRole("heading", { name: "CoDiA Diseñador" }).waitFor();
  assert.equal(new URL(p.url()).searchParams.get("site"), store.json.id);
  assert.match(await p.locator(".welcome-sub").innerText(), /Jacaranda/);
  await p.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("ism.studio.v1")!);
    localStorage.setItem("ism.studio.v1", JSON.stringify({ ...saved, activeSiteId: "otra-pestana" }));
  });
  await p.reload();
  await p.getByRole("heading", { name: "CoDiA Diseñador" }).waitFor();
  assert.match(await p.locator(".welcome-sub").innerText(), /Jacaranda/);
  console.log("OK CoDiA handoff selects the requested store over a stale tab");
  await p.locator("#connect-codia").click();
  const wizard = p.locator("#codia-dialog");
  await wizard.getByRole("button", { name: "3. Tu token" }).click();
  await picture("token-personal");
  await wizard.locator("#cd-token").fill("fake-studio-test-only");
  await wizard.getByRole("button", { name: "Probar y guardar" }).click();
  await wizard.getByText(/aceptó la prueba/).waitFor();
  assert(!await p.evaluate(() => JSON.stringify(localStorage).includes("fake-studio-test-only")));
  await wizard.getByText("Terminar").click();
  await p.reload();
  await p.locator("#prompt").waitFor();
  assert.equal(await p.locator("#backend-select").inputValue(), "codia");
  await p.locator(".starter").first().click();
  assert.match(await p.locator("#prompt").inputValue(), /portada/);
  await p.locator("#send-btn").click();
  await p.getByText(/No se detectó una revisión nueva/).first().waitFor();
  await p.locator("#codia-account").click();
  await wizard.getByText("Desconectar", { exact: true }).click();
  await wizard.getByText(/Token retirado/).waitFor();
  await wizard.getByText("Cerrar", { exact: true }).click();
  console.log("OK personal CoDiA setup, reconnect, prompt, status and disconnect with mock ChatGPT");
  if (await p.locator("#shell").getAttribute("data-artifact") !== "open") await p.locator("#toggle-artifact").click();
  await p.locator("#tab-templates").click();
  const search = p.getByRole("searchbox", { name: "Buscar plantillas" });
  await search.waitFor();
  const cards = p.locator("#templates-view .tpl-grid").first().locator(".tpl-card");
  const total = await cards.count();
  assert(total > 1);
  await p.waitForFunction(() => document.querySelector<HTMLImageElement>("#templates-view .tpl-preview-thumb img")?.naturalWidth);
  await picture("studio");
  const title = await cards.first().locator("h4").innerText();
  await search.fill("sin resultados 1234");
  assert.equal(await cards.count(), 0);
  await search.fill(title.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  assert.equal(await cards.first().locator("h4").innerText(), title);
  await cards.first().locator(".tpl-preview-thumb").click();
  await p.frameLocator("#preview-frame").locator("h1").first().waitFor();
  await picture("plantilla");
  await p.locator('#templates-view button', { hasText: "Volver a plantillas" }).click();
  await search.waitFor();
  await p.locator("#tab-editor").click();
  await p.frameLocator("#editor-frame").locator("[data-shop-hero] .print-cover").waitFor();

  const base = "/v1/sites/" + store.json.id;
  const products = [{ sku: "ROSA", name: "Ramo de rosas", price_cents: 24000 },
    { sku: "SOL", name: "Girasoles", price_cents: 15000 }];
  await account.call("POST", base + "/products", { products });
  const published = await account.call("POST", base + "/publish", {});
  assert(published.status < 300, "Publish in the isolated test database");
  await p.goto(url + "/s/jacaranda/");
  await p.locator("[data-shop-hero] .print-cover").waitFor();
  assert.equal(await p.locator(".ism-card").count(), 2);
  await picture("floreria");
  await p.setViewportSize({ width: 360, height: 820 });
  await picture("floreria-movil");
  await p.locator(".ism-card .ism-btn-sm").first().click();
  await p.getByRole("button", { name: "Agregar Ramo de rosas" }).waitFor();
  console.log("OK Studio editor, server storefront at 1360 and 360, SKU to checkout");
  await p.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
  await p.goto(url + "/");
  await p.getByText("Ver catálogo 3D", { exact: true }).click();
  await p.locator(".im-print .vitrina[data-mode='flat:memoria baja']").waitFor();
  await p.getByText("Vista 2D", { exact: true }).waitFor();
  console.log("OK 2D fallback with low reported memory");
  assert.deepEqual(errors, []);
  console.log("OK Studio catalog, " + total + " published designs, search, empty state and preview");
} finally {
  await browser.close();
  server.stop(true);
  h.db.close();
}
