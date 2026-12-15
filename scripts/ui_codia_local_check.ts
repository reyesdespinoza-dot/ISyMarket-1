// End-to-end loopback wizard. All executables here are test doubles, no external login.
import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createApp } from "../src/api/server";
import { openDb } from "../src/core/db";
import { acceptFirstVisitNotice } from "./ui_accept_notice";

const root = mkdtempSync(join(tmpdir(), "studio-login-"));
const dbPath = join(root, "demo.sqlite");
const db = openDb(dbPath);
const out = process.argv[2];
if (out) mkdirSync(out);
const binaries = { codex: join(root, "codex"), claude: join(root, "claude"), grok: join(root, "grok") };
for (const path of Object.values(binaries)) writeFileSync(path, `#!/bin/sh
case "$1" in
  app-server) exec "${process.execPath}" --no-env-file run "${join(import.meta.dir, "../tests/fixtures/fake_codex_models.ts")}" ;;
  login|auth) test -d "$HOME/.codex" && test -d "$HOME/.claude" && test -d "$HOME/.grok" || exit 2
              test -z "$OPENAI_API_KEY$ANTHROPIC_API_KEY$XAI_API_KEY" || exit 3
              exit 0 ;;
esac
exec "${process.execPath}" --no-env-file run "${join(import.meta.dir, "../tests/fixtures/fake_agent_cli.ts")}" "$@"
`, { mode: 0o700 });

