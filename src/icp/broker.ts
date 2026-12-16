// SB3 InferenceBroker: the "logical inference device". EXPERIMENTAL, local only, not wired into src/api.
// The guest never touches a GPU, a model file, a runtime flag or a path. It can only ask the broker, over the
// channel the supervisor bound to its job, for ONE typed operation: generate(input, max_output_tokens).
// Identity = the lease the supervisor issued for that channel (job + tenant + model pinned by digest); nothing the
// guest declares is used for authorization. The broker sees the prompt IN CLEAR (no confidential-compute claim).
import type { SandboxSpec } from "./sandbox";
import { Database } from "bun:sqlite";

export interface ModelRef {
  model_id: string;
  model_digest: string;
}

/** Per-tenant view of the prefix/KV cache. A runtime only ever receives the view of the calling tenant. */
export interface TenantCacheView {
  get(prefixDigest: string): number | undefined; // cached tokens
  put(prefixDigest: string, tokens: number): void;
}

export interface RuntimeCall {
  tenant_id: string;
  model: ModelRef;
  input: string;
  max_output_tokens: number;
  signal: AbortSignal;
  cache: TenantCacheView;
}

export interface RuntimeResult {
  text: string;
  input_tokens: number;
  output_tokens: number;
  cache_hit_tokens: number;
}

export interface InferenceRuntime {
  readonly runtime_id: string;
  readonly runtime_digest: string;
  readonly models: readonly ModelRef[];
  /** "tenant-scoped": uses the broker's per-tenant cache view. "none": no state survives a call. */
  readonly kv_reuse: "tenant-scoped" | "none";
  generate(c: RuntimeCall): Promise<RuntimeResult>;
}

export interface Lease {
  lease_id: string;
  epoch: number;
  job_id: string;
  tenant_id: string;
  model: ModelRef;
  max_input_bytes: number;
  max_output_tokens: number;
  deadline: number; // broker clock ms
}

export type BrokerDenyReason =
  | "lease_unknown"
  | "lease_expired"
  | "lease_exhausted"
  | "bad_request"
  | "input_too_large"
  | "output_tokens_exceed_lease"
  | "busy"
  | "timeout"
  | "cancelled"
  | "runtime_error"
  | "broker_unavailable"
  | "reconciliation_required" // journal: the call may have reached the runtime; never re-executed automatically
  | "rate_limited" // recovery monitor: this tenant has used its reconnect budget
  | "recovery_exhausted"; // recovery monitor: attempts or window ran out; the outcome is still whatever the broker holds

export type BrokerDeny = { ok: false; reason: BrokerDenyReason };
export type BrokerOk = {
  ok: true;
  text: string;
  input_tokens: number;
  output_tokens: number;
  cache_hit_tokens: number;
  replayed: boolean;
};
export type BrokerReply = BrokerOk | BrokerDeny;

/** What a recovering client may learn before retrying. Never implies execution. */
export type LeaseStatus = "NEW" | "FINISHED" | "IN_FLIGHT" | "UNKNOWN" | "NOT_FOUND" | "MISMATCH" | "BAD_REQUEST";

export type ReconcileVerdict =
  | { kind: "not_executed" }
  | { kind: "executed"; text: string; input_tokens: number; output_tokens: number; cache_hit_tokens: number };

const NO_LIMIT = { max_input_bytes: Number.MAX_SAFE_INTEGER, max_output_tokens: Number.MAX_SAFE_INTEGER };

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  runtime_calls: number;
}

export interface BrokerOptions {
  runtime: InferenceRuntime;
  clock?: () => number;
  maxConcurrency?: number;
  maxQueue?: number;
  callTimeoutMs?: number;
  cacheTtlMs?: number;
  cacheMaxEntriesPerTenant?: number;
  maxOutputTokens?: number; // broker-wide ceiling, on top of each lease
  /** SQLite file for durable outcomes (ADR 0006). Omitted => memory only, as before. */
  journal?: string;
  /** Admission cap per tenant, counted across leases (queued calls included). Over the cap => busy (no spend). */
  maxTenantConcurrency?: number;
}

const deny = (reason: BrokerDenyReason): BrokerDeny => ({ ok: false, reason });

function hexSha256(s: string): string {
  return new Bun.CryptoHasher("sha256").update(s).digest("hex");
}

