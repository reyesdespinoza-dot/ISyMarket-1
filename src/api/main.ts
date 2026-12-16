import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb } from "../core/db";
import { AnchorLog, AuditSigner } from "../core/anchor";
import { createApp, MAX_REQUEST_BODY_BYTES, parseFrameAncestors } from "./server";
import { abortReapedRuns, reapOrphanRuns } from "../worker/runs";
import { heartbeatInstance, INSTANCE_HEARTBEAT_MS, registerInstance } from "../core/instance";
import { sandboxAvailable } from "../worker/sandbox";
import { builderHealthy, builderSocket } from "../commerce/build";
import { hostingFromEnv } from "../commerce/hosting";
import { draftModelFromEnv } from "../commerce/assistant";
import { createConverseAdapter } from "../commerce/conversation";
import { ttsConfigFromEnv, prewarmTts } from "./codia_tts";
import { abortReapedSessions, reapOrphanSessions, workbenchFromEnv } from "../agents/workbench";
import { expireDueProposals } from "../commerce/inventory_approval";
import { FixturePeyClient } from "../payments/fixture_pey";
import { HttpPeyClient } from "../payments/pey_client";
import { pinPaymentsMode, type PaymentsConfig, type PaymentsMode } from "../payments/payments";
import { parseProviderPayoutKyc } from "../payments/payout_policy";
import { linqFromEnv, linqTick } from "../channels/linq_agent";

const dbPath = process.env.ISYMARKET_DB ?? "data/isymarket.sqlite";
if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const port = Number(process.env.PORT ?? 8787);
const hostname = process.env.HOST ?? "127.0.0.1";
const devSignup = process.env.ISYMARKET_DEV_SIGNUP === "1";