const app = createApp(db, { devSignup: true, webDir: join(import.meta.dir, "../src/web"),
  workbench: { dbPath, backends: [], operatorHandles: [], local: { desktop: false, binaries } } });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => app(req) });
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/brave-browser", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(server.url.origin + "/studio?conectar=1");
  await acceptFirstVisitNotice(page);
  const wizard = page.locator("#codia-dialog");
  const client = (provider: string) => wizard.locator('[data-provider="' + provider + '"]');
  await client("codex").waitFor();
  assert.equal(await wizard.locator("#cd-token").count(), 0);
  if (out) await page.screenshot({ path: join(out, "cuentas.png") });
  await page.setViewportSize({ width: 360, height: 740 });
  for (const provider of ["codex", "claude", "grok"]) {
    await client(provider).getByText("Conectar", { exact: true }).click();
    const code = await wizard.locator(".cd-pin").innerText();
    const command = await wizard.locator("code").innerText();
    const id = command.split(" ").at(-1)!;
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.equal(id.slice(-6).toUpperCase(), code);
    assert(await wizard.evaluate(w => w.scrollWidth <= w.clientWidth));
    const helper = Bun.spawn([process.execPath, "--no-env-file", "run", join(import.meta.dir, "codia-login.ts"), id], {
      env: { ISYMARKET_DB: dbPath, HOME: root, PATH: root + ":/usr/bin:/bin", OPENAI_API_KEY: "not-a-real-key" },
      stdin: new Blob([code + "\n"]), stderr: "pipe", stdout: "pipe",
    });
    assert.equal(await helper.exited, 0, await new Response(helper.stderr).text());
    const refresh = wizard.getByText("Comprobar ahora");
    if (await refresh.isVisible()) await refresh.click();
    await client(provider).getByText("Continuar", { exact: true }).waitFor();
    if (out) await page.screenshot({ path: join(out, provider + ".png") });
  }
  await client("claude").getByText("Usar", { exact: true }).click();
  assert.equal(await page.locator("#backend-select").inputValue(), "personal-claude");
  const models = page.locator("#model-toggle");
  const popup = page.locator("#model-menu");
  const effort = page.locator("#effort-toggle");
  await models.click();
  await popup.getByText("Claude · Sonnet", { exact: true }).click();
  await page.locator("#codia-memory").check();
  await page.reload();
  await page.waitForFunction(() => document.querySelector<HTMLSelectElement>("#backend-select")?.value === "personal-claude::sonnet");
  assert(await page.locator("#codia-memory").isChecked());
  await page.emulateMedia({ colorScheme: "dark" });
  await models.click();
  assert(await popup.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().top >= 0));
  await popup.getByText("GPT-6 Luna", { exact: true }).click();
  await effort.click();
  await popup.getByText("Alto", { exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Esfuerzo de razonamiento · Alto" }).waitFor();
  assert.equal(await models.innerText(), "GPT-6 Luna");
  // The picker must stay compact outside mobile media queries and in split view.
  const checkComposer = async (view: string) => {
    const composer = page.locator(".composer");
    if (out) await composer.screenshot({ path: join(out, "chat-" + view + ".png") });
    const layout = await composer.evaluate(form => {
      const bar = form.querySelector(".composer-bar")!;
      const icon = form.querySelector("#model-toggle svg:last-child")!;
      return { height: form.clientHeight, bar: bar.clientHeight, icon: icon.getBoundingClientRect().height,
        overflow: bar.scrollWidth - bar.clientWidth };
    });
    assert(layout.height < 200 && layout.bar <= 48 && layout.icon > 0 && layout.icon <= 20 && layout.overflow <= 1,
      view + " " + JSON.stringify(layout));
  };
  await checkComposer("movil");
  await models.click();
  if (out) await page.screenshot({ path: join(out, "modelos-movil.png") });
  await page.keyboard.press("Escape");
  assert(await models.evaluate(el => document.activeElement === el));
  await page.setViewportSize({ width: 1360, height: 900 });
  if (await page.locator("#shell").getAttribute("data-rail") === "closed") await page.locator("#open-rail").click();
  await checkComposer("escritorio");
  await page.locator("#explore-btn").click();
  await page.locator("#explore-menu").waitFor();
  await page.keyboard.press("Escape");
  await models.click();
  assert(await popup.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector(".composer")!.getBoundingClientRect().top));
  if (out) await page.screenshot({ path: join(out, "modelos.png") });
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await models.innerText(), "GPT-6.3 Astra");
  await effort.click();
  if (out) await page.screenshot({ path: join(out, "esfuerzo.png") });
  await popup.getByText("Medio", { exact: true }).click();
  // The browser must not replay events while a slow poll is outstanding.
  let pendingPolls = 0;
  let maxPolls = 0;
  await page.route("**/v1/agent-sessions/*?after=*", async route => {
    maxPolls = Math.max(maxPolls, ++pendingPolls);
    const response = await route.fetch();
    if (route.request().url().endsWith("after=0")) await Bun.sleep(900);
    pendingPolls--;
    await route.fulfill({ response });
  });
  const sessionRequest = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/agent-sessions"));
  const brief = "Mi tienda de discos. " + "Cambia el eslogan. ".repeat(150) + "prueba catálogo largo";
  await page.locator("#prompt").fill(brief);
  await page.locator("#send-btn").click();
  const request = (await sessionRequest).postDataJSON();
  assert.equal(request.task, brief);
  assert.equal(request.model, "gpt-6.3-astra");
  assert.equal(request.reasoning_effort, "medium");
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.getByText(/Listo \(site_get/).first().waitFor();
  if (await page.locator("#shell").getAttribute("data-rail") === "closed") await page.locator("#open-rail").click();
  assert.equal(maxPolls, 1);
  assert.equal(await page.locator(".trace-step").count(), 36);
  assert.equal(await page.locator(".agent-avatar").textContent(), "CoDiA");
  await checkComposer("preview");
  await models.click();
  if (out) await page.screenshot({ path: join(out, "modelos-preview.png") });
  await popup.getByText("Gestionar cuentas").click();
  await client("claude").getByText("Desvincular").click();
  await client("claude").getByText("Conectar").waitFor();
  assert.equal(await page.locator('#backend-select option[value^="personal-claude"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log("OK pairing, isolation, mobile, reload, model selection, edits via real MCP, unlink");
} finally {
  await browser.close();
  server.stop(true);
  db.close();
}
