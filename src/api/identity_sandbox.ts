import { phoneEndpoint } from "./identity_phone";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { openDb, type DB } from "../core/db";
import { MarketError, invalid } from "../core/util";
import { RateLimiter, DEFAULT_LIMITS } from "../core/ratelimit";
import { phonePairing, installIdentity, passwordSession, googleSession, readProfile, renameProfile, sessionTTL, signOut } from "../market/sandbox_identity";
import { callback, googleFlow } from "./sandbox_google";
// @ts-expect-error The practice server is a standalone JS module.
import { demo } from "../../movil/servidor.js";

const session = "__Host-ism-identity";
const flow = "__Host-ism-google";
const ui = join(import.meta.dir, "../identity-ui");
const headers = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'none'",
};
function cookie(name: string, value: string, seconds: number) {
  return name + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + seconds;
}
function getCookie(req: Request, name: string) {
  return req.headers.get("cookie")?.split(";").map(s => s.trim()).find(c => c.startsWith(name + "="))?.slice(name.length + 1) ?? "";
}
function json(value: unknown, status = 200, set?: string) {
  const h = new Headers(headers);
  if (set) h.append("Set-Cookie", set);
  return Response.json(value, { status, headers: h });
}
function redirect(path: string, ...cookies: string[]) {
  const h = new Headers(headers);
  h.set("location", path);
  for (const value of cookies) h.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers: h });
}

export function identitySandbox(db: DB, origin: string, google?: ReturnType<typeof googleFlow>, phone?: ReturnType<typeof phonePairing>) {
  installIdentity(db);
  const limiter = new RateLimiter({ ...DEFAULT_LIMITS, authFail: { max: 10, windowS: 300 } }, Date.now, db);
  let busy = 0;
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url), path = url.pathname;
    if (url.origin !== origin || req.headers.get("host") !== url.host) return json(null, 403);
    const token = getCookie(req, session);
    if (req.method === "GET" && path === callback) {
      const clear = cookie(flow, "", 0);
      try {
        if (!google) return redirect("/?error=google", clear);
        const verified = await google.finish(url.searchParams, getCookie(req, flow));
        const result = googleSession(db, verified.sub, verified.email);
        return redirect("/", clear, cookie(session, result.token, sessionTTL));
      } catch {
        return redirect("/?error=google", clear);
      }
    }
    if (req.headers.has("origin") && req.headers.get("origin") !== origin) return json(null, 403);
    if (req.method === "GET") {
      if (path === "/auth/me") {
        try { return json({ user: readProfile(db, token), google: !!google, phone: !!phone }); }
        catch { return json({ user: null, google: !!google, phone: !!phone }); }
      }
      if (["/", "/cuenta.js", "/cuenta.css"].includes(path)) {
        return new Response(Bun.file(join(ui, path === "/" ? "index.html" : path.slice(1))), { headers });
      }
      if (path === "/movil") return redirect("/movil/");
      if (path.startsWith("/movil/") && path !== "/movil/sw.js") {
        const resource = path.slice(6);
        const response: Response = demo(new Request(origin + resource));
        if (resource === "/" || resource === "/index.html") {
          return new Response((await response.text()).replace("<html ", '<html data-identidad="sandbox" '), { headers: response.headers });
        }
        return response;
      }
      if (path === "/icon-192.png" || path === "/font-inter.woff2" || path === "/font-fraunces.woff2") return demo(req);
    }
    if (path.startsWith("/practica/")) return demo(req);
    if (req.method !== "POST") return json(null, 404);
    if (req.headers.get("origin") !== origin || req.headers.get("content-type")?.split(";")[0] !== "application/json") return json(null, 403);
    if (limiter.hit("global", "loopback")) return json({ error: "Espera antes de volver a intentarlo." }, 429);
    try {
      if (path === "/auth/google") {
        if (!google) return json({ error: "Google no está disponible en este entorno." }, 503);
        const start = google.start();
        return json({ url: start.url }, 200, cookie(flow, start.browser, 300));
      }
      if (path === "/auth/logout" || path === "/auth/logout-all") {
        try { signOut(db, token, path === "/auth/logout-all"); }
        catch (e) { if (!(e instanceof MarketError && e.status === 401)) throw e; }
        return json({ user: null }, 200, cookie(session, "", 0));
      }
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("Revisa el formulario.");
      if (phone && path === "/auth/phone") return json(phone.start(token, (body as Record<string, unknown>).id));
      if (path === "/auth/name") {
        const input = body as Record<string, unknown>;
        if (readProfile(db, token).id !== input.id) return json({ error: "La cuenta cambió. Actualiza la página." }, 409);
        return json({ user: renameProfile(db, token, input.name) });
      }
      if (path !== "/auth/register" && path !== "/auth/login") return json(null, 404);
      const register = path === "/auth/register";
      const wait = () => json({ error: "Demasiados intentos. Espera unos minutos." }, 429);
      if (busy >= 3 || limiter.blocked("authFail", "loopback") || (register && limiter.hit("signup", "loopback"))) return wait();
      busy++;
      try {
        const result = await passwordSession(db, body as Record<string, unknown>, register);
        return json({ user: result.user }, register ? 201 : 200, cookie(session, result.token, sessionTTL));
      } finally { busy--; }
    } catch (e) {
      if (e instanceof MarketError) {
        if (e.status === 401) limiter.hit("authFail", "loopback");
        return json({ error: e.message }, e.status);
      }
      return json({ error: "No se pudo completar la operación." }, 500);
    }
  };
}

if (import.meta.main) {
  process.umask(0o077);
  const dir = join(import.meta.dir, "../../data/cuentas-sandbox");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const port = 18867;
  const origin = "http://localhost:" + port;
  const clientId = process.env.ISM_GOOGLE_CLIENT_ID, secret = process.env.ISM_GOOGLE_CLIENT_SECRET;
  const google = clientId && secret ? googleFlow({ clientId, secret }, origin) : undefined;
  const db = openDb(join(dir, "accounts.sqlite"));
  const ip = process.env.ISM_PHONE_IP;
  const phone = ip ? phonePairing(db) : undefined;
  if (ip && phone) {
    const key = process.env.ISM_PHONE_KEY, cert = process.env.ISM_PHONE_CERT;
    if (!key || !cert) throw Error("Falta configurar el certificado de práctica.");
    Bun.serve({ hostname: ip, port: 18868, tls: { key: Bun.file(key), cert: Bun.file(cert) },
      maxRequestBodySize: 512, fetch: phoneEndpoint(phone, ip), error: () => new Response(null, { status: 500 }) });
  }
  Bun.serve({ port, hostname: "127.0.0.1", maxRequestBodySize: 4096, fetch: identitySandbox(db, origin, google, phone) });
  console.log("ISyMarket · Cuentas de práctica", origin, google ? "Google configurado" : "Google pendiente");
}
