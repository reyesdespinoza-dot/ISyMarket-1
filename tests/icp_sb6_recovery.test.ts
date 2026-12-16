// SB6 phase 2 (ADR 0006): SessionRecovery + broker status/reconcile. Always on, no VM, no network.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRuntime, InferenceBroker, type BrokerReply, type ModelRef } from "../src/icp/broker";
import { SessionRecovery, type RecoveryTransport } from "../src/icp/recovery";
import type { SandboxSpec } from "../src/icp/sandbox";

const MODEL: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "a".repeat(64) };
const dir = mkdtempSync(join(tmpdir(), "icp-sb6r-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let seq = 0;
const journal = () => join(dir, `r-${++seq}.sqlite`);
const spec = (): SandboxSpec =>
  ({
    backend_id: "test", job_id: `job-${seq}-${Math.random()}`, tenant_id: "buyer-a", allowed_operation: "inference.generate",
    model_id: MODEL.model_id, model_digest: MODEL.model_digest, runtime_digest: "x", vcpu: 1, memory_bytes: 1 << 28,
    output_bytes: 1 << 15, walltime_ms: 60_000, network_policy: "deny", channel_policy: "broker-only",
  }) as SandboxSpec;
const LIM = { max_input_bytes: 4096, max_output_tokens: 8 };
const req = (input = "hola mundo", max_output_tokens = 4) => ({ op: "generate", input, max_output_tokens });
const rt = (mode: FakeRuntimeMode = "ok") => new FakeRuntime([MODEL], "sha256:" + "c".repeat(64), mode);
type FakeRuntimeMode = FakeRuntime["mode"];
const noSleep = async () => {};

/** Wraps a real broker. plan(kind, n) decides what the network does on the n-th call of that kind. */
function wire(b: InferenceBroker, plan: (kind: "call" | "status", n: number) => "ok" | "lost" | "down" = () => "ok") {
  const n = { call: 0, status: 0 };
  const t: RecoveryTransport = {
    async call(leaseId, raw) {
      const step = plan("call", ++n.call);
      if (step === "down") throw new Error("down before arrival");
      const r = await b.call(leaseId, raw);
      if (step === "lost") throw new Error("response lost");
      return r;
    },
    async status(leaseId, raw) {
      const step = plan("status", ++n.status);
      if (step !== "ok") throw new Error("status unreachable");
      return b.status(leaseId, raw);
    },
  };
  return t;
}
const reason = (r: BrokerReply) => (r.ok ? "ok" : r.reason);

describe("SB6 recovery: lost responses never create work", () => {
  test("answer computed, response lost => status FINISHED => replay; the runtime ran once", async () => {
    const r1 = rt();
    const b = new InferenceBroker({ runtime: r1, journal: journal(), clock: () => 1_000 });
    const l = b.issueLease(spec(), LIM);
    const rec = new SessionRecovery(wire(b, (k, n) => (k === "call" && n === 1 ? "lost" : "ok")), { sleep: noSleep });
    const out = await rec.call("buyer-a", l.lease_id, req("uno"));
    expect(out.ok && out.replayed).toBe(true);
    expect(r1.calls).toBe(1);
    expect(b.usage(l.lease_id).runtime_calls).toBe(1);
    expect(rec.stats.recoveries).toBe(1);
  });

  test("transport down before arrival => status NEW/NOT_FOUND path => one real execution", async () => {
    const r1 = rt();
    const b = new InferenceBroker({ runtime: r1, journal: journal(), clock: () => 1_000 });
    const l = b.issueLease(spec(), LIM);
    const rec = new SessionRecovery(wire(b, (k, n) => (k === "call" && n <= 2 ? "down" : "ok")), { sleep: noSleep });
    expect(reason(await rec.call("buyer-a", l.lease_id, req("dos")))).toBe("ok");
    expect(r1.calls).toBe(1);
  });

  test("broker restarted while unknown: UNKNOWN => reconciliation_required, runtime never called again", async () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rt("hang"), journal: path, clock: () => 1_000, callTimeoutMs: 60_000 });
    const l = b1.issueLease(spec(), LIM);
    const p = b1.call(l.lease_id, req("x"));
    await Bun.sleep(5);
    b1.crash();
    await p;
    const r2 = rt();
    const b2 = new InferenceBroker({ runtime: r2, journal: path, clock: () => 1_000 });
    const rec = new SessionRecovery(wire(b2, (k, n) => (k === "call" && n === 1 ? "lost" : "ok")), { sleep: noSleep });
    expect(reason(await rec.call("buyer-a", l.lease_id, req("x")))).toBe("reconciliation_required");
    expect(r2.calls).toBe(0);
  });

  test("operator reconcile 'executed' with the provider's answer => replay once; metered once", async () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rt("hang"), journal: path, clock: () => 1_000, callTimeoutMs: 60_000 });
    const l = b1.issueLease(spec(), LIM);
    const p = b1.call(l.lease_id, req("y"));
    await Bun.sleep(5);
    b1.crash();
    await p;
    const b2 = new InferenceBroker({ runtime: rt(), journal: path, clock: () => 1_000 });
    expect(await b2.status(l.lease_id, req("y"))).toBe("UNKNOWN");
    b2.reconcile(l.lease_id, { kind: "executed", text: "provider-says", input_tokens: 2, output_tokens: 3, cache_hit_tokens: 0 });
    expect(await b2.status(l.lease_id, req("y"))).toBe("FINISHED");
    const out = await b2.call(l.lease_id, req("y"));
    expect(out.ok && out.text).toBe("provider-says");
    expect(b2.usage(l.lease_id)).toEqual({ input_tokens: 2, output_tokens: 3, runtime_calls: 1 });
  });

  test("operator reconcile 'not_executed' => terminal denial; a new job needs a new lease", async () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rt("hang"), journal: path, clock: () => 1_000, callTimeoutMs: 60_000 });
    const l = b1.issueLease(spec(), LIM);
    const p = b1.call(l.lease_id, req("z"));
    await Bun.sleep(5);
    b1.crash();
    await p;
    const r2 = rt();
    const b2 = new InferenceBroker({ runtime: r2, journal: path, clock: () => 1_000 });
    b2.reconcile(l.lease_id, { kind: "not_executed" });
    expect(reason(await b2.call(l.lease_id, req("z")))).toBe("broker_unavailable");
    expect(r2.calls).toBe(0);
  });

  test("reconcile refuses anything that is not UNKNOWN", async () => {
    const b = new InferenceBroker({ runtime: rt(), journal: journal(), clock: () => 1_000 });
    const l = b.issueLease(spec(), LIM);
    await b.call(l.lease_id, req("ok"));
    expect(() => b.reconcile(l.lease_id, { kind: "not_executed" })).toThrow("not UNKNOWN");
  });

  test("busy is back-pressure: recovery waits and the lease is still spendable", async () => {
    const r1 = rt("slow");
    const b = new InferenceBroker({ runtime: r1, clock: () => 1_000, maxConcurrency: 1, maxQueue: 0 });
    const a = b.issueLease(spec(), LIM);
    const c = b.issueLease(spec(), LIM);
    const first = b.call(a.lease_id, req("p"));
    // real (short) sleeps: the busy lease must outlive the slow first call
    const rec = new SessionRecovery(wire(b), { baseMs: 10, capMs: 40, maxAttempts: 30, bucketCapacity: 100 });
    expect(reason(await rec.call("buyer-a", c.lease_id, req("q")))).toBe("ok");
    await first;
    expect(r1.calls).toBe(2);
  });
});

