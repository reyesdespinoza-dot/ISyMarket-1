// bun run scripts/build_pages.ts && bun run scripts/ui_pages_check.ts [dist-pages]
// Replay the static project site under its real subpath, with no Bun API or external requests.
import { strict as assert } from "node:assert";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";

const root = resolve(process.argv[2] || "dist-pages");
const prefix = "/ISyMarket/";
const files = new Set(Array.from(new Bun.Glob("**/*").scanSync({ cwd: root, onlyFiles: true }), path => path.replaceAll("\\", "/")));
assert(files.has("index.html") && files.has("pages_demo_shim.js"), "Build Pages before testing");
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    const rel = path.slice(prefix.length) + (path.endsWith("/") ? "index.html" : "");
    if (path.startsWith(prefix) && files.has(rel)) return new Response(Bun.file(join(root, rel)));
    return new Response(null, { status: 404 });
  },
});
const home = new URL(prefix, server.url).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome" });
try {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, reducedMotion: "reduce" });
  ctx.setDefaultTimeout(12000);
  const errors: string[] = [];
  ctx.on("page", p => p.on("pageerror", e => errors.push(e.message)));
  ctx.on("response", res => { if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname); });
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === server.url.origin) return route.continue();
    errors.push("External request " + url.origin);
    return route.abort();
  });
  const page = await ctx.newPage();
  await page.goto(home);
  await page.locator(".consent-kicker", { hasText: "Modo prueba" }).waitFor();
  await page.getByRole("button", { name: "Aviso de privacidad", exact: true }).click();
  const notice = page.locator(".consent-doc");
  await notice.waitFor();
  assert.match(await notice.innerText(), /demo|prueba/i);
  assert.doesNotMatch(await notice.innerText(), /En corto|pendiente de aprobación/i);
  await page.locator(".consent-doc-back").click();
  await acceptFirstVisitNotice(page);
  assert.equal(await page.locator(".im-video-note").count(), 0);
  await page.locator(".im-caption a").waitFor();
  const styleLink = await page.locator(".im-caption a").evaluate(a => (a as HTMLAnchorElement).href);
  assert.equal(styleLink, home + "facil.html?estilo=editorial-luxury&arte=coffee");
  await page.locator("main .im-access").filter({ hasText: "Comprar" }).click();
  await page.locator(".store-browse-kind").filter({ hasText: "Productos" }).click();
  await page.locator(".store-directory-link").filter({ hasText: "Tacos Doña Lupe" }).click();
  await page.waitForURL(home + "tienda.html?slug=tacos-lupe");
  await page.goto(home);
  await page.locator("a.im-access.is-create").click();
  await page.waitForURL(home + "descubre.html");
  console.log("OK home, consent and CoDIA entry");

  // A delayed audio track must never gate typing or replace a live input.
  let releaseAudio!: () => void;
  const delayed = new Promise<void>(resolve => { releaseAudio = resolve; });
  await page.route(/\/voz\/q-slogan\.wav(\?.*)?$/, async route => { await delayed; await route.abort(); });
  await page.evaluate(() => localStorage.setItem("ism.descubre.progress.v2",
    JSON.stringify({ qIndex: 1, answers: { what: "Pan dulce" } })));
  await page.reload();
  const slogan = page.getByRole("textbox", { name: /eslogan/ });
  await page.locator(".dz-write-now:visible, [data-dz-dictation]:visible:enabled").first().waitFor();
  if (await page.locator(".dz-write-now").isVisible()) await page.locator(".dz-write-now").click();
  await slogan.fill("Recién horneado", { timeout: 3000 });
  const original = await slogan.elementHandle();
  await page.getByRole("button", { name: "Volver a escuchar", exact: true }).click();
  await slogan.focus();
  releaseAudio();
  await page.waitForFunction(() => document.querySelector(".codia-core")?.getAttribute("data-state") === "rest");
  assert(await original.evaluate(el => el === document.activeElement));
  assert.equal(await slogan.inputValue(), "Recién horneado");
  await page.getByRole("button", { name: "Prefiero escribir" }).click();
  await slogan.press("Enter");
  const businessName = page.getByRole("textbox", { name: /llama tu negocio/ });
  await businessName.fill("La Espiga");
  await page.getByRole("button", { name: "Activar voz" }).click();
  assert.equal(await businessName.inputValue(), "La Espiga");
  await page.getByRole("button", { name: "Prefiero escribir" }).click();
  await businessName.press("Enter");
  await page.getByPlaceholder(/Cinco dígitos/).waitFor();
  console.log("OK immediate typing, stable input, replay, silent mode and voice reactivation");

  // A current draft must win over v1 without shifting the question index.
  await page.evaluate(() => {
    localStorage.setItem("ism.descubre.progress.v1", JSON.stringify({ qIndex: 1, answers: { what: "Viejo" } }));
    localStorage.setItem("ism.descubre.progress.v2", JSON.stringify({ qIndex: 3, answers: { what: "Pan dulce" } }));
  });
  await page.reload();
  const cp = page.getByPlaceholder(/Cinco dígitos/);
  await page.getByRole("button", { name: "Activar voz" }).waitFor();
  await cp.fill("06000");
  await cp.press("Enter");
  await page.locator(".dz-echo-text").filter({ hasText: /Cuauhtémoc/ }).waitFor();
  await page.locator(".dz-echo-actions").getByRole("button", { name: "Corregir", exact: true }).click();
  await page.getByRole("button", { name: "No sé mi código postal" }).click();
  await page.getByLabel("Estado", { exact: true }).selectOption({ index: 1 });
  const municipio = page.getByLabel("Municipio o alcaldía", { exact: true });
  const estado = page.getByLabel("Estado", { exact: true });
  assert(await municipio.isEnabled());
  assert.equal(await municipio.getAttribute("size"), "4");
  await page.getByRole("searchbox", { name: "Buscar estado" }).fill("mexico");
  await estado.selectOption({ label: "México" });
  const findTown = page.getByRole("searchbox", { name: /Buscar municipio/ });
  await findTown.fill("mexical");
  await findTown.press("Enter");
  assert.equal(await municipio.inputValue(), "Mexicaltzingo");
  await findTown.fill("");
  assert.equal(await municipio.inputValue(), "Mexicaltzingo");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await municipio.locator("option").count() > 1);
  await municipio.selectOption({ index: 1 });
  await estado.selectOption({ label: "Ciudad de México" });
  assert.equal(await municipio.inputValue(), "");
  assert(await page.getByRole("button", { name: "Continuar", exact: true }).isDisabled());
  assert.equal(await estado.inputValue(), "09");
  assert.equal(await municipio.inputValue(), "");
  await municipio.selectOption({ label: "Cuauhtémoc" });
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByText(/Cuauhtémoc, Ciudad de México/).first().waitFor();
  await page.locator(".dz-echo-actions").getByRole("button", { name: "Sí", exact: true }).click();
  const zone = await page.evaluate(() => JSON.parse(localStorage.getItem("ism.descubre.progress.v2")!).answers.zone);
  assert.equal(zone.municipio, "Cuauhtémoc");
  assert.equal(zone.estado, "Ciudad de México");
  console.log("OK v2 draft, persistent region lists and municipality search");
  await page.getByRole("textbox", { name: /te compra normalmente/ }).fill("Vecinos");
  await page.locator("#dz-confirm").click();
  await page.locator(".dz-echo-actions").getByRole("button", { name: "Sí", exact: true }).click();
  await page.getByRole("button", { name: "Activar voz" }).click();
  await page.getByRole("button", { name: "Efectivo", exact: true }).click();
  await page.locator(".dz-hear-opt").first().click();
  assert(await page.locator(".dz-hear-opt").count() > 0);
  assert.equal(await page.locator('.dz-chip[aria-pressed="true"]').innerText(), "Efectivo");
  console.log("OK listening to a payment choice preserves the selection");

  await page.evaluate(zone => localStorage.setItem("ism.descubre.progress.v2", JSON.stringify({
    qIndex: 6, answers: { zone, what: "Pan dulce", name: "Pan del Barrio", goals: ["vender"], payments: ["efectivo"] },
  })), zone);
  await page.reload();
  await page.locator("#dz-confirm").click();
  await page.locator("#f-wa:focus").waitFor();
  assert.equal(new URL(page.url()).pathname, "/ISyMarket/facil.html");
  const editedId = new URL(page.url()).searchParams.get("site");
  assert(editedId);
  assert.equal(await page.locator("#f-name").inputValue(), "Pan del Barrio");
  assert.equal(await page.locator("#f-giro").inputValue(), "Pan dulce");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("ism.studio.v1")!).account.name), "Pan del Barrio");
  await page.locator("#f-email").fill("tienda@example.test");
  await page.locator("#f-wa").fill("5500000000");
  await page.locator("#next-btn").click();
  await page.locator("#next-btn").click();
  await page.locator("#add-products-batch-btn").click();
  await page.fill(".batch-item input[maxlength='80']", "Bolillo");
  await page.fill(".batch-item input[inputmode=decimal]", "5");
  await page.selectOption(".batch-item select", { index: 2 });
  await page.fill(".batch-item input[type=number]", "12");
  await page.fill(".batch-item input[maxlength='64']", "PRIVADO-12");
  await page.locator(".batch-catalog").getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator("#publish-now-btn").click();
  await page.getByRole("button", { name: "Sí, publicar", exact: true }).click();
  await page.getByRole("link", { name: "Administrar mi tienda" }).click();
  await page.locator('[data-edit-section="productos"]').click();
  assert.match(await page.locator(".product-row").innerText(), /PRIVADO-12/);
  await page.locator('[data-edit-section="perfil"]').click();
  const [shop] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("button", { name: "Ver mi tienda", exact: true }).click(),
  ]);
  await shop.locator("#site-link", { hasText: "Pan del Barrio" }).waitFor();
  assert(shop.url().startsWith(home + "tienda.html?slug=pan-del-barrio"));
  assert.equal(await shop.locator("#back-link").evaluate(a => (a as HTMLAnchorElement).href), home + "#comprar");
  await shop.getByRole("button", { name: "Agregar Bolillo" }).waitFor();
  assert.match(await shop.locator("#contacto").innerText(), /tienda@example.test/);
  assert.doesNotMatch(await shop.locator("body").innerText(), /PRIVADO-12/);
  const publicCatalog = await shop.evaluate(async () => {
    const slug = new URL(location.href).searchParams.get("slug");
    return (await fetch("/v1/public/stores/" + slug)).json();
  });
  assert.equal(publicCatalog.products[0].name, "Bolillo");
  assert.doesNotMatch(JSON.stringify(publicCatalog), /seller_sku|PRIVADO-12/);
  await shop.close();
  console.log("OK create, open Editar by sections, save as published and view the store");
  const designer = page.getByRole("link", { name: "Edita tu página con CoDiA" });
  await designer.waitFor();
  for (const width of [320, 390, 768, 990, 1360, 360]) {
    await page.setViewportSize({ width, height: 780 });
    assert(await page.locator(".top-bar").evaluate(el => el.scrollWidth <= el.clientWidth), `Header at ${width}px`);
    assert(await designer.isVisible());
  }
  await designer.click();
  await page.getByRole("heading", { name: "CoDiA Diseñador" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("site"), editedId);
  assert.match(await page.locator(".welcome-sub").innerText(), /Pan del Barrio.*aún no está conectado/);
  await page.locator("#toggle-artifact").click();
  const preview = page.frameLocator("#preview-frame");
  await preview.locator("h1", { hasText: "Pan del Barrio" }).waitFor();
  assert.doesNotMatch(await page.locator("#preview-frame").getAttribute("sandbox") || "", /allow-same-origin/);
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.reload();
  await preview.locator("h1", { hasText: "Pan del Barrio" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Tacos Doña Lupe/ }).count(), 0);
  await preview.locator("h1", { hasText: "Pan del Barrio" }).waitFor();
  assert.equal(await preview.getByText("Taco al pastor", { exact: true }).count(), 0);
  console.log("OK Studio shows the selected storefront inside its sandbox on mobile and desktop");
  await page.getByRole("link", { name: "Volver a Modo Fácil" }).click();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.locator("#pf-save-btn").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("site"), editedId);
  console.log("OK CoDiA Designer opens the same store and returns to edit mode");

  await page.getByRole("link", { name: "Editor visual" }).click();
  const editor = page.frameLocator("#editor-frame");
  await editor.locator("h1").first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get("site"), editedId);
  assert.equal(await page.locator("#tab-editor").getAttribute("aria-selected"), "true");
  await page.setViewportSize({ width: 1440, height: 900 });
  const blocks = editor.locator(".ism-page > [data-node-id]");
  const order = () => blocks.evaluateAll(list => list.map(el => el.getAttribute("data-node-id")));
  assert.deepEqual((await order()).slice(0, 3), ["header_main", "hero_main", "catalog_grid"]);
  await editor.locator("h1").first().click();
  await page.locator("#editor-floating-bar").getByRole("button", { name: "Bajar sección" }).click();
  await page.locator("#editor-stage[aria-busy=false]").waitFor();
  await page.reload();
  await editor.locator("h1").first().waitFor();
  assert.deepEqual((await order()).slice(0, 3), ["header_main", "catalog_grid", "hero_main"]);
  await page.locator("#editor-toolbar").getByRole("button", { name: "Deshacer" }).click();
  await page.locator("#editor-stage[aria-busy=false]").waitFor();
  assert.deepEqual((await order()).slice(0, 3), ["header_main", "hero_main", "catalog_grid"]);
  await page.setViewportSize({ width: 1650, height: 1280 });
  const catalog = editor.locator('[data-node-id="catalog_grid"]');
  await catalog.dragTo(editor.locator('[data-node-id="hero_main"]'), {
    sourcePosition: { x: 12, y: 22 }, targetPosition: { x: 55, y: 20 },
  });
  await editor.locator(".ism-page > [data-node-id='catalog_grid']:nth-child(2)").waitFor();
  const title = editor.locator("h1").first();
  await title.dblclick();
  await title.fill("Pan recién horneado");
  await title.press("Enter");
  await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>("#editor-frame")?.srcdoc.includes("Pan recién horneado"));
  await page.reload();
  await editor.locator("h1", { hasText: "Pan recién horneado" }).waitFor();
  assert.deepEqual((await order()).slice(0, 3), ["header_main", "catalog_grid", "hero_main"]);
  await page.locator("#tab-preview").click();
  await preview.locator(".ism-page h1", { hasText: "Pan recién horneado" }).waitFor();
  await page.getByRole("link", { name: "Volver a Modo Fácil" }).click();
  await page.frameLocator("#live-preview-frame").locator("h1", { hasText: "Pan recién horneado" }).waitFor();
  console.log("OK visual editor, mobile entry, reorder, undo, drag, inline text, reload and both previews on Pages");
  await page.setViewportSize({ width: 360, height: 780 });

  await page.goto(home + "tienda.html?slug=tacos-lupe");
  await page.getByRole("button", { name: "Agregar Taco al pastor" }).click();
  await page.getByRole("button", { name: "Pedir y pagar" }).click();
  await page.waitForURL(/tienda\.html\?order=/);
  const orderUrl = page.url();
  await page.getByRole("button", { name: /Pagar con CoDi/ }).click();
  await page.locator('img[alt^="Código QR CoDi"]').waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Abre la app de tu banco/i);
  await page.locator("#back-link").click();
  await page.getByRole("link", { name: /Volver al pedido/ }).click();
  await page.waitForURL(orderUrl);
  await page.getByRole("button", { name: "Simular pago (modo prueba)" }).click();
  await page.getByText("Pago simulado · modo prueba", { exact: true }).first().waitFor();
  const checkReceipt = async () => {
    assert.equal(await page.locator("#toast.error").count(), 0, await page.locator("#toast").innerText());
  };
  await checkReceipt();
  await page.getByRole("button", { name: "Recibo de prueba (JSON)" }).waitFor();
  for (const ext of ["PNG", "JSON"]) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: new RegExp(ext) }).click(),
    ]);
    assert(download.suggestedFilename().endsWith("." + ext.toLowerCase()));
    assert.equal(await download.failure(), null);
    await checkReceipt();
    assert(await page.getByRole("button", { name: new RegExp(ext) }).isEnabled());
  }
  console.log("OK order, return, simulated CoDi and both receipt formats");

  // Use the seeded merchant in a fresh profile, independent of the onboarding draft.
  const seller = await browser.newPage({ viewport: { width: 360, height: 780 }, reducedMotion: "reduce" });
  seller.setDefaultTimeout(15000);
  seller.on("pageerror", e => errors.push(e.message));
  await seller.route("**/*", route => route.request().url().startsWith(home) ? route.continue() : route.abort());
  await seller.goto(home);
  await acceptFirstVisitNotice(seller);
  await seller.locator(".im-access").filter({ hasText: "Quiero vender" }).click();
  await seller.getByRole("button", { name: "Retomar mi tienda" }).click();
  await seller.getByText("Abrir su panel y pedidos").first().click();
  await seller.getByRole("button", { name: /Abrir caja/ }).first().click();
  const tab = (name: string) => seller.getByRole("tab", { name: new RegExp(name) });
  if (await tab("Mi clientela").count()) {
    await tab("Mi clientela").click();
    await seller.locator(".cl-add summary").click();
    await seller.getByLabel("Nombre o apodo de la clienta").fill("Rosa");
    await seller.getByRole("button", { name: "Guardar clienta" }).click();
    const rosa = seller.getByRole("button", { name: /Rosa/ });
    await rosa.first().waitFor();
    await tab("Caja y pedidos").click();
    const add = seller.getByRole("button", { name: "Agregar Taco al pastor al ticket" });
    await add.click();
    await add.click();
    await seller.getByLabel("¿A quién le anotas la venta?").selectOption({ label: "Rosa" });
    await seller.getByRole("button", { name: "Anotar en su cuenta" }).click();
    await seller.getByText(/Anotado en la libreta/).first().waitFor();
    await tab("Mi clientela").click();
    await rosa.first().click();
    const total = seller.locator(".cl-total.money");
    await total.waitFor();
    assert.match(await total.innerText(), /50[.]00/);
    const cobrar = seller.getByRole("button", { name: "Cobrar", exact: true });
    await cobrar.click();
    await seller.getByRole("spinbutton").fill("20");
    await cobrar.click();
    await seller.locator(".cl-charge img.qr").waitFor();
    await seller.locator(".cl-charge").getByText("Simular pago (modo prueba)").click();
    await seller.getByText("Volver a la libreta").click();
    await seller.getByText("Pedir abono", { exact: true }).waitFor();
    assert.match(await total.innerText(), /30[.]00/);
    await seller.goto(home);
    await seller.locator(".im-access").filter({ hasText: /Mi tienda/i }).click();
    await seller.getByRole("button", { name: /Abrir caja/ }).first().click();
    await tab("Mi clientela").click();
    await rosa.first().click();
    await total.waitFor();
    assert.match(await total.innerText(), /30[.]00/);
    console.log("OK Caja, Mi clientela, 50 MXN on account and 20 MXN partial payment");
  } else {
    await tab("Caja y pedidos").waitFor();
    assert.equal(await seller.getByText("Anotar en su cuenta").count(), 0);
    console.log("OK Caja without credit controls while Mi clientela is disabled");
  }

  await seller.goto(home + "studio.html");
  const easy = seller.getByRole("link", { name: "Modo Fácil", exact: true }).first();
  await easy.waitFor();
  assert.equal(await seller.locator("#prompt").isVisible(), false);
  await easy.click();
  await seller.waitForURL(home + "facil.html");
  await seller.locator("#f-name").fill("Pan de prueba");
  await seller.locator("#f-giro").fill("Panad");
  await seller.locator("#f-giro-options [role=option]").first().click();
  await seller.locator("#f-wa").fill("5500000000");
  await seller.locator("#f-email").fill("ventas@example.test");
  await seller.locator("#next-btn").click();
  const art = seller.getByRole("button", { name: "Tienda local", exact: true });
  await art.click();
  const expectedCover = await art.locator("img").getAttribute("src");
  await seller.locator("#next-btn").click();
  await seller.locator("#add-product-btn").click();
  await seller.locator("#p-name").fill("Concha de vainilla");
  await seller.locator("#p-price").fill("18");
  await seller.locator("#p-stock").fill("5");
  await seller.getByRole("button", { name: "Guardar producto" }).click();
  await seller.locator("#publish-now-btn").click();
  const confirm = seller.getByRole("button", { name: "Sí, publicar" });
  await confirm.waitFor();
  assert(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await confirm.click();
  const localLink = seller.getByRole("link", { name: "Abrir aquí" });
  await localLink.waitFor();
  const target = await localLink.evaluate(a => (a as HTMLAnchorElement).href);
  assert(target.startsWith(home + "tienda.html?slug=pan-de-prueba"));
  assert.equal(await seller.getByRole("button", { name: /Copiar enlace/ }).count(), 0);
  await seller.goto(target);
  await seller.getByRole("button", { name: "Agregar Concha de vainilla" }).waitFor();
  await seller.locator('.shop-cover[data-theme="editorial-luxury"] img').waitFor();
  assert(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await seller.locator(".shop-cover img").getAttribute("src"), expectedCover);
  await seller.locator(".shop-cover img").evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await seller.locator(".shop-cover .shop-name").innerText(), "Pan de prueba");
  assert.deepEqual(errors, []);
  console.log("OK Studio fallback, 360px publication and browser-only catalog");
} finally {
  await browser.close();
  server.stop(true);
}
