// SB3: InferenceBroker (logical inference device) with FakeRuntime. Always on, no VM, no model, no network.
import { describe, expect, test } from "bun:test";
import { FakeRuntime, InferenceBroker, type BrokerReply, type ModelRef } from "../src/icp/broker";
import type { SandboxSpec } from "../src/icp/sandbox";

const MODEL: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "a".repeat(64) };
const OTHER: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "b".repeat(64) };

function setup(over: Partial<ConstructorParameters<typeof InferenceBroker>[0]> = {}, mode: FakeRuntime["mode"] = "ok") {
  const now = { t: 1_000_000 };
  const rt = new FakeRuntime([MODEL], "sha256:" + "c".repeat(64), mode);
  const broker = new InferenceBroker({ runtime: rt, clock: () => now.t, ...over });
  return { now, rt, broker };
}

let jobSeq = 0;
function spec(tenant = "buyer-a", over: Partial<SandboxSpec> = {}): SandboxSpec {
  return {
    backend_id: "test", job_id: `job-${++jobSeq}`, tenant_id: tenant, allowed_operation: "inference.generate",
    model_id: MODEL.model_id, model_digest: MODEL.model_digest, runtime_digest: "x", vcpu: 1,
    memory_bytes: 1 << 28, output_bytes: 1 << 15, walltime_ms: 10_000, network_policy: "deny",
    channel_policy: "broker-only", ...over,
  };
}
const LIM = { max_input_bytes: 4096, max_output_tokens: 8 };
const req = (input = "hola mundo", max_output_tokens = 4) => ({ op: "generate", input, max_output_tokens });
const reason = (r: BrokerReply) => (r.ok ? "ok" : r.reason);

describe("SB3 broker: lease and model", () => {
  test("happy path: one generate, usage metered by the broker", async () => {
    const { broker, rt } = setup();
    const l = broker.issueLease(spec(), LIM);
    const r = await broker.call(l.lease_id, req("uno dos tres"));
    expect(r.ok).toBe(true);
    expect(r.ok && r.text.startsWith("fake:fake-tiny-1:")).toBe(true);
    expect(broker.usage(l.lease_id)).toEqual({ input_tokens: 3, output_tokens: 4, runtime_calls: 1 });
    expect(rt.calls).toBe(1);
  });

  test("model not allowlisted by digest => no lease (same id, other digest too)", () => {
    const { broker } = setup();
    expect(() => broker.issueLease(spec("buyer-a", { model_digest: OTHER.model_digest }), LIM)).toThrow(/allowlisted/);
    expect(() => broker.issueLease(spec("buyer-a", { model_id: "otro" }), LIM)).toThrow(/allowlisted/);
    expect(() => broker.issueLease(spec("buyer-a", { channel_policy: "x" as "broker-only" }), LIM)).toThrow(/policy/);
    expect(() => broker.issueLease(spec(), { max_input_bytes: 0, max_output_tokens: 1 })).toThrow(/limits/);
  });

  test("invalid lease: unknown, forged, released, expired", async () => {
    const { broker, now, rt } = setup();
    expect(reason(await broker.call("lease-nope", req()))).toBe("lease_unknown");
    const l = broker.issueLease(spec(), LIM);
    expect(reason(await broker.call(l.lease_id + "x", req()))).toBe("lease_unknown");
    const l2 = broker.issueLease(spec(), LIM);
    broker.release(l2.lease_id);
    expect(reason(await broker.call(l2.lease_id, req()))).toBe("lease_unknown");
    now.t += 10_000;
    expect(reason(await broker.call(l.lease_id, req()))).toBe("lease_expired");
    expect(rt.calls).toBe(0);
  });

  test("lease of tenant A is not usable to reach B's job: identity is only the lease", async () => {
    const { broker } = setup();
    const a = broker.issueLease(spec("buyer-a"), LIM);
    const b = broker.issueLease(spec("buyer-b"), LIM);
    expect(a.lease_id).not.toBe(b.lease_id);
    expect(a.tenant_id).toBe("buyer-a");
    const r = await broker.call(a.lease_id, req());
    expect(r.ok).toBe(true);
    expect(broker.usage(b.lease_id).runtime_calls).toBe(0);
  });
});