describe("SB6 recovery: bounded, rate limited, never a storm", () => {
  test("a tenant that keeps disconnecting exhausts its bucket: rate_limited, not more load", async () => {
    const b = new InferenceBroker({ runtime: rt(), clock: () => 1_000 });
    const l = b.issueLease(spec(), LIM);
    let transportCalls = 0;
    const t: RecoveryTransport = {
      call: async () => (transportCalls++, Promise.reject(new Error("down"))),
      status: async () => Promise.reject(new Error("down")),
    };
    const rec = new SessionRecovery(t, { sleep: noSleep, bucketCapacity: 2, bucketRefillPerSec: 0, maxAttempts: 10, clock: () => 1_000 });
    expect(reason(await rec.call("buyer-x", l.lease_id, req()))).toBe("rate_limited");
    expect(transportCalls).toBeLessThanOrEqual(3);
    expect(rec.stats.rate_limited).toBe(1);
  });

  test("window exhausted => recovery_exhausted, attempts bounded", async () => {
    const b = new InferenceBroker({ runtime: rt(), clock: () => 1_000 });
    const l = b.issueLease(spec(), LIM);
    let now = 0;
    let calls = 0;
    const t: RecoveryTransport = {
      call: async () => (calls++, Promise.reject(new Error("down"))),
      status: async () => Promise.reject(new Error("down")),
    };
    const rec = new SessionRecovery(t, {
      sleep: async (ms) => void (now += ms),
      clock: () => now,
      windowMs: 500,
      baseMs: 100,
      capMs: 200,
      random: () => 1,
      bucketCapacity: 100,
      maxAttempts: 50,
    });
    expect(reason(await rec.call("t", l.lease_id, req()))).toBe("recovery_exhausted");
    expect(calls).toBeLessThanOrEqual(50);
    expect(now).toBeLessThanOrEqual(700);
  });

  test("storm: 200 clients, half lose their response at random; no lease ever runs twice; runtime calls == completed", async () => {
    const r1 = rt();
    const b = new InferenceBroker({ runtime: r1, clock: () => 1_000, maxConcurrency: 8, maxQueue: 500 });
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const outs: BrokerReply[] = [];
    const leases: string[] = [];
    let maxTransport = 0;
    await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const l = b.issueLease(spec(), LIM);
        const plan = (k: "call" | "status") => (k === "call" && rnd() < 0.5 ? "lost" : "ok") as "lost" | "ok";
        const rec = new SessionRecovery(wire(b, (k) => plan(k)), {
          sleep: noSleep,
          bucketCapacity: 1000,
          maxAttempts: 6,
          random: () => 0.5,
        });
        leases.push(l.lease_id);
        outs.push(await rec.call("tenant-" + (i % 4), l.lease_id, req("storm " + i)));
        maxTransport = Math.max(maxTransport, rec.stats.transport_calls);
      }),
    );
    // Losing a response 6 times in a row is allowed to give up; what is never allowed is a second execution.
    expect(outs.every((o) => o.ok || (!o.ok && o.reason === "recovery_exhausted"))).toBe(true);
    expect(outs.filter((o) => o.ok).length).toBeGreaterThan(180);
    expect(outs.filter((o) => o.ok && o.replayed).length).toBeGreaterThan(0);
    for (const id of leases) expect(b.usage(id).runtime_calls).toBeLessThanOrEqual(1);
    expect(r1.calls).toBe(leases.filter((id) => b.usage(id).runtime_calls === 1).length);
    expect(maxTransport).toBeLessThanOrEqual(6);
  });
});

