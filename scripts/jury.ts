// Isolated local launcher for the hackathon. Production and Pages never serve the setup UI.
import { verifyPey, verifyPeyKey } from "./jury_pey";
import { join, dirname } from "node:path";
import { openDb } from "../src/core/db";
import { registerInstance, heartbeatInstance, INSTANCE_HEARTBEAT_MS } from "../src/core/instance";
import { createApp, MAX_REQUEST_BODY_BYTES } from "../src/api/server";
import { workbenchFromEnv, reapOrphanSessions } from "../src/agents/workbench";
import { fixtureLinq, linqTick } from "../src/channels/linq_agent";
import { LinqVault } from "../src/channels/linq_vault";
import { remoteIssues } from "../src/channels/linq_readiness";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { pinPaymentsMode, type PaymentsConfig } from "../src/payments/payments";

const dbPath = process.env.ISYMARKET_DB!;
const hostname = "127.0.0.1";
const port = Number(process.argv[2]) - 1;
if (!dbPath || !Number.isInteger(port) || port < 1024 || port > 65533) throw new Error("Usa python3 wizard setup.");
const origin = `http://${hostname}:${port}`;
const receive = !!process.env.LINQ_API_KEY;
if (receive) {
  const problems = await remoteIssues(process.env);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
}
// The Webhook secret belongs to this process only. No real outbound adapter is instantiated.
const linq = fixtureLinq({
  platformSecret: receive ? process.env.LINQ_WEBHOOK_SECRET : null,
  platformNumber: receive ? process.env.LINQ_NUMBER : undefined,
  vault: LinqVault.fromFile(join(dirname(dbPath), "linq.key")),
});
for (const key of ["LINQ_API_KEY","LINQ_WEBHOOK_SECRET","LINQ_NUMBER","ISYMARKET_PUBLIC_URL"]) delete process.env[key];
const db = openDb(dbPath);
pinPaymentsMode(db, "fixture");
registerInstance(db);
reapOrphanSessions(db);
const pay: PaymentsConfig = {
  mode:"fixture", client:new FixturePeyClient(), accountOwnerHandle:null, platformAuthorized:false,
  webhookSecret:"whsec_" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"), qrExpirationS:900,
};
const workbench = workbenchFromEnv({ISYMARKET_CODIA_LOCAL:"1", HOST:hostname}, dbPath);
const app = createApp(db, {
  devSignup:true, webDir:join(import.meta.dir,"../src/web"), payments:pay, linq,
  publicUrl:origin, workbench, mcpAllowedHosts:[`${hostname}:${port}`],
});
let processing = false;
setInterval(async () => {
  if (processing) return;
  processing = true;
  try {
    heartbeatInstance(db);
    reapOrphanSessions(db);
    await linqTick({db,linq,pay,publicUrl:origin});
    linq.recorder!.sent.length = 0;
  } catch { console.error("No se pudo actualizar el estado de la prueba."); }
  finally { processing = false; }
}, INSTANCE_HEARTBEAT_MS).unref();

