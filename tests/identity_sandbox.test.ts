import { expect, test } from "bun:test";
import { generateKeyPair, SignJWT } from "jose";
import { createHash } from "node:crypto";
import { openDb } from "../src/core/db";
import { verifyChain } from "../src/core/audit";
import { googleFlow, callback } from "../src/api/sandbox_google";
import { identitySandbox } from "../src/api/identity_sandbox";
import { googleSession, readProfile } from "../src/market/sandbox_identity";

const origin = "http://localhost:18867";
const email = "luz@example.test";
const details = { name: "Luz", email, password: "una frase larga de prueba" };
function fixture(google?: ReturnType<typeof googleFlow>) {
  const db = openDb();
  const serve = identitySandbox(db, origin, google);
  const call = (path: string, body?: unknown, cookie = "", site = origin) =>
    serve(new Request(origin + path, {
      method: body ? "POST" : "GET",
      headers: { host: new URL(origin).host, origin: site, "content-type": "application/json", cookie },
      body: body ? JSON.stringify(body) : undefined,
    }));
  return { db, call };
}
const session = (response: Response) => response.headers.get("set-cookie")!.split(";")[0]!;
const user = async (res: Response) => ((await res.json()) as any).user;

test("sandbox signs in across devices, isolates secrets and revokes one or all sessions", async () => {
  const { db, call } = fixture();
  try {
    expect((await call("/auth/register", { ...details, password: "breve" })).status).toBe(400);
    const first = await call("/auth/register", { ...details, email: " Luz@EXAMPLE.test " });
    expect(first.status).toBe(201);
    expect(first.headers.get("set-cookie")).toContain("HttpOnly; Secure; SameSite=Lax");
    expect(first.headers.get("cache-control")).toBe("no-store");
    const a = session(first), profile = await user(first);
    expect(profile.email).toBe(email);
    expect(Object.keys(profile).sort()).toEqual(["email", "id", "method", "name"]);
    const hash = (db.query("SELECT password_hash FROM sandbox_accounts").get() as any).password_hash;
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect((db.query("SELECT scopes FROM api_tokens").get() as any).scopes).toBe("[]");
    expect((await call("/auth/register", details)).status).toBe(401);
    const wrong = await call("/auth/login", { ...details, password: "no corresponde" });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toEqual(await (await call("/auth/login", { ...details, email: "otro@example.test" })).text());
    const second = await call("/auth/login", details);
    const b = session(second);
    expect(b).not.toBe(a);
    expect(await user(second)).toEqual(profile);
    expect((await call("/auth/name", { name: "Otra persona", id: "stale" }, a)).status).toBe(409);
    await call("/auth/name", { name: "Sol", id: profile.id }, a);
    expect((await user(await call("/auth/me", undefined, b))).name).toBe("Sol");
    const log = JSON.stringify(db.query("SELECT * FROM events").all());
    for (const secret of [a.split("=")[1]!, email, details.password, hash]) expect(log.includes(secret)).toBe(false);
    await call("/auth/logout", {}, a);
    expect(await user(await call("/auth/me", undefined, a))).toBeNull();
    expect((await user(await call("/auth/me", undefined, b))).id).toBe(profile.id);
    const c = session(await call("/auth/login", details));
    await call("/auth/logout-all", {}, b);
    for (const value of [b, c]) expect(await user(await call("/auth/me", undefined, value))).toBeNull();
    expect(verifyChain(db).ok).toBe(true);
  } finally { db.close(); }
});

