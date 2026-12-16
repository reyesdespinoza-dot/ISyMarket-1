// S11: hostile payloads in every user-controlled field, rendered by the real web UI in Chrome.
// PASS = no payload executes (window.__xss stays unset, no dialog), payloads are shown as literal
// text, CSP header present, no console errors other than CSP reports of blocked inline code.
//   bun run scripts/ui_xss_check.ts [outDir]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";
import { openDb } from "../src/core/db";
import { createApp } from "../src/api/server";

const out = process.argv[2] ?? join(import.meta.dir, "../evidence/security/xss");
mkdirSync(out, { recursive: true });
const P = {
  img: `<img src=x onerror="window.__xss='img'">`,
  script: `<script>window.__xss='script'</script>`,
  svg: `"><svg onload="window.__xss='svg'">`,
  js: `javascript:window.__xss='href'`,
  tpl: "${window.__xss='tpl'}{{constructor.constructor('window.__xss=1')()}}",
  style: `<style>*{background:url("javascript:window.__xss='css'")}</style>`,
};
const all = Object.values(P).join(" ");
const db = openDb(":memory:");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: createApp(db, { devSignup: true, webDir: join(import.meta.dir, "../src/web") }) });
const base = `http://127.0.0.1:${server.port}`;
const api = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r.json() as Promise<any>;
};
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
const dialogs: string[] = [];
const report: Record<string, unknown> = { payloads: P };
let verdict = "FAIL";
try {
  const buyer = await api("POST", "/v1/users", undefined, { handle: "buyer_xss" });
  const seller = await api("POST", "/v1/users", undefined, { handle: "seller_xss" });
  const prov = await api("POST", "/v1/providers", seller.token, { kind: "HUMAN", display_name: P.img + P.svg, bio: all, capabilities: ["x"] });
  await api("POST", "/v1/services", seller.token, { provider_id: prov.id, title: P.script, description: all, price_cents: 1000, delivery_days: 1, validation_mode: "HUMAN" });
  const task = await api("POST", "/v1/tasks", buyer.token, { title: P.img, description: all, budget_cents: 50000, deadline: "2026-12-20", deliverables: [P.svg, P.js], acceptance: { mode: "HUMAN", criteria: [P.script, P.tpl] }, constraints: P.style });
  const bid = await api("POST", `/v1/tasks/${task.id}/bids`, seller.token, { provider_id: prov.id, amount_cents: 45000, eta_days: 3, message: all });
  const c = await api("POST", `/v1/tasks/${task.id}/award`, buyer.token, { bid_id: bid.id });
  const th = c.versions[0].terms_hash;
  await api("POST", `/v1/contracts/${c.id}/sign`, buyer.token, { version: 1, terms_hash: th });
  await api("POST", `/v1/contracts/${c.id}/sign`, seller.token, { version: 1, terms_hash: th });
  await api("POST", `/v1/contracts/${c.id}/deliveries`, seller.token, { content: all, filename: "x.html", note: all });
  // a second task that stays OPEN, so the market list and the task page render the payloads too
  const open = await api("POST", "/v1/tasks", buyer.token, { title: P.img, description: all, budget_cents: 50000, deadline: "2026-12-20", deliverables: [P.svg, P.js], acceptance: { mode: "HUMAN", criteria: [P.script, P.tpl] }, constraints: P.style });
  await api("POST", `/v1/tasks/${open.id}/bids`, seller.token, { provider_id: prov.id, amount_cents: 45000, eta_days: 3, message: all });

  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
  page.on("dialog", async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const resp = await page.goto(base + "/");
  await acceptFirstVisitNotice(page);
  report.csp = resp?.headers()["content-security-policy"] ?? null;
  await page.evaluate(([t, id]) => {
    localStorage.setItem("ism.accounts", JSON.stringify({ buyer_xss: { token: t, id } }));
    localStorage.setItem("ism.current", "buyer_xss");
  }, [buyer.token, buyer.user.id]);
  await page.reload();
  await page.locator(".card.click").first().waitFor({ timeout: 8000 });
  await page.screenshot({ path: join(out, "1_market.png"), fullPage: true });
  const marketText = await page.locator("#view").innerText();
  await page.locator(".card.click").first().click();
  await page.getByText("Ofertas").waitFor();
  await page.screenshot({ path: join(out, "2_task.png"), fullPage: true });
  const taskText = await page.locator("#view").innerText();
  await page.click("#account-entry");
  await page.getByRole("button", { name: /Mis contratos/ }).click();
  await page.locator(".card.click").first().click();
  await page.getByRole("button", { name: "Ver contenido (no confiable)" }).click();
  await page.locator("pre.untrusted").waitFor();
  await page.screenshot({ path: join(out, "3_delivery.png"), fullPage: true });
  const contractText = await page.locator("#view").innerText();
  await page.waitForTimeout(500);
  const xss = await page.evaluate(() => (window as any).__xss ?? null);
  const injected = await page.evaluate(() => ({ scripts: document.querySelectorAll("#view script").length, imgs: document.querySelectorAll("#view img").length, svgs: document.querySelectorAll("#view svg").length, styles: document.querySelectorAll("#view style").length, links: document.querySelectorAll("#view a[href^='javascript']").length }));
  report.window_xss = xss;
  report.dialogs = dialogs;
  report.injected_elements = injected;
  report.literal_text_seen = { market: marketText.includes(P.img), task: taskText.includes(P.script) && taskText.includes(P.svg), delivery: contractText.includes(P.style) };
  report.console_errors = errors;
  const ok = xss === null && dialogs.length === 0 && Object.values(injected).every((n) => n === 0) && Object.values(report.literal_text_seen as object).every(Boolean) && !!report.csp && errors.length === 0;
  verdict = ok ? "PASS" : "FAIL";
} catch (e) {
  report.exception = String(e);
  report.console_errors = errors;
  report.dialogs = dialogs;
} finally {
  await browser.close();
  server.stop(true);
}
report.verdict = verdict;
writeFileSync(join(out, "result.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(verdict === "PASS" ? 0 : 1);