let received = 0;
if (receive) {
  // Only this port can be behind a tunnel. It has no account, Studio or payment routes.
  Bun.serve({hostname, port:port+2, maxRequestBodySize:65536, async fetch(req) {
    if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/webhooks/linq") return new Response(null,{status:404});
    const headers = new Headers({"content-type":"application/json"});
    for (const k of ["webhook-id","webhook-timestamp","webhook-signature"]) headers.set(k,req.headers.get(k) ?? "");
    const result = await app(new Request(origin + "/v1/webhooks/linq",{method:"POST",headers,body:await req.arrayBuffer()}));
    if (result.ok) {
      const data = await result.json() as {ok?:boolean;ignored?:string;failed?:boolean;duplicate?:boolean};
      if (data.ok && !data.ignored && !data.failed && !data.duplicate) received++;
    }
    return new Response(null,{status:result.status});
  }});
}
await import("./demo_linq");
// One terminal reader at a time. Only the exit status leaves the terminal.
const python = process.env.JURY_PYTHON;
delete process.env.JURY_PYTHON;
const interactive = !!python && !!process.stdin.isTTY;
let pairing = false;
let checkingPey = false;
function inTerminal(cmd: string[]) {
  const child = Bun.spawn(cmd, {stdin:"inherit", stdout:"inherit", stderr:"inherit"});
  pairing = true;
  return child.exited.finally(() => { pairing = false; });
}
Bun.serve({hostname, port, maxRequestBodySize:MAX_REQUEST_BODY_BYTES, async fetch(req,server) {
  const url = new URL(req.url);
  const source = req.headers.get("origin");
  if (req.headers.get("host") !== url.host || url.origin !== origin ||
      req.headers.has("forwarded") || req.headers.has("x-forwarded-for") ||
      (source && source !== origin && !(source === "null" && req.method === "GET")) ||
      (req.method === "POST" && source !== origin && !req.headers.get("authorization")))
    return new Response(null,{status:403});
  if (url.pathname === "/setup" && req.method === "GET") {
    return new Response(Bun.file(join(import.meta.dir,"jury.html")), {headers:{
      "X-ISyMarket":"jury","Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
      "Content-Security-Policy":"default-src 'self'; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    }});
  }
  if (url.pathname === "/jury.js") return new Response(Bun.file(join(import.meta.dir,"jury.js")));
  if (url.pathname === "/setup/status") return Response.json({receive, received, interactive, busy:pairing, demo:`http://${hostname}:${port+1}/demo`},{headers:{"Cache-Control":"no-store"}});
  if (url.pathname === "/setup/check/linq" || url.pathname === "/setup/check/pey") {
    if (req.method !== "POST" || source !== origin || req.headers.get("X-Jury") !== "check") return new Response(null,{status:403});
    if (url.pathname === "/setup/check/pey") {
      // This route exists only in the loopback setup. Never pass credentials to Studio, storage or logs.
      if (req.headers.get("content-type") !== "application/json") return new Response(null,{status:415});
      const length = Number(req.headers.get("content-length"));
      if (!length || length > 8192) return new Response(null,{status:413});
      if (checkingPey) return new Response(null,{status:409});
      checkingPey = true;
      try {
        server.timeout(req, 22);
        const data = await req.json() as {key?:unknown;id?:unknown;mode?:unknown};
        // Missing or malformed bank IDs must never trigger a different lookup.
        const result = data?.mode === "key" && data.id === undefined
          ? await verifyPeyKey(data.key) : await verifyPey(data?.key, data?.id);
        return Response.json(result,{headers:{"Cache-Control":"no-store"}});
      } catch { return new Response(null,{status:400}); }
      finally { checkingPey = false; }
    }
    if (!interactive || pairing) return new Response(null,{status:409});
    try {
      server.timeout(req, 0); // Wait for the user at the terminal.
      const code = await inTerminal([python!, "wizard", "linq"]);
      return Response.json({ok:code === 0});
    } catch { return new Response(null,{status:503}); }
  }
  if (url.pathname.startsWith("/v1/webhooks/linq")) return new Response(null,{status:404});
  const response = await app(req);
  if (url.pathname === "/v1/config" && response.ok) return Response.json({...await response.json() as object, jury:true});
  if (url.pathname === "/v1/codia/local/pair" && response.ok && !pairing && process.stdin.isTTY && source === origin) {
    const data = await response.json() as { profile:string };
    if (/^[a-f0-9]{32}$/.test(data.profile)) {
      try {
        void inTerminal([process.execPath,"--no-env-file","scripts/codia-login.ts",data.profile]).catch(() => {});
        return Response.json({...data,terminal:true},{status:response.status});
      } catch { pairing = false; }
    }
    return Response.json(data,{status:response.status});
  }
  return response;
}});