const mode = (process.env.PEY_MODE ?? "off") as PaymentsMode;
if (!["off", "fixture", "live"].includes(mode)) throw new Error("PEY_MODE must be off, fixture or live");
const webhookSecret = process.env.PEY_WEBHOOK_SECRET || (mode === "fixture" ? "whsec_" + Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64") : "");
if (mode === "live" && (!process.env.PEY_API_KEY || !webhookSecret.startsWith("whsec_"))) throw new Error("live mode needs PEY_API_KEY and PEY_WEBHOOK_SECRET");
const payments: PaymentsConfig = {
  mode,
  pauseNewLinks: process.env.ISYMARKET_PAUSE_NEW_LINKS === "1",
  client: mode === "live" ? new HttpPeyClient(process.env.PEY_API_KEY!, process.env.PEY_BASE_URL ?? "https://api.pey.mx") : mode === "fixture" ? new FixturePeyClient() : null,
  webhookSecret,
  accountOwnerHandle: process.env.PEY_ACCOUNT_OWNER_HANDLE ?? null,
  platformAuthorized: process.env.PEY_PLATFORM_AUTHORIZED_5_4 === "1",
  payoutKyc: parseProviderPayoutKyc(process.env.PEY_PROVIDER_KYC_JSON),
  qrExpirationS: Math.max(360, Number(process.env.PEY_QR_EXPIRATION_S ?? 900)),
};
pinPaymentsMode(db, mode);
// SB7: the ICP route is opt-in and refuses to start until a SANDBOXED runtime is wired (none is today).
if (process.env.ISYMARKET_ICP_ENABLE === "1") throw new Error("ISYMARKET_ICP_ENABLE=1: no sandboxed inference runtime is wired (SB7); refusing to start");
// F10: register this process before reaping, so its liveness is visible to other processes on the same database.
registerInstance(db);
const orphans = reapOrphanRuns(db);
if (orphans) console.error(`closed ${orphans} worker run(s) orphaned by a previous crash`);

// Site publishing and worker runs need bwrap; without it they fail closed. Say so at start.
// With ISYMARKET_BUILDER_SOCKET, site builds go to the builder sidecar instead (docker-compose.yml).
const sandbox = (await sandboxAvailable()) ? "ok" : "unavailable";
const sock = builderSocket();
const builder = sock
  ? ((await builderHealthy(sock)) ? "socket-ok" : "socket-down")
  : process.env.ISYMARKET_LEGACY_WEBBENCH === "1"
    ? "local-bwrap"
    : "document-ir-native";
const hosting = hostingFromEnv();
const siteModel = draftModelFromEnv();
// Fase 1 de #27: voz Dalia para el eco dinámico (off por defecto; ver src/api/codia_tts.ts).
const tts = ttsConfigFromEnv();
prewarmTts(tts); // worker Dalia listo desde el arranque: el primer eco no espera a Python
const workbench = workbenchFromEnv(process.env, dbPath);
const orphanSessions = reapOrphanSessions(db);
if (orphanSessions) console.error(`closed ${orphanSessions} agent session(s) left running by a previous process`);
// Expired inventory proposals: once at start, then every 10 minutes (never keeps the process alive).
const sweepProposals = () => { try { const n = expireDueProposals(db); if (n) console.error(`expired ${n} inventory proposal(s)`); } catch (e) { console.error("inventory proposal sweep failed:", e); } };
sweepProposals();
setInterval(sweepProposals, 10 * 60_000).unref();
// F10: heartbeat, then close work whose owner stopped beating (a crashed sibling process). Never keeps the process alive.
setInterval(() => {
  try {
    heartbeatInstance(db);
    // Revival check first: if siblings reaped our work while we were frozen, stop executing it.
    const lost = abortReapedRuns(db) + abortReapedSessions(db);
    if (lost) console.error(`aborted ${lost} run(s)/session(s) that another process closed while this one was unresponsive`);
    const r = reapOrphanRuns(db);
    const ss = reapOrphanSessions(db);
    if (r || ss) console.error(`closed ${r} run(s) and ${ss} session(s) owned by a process that stopped heartbeating`);
  } catch (e) {
    console.error("instance heartbeat failed:", e);
  }
}, INSTANCE_HEARTBEAT_MS).unref();
if (workbench.backends.some((b) => b.operatorOnly) && !["127.0.0.1", "localhost", "::1"].includes(hostname))
  throw new Error("operator-only agent backends (codex, claude-code, agy) run on loopback only: set HOST=127.0.0.1");
// Behind Caddy/nginx every request comes from the proxy: without this, one client's failed logins
// or shop requests would rate-limit everyone. Only enable it when a proxy you control sits in front.
const trustProxy = process.env.ISYMARKET_TRUST_PROXY === "1";
const corsOrigins = (process.env.ISYMARKET_CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const isAiStudioPreview = /^ais-(dev|pre)-/.test(process.env.K_SERVICE ?? "");
const frameAncestors = parseFrameAncestors(process.env.ISYMARKET_FRAME_ANCESTORS, { allowAiStudioPreview: isAiStudioPreview });
const converseAdapter = createConverseAdapter(process.env);
// F07: anchor the audit head outside the database. The key and the anchor file default next to the database; put
// ISYMARKET_AUDIT_ANCHOR_FILE on other storage (or ship it off the host) so a database edit cannot reach it.
const memoryDb = dbPath === ":memory:";
const auditSigner = memoryDb ? AuditSigner.ephemeral() : AuditSigner.fromFile(process.env.ISYMARKET_AUDIT_KEY_FILE ?? join(dirname(dbPath), "audit-anchor.key"));
const anchorPath = process.env.ISYMARKET_AUDIT_ANCHOR_FILE ?? (memoryDb ? "" : join(dirname(dbPath), "audit-anchors.jsonl"));
const anchorLog = anchorPath && anchorPath !== "off" ? new AnchorLog(anchorPath) : null;
if (anchorLog) {
  const c = anchorLog.check(db, auditSigner.publicKeys());
  // Loud, not fatal: refusing to start would turn a tampered database into an outage; /v1/audit/verify reports ok=false.
  if (!c.ok) console.error(`AUDIT ANCHOR MISMATCH: ${c.failures.length} anchor(s) in ${anchorPath} no longer match the database`, JSON.stringify(c.failures));
  const anchorTick = () => { try { anchorLog.anchor(db, auditSigner); } catch (e) { console.error("audit anchor write failed:", e); } };
  anchorTick();
  setInterval(anchorTick, Number(process.env.ISYMARKET_AUDIT_ANCHOR_INTERVAL_S ?? 60) * 1000).unref();
  // A clean stop anchors the final head; otherwise events since the last tick would be uncovered after a restart.
  // Only a hard kill (SIGKILL, power loss) leaves up to one interval of events outside the file.
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => { anchorTick(); process.exit(0); });
}
// Pedidos por iMessage (Linq). Apagado salvo LINQ_MODE=fixture|live. Cada 20 s cuenta a los clientes
// lo que pasó con sus pedidos (propuesta de la tienda, pago confirmado por Pey, listo) y vacía la cola.
const linq = linqFromEnv(process.env, dbPath);
if (linq?.mode === "fixture" && payments.mode === "live") throw new Error("Linq fixture requires PEY_MODE=fixture or off");
if (linq) {
  const linqDeps = { db, linq, pay: payments, publicUrl: process.env.ISYMARKET_PUBLIC_URL ?? null };
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    linqTick(linqDeps)
      .catch((e) => console.error("linq follow-up failed:", e instanceof Error ? e.name : "error"))
      .finally(() => (busy = false));
  }, 20_000).unref();
}
const app = createApp(db, { devSignup, payments, hosting, siteModel, converseAdapter, tts, frameAncestors, workbench, webDir: join(import.meta.dir, "../web"), publicUrl: process.env.ISYMARKET_PUBLIC_URL ?? null, demoStoreSlug: process.env.ISYMARKET_DEMO_STORE_SLUG ?? null, videoUrl: process.env.ISYMARKET_VIDEO_URL ?? null, videoEmbed: process.env.ISYMARKET_VIDEO_EMBED === "1", corsOrigins, trustProxy, auditAnchor: { signer: auditSigner, log: anchorLog }, linq });
process.once("exit", () => app.close());
const server = Bun.serve({ port, hostname, maxRequestBodySize: MAX_REQUEST_BODY_BYTES, fetch: app });
console.log(`isymarket listening on http://${server.hostname}:${server.port} db=${dbPath} dev_signup=${devSignup} payments=${mode} owner=${payments.accountOwnerHandle ?? "-"} sandbox=${sandbox} builder=${builder} hosting=${hosting.name} trust_proxy=${trustProxy} audit_key=${auditSigner.keyId} anchors=${anchorLog ? anchorLog.path : "off"} cors=${corsOrigins.length ? corsOrigins.join(",") : "off"} tts=${tts?.mode ?? "off"} assistant=${siteModel ? siteModel.name : "off"} ai_editor=${converseAdapter ? converseAdapter.model : "local-parser"} linq=${linq ? `${linq.mode}(key ${linq.vault.keyId})` : "off"} agents=${workbench.backends.map((b) => b.id + (b.operatorOnly ? "(operator)" : "")).join(",") || "off"}`);