/** Prefix/KV cache metadata keyed by (tenant, model digest, prefix digest). Never shared across tenants. */
export class TenantPrefixCache {
  private m = new Map<string, { tenant: string; tokens: number; expires: number }>();
  constructor(
    private readonly ttlMs: number,
    private readonly maxPerTenant: number,
    private readonly clock: () => number,
  ) {}

  view(tenant: string, model: ModelRef): TenantCacheView {
    const k = (p: string) => `${tenant}\u0000${model.model_digest}\u0000${p}`;
    return {
      get: (p) => {
        const e = this.m.get(k(p));
        if (!e) return undefined;
        if (e.expires <= this.clock()) {
          this.m.delete(k(p));
          return undefined;
        }
        return e.tokens;
      },
      put: (p, tokens) => {
        if (!Number.isSafeInteger(tokens) || tokens < 0) return;
        this.m.delete(k(p));
        this.m.set(k(p), { tenant, tokens, expires: this.clock() + this.ttlMs });
        const mine = [...this.m.entries()].filter(([, v]) => v.tenant === tenant);
        // Evict this tenant's oldest entries only: one tenant cannot push another tenant's entries out.
        for (let i = 0; i < mine.length - this.maxPerTenant; i++) this.m.delete(mine[i]![0]);
      },
    };
  }

  sweep(): number {
    const now = this.clock();
    let n = 0;
    for (const [key, e] of this.m) if (e.expires <= now) (this.m.delete(key), n++);
    return n;
  }

  purgeTenant(tenant: string): number {
    let n = 0;
    for (const [key, e] of this.m) if (e.tenant === tenant) (this.m.delete(key), n++);
    return n;
  }

  entries(tenant?: string): number {
    return tenant === undefined ? this.m.size : [...this.m.values()].filter((e) => e.tenant === tenant).length;
  }

  clear() {
    this.m.clear();
  }
}

interface LeaseState {
  lease: Lease;
  active: boolean;
  usage: Usage;
  done?: { digest: string; reply: BrokerReply };
  inflight?: { digest: string; promise: Promise<BrokerReply>; abort: AbortController };
  started?: boolean; // runtime was (or may have been) reached: an unfinished outcome is ambiguous
}

const REQ_KEYS = ["input", "max_output_tokens", "op"];

export class InferenceBroker {
  private leases = new Map<string, LeaseState>();
  private epoch = 1;
  private inFlight = 0;
  private queue: { resolve: (ok: boolean) => void; signal: AbortSignal }[] = [];
  private readonly clock: () => number;
  readonly cache: TenantPrefixCache;
  /** Counters for tests/evidence. */
  readonly stats = { calls: 0, runtime_calls: 0, busy: 0, max_in_flight: 0, crashes: 0 };

  private db?: Database;
  private tenantSlots = new Map<string, number>();

