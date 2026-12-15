import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { FixtureBackend } from "../src/agents/workbench";
import { harness } from "./helpers";
import { acceptFirstVisitNotice } from "../scripts/ui_accept_notice";

test("Studio keeps each photo group independent and accepts a replacement without another agent turn", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web`,
    workbench: { backends: [new FixtureBackend()], operatorHandles: [], dbPath: ":memory:" } });
  const u = await h.user("foto_studio");
  const provider = await u.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Panadería" });
  const providerId = provider.json.id;
  const { json: { id } } = await u.call("POST", "/v1/sites", { provider_id: providerId, slug: "luna-de-trigo", name: "Luna de Trigo" });
  const site = `/v1/sites/${id}`;
  await u.call("POST", site + "/products", { products: [{ sku: "PAN", name: "Bolillo", price_cents: 250 }] });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const media = await u.call("POST", site + "/media", { data_base64: png, filename: "pan.png", mime: "image/png" });
  expect(media.status).toBe(201);
  const candidate = { candidate_id: "pan", title: "Pan artesanal", publishable: true, local_media: true, source_url: media.json.url };
  const brief = "Crea mi catálogo. ".repeat(180) + "Mantén los precios.";
  const thread = [{ role: "user", text: brief }, {
    role: "agent", status: "FAILED", error: true, backend: "personal-codex", text: "TOO_MANY_STEPS: límite anterior",
    steps: [{ tool: "site_get", done: true }], photoPickers: [
      { targetRole: "hero", candidates: [candidate] }, { targetSku: "PAN", candidates: [candidate] },
    ],
  }];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => h.app(req) });
  const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, reducedMotion: "reduce", colorScheme: "dark" });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(server.url.origin + "/studio");
    await acceptFirstVisitNotice(page);
    await page.evaluate(data => localStorage.setItem("ism.studio.v1", JSON.stringify(data)), {
      account: { token: u.token, handle: "foto_studio", providerId }, activeSiteId: id, threads: { [id]: thread },
    });
    await page.reload();
    await page.getByText("Tarea interrumpida").waitFor();
    await page.getByText("Retomar encargo").click();
    expect(await page.locator("#prompt").inputValue()).toEndWith(brief);
    await page.locator("#prompt").fill("");
    const groups = page.locator(".photo-picker");
    const cover = groups.first();
    const product = groups.last();
    await cover.getByText("Usar foto", { exact: true }).click();
    await cover.locator(".photo-summary").waitFor();
    expect(await cover.innerText()).toContain("Portada principal");
    expect(await product.locator(".chat-photo-select").inputValue()).toBe("PAN");
    await page.reload();
    await cover.getByText("Cambiar").click();
    await cover.getByText("Minimizar").click();
    const input = product.locator("input[type=file]");
    await input.setInputFiles({ name: "pan.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await product.locator(".photo-summary").waitFor();
    await product.locator(".photo-drop:enabled").waitFor();
    const draft = (await u.call("GET", site)).json;
    expect(draft.products[0].image_url).toStartWith("/media/");
    expect(draft.products[0].price_cents).toBe(250);
    expect(draft.status).toBe("DRAFT");
    await page.reload();
    await product.getByText("Foto propia").waitFor();
    expect(await page.locator(".photo-summary").count()).toBe(2);
    if (process.env.STUDIO_CAPTURE) {
      await page.waitForLoadState("networkidle");
      await page.locator(".turn.agent").screenshot({ path: process.env.STUDIO_CAPTURE });
    }
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await product.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 30000);