describe("SB6 tenant admission (ChatGPT review: cap per tenant in the broker)", () => {
  class TenantProbe extends FakeRuntime {
    cur = new Map<string, number>();
    max = new Map<string, number>();
    override async generate(c: Parameters<FakeRuntime["generate"]>[0]) {
      const t = c.tenant_id;
      const n = (this.cur.get(t) ?? 0) + 1;
      this.cur.set(t, n);
      this.max.set(t, Math.max(this.max.get(t) ?? 0, n));
      try {
        return await super.generate(c);
      } finally {
        this.cur.set(t, (this.cur.get(t) ?? 1) - 1);
      }
    }
  }

  test("200 clients over 4 tenants, cap 4 per tenant: never more than 4 admitted per tenant, no duplicate execution, status stays readable", async () => {
    const probe = new TenantProbe([MODEL], "sha256:" + "c".repeat(64), "slow", 3);
    const b = new InferenceBroker({ runtime: probe, clock: () => 1_000, maxConcurrency: 16, maxQueue: 1000, maxTenantConcurrency: 4 });
    // One hog tenant with 150 clients, three small ones with 50 in total: without the cap the hog takes every slot.
    const tenants = ["hog", "t-b", "t-c", "t-d"];
    const leases: { id: string; tenant: string }[] = [];
    const outs: BrokerReply[] = [];
    await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const tenant = i < 150 ? "hog" : tenants[1 + (i % 3)]!;
        const id = b.issueLease({ ...spec(), tenant_id: tenant }, LIM).lease_id;
        leases.push({ id, tenant });
        const rec = new SessionRecovery(wire(b), { baseMs: 1, capMs: 5, maxAttempts: 2000, windowMs: 120_000, bucketCapacity: 100_000, bucketRefillPerSec: 100_000 });
        outs.push(await rec.call(tenant, id, req("tenant storm " + i)));
      }),
    );
    expect(outs.every((o) => o.ok)).toBe(true);
    for (const t of tenants) expect(probe.max.get(t) ?? 0).toBeLessThanOrEqual(4);
    expect(probe.max.get("hog") ?? 0).toBeGreaterThan(0);
    expect(probe.calls).toBe(200);
    for (const l of leases) expect(b.usage(l.id).runtime_calls).toBe(1);
    expect(await b.status(leases[0]!.id, req("tenant storm 0"))).toBe("FINISHED");
  });
});