  constructor(private readonly o: BrokerOptions) {
    this.clock = o.clock ?? Date.now;
    this.cache = new TenantPrefixCache(o.cacheTtlMs ?? 5 * 60_000, o.cacheMaxEntriesPerTenant ?? 32, this.clock);
    if (o.journal) {
      const db = new Database(o.journal, { create: true });
      db.run("PRAGMA journal_mode=WAL");
      db.run("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
      db.run("CREATE TABLE IF NOT EXISTS ops(lease_id TEXT PRIMARY KEY, digest TEXT NOT NULL, state TEXT NOT NULL, reply TEXT, usage TEXT)");
      db.run("CREATE TABLE IF NOT EXISTS closed(lease_id TEXT PRIMARY KEY)");
      const prev = db.query("SELECT v FROM meta WHERE k='epoch'").get() as { v: number } | null;
      // A new process is a new epoch: anything left RUNNING by the previous one is ambiguous, never re-run.
      this.epoch = (prev?.v ?? 0) + 1;
      db.run("INSERT OR REPLACE INTO meta(k,v) VALUES('epoch',?)", [this.epoch]);
      db.run("UPDATE ops SET state='UNKNOWN' WHERE state='RUNNING'");
      this.db = db;
    }
  }

  get runtime(): InferenceRuntime {
    return this.o.runtime;
  }

  /** Called by the SUPERVISOR (never the guest) when it binds a job's channel. Throws if the model is not allowlisted. */
  issueLease(spec: SandboxSpec, limits: { max_input_bytes: number; max_output_tokens: number }): Lease {
    if (spec.allowed_operation !== "inference.generate" || spec.channel_policy !== "broker-only")
      throw new Error("lease: policy");
    const model = this.o.runtime.models.find(
      (m) => m.model_id === spec.model_id && m.model_digest === spec.model_digest,
    );
    if (!model) throw new Error("lease: model not allowlisted by digest");
    for (const v of [limits.max_input_bytes, limits.max_output_tokens])
      if (!Number.isSafeInteger(v) || v < 1) throw new Error("lease: limits");
    const lease: Lease = {
      lease_id: "lease-" + crypto.randomUUID(),
      epoch: this.epoch,
      job_id: spec.job_id,
      tenant_id: spec.tenant_id,
      model: { ...model },
      max_input_bytes: limits.max_input_bytes,
      max_output_tokens: Math.min(limits.max_output_tokens, this.o.maxOutputTokens ?? 1024),
      deadline: this.clock() + spec.walltime_ms,
    };
    this.leases.set(lease.lease_id, {
      lease,
      active: true,
      usage: { input_tokens: 0, output_tokens: 0, runtime_calls: 0 },
    });
    return lease;
  }

  /** Authoritative usage for a lease (what the provider may bill), never the guest's self-report. */
  usage(leaseId: string): Usage {
    const s = this.leases.get(leaseId);
    if (s) return { ...s.usage };
    const row = this.db?.query("SELECT usage FROM ops WHERE lease_id=?").get(leaseId) as { usage: string | null } | null;
    return row?.usage ? (JSON.parse(row.usage) as Usage) : { input_tokens: 0, output_tokens: 0, runtime_calls: 0 };
  }

  /** Validate a raw guest request. Only {op:"generate", input, max_output_tokens}; no model, flag, path or URL. */
  private parse(
    raw: unknown,
    l: Pick<Lease, "max_input_bytes" | "max_output_tokens">,
  ): { input: string; max_output_tokens: number } | BrokerDeny {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return deny("bad_request");
    const r = raw as Record<string, unknown>;
    const keys = Object.keys(r).sort();
    if (keys.length !== REQ_KEYS.length || keys.some((k, i) => k !== REQ_KEYS[i])) return deny("bad_request");
    if (r.op !== "generate" || typeof r.input !== "string") return deny("bad_request");
    const n = r.max_output_tokens;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) return deny("bad_request");
    if (!(r.input as string).isWellFormed()) return deny("bad_request");
    if (Buffer.byteLength(r.input) > l.max_input_bytes) return deny("input_too_large");
    if (n > l.max_output_tokens) return deny("output_tokens_exceed_lease");
    return { input: r.input, max_output_tokens: n };
  }

  async call(leaseId: string, raw: unknown): Promise<BrokerReply> {
    this.stats.calls++;
    const s = this.leases.get(leaseId);
    if (!s) return this.callFromJournal(leaseId, raw);
    if (s.lease.epoch !== this.epoch) return deny("lease_unknown");
    if (!s.active) return deny("lease_unknown");
    if (this.clock() >= s.lease.deadline) return deny("lease_expired");
    const req = this.parse(raw, s.lease);
    if ("ok" in req) return req;
    const d = hexSha256(`${req.max_output_tokens}\u0000${req.input}`);
    // One compute per lease. An identical retry gets the same answer without recomputing or re-metering.
    if (s.done) {
      if (s.done.digest !== d) return deny("lease_exhausted");
      return s.done.reply.ok ? { ...s.done.reply, replayed: true } : s.done.reply;
    }
    if (s.inflight) {
      if (s.inflight.digest !== d) return deny("lease_exhausted");
      return s.inflight.promise.then((r) => (r.ok ? { ...r, replayed: true } : r));
    }
    const abort = new AbortController();
    const promise = this.execute(s, req, abort, d);
    s.inflight = { digest: d, promise, abort };
    const reply = await promise;
    s.inflight = undefined;
    // "busy" is back-pressure, not an attempt: the lease stays usable. Anything else spends it.
    const retryable = !reply.ok && reply.reason === "busy";
    if (s.active && s.lease.epoch === this.epoch && !retryable) s.done = { digest: d, reply };
    if (!retryable) this.journalOutcome(s, d, reply);
    return reply;
  }