describe("SB3 broker: malformed input", () => {
  const cases: [string, unknown, string][] = [
    ["null", null, "bad_request"],
    ["array", [1], "bad_request"],
    ["string", "generate hola", "bad_request"],
    ["model chosen by guest", { ...req(), model: "otro" }, "bad_request"],
    ["runtime flag", { ...req(), flags: "--n-gpu-layers 99" }, "bad_request"],
    ["missing key", { op: "generate", input: "x" }, "bad_request"],
    ["other op", { ...req(), op: "exec" }, "bad_request"],
    ["float tokens", req("x", 1.5), "bad_request"],
    ["zero tokens", req("x", 0), "bad_request"],
    ["string tokens", { op: "generate", input: "x", max_output_tokens: "4" }, "bad_request"],
    ["input not string", { op: "generate", input: 7, max_output_tokens: 4 }, "bad_request"],
    ["lone surrogate", req("a\uD800b"), "bad_request"],
    ["too many tokens", req("x", 9), "output_tokens_exceed_lease"],
    ["too large", req("y".repeat(4097)), "input_too_large"],
  ];
  for (const [name, raw, want] of cases)
    test(name, async () => {
      const { broker, rt } = setup();
      const l = broker.issueLease(spec(), LIM);
      expect(reason(await broker.call(l.lease_id, raw))).toBe(want);
      expect(rt.calls).toBe(0);
      expect(broker.usage(l.lease_id).runtime_calls).toBe(0);
    });
});

describe("SB3 broker: tenant-scoped prefix/KV cache", () => {
  const P = "prefijo comun de ocho palabras para el cache";
  test("A warms a prefix; B with the SAME prefix gets no hit; A does", async () => {
    const { broker } = setup();
    const a1 = await broker.call(broker.issueLease(spec("buyer-a"), LIM).lease_id, req(P + " A1"));
    const b1 = await broker.call(broker.issueLease(spec("buyer-b"), LIM).lease_id, req(P + " B1"));
    const a2 = await broker.call(broker.issueLease(spec("buyer-a"), LIM).lease_id, req(P + " A2"));
    expect(a1.ok && a1.cache_hit_tokens).toBe(0);
    expect(b1.ok && b1.cache_hit_tokens).toBe(0); // no cross-tenant reuse
    expect(a2.ok && a2.cache_hit_tokens).toBe(8);
    expect(broker.cache.entries("buyer-a")).toBe(1);
    expect(broker.cache.entries("buyer-b")).toBe(1);
  });

  test("TTL expiry and tenant purge clear the cache", async () => {
    const { broker, now } = setup({ cacheTtlMs: 1000 });
    await broker.call(broker.issueLease(spec("buyer-a"), LIM).lease_id, req(P));
    now.t += 1000;
    const r = await broker.call(broker.issueLease(spec("buyer-a"), LIM).lease_id, req(P));
    expect(r.ok && r.cache_hit_tokens).toBe(0);
    expect(broker.cache.purgeTenant("buyer-a")).toBe(1);
    expect(broker.cache.entries()).toBe(0);
    await broker.call(broker.issueLease(spec("buyer-b"), LIM).lease_id, req(P));
    now.t += 1000;
    expect(broker.cache.sweep()).toBe(1);
  });

  test("per-tenant cap: a noisy tenant evicts only its own entries", async () => {
    const { broker } = setup({ cacheMaxEntriesPerTenant: 3 });
    await broker.call(broker.issueLease(spec("buyer-b"), LIM).lease_id, req("b solo"));
    for (let i = 0; i < 10; i++) await broker.call(broker.issueLease(spec("buyer-a"), LIM).lease_id, req(`a${i} x`));
    expect(broker.cache.entries("buyer-a")).toBe(3);
    expect(broker.cache.entries("buyer-b")).toBe(1);
  });

  test("a different model digest never shares cache (key includes model digest)", () => {
    const { broker } = setup();
    broker.cache.view("buyer-a", MODEL).put("p", 5);
    expect(broker.cache.view("buyer-a", OTHER).get("p")).toBeUndefined();
    expect(broker.cache.view("buyer-b", MODEL).get("p")).toBeUndefined();
    expect(broker.cache.view("buyer-a", MODEL).get("p")).toBe(5);
  });
});

