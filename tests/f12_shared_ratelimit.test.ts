// F12: rate-limit budgets are shared by every process on one database. Before, each process kept its own Map, so
// N processes behind one balancer gave a brute force N times the auth-failure / sign-up budget.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/api/server";
import { openDb } from "../src/core/db";
import { DEFAULT_LIMITS, RateLimiter } from "../src/core/ratelimit";

const dbFile = () => join(mkdtempSync(join(tmpdir(), "isym-f12-")), "m.db");
const caller = (app: (r: Request) => Promise<Response> | Response) => (path: string, token?: string, method = "GET", body?: unknown) =>
  app(new Request("http://t" + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined }));

describe("F12 shared rate limits", () => {
  test("closing the limiter twice leaves the caller database usable", () => {
    for (const filename of [":memory:", dbFile()]) {
      const db = openDb(filename);
      const limiter = new RateLimiter(DEFAULT_LIMITS, Date.now, db);
      try {
        expect(limiter.hit("authFail", "close-test")).toBe(0);
        limiter.close();
        limiter.close();
        expect(() => limiter.hit("authFail", "close-test")).toThrow("RateLimiter is closed");
        expect(db.query("SELECT 1 AS ok").get()).toEqual({ ok: 1 });
      } finally {
        limiter.close();
        db.close();
      }
    }
  });

  test("auth failures spread across two app instances on one database hit one budget", async () => {
    const f = dbFile();
    const limits = { authFail: { max: 4, windowS: 600 } };
    const a = caller(createApp(openDb(f), { devSignup: true, limits }));
    const b = caller(createApp(openDb(f), { devSignup: true, limits }));
    const bad = "ism_" + "x".repeat(43);
    // 2 failures on each instance: per-process counting would leave both under 4.
    for (const c of [a, b, a, b]) expect((await c("/v1/me", bad)).status).toBe(401);
    expect((await a("/v1/me", bad)).status).toBe(429);
    expect((await b("/v1/me", bad)).status).toBe(429);
  });

  test("sign-up budget is shared too", async () => {
    const f = dbFile();
    const limits = { signup: { max: 2, windowS: 600 } };
    const a = caller(createApp(openDb(f), { devSignup: true, limits }));
    const b = caller(createApp(openDb(f), { devSignup: true, limits }));
    expect((await a("/v1/users", undefined, "POST", { handle: "f12a" })).status).toBe(201);
    expect((await b("/v1/users", undefined, "POST", { handle: "f12b" })).status).toBe(201);
    expect((await a("/v1/users", undefined, "POST", { handle: "f12c" })).status).toBe(429);
  });

  test("window expiry restarts the shared bucket; global stays per process", () => {
    let t = 1_000_000;
    const db = openDb(":memory:");
    const lim = { ...DEFAULT_LIMITS, authFail: { max: 2, windowS: 10 }, global: { max: 1, windowS: 10 } };
    const r1 = new RateLimiter(lim, () => t, db);
    const r2 = new RateLimiter(lim, () => t, db);
    r1.hit("authFail", "ip");
    r2.hit("authFail", "ip");
    expect(r1.blocked("authFail", "ip")).toBeGreaterThan(0);
    t += 10_000;
    expect(r2.blocked("authFail", "ip")).toBe(0);
    expect(r2.hit("authFail", "ip")).toBe(0);
    expect(r1.hit("global", "ip")).toBe(0);
    expect(r2.hit("global", "ip")).toBe(0); // separate process memory
    expect(r1.hit("global", "ip")).toBeGreaterThan(0);
  });

  test("two real processes hitting concurrently lose no increments", async () => {
    const f = dbFile();
    openDb(f).close();
    const N = 400;
    const run = () => Bun.spawn(["bun", join(import.meta.dir, "fixtures/f12_hammer.ts"), f, String(N)], { stdout: "pipe", stderr: "pipe" });
    const ps = [run(), run()];
    const codes = await Promise.all(ps.map((p) => p.exited));
    const errs = await Promise.all(ps.map((p) => new Response(p.stderr).text()));
    expect({ codes, errs }).toEqual({ codes: [0, 0], errs: ["", ""] });
    const fallbacks = (await Promise.all(ps.map((p) => new Response(p.stdout).text()))).reduce((a, t) => a + Number(t.trim()), 0);
    const row = openDb(f).query("SELECT n FROM rate_buckets WHERE k = ?").get("authFail\n203.0.113.9") as { n: number };
    // Every hit is either in the shared row or was counted locally after SQLITE_BUSY: none lost, none doubled.
    expect(row.n + fallbacks).toBe(2 * N);
    expect(fallbacks).toBeLessThan(N); // the shared store does the bulk of the work
  }, 120_000);

  test("SQLITE_BUSY on the shared store degrades to the per-process limit, never to an error", () => {
    const f = dbFile();
    const db = openDb(f);
    const rl = new RateLimiter({ ...DEFAULT_LIMITS, authFail: { max: 2, windowS: 600 } }, Date.now, db);
    const holder = openDb(f);
    holder.exec("BEGIN IMMEDIATE"); // another process holds the write lock
    expect(rl.hit("authFail", "ip")).toBe(0);
    expect(rl.hit("authFail", "ip")).toBe(0);
    expect(rl.hit("authFail", "ip")).toBeGreaterThan(0); // still limited, locally
    expect(rl.fallbacks).toBe(3);
    holder.exec("ROLLBACK");
  });

  test("re-opening a database leaves the one-open payment index in place (no DROP on every start-up)", () => {
    const f = dbFile();
    openDb(f).close();
    const before = openDb(f);
    const sqlOf = (d: ReturnType<typeof openDb>) => (d.query("SELECT sql FROM sqlite_master WHERE name = 'order_payment_one_open'").get() as { sql: string }).sql;
    const sql0 = sqlOf(before);
    const holder = openDb(f);
    holder.exec("BEGIN IMMEDIATE");
    // With the write lock held elsewhere, opening must still succeed: start-up no longer needs to write.
    const again = openDb(f);
    expect(sqlOf(again)).toBe(sql0);
    holder.exec("ROLLBACK");
    // The legacy definition (CONFIRMED in the open set) is still replaced.
    const legacy = openDb(f);
    legacy.exec("DROP INDEX order_payment_one_open");
    legacy.exec("CREATE UNIQUE INDEX order_payment_one_open ON order_payments(order_id) WHERE status IN ('CREATING','REQUESTED','AWAITING_BANK','UNKNOWN','CONFIRMED')");
    legacy.close();
    expect(sqlOf(openDb(f))).not.toContain("CONFIRMED");
  });
});