  /**
   * Lease not in memory (broker restarted, or released). Only a durable outcome can answer, and never by running
   * anything: DONE replays its stored answer, DENIED replays its stored denial, UNKNOWN/RUNNING => reconciliation.
   */
  private async callFromJournal(leaseId: string, raw: unknown): Promise<BrokerReply> {
    if (!this.db) return deny("lease_unknown");
    if (this.db.query("SELECT 1 FROM closed WHERE lease_id=?").get(leaseId)) return deny("lease_unknown");
    const row = this.db.query("SELECT digest, state, reply FROM ops WHERE lease_id=?").get(leaseId) as
      | { digest: string; state: string; reply: string | null }
      | null;
    if (!row) return deny("lease_unknown");
    const req = this.parse(raw, NO_LIMIT);
    if ("ok" in req) return req;
    const d = hexSha256(`${req.max_output_tokens}\u0000${req.input}`);
    if (row.digest !== d) return deny("lease_exhausted");
    if (row.state === "DONE" && row.reply) return { ...(JSON.parse(row.reply) as BrokerOk), replayed: true };
    if (row.state === "DENIED" && row.reply) return JSON.parse(row.reply) as BrokerDeny;
    return deny("reconciliation_required");
  }

  /**
   * Read-only: what the broker knows about (lease, request). Used by the recovery monitor to decide, WITHOUT
   * running anything, whether a retry is a safe replay, a wait, or a stop.
   */
  async status(leaseId: string, raw: unknown): Promise<LeaseStatus> {
    const req = this.parse(raw, NO_LIMIT);
    if ("ok" in req) return "BAD_REQUEST";
    const d = hexSha256(`${req.max_output_tokens}\u0000${req.input}`);
    const s = this.leases.get(leaseId);
    if (s) {
      if (s.lease.epoch !== this.epoch || !s.active) return "NOT_FOUND";
      if (s.done) return s.done.digest === d ? "FINISHED" : "MISMATCH";
      if (s.inflight) return s.inflight.digest === d ? "IN_FLIGHT" : "MISMATCH";
      return "NEW"; // leased, never spent (e.g. busy): a plain call is safe
    }
    if (!this.db || this.db.query("SELECT 1 FROM closed WHERE lease_id=?").get(leaseId)) return "NOT_FOUND";
    const row = this.db.query("SELECT digest, state FROM ops WHERE lease_id=?").get(leaseId) as
      | { digest: string; state: string }
      | null;
    if (!row) return "NOT_FOUND";
    if (row.digest !== d) return "MISMATCH";
    return row.state === "DONE" || row.state === "DENIED" ? "FINISHED" : "UNKNOWN";
  }

  /**
   * OPERATOR ONLY (never the guest or the client). Resolves an UNKNOWN outcome after someone checked the provider.
   * "not_executed": the provider never ran it => terminal denial; a new operation needs a new lease (new charge decision).
   * "executed": the provider's recorded answer is supplied => stored as DONE and metered once.
   */
  reconcile(leaseId: string, verdict: ReconcileVerdict): void {
    if (!this.db) throw new Error("reconcile: no journal");
    const row = this.db.query("SELECT state, usage FROM ops WHERE lease_id=?").get(leaseId) as
      | { state: string; usage: string | null }
      | null;
    if (!row || row.state !== "UNKNOWN") throw new Error("reconcile: not UNKNOWN");
    const usage: Usage = row.usage ? (JSON.parse(row.usage) as Usage) : { input_tokens: 0, output_tokens: 0, runtime_calls: 0 };
    if (verdict.kind === "not_executed") {
      this.db.run("UPDATE ops SET state='DENIED', reply=? WHERE lease_id=?", [
        JSON.stringify({ ok: false, reason: "broker_unavailable" }),
        leaseId,
      ]);
      return;
    }
    if (!validResult({ text: verdict.text, input_tokens: verdict.input_tokens, output_tokens: verdict.output_tokens, cache_hit_tokens: verdict.cache_hit_tokens } as RuntimeResult, Number.MAX_SAFE_INTEGER))
      throw new Error("reconcile: invalid answer");
    usage.input_tokens += verdict.input_tokens;
    usage.output_tokens += verdict.output_tokens;
    usage.runtime_calls = Math.max(usage.runtime_calls, 1); // the attempt was already counted when it started
    const reply: BrokerOk = {
      ok: true,
      text: verdict.text,
      input_tokens: verdict.input_tokens,
      output_tokens: verdict.output_tokens,
      cache_hit_tokens: verdict.cache_hit_tokens,
      replayed: false,
    };
    this.db.run("UPDATE ops SET state='DONE', reply=?, usage=? WHERE lease_id=?", [
      JSON.stringify(reply),
      JSON.stringify(usage),
      leaseId,
    ]);
  }

