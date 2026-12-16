// SB6 (ADR 0006): durable outcomes. A restarted broker (new InferenceBroker on the same journal file) may replay a
// finished answer, but must never run the runtime again for a lease it cannot prove finished. Always on, no VM.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRuntime, InferenceBroker, type BrokerReply, type ModelRef } from "../src/icp/broker";
import type { SandboxSpec } from "../src/icp/sandbox";

const MODEL: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "a".repeat(64) };
const dir = mkdtempSync(join(tmpdir(), "icp-sb6-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let seq = 0;
const journal = () => join(dir, `journal-${++seq}.sqlite`);
const spec = (): SandboxSpec =>
  ({
    backend_id: "test", job_id: `job-${seq}-${Math.random()}`, tenant_id: "buyer-a", allowed_operation: "inference.generate",
    model_id: MODEL.model_id, model_digest: MODEL.model_digest, runtime_digest: "x", vcpu: 1, memory_bytes: 1 << 28,
    output_bytes: 1 << 15, walltime_ms: 60_000, network_policy: "deny", channel_policy: "broker-only",
  }) as SandboxSpec;
const LIM = { max_input_bytes: 4096, max_output_tokens: 8 };
const req = (input = "hola mundo", max_output_tokens = 4) => ({ op: "generate", input, max_output_tokens });
const reason = (r: BrokerReply) => (r.ok ? "ok" : r.reason);
const rtFor = (mode: FakeRuntime["mode"] = "ok") => new FakeRuntime([MODEL], "sha256:" + "c".repeat(64), mode);

describe("SB6 durable outcomes", () => {
  test("completed, response lost, broker restarted: replay the stored answer, no runtime call, usage counted once", async () => {
    const path = journal();
    const rt1 = rtFor();
    const b1 = new InferenceBroker({ runtime: rt1, journal: path, clock: () => 1_000 });
    const l = b1.issueLease(spec(), LIM);
    const first = await b1.call(l.lease_id, req("uno dos tres"));
    expect(first.ok).toBe(true);

    // "Restart": a new broker on the same file. The client retries the identical request.
    const rt2 = rtFor();
    const b2 = new InferenceBroker({ runtime: rt2, journal: path, clock: () => 1_000 });
    const again = await b2.call(l.lease_id, req("uno dos tres"));
    expect(again.ok && again.replayed).toBe(true);
    expect(again.ok && again.text).toBe(first.ok ? first.text : "");
    expect(rt2.calls).toBe(0);
    expect(rt1.calls).toBe(1);
    expect(b2.usage(l.lease_id)).toEqual({ input_tokens: 3, output_tokens: 4, runtime_calls: 1 });
  });

  test("different request after restart => lease_exhausted, nothing runs", async () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    const l = b1.issueLease(spec(), LIM);
    await b1.call(l.lease_id, req("a"));
    const rt2 = rtFor();
    const b2 = new InferenceBroker({ runtime: rt2, journal: path, clock: () => 1_000 });
    expect(reason(await b2.call(l.lease_id, req("b")))).toBe("lease_exhausted");
    expect(rt2.calls).toBe(0);
  });

  test("crash mid-call (same process): outcome UNKNOWN; after restart it is reconciliation_required, never re-run", async () => {
    const path = journal();
    const rt1 = rtFor("hang");
    const b1 = new InferenceBroker({ runtime: rt1, journal: path, clock: () => 1_000, callTimeoutMs: 60_000 });
    const l = b1.issueLease(spec(), LIM);
    const p = b1.call(l.lease_id, req("x"));
    await Bun.sleep(5);
    b1.crash();
    expect(reason(await p)).toBe("broker_unavailable");

    const rt2 = rtFor();
    const b2 = new InferenceBroker({ runtime: rt2, journal: path, clock: () => 1_000 });
    expect(reason(await b2.call(l.lease_id, req("x")))).toBe("reconciliation_required");
    expect(rt2.calls).toBe(0);
    expect(b2.usage(l.lease_id).output_tokens).toBe(0); // ambiguous work is not metered
  });

  test("process died while RUNNING (no outcome written): next start marks UNKNOWN, no re-run", async () => {
    const path = journal();
    const rt1 = rtFor("hang");
    const b1 = new InferenceBroker({ runtime: rt1, journal: path, clock: () => 1_000, callTimeoutMs: 60_000 });
    const l = b1.issueLease(spec(), LIM);
    const p = b1.call(l.lease_id, req("y"));
    await Bun.sleep(5);
    // Simulate a hard kill: the old instance never writes its outcome. Only the RUNNING row exists on disk.
    const rt2 = rtFor();
    const b2 = new InferenceBroker({ runtime: rt2, journal: path, clock: () => 1_000 });
    expect(reason(await b2.call(l.lease_id, req("y")))).toBe("reconciliation_required");
    expect(rt2.calls).toBe(0);
    b1.release(l.lease_id); // stop the zombie instance's hung call
    await p;
  });

  test("released lease is closed durably: no replay after restart", async () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    const l = b1.issueLease(spec(), LIM);
    await b1.call(l.lease_id, req("z"));
    b1.release(l.lease_id);
    const b2 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    expect(reason(await b2.call(l.lease_id, req("z")))).toBe("lease_unknown");
  });

  test("busy leaves no trace: the lease stays spendable after restart", async () => {
    const path = journal();
    const rt = rtFor("slow");
    const b1 = new InferenceBroker({ runtime: rt, journal: path, clock: () => 1_000, maxConcurrency: 1, maxQueue: 0 });
    const a = b1.issueLease(spec(), LIM);
    const c = b1.issueLease(spec(), LIM);
    const first = b1.call(a.lease_id, req("p"));
    expect(reason(await b1.call(c.lease_id, req("q")))).toBe("busy");
    await first;
    const b2 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    expect(reason(await b2.call(c.lease_id, req("q")))).toBe("lease_unknown"); // not in memory after restart, no row
  });

  test("the epoch advances on every start (persisted)", () => {
    const path = journal();
    const b1 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    const b2 = new InferenceBroker({ runtime: rtFor(), journal: path, clock: () => 1_000 });
    const epoch = (b: InferenceBroker) => (b as unknown as { epoch: number }).epoch;
    expect(epoch(b2)).toBe(epoch(b1) + 1);
  });
});
