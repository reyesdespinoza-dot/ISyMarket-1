// Drives the real web UI in Chrome (playwright-core + system Chrome) through the FIXTURE payment flow.
// Setup goes through the API; every payment step is a click in the browser.
//   bun run scripts/ui_payment_check.ts [outDir]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";
import { openDb } from "../src/core/db";
import { createApp } from "../src/api/server";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { pinPaymentsMode, type PaymentsConfig } from "../src/payments/payments";

const out = process.argv[2] ?? join(import.meta.dir, "../evidence/phase2_ui");
mkdirSync(out, { recursive: true });
const payments: PaymentsConfig = { mode: "fixture", client: new FixturePeyClient(), webhookSecret: "whsec_" + Buffer.from("ui-check-secret-0123456789abcd").toString("base64"), accountOwnerHandle: "ana_musica", platformAuthorized: false, qrExpirationS: 900 };
const db = openDb(":memory:");
pinPaymentsMode(db, "fixture");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: createApp(db, { devSignup: true, payments, webDir: join(import.meta.dir, "../src/web") }) });
const base = `http://127.0.0.1:${server.port}`;
const api = async (method: string, path: string, token?: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r.json() as Promise<any>;
};

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const errors: string[] = [];
try {
  const buyer = await api("POST", "/v1/users", undefined, { handle: "cafeteria_luna" });
  const ana = await api("POST", "/v1/users", undefined, { handle: "ana_musica" });
  const prov = await api("POST", "/v1/providers", ana.token, { kind: "HUMAN", display_name: "Ana Música" });
  const task = await api("POST", "/v1/tasks", buyer.token, { title: "Jingle para Cafetería Luna", description: "30 s, tono cálido", budget_cents: 50000, deadline: "2026-12-20", deliverables: ["letra"], acceptance: { mode: "HUMAN", criteria: ["menciona Luna"] } });
  const bid = await api("POST", `/v1/tasks/${task.id}/bids`, ana.token, { provider_id: prov.id, amount_cents: 45000, eta_days: 3 });
  const c = await api("POST", `/v1/tasks/${task.id}/award`, buyer.token, { bid_id: bid.id });
  const th = c.versions[0].terms_hash;
  await api("POST", `/v1/contracts/${c.id}/sign`, buyer.token, { version: 1, terms_hash: th });
  await api("POST", `/v1/contracts/${c.id}/sign`, ana.token, { version: 1, terms_hash: th });
  const d = await api("POST", `/v1/contracts/${c.id}/deliveries`, ana.token, { content: "Luna, tu café de la mañana" });
  await api("POST", `/v1/deliveries/${d.delivery_id}/decision`, buyer.token, { decision: "ACCEPT", terms_hash: th });

  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${new URL(r.url()).pathname}`));
  await page.goto(base + "/");
  await acceptFirstVisitNotice(page);
  await page.evaluate(([t, id]) => {
    localStorage.setItem("ism.accounts", JSON.stringify({ cafeteria_luna: { token: t, id } }));
    localStorage.setItem("ism.current", "cafeteria_luna");
  }, [buyer.token, buyer.user.id]);
  await page.reload();
  await page.getByText("MODO PRUEBA").first().waitFor();
  await page.click("#account-entry");
  await page.getByRole("button", { name: /Mis contratos/ }).click();
  await page.click(".card.click");
  await page.getByRole("button", { name: "Pagar con QR CoDi" }).click();
  await page.locator("img.qr").waitFor();
  await page.screenshot({ path: join(out, "1_qr.png"), fullPage: true });
  await page.getByRole("button", { name: "Simular pago del banco (modo prueba)" }).click();
  await page.getByText("Pago confirmado por pey (").waitFor();
  await page.screenshot({ path: join(out, "2_confirmed.png"), fullPage: true });
  const pays = await api("GET", `/v1/contracts/${c.id}/payments`, buyer.token);
  const contract = await api("GET", `/v1/contracts/${c.id}`, buyer.token);
  const result = pays[0]?.status === "CONFIRMED" && contract.status === "CLOSED" && errors.length === 0 ? "PASS" : "FAIL";
  writeFileSync(join(out, "result.json"), JSON.stringify({ run: "phase2_ui_fixture", at: new Date().toISOString(), result, payment: pays[0]?.status, contract: contract.status, console_errors: errors }, null, 2) + "\n");
  console.log(`${result} payment=${pays[0]?.status} contract=${contract.status} console_errors=${errors.length} -> ${out}`);
  if (result !== "PASS") process.exitCode = 1;
} finally {
  await browser.close();
  server.stop(true);
}