  /** Written BEFORE the answer leaves the broker. "busy" leaves no trace (the lease was never spent). */
  private journalOutcome(s: LeaseState, digest: string, reply: BrokerReply): void {
    if (!this.db || (!reply.ok && reply.reason === "busy")) return;
    const state = reply.ok ? "DONE" : s.started ? "UNKNOWN" : "DENIED";
    const stored = reply.ok ? { ...reply, replayed: false } : reply;
    this.db.run("INSERT OR REPLACE INTO ops(lease_id, digest, state, reply, usage) VALUES(?,?,?,?,?)", [
      s.lease.lease_id,
      digest,
      state,
      JSON.stringify(stored),
      JSON.stringify(s.usage),
    ]);
  }

  private async acquire(signal: AbortSignal): Promise<boolean> {
    const max = this.o.maxConcurrency ?? 1;
    if (this.inFlight < max) {
      this.inFlight++;
      return true;
    }
    if (this.queue.length >= (this.o.maxQueue ?? 4)) {
      this.stats.busy++;
      return false;
    }
    return new Promise((resolve) => {
      const w = { resolve, signal };
      this.queue.push(w);
      signal.addEventListener("abort", () => {
        const i = this.queue.indexOf(w);
        if (i >= 0) (this.queue.splice(i, 1), resolve(false));
      });
    });
  }

  private releaseSlot() {
    const next = this.queue.shift();
    if (next) next.resolve(true); // slot handed over; inFlight unchanged
    else this.inFlight--;
  }

  private async execute(
    s: LeaseState,
    req: { input: string; max_output_tokens: number },
    abort: AbortController,
    digest: string,
  ): Promise<BrokerReply> {
    // Tenant admission: check and reserve in one synchronous step (single-threaded event loop => atomic).
    const tenant = s.lease.tenant_id;
    const cap = this.o.maxTenantConcurrency;
    const held = this.tenantSlots.get(tenant) ?? 0;
    if (cap !== undefined && held >= cap) return deny("busy");
    this.tenantSlots.set(tenant, held + 1);
    try {
      return await this.executeAdmitted(s, req, abort, digest);
    } finally {
      const n = (this.tenantSlots.get(tenant) ?? 1) - 1;
      if (n <= 0) this.tenantSlots.delete(tenant);
      else this.tenantSlots.set(tenant, n);
    }
  }

  private async executeAdmitted(
    s: LeaseState,
    req: { input: string; max_output_tokens: number },
    abort: AbortController,
    digest: string,
  ): Promise<BrokerReply> {
    const epoch = this.epoch;
    const remaining = s.lease.deadline - this.clock();
    const timeoutMs = Math.max(1, Math.min(this.o.callTimeoutMs ?? 30_000, remaining));
    let timedOut = false;
    const timer = setTimeout(() => ((timedOut = true), abort.abort()), timeoutMs);
    try {
      if (!(await this.acquire(abort.signal))) {
        if (abort.signal.aborted) return timedOut ? deny("timeout") : this.abortReason(s, epoch);
        return deny("busy");
      }
      this.stats.max_in_flight = Math.max(this.stats.max_in_flight, this.inFlight);
      try {
        if (abort.signal.aborted) return timedOut ? deny("timeout") : this.abortReason(s, epoch);
        this.cache.sweep();
        this.stats.runtime_calls++;
        s.usage.runtime_calls++;
        s.started = true;
        // Durable BEFORE the runtime is touched: if the process dies now, the next start sees RUNNING => UNKNOWN.
        this.db?.run("INSERT OR REPLACE INTO ops(lease_id, digest, state, reply, usage) VALUES(?,?,'RUNNING',NULL,NULL)", [
          s.lease.lease_id,
          digest,
        ]);
        const r = await raceAbort(
          this.o.runtime.generate({
            tenant_id: s.lease.tenant_id,
            model: s.lease.model,
            input: req.input,
            max_output_tokens: req.max_output_tokens,
            signal: abort.signal,
            cache: this.cache.view(s.lease.tenant_id, s.lease.model),
          }),
          abort.signal,
        );
        if (epoch !== this.epoch) return deny("broker_unavailable");
        if (!s.active) return deny("cancelled");
        if (!validResult(r, req.max_output_tokens)) return deny("runtime_error");
        s.usage.input_tokens += r.input_tokens;
        s.usage.output_tokens += r.output_tokens;
        return { ok: true, ...r, replayed: false };
      } catch {
        if (timedOut) return deny("timeout");
        if (abort.signal.aborted) return this.abortReason(s, epoch);
        return deny("runtime_error");
      } finally {
        if (epoch === this.epoch) this.releaseSlot();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private abortReason(s: LeaseState, epoch: number): BrokerDeny {
    return epoch !== this.epoch ? deny("broker_unavailable") : !s.active ? deny("cancelled") : deny("timeout");
  }

  /** Supervisor: job ended/cancelled/expired. Aborts its in-flight call and makes the lease unusable. Idempotent. */
  release(leaseId: string): Usage {
    const s = this.leases.get(leaseId);
    if (!s) return { input_tokens: 0, output_tokens: 0, runtime_calls: 0 };
    s.active = false;
    s.inflight?.abort.abort();
    this.leases.delete(leaseId);
    this.db?.run("INSERT OR IGNORE INTO closed(lease_id) VALUES(?)", [leaseId]);
    return { ...s.usage };
  }

  /**
   * Simulates the broker process dying: every in-flight call ends with broker_unavailable, every lease is lost,
   * caches are dropped. A new epoch starts; old leases are rejected. Nothing is persisted on purpose (fail closed).
   */
  crash(): void {
    this.stats.crashes++;
    this.epoch++;
    for (const s of this.leases.values()) (s.active = false, s.inflight?.abort.abort());
    this.leases.clear();
    for (const w of this.queue.splice(0)) w.resolve(false);
    this.inFlight = 0;
    this.cache.clear();
  }

  snapshot() {
    return { leases: this.leases.size, in_flight: this.inFlight, queued: this.queue.length, cache_entries: this.cache.entries() };
  }
}

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => (signal.removeEventListener("abort", onAbort), resolve(v)),
      (e) => (signal.removeEventListener("abort", onAbort), reject(e)),
    );
  });
}

