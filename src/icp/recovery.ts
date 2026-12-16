// SB6 phase 2 (ADR 0006): client-side session recovery. EXPERIMENTAL, local only.
// Rules this file enforces, none of them optional:
//  - A transport failure means "unknown", never "failed". The only retry is the IDENTICAL call on the SAME lease;
//    the broker answers it with a replay (finished), a join (in flight) or a stop (unknown). Nothing new is created.
//  - Before every retry the client asks status(lease, request) (read-only). FINISHED => replay; IN_FLIGHT => wait;
//    UNKNOWN / NOT_FOUND / MISMATCH => stop. Only FINISHED may reach the broker's call() after a failure.
//  - Bounded: max attempts, total window, exponential backoff with jitter, and a token bucket per tenant so a
//    client that disconnects on purpose cannot turn reconnects into load.
//  - Never accumulates requests while disconnected: one call in, at most one answer out.
import type { BrokerDeny, BrokerReply, LeaseStatus } from "./broker";

export interface RecoveryTransport {
  call(leaseId: string, raw: unknown): Promise<BrokerReply>; // throws on transport failure
  status(leaseId: string, raw: unknown): Promise<LeaseStatus>; // throws on transport failure
}

export interface RecoveryOptions {
  maxAttempts?: number; // total attempts including the first (default 5)
  baseMs?: number; // default 50
  capMs?: number; // default 2000
  windowMs?: number; // total time budget for the whole call (default 10 s)
  bucketCapacity?: number; // recovery attempts a tenant may burst (default 10)
  bucketRefillPerSec?: number; // default 1
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly cap: number,
    private readonly refillPerSec: number,
    private readonly clock: () => number,
  ) {
    this.tokens = cap;
    this.last = clock();
  }
  take(): boolean {
    const now = this.clock();
    this.tokens = Math.min(this.cap, this.tokens + ((now - this.last) / 1000) * this.refillPerSec);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export interface RecoveryStats {
  transport_calls: number;
  status_calls: number;
  recoveries: number;
  rate_limited: number;
}

export class SessionRecovery {
  private buckets = new Map<string, TokenBucket>();
  readonly stats: RecoveryStats = { transport_calls: 0, status_calls: 0, recoveries: 0, rate_limited: 0 };
  private readonly o: Required<RecoveryOptions>;

  constructor(
    private readonly t: RecoveryTransport,
    options: RecoveryOptions = {},
  ) {
    this.o = {
      maxAttempts: options.maxAttempts ?? 5,
      baseMs: options.baseMs ?? 50,
      capMs: options.capMs ?? 2000,
      windowMs: options.windowMs ?? 10_000,
      bucketCapacity: options.bucketCapacity ?? 10,
      bucketRefillPerSec: options.bucketRefillPerSec ?? 1,
      clock: options.clock ?? Date.now,
      sleep: options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      random: options.random ?? Math.random,
    };
  }

  private bucket(tenant: string): TokenBucket {
    let b = this.buckets.get(tenant);
    if (!b) {
      b = new TokenBucket(this.o.bucketCapacity, this.o.bucketRefillPerSec, this.o.clock);
      this.buckets.set(tenant, b);
    }
    return b;
  }

  private backoff(attempt: number): number {
    const exp = Math.min(this.o.capMs, this.o.baseMs * 2 ** (attempt - 1));
    return Math.floor(exp * (0.5 + this.o.random() / 2)); // jitter in [exp/2, exp]
  }

  /** Deliver one request on one lease, recovering from transport failures without ever creating new work. */
  async call(tenant: string, leaseId: string, raw: unknown): Promise<BrokerReply> {
    const started = this.o.clock();
    let failed = false;
    for (let attempt = 1; attempt <= this.o.maxAttempts; attempt++) {
      if (attempt > 1) {
        if (this.o.clock() - started > this.o.windowMs) break;
        if (!this.bucket(tenant).take()) {
          this.stats.rate_limited++;
          return deny("rate_limited");
        }
        await this.o.sleep(this.backoff(attempt - 1));
      }
      try {
        if (failed) {
          // Verify the same identity and state before touching the broker again.
          this.stats.status_calls++;
          const st = await this.t.status(leaseId, raw);
          if (st === "UNKNOWN") return deny("reconciliation_required");
          if (st === "NOT_FOUND") return deny("lease_unknown");
          if (st === "MISMATCH") return deny("lease_exhausted");
          if (st === "BAD_REQUEST") return deny("bad_request");
          // NEW: nothing ran and nothing is spent, so the plain call below is still the only action.
          if (st === "IN_FLIGHT") {
            failed = true; // still running on the broker: wait for it, do not start anything
            continue;
          }
          this.stats.recoveries++; // FINISHED: the broker replays, it does not run
        }
        this.stats.transport_calls++;
        const r = await this.t.call(leaseId, raw);
        if (!r.ok && r.reason === "busy") {
          failed = true; // back-pressure: the lease was not spent, retry later
          continue;
        }
        return r;
      } catch {
        failed = true; // unknown outcome: the only safe move is verify-then-replay
      }
    }
    return deny("recovery_exhausted");
  }
}

function deny(reason: BrokerDeny["reason"]): BrokerDeny {
  return { ok: false, reason };
}
