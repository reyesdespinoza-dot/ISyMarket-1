// Drives the "Mi negocio" onboarding in Chrome (playwright-core + system Chrome), FIXTURE assistant:
//   describe the business -> assistant proposes -> merchant reviews and creates the draft ->
//   preview (v1) -> publish v1 -> spec changes -> preview + publish v2 -> roll back to v1.
// The assistant is the deterministic fixture model (no AI, no network). Materialization runs in the
// real bwrap sandbox. Account/provider setup goes through the API; the merchant only clicks.
//   bun run scripts/ui_onboarding_check.ts [outDir]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";
import { openDb } from "../src/core/db";
import { createApp } from "../src/api/server";
import { FixtureSiteModel } from "../src/commerce/assistant";

const out = process.argv[2] ?? join(import.meta.dir, "../evidence/phase4_onboarding");
mkdirSync(out, { recursive: true });
const db = openDb(":memory:");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: createApp(db, { devSignup: true, siteModel: new FixtureSiteModel(), webDir: join(import.meta.dir, "../src/web") }) });
const base = `http://127.0.0.1:${server.port}`;
const api = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json()) as any };
};
const DESC = "Panadería La Espiga. Pan de dulce recién hecho todos los días en Coyoacán.\nConcha - $14\nCuernito - $16\nPedidos al 5587654321";

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const checks: Record<string, unknown> = {};
try {
  const u = (await api("POST", "/v1/users", undefined, { handle: "espiga" })).json;
  await api("POST", "/v1/providers", u.token, { kind: "HUMAN", display_name: "La Espiga" });

  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  // Runs in every page of the context, the sandboxed previews included: there it must (and does) fail,
  // which is recorded as a check instead of a console error.
  await ctx.addInitScript(([handle, token, id]) => {
    try {
      localStorage.setItem("ism.accounts", JSON.stringify({ [handle]: { token, id } }));
      localStorage.setItem("ism.current", handle);
    } catch {
      (window as any).__storageBlocked = origin === "null";
    }
  }, ["espiga", u.token, u.user.id]);
  const page = await ctx.newPage();
  const watch = (p: typeof page) => {
    p.on("pageerror", (e) => errors.push(String(e)));
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    p.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${new URL(r.url()).pathname}`));
  };
  watch(page);
  await page.goto(base + "/");
  await acceptFirstVisitNotice(page);
  await page.locator("#nav-business").click();
  if (await page.locator("#seller-panel").isVisible()) await page.locator("#seller-panel").click();
  await page.getByText("Prefiero armarla paso a paso", { exact: true }).click();

  // 1. describe -> proposal fills the form
  await page.getByLabel("Describe tu negocio").fill(DESC);
  await page.getByRole("button", { name: "Proponer mi sitio" }).click();
  await page.getByText("Productos propuestos").waitFor();
  checks.proposed_name = await page.locator('#site-form input[name="name"]').inputValue();
  checks.proposed_slug = await page.locator('#site-form input[name="slug"]').inputValue();
  checks.proposed_theme = await page.locator('#site-form select[name="theme"]').inputValue();
  checks.fixture_label_shown = await page.getByText("asistente de prueba").isVisible();
  checks.sites_after_proposal = (db.query("SELECT count(*) AS n FROM sites").get() as { n: number }).n;
  await page.screenshot({ path: join(out, "1_proposal.png"), fullPage: true });

  // 2. the merchant creates the draft
  await page.getByRole("button", { name: "Crear sitio (borrador)" }).click();
  // Auditoría 390: el editor ya no titula con el nombre del sitio; el encabezado es
  // «Editar tienda» y el nombre queda en el tagline del hero.
  await page.getByRole("heading", { name: "Editar tienda" }).waitFor();
  checks.created_name_shown = await page.locator(".site-hero .tagline", { hasText: "Panadería La Espiga" }).isVisible();
  checks.status_after_create = (db.query("SELECT status FROM sites").get() as { status: string }).status;
  checks.products_saved = (db.query("SELECT count(*) AS n FROM site_products WHERE active = 1").get() as { n: number }).n;

  // 3. preview v1 (popup), publish it
  const [pv1] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Generar vista previa" }).first().click()]);
  watch(pv1);
  await pv1.waitForLoadState();
  checks.preview_v1_url = new URL(pv1.url()).pathname.replace(/spv_[A-Za-z0-9_-]+/, "spv_…");
  checks.preview_v1_has_name = (await pv1.content()).includes("Panadería La Espiga");
  checks.preview_opaque_origin_storage_blocked = await pv1.evaluate(() => (window as any).__storageBlocked === true);
  checks.public_before_publish = (await fetch(base + `/s/${checks.proposed_slug}/`)).status;
  await pv1.screenshot({ path: join(out, "2_preview_v1.png"), fullPage: false });
  await pv1.close();
  await page.getByRole("button", { name: "Publicar versión 1", exact: true }).click();
  await page.locator("dialog.confirm").getByRole("button", { name: /^Publicar versión/ }).click();
  await page.locator(".chip.live", { hasText: "En línea" }).first().waitFor();
  checks.public_after_v1 = (await (await fetch(base + `/s/${checks.proposed_slug}/`)).text()).includes("Panadería La Espiga");

  // 4. v2 with a new name, publish, then roll back to v1 from the panel
  const siteId = (db.query("SELECT id FROM sites").get() as { id: string }).id;
  const spec = (await api("GET", `/v1/sites/${siteId}`, u.token)).json.spec;
  await api("POST", `/v1/sites/${siteId}/spec`, u.token, { ...spec, name: "La Espiga · v2" });
  await page.locator("#nav-business").click();
  if (await page.locator("#seller-panel").isVisible()) await page.locator("#seller-panel").click();
  // Since the dashboard redesign, «Mi negocio» opens the store dashboard; the editor is one click away.
  await page.getByRole("button", { name: "Abrir editor" }).click();
  // Punto 19: las copias (y su vista previa) se crean en Más opciones → Historial →
  // «Guardar copia nueva»; el hero sólo ofrece publicar cuando hay copia pendiente.
  await page.getByText("Más opciones", { exact: true }).click();
  await page.locator("details.more-options").getByRole("button", { name: "Historial" }).click();
  const [pv2] = await Promise.all([page.waitForEvent("popup"), page.locator("dialog.historial").getByRole("button", { name: "Guardar copia nueva" }).click()]);
  watch(pv2);
  await pv2.waitForLoadState();
  checks.preview_v2_has_new_name = (await pv2.content()).includes("La Espiga · v2");
  checks.live_still_v1_during_preview = !(await (await fetch(base + `/s/${checks.proposed_slug}/`)).text()).includes("La Espiga · v2");
  await pv2.close();
  // «Guardar copia nueva» re-ruta el editor: el Historial se cierra solo (cleanup de
  // ruta) y el hero muestra «Publicar versión 2» con la copia pendiente.
  await page.getByRole("button", { name: "Publicar versión 2", exact: true }).click();
  await page.locator("dialog.confirm").getByRole("button", { name: "Publicar versión 2", exact: true }).click();
  await page.getByText("v2 publicada").waitFor();
  checks.public_after_v2 = (await (await fetch(base + `/s/${checks.proposed_slug}/`)).text()).includes("La Espiga · v2");
  await page.screenshot({ path: join(out, "3_versions.png"), fullPage: true });
  // Punto 19: el regreso a v1 pasa por Más opciones → Historial → «Recuperar» en la
  // Copia 1 (sólo aparece en copias que estuvieron en línea).
  await page.getByText("Más opciones", { exact: true }).click();
  await page.locator("details.more-options").getByRole("button", { name: "Historial" }).click();
  await page.locator("dialog.historial").getByRole("button", { name: "Recuperar", exact: true }).click();
  await page.locator("dialog.confirm").getByRole("button", { name: "Recuperar la copia 1", exact: true }).click();
  await page.getByText("De vuelta a la copia 1").waitFor();
  const after = await (await fetch(base + `/s/${checks.proposed_slug}/`)).text();
  checks.public_after_rollback_is_v1 = after.includes("Panadería La Espiga") && !after.includes("La Espiga · v2");
  checks.deploys = (db.query("SELECT group_concat(action, ',') AS a FROM (SELECT action FROM site_deploys ORDER BY created_at, id)").get() as { a: string }).a;
  await page.screenshot({ path: join(out, "4_rolled_back.png"), fullPage: true });

  const ok =
    checks.proposed_name === "Panadería La Espiga" && checks.proposed_slug === "panaderia-la-espiga" && checks.proposed_theme === "clean-commerce" && checks.fixture_label_shown === true &&
    checks.sites_after_proposal === 0 && checks.status_after_create === "DRAFT" && checks.products_saved === 2 && checks.created_name_shown === true &&
    checks.preview_v1_has_name === true && checks.preview_opaque_origin_storage_blocked === true && checks.public_before_publish === 404 && checks.public_after_v1 === true &&
    checks.preview_v2_has_new_name === true && checks.live_still_v1_during_preview === true && checks.public_after_v2 === true &&
    checks.public_after_rollback_is_v1 === true && checks.deploys === "PUBLISH,PUBLISH,ROLLBACK" && errors.length === 0;
  const result = ok ? "PASS" : "FAIL";
  writeFileSync(join(out, "result.json"), JSON.stringify({ run: "phase4_onboarding_ui_fixture", at: new Date().toISOString(), result, checks, console_errors: errors }, null, 2) + "\n");
  console.log(`${result} ${JSON.stringify(checks)} console_errors=${JSON.stringify(errors)} -> ${out}`);
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
  server.stop(true);
}