function validResult(r: RuntimeResult, maxOut: number): boolean {
  return (
    typeof r === "object" &&
    r !== null &&
    typeof r.text === "string" &&
    r.text.length <= 256 * 1024 &&
    [r.input_tokens, r.output_tokens, r.cache_hit_tokens].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    r.output_tokens <= maxOut
  );
}

// ---------------------------------------------------------------------------------------------------------------
// FakeRuntime: deterministic, no model. Simulates a prefix/KV cache through the tenant view it is handed.

export type FakeRuntimeMode = "ok" | "crash" | "hang" | "slow" | "garbage";

export class FakeRuntime implements InferenceRuntime {
  readonly runtime_id = "fake-runtime.v0";
  readonly kv_reuse = "tenant-scoped" as const;
  in_flight = 0;
  max_in_flight = 0;
  calls = 0;
  aborted = 0;
  constructor(
    readonly models: readonly ModelRef[],
    readonly runtime_digest: string,
    public mode: FakeRuntimeMode = "ok",
    public slowMs = 30,
    private readonly prefixWords = 8,
  ) {}

  async generate(c: RuntimeCall): Promise<RuntimeResult> {
    this.calls++;
    this.in_flight++;
    this.max_in_flight = Math.max(this.max_in_flight, this.in_flight);
    try {
      if (this.mode === "crash") throw new Error("runtime crashed");
      if (this.mode === "hang" || this.mode === "slow") {
        await new Promise<void>((resolve, reject) => {
          const t = this.mode === "slow" ? setTimeout(resolve, this.slowMs) : undefined;
          c.signal.addEventListener("abort", () => (clearTimeout(t), this.aborted++, reject(new Error("aborted"))), {
            once: true,
          });
        });
      }
      if (this.mode === "garbage") return { text: "x", input_tokens: -1, output_tokens: 1e9, cache_hit_tokens: 0 };
      const words = c.input.split(/\s+/).filter(Boolean);
      const prefix = words.slice(0, this.prefixWords).join(" ");
      const pd = hexSha256(prefix);
      const hit = c.cache.get(pd) ?? 0;
      c.cache.put(pd, Math.min(words.length, this.prefixWords));
      const n = Math.min(c.max_output_tokens, 4);
      const text =
        `fake:${c.model.model_id}:${hexSha256(c.input).slice(0, 16)}` +
        Array.from({ length: n }, (_, i) => ` t${i}`).join("");
      return { text, input_tokens: words.length, output_tokens: n, cache_hit_tokens: hit };
    } finally {
      this.in_flight--;
    }
  }
}