describe("SB3 broker: retry, replay, crash, cancel, timeout", () => {
  test("identical retry => same answer, replayed, NOT recomputed nor re-metered; other request => exhausted", async () => {
    const { broker, rt } = setup();
    const l = broker.issueLease(spec(), LIM);
    const r1 = await broker.call(l.lease_id, req("hola"));
    const r2 = await broker.call(l.lease_id, req("hola"));
    expect(r2.ok && r2.replayed).toBe(true);
    expect(r2.ok && r1.ok && r2.text === r1.text).toBe(true);
    expect(reason(await broker.call(l.lease_id, req("otra")))).toBe("lease_exhausted");
    expect(rt.calls).toBe(1);
    expect(broker.usage(l.lease_id)).toEqual({ input_tokens: 1, output_tokens: 4, runtime_calls: 1 });
  });

  test("concurrent duplicates share one runtime call", async () => {
    const { broker, rt } = setup({}, "slow");
    const l = broker.issueLease(spec(), LIM);
    const rs = await Promise.all([1, 2, 3].map(() => broker.call(l.lease_id, req("x"))));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && r.replayed).length).toBe(2);
    expect(rt.calls).toBe(1);
  });

  test("broker crash mid-call: broker_unavailable, runtime aborted, old leases dead, nothing metered", async () => {
    const { broker, rt } = setup({}, "hang");
    const l = broker.issueLease(spec(), LIM);
    const p = broker.call(l.lease_id, req());
    await Bun.sleep(5);
    broker.crash();
    expect(reason(await p)).toBe("broker_unavailable");
    expect(rt.aborted).toBe(1);
    expect(reason(await broker.call(l.lease_id, req()))).toBe("lease_unknown");
    expect(broker.usage(l.lease_id).output_tokens).toBe(0);
    expect(broker.snapshot()).toEqual({ leases: 0, in_flight: 0, queued: 0, cache_entries: 0 });
    // A fresh lease after the "restart" works normally.
    rt.mode = "ok";
    expect((await broker.call(broker.issueLease(spec(), LIM).lease_id, req())).ok).toBe(true);
  });

  test("release (supervisor cancel) aborts the running call and a queued one", async () => {
    const { broker, rt } = setup({ maxConcurrency: 1 }, "hang");
    const l1 = broker.issueLease(spec(), LIM);
    const l2 = broker.issueLease(spec(), LIM);
    const p1 = broker.call(l1.lease_id, req());
    const p2 = broker.call(l2.lease_id, req());
    await Bun.sleep(5);
    expect(broker.snapshot().queued).toBe(1);
    broker.release(l2.lease_id);
    broker.release(l1.lease_id);
    expect(reason(await p1)).toBe("cancelled");
    expect(reason(await p2)).toBe("cancelled");
    expect(rt.calls).toBe(1); // the queued one never reached the runtime
    expect(broker.snapshot()).toEqual({ leases: 0, in_flight: 0, queued: 0, cache_entries: 0 });
  });

  test("runtime that never answers is cut by the broker timeout", async () => {
    const { broker, rt } = setup({ callTimeoutMs: 40 }, "hang");
    const t0 = performance.now();
    expect(reason(await broker.call(broker.issueLease(spec(), LIM).lease_id, req()))).toBe("timeout");
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(rt.aborted).toBe(1);
    expect(broker.snapshot().in_flight).toBe(0);
  });

  test("runtime crash and garbage answers => runtime_error, nothing metered", async () => {
    for (const mode of ["crash", "garbage"] as const) {
      const { broker } = setup({}, mode);
      const l = broker.issueLease(spec(), LIM);
      expect(reason(await broker.call(l.lease_id, req()))).toBe("runtime_error");
      expect(broker.usage(l.lease_id).output_tokens).toBe(0);
    }
  });
});

describe("SB3 broker: bounded load", () => {
  test("30 tenants-jobs, concurrency 2, queue 4: never >2 in flight, excess gets busy, lease survives busy", async () => {
    const { broker, rt } = setup({ maxConcurrency: 2, maxQueue: 4 }, "slow");
    rt.slowMs = 20;
    const leases = Array.from({ length: 30 }, (_, i) => broker.issueLease(spec(i % 2 ? "buyer-a" : "buyer-b"), LIM));
    const first = await Promise.all(leases.map((l, i) => broker.call(l.lease_id, req(`carga ${i}`))));
    const ok = first.filter((r) => r.ok).length;
    const busy = first.filter((r) => !r.ok && r.reason === "busy").length;
    expect(ok + busy).toBe(30);
    expect(ok).toBe(6); // 2 running + 4 queued
    expect(rt.max_in_flight).toBeLessThanOrEqual(2);
    expect(broker.stats.max_in_flight).toBeLessThanOrEqual(2);
    // busy is back-pressure, not a spent attempt: retrying sequentially succeeds
    for (const [i, l] of leases.entries()) if (!first[i]!.ok) expect((await broker.call(l.lease_id, req(`carga ${i}`))).ok).toBe(true);
    expect(rt.calls).toBe(30);
    for (const l of leases) broker.release(l.lease_id);
    expect(broker.snapshot().leases).toBe(0);
    expect(broker.snapshot().in_flight).toBe(0);
  });
});
