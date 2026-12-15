// Fixed-window counters. Keys never contain token values, only ids/IPs.
// F12: with a database, the security buckets (sign-up, auth failures, sensitive writes, shop, webhooks, MCP) live in
// SQLite and are shared by every process on that database, so a brute force cannot multiply its budget by spreading
// requests across processes. `global` (checked on every request) stays in process memory: it is a per-process flood
// guard, not a security budget. One database = one host; several hosts still need a network store.
import { Database } from "bun:sqlite";
import type { DB } from "./db";

/**
 * The limiter writes on every guarded request, so its writes must be cheap and must never fail the request.
 * A file database gets its own connection with synchronous=NORMAL (per connection: payments keep FULL; in WAL mode
 * NORMAL cannot corrupt, a power cut may only lose the newest counters) and a short busy wait. Under fsync-bound load
 * 400 FULL commits took 20 s and starved a sibling past its 5 s busy_timeout (SQLITE_BUSY, seen in CI).
 */
function limiterConnection(db: DB): DB {
  if (!db.filename || db.filename === ":memory:") return db;
  const c = new Database(db.filename, { strict: true });
  c.exec("PRAGMA busy_timeout = 250;");
  c.exec("PRAGMA synchronous = NORMAL;");
  return c;
}

export interface Limit {
  max: number;
  windowS: number;
}

export interface Limits {
  /** Any request, per client IP. */
  global: Limit;
  /** POST /v1/users, per client IP. */
  signup: Limit;
  /** Failed authentications (401), per client IP. Over the limit every authenticated route answers 429. */
  authFail: Limit;
  /** Sensitive writes (tokens, awards, signatures, decisions, payments), per principal. */
  sensitive: Limit;
  /** pey webhooks, per client IP. */
  webhook: Limit;
  /** MCP over HTTP, per user. */
  mcp: Limit;
  /** Anonymous store actions (create order, ask for a charge), per client IP. */
  shop: Limit;
  /** Mensajes entrantes por iMessage (Linq), por remitente (HMAC del número, nunca el número). */
  linqSender: Limit;
}

export const DEFAULT_LIMITS: Limits = {
  global: { max: 600, windowS: 60 },
  signup: { max: 10, windowS: 600 },
  authFail: { max: 30, windowS: 600 },
  sensitive: { max: 60, windowS: 60 },
  webhook: { max: 240, windowS: 60 },
  mcp: { max: 240, windowS: 60 },
  shop: { max: 30, windowS: 60 },
  linqSender: { max: 12, windowS: 60 },
};

/** Buckets that stay in process memory even when a database is given. */
export const LOCAL_ONLY: ReadonlySet<keyof Limits> = new Set<keyof Limits>(["global"]);

export class RateLimiter {
  private buckets = new Map<string, { start: number; n: number }>();
  private sharedHits = 0;
  /** Shared-store failures (SQLITE_BUSY past the short wait) that fell back to this process's own counters. */
  public fallbacks = 0;
  private readonly db: DB | null;
  private readonly ownsDb: boolean;
  private closed = false;
  constructor(
    public readonly limits: Limits = DEFAULT_LIMITS,
    private now: () => number = Date.now,
    db: DB | null = null,
  ) {
    this.db = db ? limiterConnection(db) : null;
    this.ownsDb = this.db !== db;
  }

  close(): void {
    if (this.closed) return;
    if (this.ownsDb) this.db?.close();
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("RateLimiter is closed");
  }

  private shared(name: keyof Limits) {
    return this.db !== null && !LOCAL_ONLY.has(name);
  }

  private retryAfter(start: number, lim: Limit, t: number) {
    return Math.max(1, Math.ceil((start + lim.windowS * 1000 - t) / 1000));
  }

  /** One atomic statement: a new or expired window restarts at 1, otherwise n+1. SET sees the old row. */
  private sharedHit(name: keyof Limits, key: string): number {
    const lim = this.limits[name];
    const t = this.now();
    const w = lim.windowS * 1000;
    const r = this.db!
      .query(
        "INSERT INTO rate_buckets (k, start, n) VALUES (?1, ?2, 1) ON CONFLICT(k) DO UPDATE SET " +
          "start = CASE WHEN ?2 - start >= ?3 THEN ?2 ELSE start END, n = CASE WHEN ?2 - start >= ?3 THEN 1 ELSE n + 1 END " +
          "RETURNING start, n",
      )
      .get(name + "\n" + key, t, w) as { start: number; n: number };
    if (++this.sharedHits % 1000 === 0) this.db!.query("DELETE FROM rate_buckets WHERE start < ?").run(t - 3600_000);
    return r.n > lim.max ? this.retryAfter(r.start, lim, t) : 0;
  }

  private sharedBlocked(name: keyof Limits, key: string): number {
    const lim = this.limits[name];
    const t = this.now();
    const r = this.db!.query("SELECT start, n FROM rate_buckets WHERE k = ?").get(name + "\n" + key) as { start: number; n: number } | null;
    if (!r || t - r.start >= lim.windowS * 1000) return 0;
    return r.n >= lim.max ? this.retryAfter(r.start, lim, t) : 0;
  }

  private bucket(name: keyof Limits, key: string) {
    const lim = this.limits[name];
    const k = name + "\n" + key;
    const t = this.now();
    let b = this.buckets.get(k);
    if (!b || t - b.start >= lim.windowS * 1000) {
      b = { start: t, n: 0 };
      this.buckets.set(k, b);
      if (this.buckets.size > 50_000) this.sweep();
    }
    return { b, lim, t };
  }

  /** Count one hit. Returns seconds to wait when over the limit, else 0. */
  hit(name: keyof Limits, key: string): number {
    this.assertOpen();
    if (this.shared(name)) {
      try {
        return this.sharedHit(name, key);
      } catch (e) {
        if (!isBusy(e)) throw e;
        this.fallbacks++; // degrade to the per-process limit, never to a 500 and never to no limit
      }
    }
    const { b, lim, t } = this.bucket(name, key);
    b.n++;
    return b.n > lim.max ? Math.max(1, Math.ceil((b.start + lim.windowS * 1000 - t) / 1000)) : 0;
  }

  /** Check without counting (used for the auth-failure gate). */
  blocked(name: keyof Limits, key: string): number {
    this.assertOpen();
    if (this.shared(name)) {
      try {
        return this.sharedBlocked(name, key);
      } catch (e) {
        if (!isBusy(e)) throw e;
        this.fallbacks++;
      }
    }
    const { b, lim, t } = this.bucket(name, key);
    return b.n >= lim.max ? Math.max(1, Math.ceil((b.start + lim.windowS * 1000 - t) / 1000)) : 0;
  }

  private sweep() {
    const t = this.now();
    for (const [k, b] of this.buckets) if (t - b.start > 3600_000) this.buckets.delete(k);
  }
}

function isBusy(e: unknown) {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED"));
}