test("only local JSON requests, no commercial routes, duplicate signups serialized, failed login throttled", async () => {
  const { db, call } = fixture();
  try {
    expect((await call("/auth/register", details, "", "https://foreign.example")).status).toBe(403);
    expect((await call("/v1/users", details)).status).toBe(404);
    expect((await call("/auth/google", {})).status).toBe(503);
    const pair = await Promise.all([call("/auth/register", details), call("/auth/register", details)]);
    expect(pair.map(r => r.status).sort()).toEqual([201,401]);
    expect(db.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
    expect(() => googleSession(db, "google-different", email)).toThrow();
    for (let n=0; n<9; n++) expect((await call("/auth/login", { email, password: "wrong" })).status).toBe(401);
    expect((await call("/auth/login", details)).status).toBe(429);
  } finally { db.close(); }
});

test("signed OIDC code flow binds browser, state, PKCE, nonce, audience and subject; no token reuse", async () => {
  const {publicKey, privateKey} = await generateKeyPair("RS256");
  const another = await generateKeyPair("RS256");
  let wrongKey = false;
  const cfg = {clientId:"sandbox-client",secret:"test-only"};
  let payload: Record<string,unknown> = {}, verifier = "";
  const flow = googleFlow(cfg, origin, async () => publicKey, async body => {
    verifier = body.get("code_verifier")!;
    const id_token = await new SignJWT(payload).setProtectedHeader({alg:"RS256"}).setIssuedAt().setExpirationTime("2m").sign(wrongKey ? another.privateKey : privateKey);
    return Response.json({ id_token });
  });
  const { db, call } = fixture(flow);
  try {
    const start = async (patch = {}) => {
      const begin = await call("/auth/google", {});
      const url = new URL(((await begin.json()) as any).url);
      const q = url.searchParams;
      expect(url.origin).toBe("https://accounts.google.com");
      expect(q.get("scope")).toBe("openid email");
      expect(q.get("redirect_uri")).toBe(origin + callback);
      expect(q.get("code_challenge_method")).toBe("S256");
      expect(q.has("client_secret")).toBe(false);
      payload = { iss:"https://accounts.google.com", aud:cfg.clientId, sub:"stable-1", nonce:q.get("nonce"), email, email_verified:true, ...patch };
      return { path: callback+"?code=test&state="+q.get("state"), cookie:session(begin), challenge:q.get("code_challenge")! };
    };
    const valid = await start();
    const done = await call(valid.path, undefined, valid.cookie);
    expect(done.headers.get("location")).toBe("/");
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(valid.challenge);
    const signed = done.headers.getSetCookie().find(v => v.startsWith("__Host-ism-identity="))!.split(";")[0]!;
    const account = await user(await call("/auth/me", undefined, signed));
    expect(account.method).toBe("google");
    expect((await call(valid.path, undefined, valid.cookie)).headers.get("location")).toBe("/?error=google");
    for (const patch of [{nonce:"wrong"},{aud:"another"},{iss:"https://elsewhere.example"},{email_verified:false},{sub:"stable-2"}]) {
      const invalid = await start(patch);
      expect((await call(invalid.path, undefined, invalid.cookie)).headers.get("location")).toBe("/?error=google");
    }
    wrongKey = true;
    const forged = await start();
    expect((await call(forged.path, undefined, forged.cookie)).headers.get("location")).toBe("/?error=google");
    wrongKey = false;
    const cross = await start();
    expect((await call(cross.path,undefined,"bad")).headers.get("location")).toBe("/?error=google");
    expect((await call("/auth/register",details)).status).toBe(401);
    const changed = googleSession(db,"stable-1","changed@example.test");
    expect(readProfile(db,changed.token).id).toBe(account.id);
    expect(db.query("SELECT count(*) AS n FROM users").get()).toEqual({n:1});
  } finally { db.close(); }
});

test("a session expires even when the client keeps sending a cookie", async () => {
  const {db, call} = fixture();
  try {
    const response = await call("/auth/register", details);
    expect(response.status).toBe(201);
    const signed = session(response);
    db.query("UPDATE api_tokens SET expires_at=?").run("2001-01-01T00:00:00.000Z");
    expect(await user(await call("/auth/me", undefined, signed))).toBeNull();
    expect((await call("/auth/name", {name:"Rosa"}, signed)).status).toBe(401);
  } finally { db.close(); }
});
