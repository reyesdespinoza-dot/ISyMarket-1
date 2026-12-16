// SB5 AUDITOR falsification tests. Lives ONLY in the auditor's scratch worktree; never committed.
// Each test tries to break a documented claim. A passing test here means the COUNTEREXAMPLE reproduced.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { FakeRuntime, InferenceBroker } from "../src/icp/broker";
import { generateSigningKey } from "../src/icp/crypto";
import { fixtureWorld, makeCancel, makeGrant, makeRevoke, makeSubmit } from "../src/icp/fixture";
import { QemuBackend } from "../src/icp/qemu_backend";
import { FakeBackend, type BackendCapabilities, type SandboxSpec } from "../src/icp/sandbox";
import type { Envelope } from "../src/icp/schema";

const wire = (e: Envelope) => JSON.stringify(e);
const obs = (k: string, v: unknown) => console.log(`SB5OBS ${k} ${JSON.stringify(v)}`);

/** FakeBackend whose prepare() takes time, like a real VM boot (~0.8 s in SB1). */
class SlowPrepareBackend extends FakeBackend {
  runsAfterCancel = 0;
  constructor(caps: BackendCapabilities, private delayMs: number) {
    super(caps);
  }
  async prepare(spec: SandboxSpec): Promise<string> {
    await Bun.sleep(this.delayMs);
    return super.prepare(spec);
  }
}

describe("SB5 provider races (fixture, no VM)", () => {
  test("cancel while prepare() is in flight: VM handle leaks, job still runs, orphans() hides it", async () => {
    const w = await fixtureWorld((caps) => new SlowPrepareBackend(caps, 200));
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    expect(s.ok).toBe(true);
    const job = (s as { job_id: string }).job_id;
    const running = w.gateway.runNext(); // RUNNING, now awaiting prepare()
    await Bun.sleep(50);
    const c = await w.gateway.cancel(wire(await makeCancel(w, job)));
    const stateAfterCancel = (c as { state: string }).state;
    await running;
    const receipts = w.gateway.receiptLog.filter((r) => r.body.job_id === job).length;
    const held = await w.backend.reconcile();
    const orphans = await w.gateway.orphans();
    obs("race_cancel_during_prepare", { stateAfterCancel, receipts, backend_log: w.backend.log, backend_still_holds: held, provider_orphans: orphans });
    expect(stateAfterCancel).toBe("CANCELLED");
    // Counterexample: the handle prepared after the cancel is never destroyed, and run() still executed it.
    expect(held.length).toBe(1);
    expect(w.backend.log.some((l) => l.startsWith("run "))).toBe(true);
    expect(orphans).toEqual([]); // ...and orphans() does not report it (the CANCELLED job still "owns" the handle)
  });

  test("tick() expiry while prepare() is in flight: same leak", async () => {
    const w = await fixtureWorld((caps) => new SlowPrepareBackend(caps, 200));
    const g = await makeGrant(w, { timeout_ms: 100 });
    const s = await w.gateway.submit(wire(await makeSubmit(w, g)));
    expect(s.ok).toBe(true);
    const running = w.gateway.runNext();
    await Bun.sleep(50);
    w.now.t += 1000;
    await w.gateway.tick();
    await running;
    const held = await w.backend.reconcile();
    obs("race_expire_during_prepare", { backend_log: w.backend.log, backend_still_holds: held, orphans: await w.gateway.orphans() });
    expect(held.length).toBe(1);
  });

  test("revoke: a second registered issuer can revoke a grant it did not issue (no issuer binding)", async () => {
    const w = await fixtureWorld();
    const other = await generateSigningKey("key.other-issuer.1", "other-issuer");
    w.registry.add({ keyId: other.keyId, ownerId: other.ownerId, publicRaw: other.publicRaw, types: ["grant", "revoke"] });
    const r = await w.gateway.revoke(wire(await makeRevoke(w, "grant-1", other)));
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    obs("revoke_foreign_issuer", { revoke: r, submit: s });
    expect(r.ok).toBe(true);
    expect(s).toEqual({ ok: false, reason: "grant_revoked" });
  });

  test("grant_id namespace is global: issuer B's grant-1 burns issuer A's grant-1", async () => {
    const w = await fixtureWorld();
    const other = await generateSigningKey("key.other-issuer.2", "other-issuer");
    w.registry.add({ keyId: other.keyId, ownerId: other.ownerId, publicRaw: other.publicRaw, types: ["grant", "revoke"] });
    const gB = await makeGrant(w, { issuer_id: "other-issuer", buyer_id: "buyer-b" }, other);
    const sB = await w.gateway.submit(wire(await makeSubmit(w, gB, { idempotency_key: "idem-b" }, w.buyerB)));
    const sA = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    obs("grant_id_collision", { sB, sA });
    expect(sB.ok).toBe(true);
    expect(sA).toEqual({ ok: false, reason: "grant_already_used" });
  });

  test("revoke of a RUNNING job's grant does not stop it (documented? only QUEUED is cancelled)", async () => {
    const w = await fixtureWorld((caps) => new SlowPrepareBackend(caps, 100));
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    const job = (s as { job_id: string }).job_id;
    const running = w.gateway.runNext();
    await Bun.sleep(20);
    await w.gateway.revoke(wire(await makeRevoke(w, "grant-1")));
    await running;
    const rc = w.gateway.receipt(job, "buyer-a") as Envelope;
    obs("revoke_running", { state: rc.body.state, cost: rc.body.cost_minor });
    expect(rc.body.state).toBe("SUCCEEDED");
  });

  test("openEnvelope on a JS object skips the strict parser (duplicate-key/size checks only on bytes)", async () => {
    const w = await fixtureWorld();
    const env = await makeSubmit(w, await makeGrant(w));
    // Same object, passed as an object instead of bytes: accepted (no byte-size limit applied).
    const r = await w.gateway.submit(env);
    obs("object_input_accepted", r);
    expect(r.ok).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------------------
const AG = "<scratch>/auditguest/img";
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const vm = process.env.ICP_SB5_VM === "1" && existsSync(`${AG}/initramfs-audit.cpio.gz`) && existsSync("/dev/kvm");

function qemuProcs(): string[] {
  return readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
    try {
      const c = readFileSync(`/proc/${p}/cmdline`, "utf8");
      return c.startsWith("qemu-system") && c.includes(`-name\0icp-${process.pid}-`);
    } catch {
      return false;
    }
  });
}

describe.skipIf(!vm)("SB5 VM falsification (auditor image, scratch only)", () => {
  async function qworld(o: { initrd?: string; mode?: string; broker?: boolean }) {
    let broker: InferenceBroker | undefined;
    let rt: FakeRuntime | undefined;
    const w = await fixtureWorld((caps) => {
      if (o.broker) {
        rt = new FakeRuntime(caps.models, caps.runtime_digest);
        broker = new InferenceBroker({ runtime: rt });
      }
      return new QemuBackend({
        guestDir: AG, runDir: RUN, caps: { ...caps, backend_id: "qemu-kvm.sb5", isolation: "vm" },
        ...(broker ? { broker } : {}),
        ...(o.initrd ? { initrd: o.initrd } : {}),
        ...(o.mode ? { guestMode: o.mode } : {}),
      });
    });
    return Object.assign(w, { broker, rt });
  }
  async function run(w: Awaited<ReturnType<typeof qworld>>, input?: string) {
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w, { timeout_ms: 15_000 }), input ? { input } : {})));
    if (!s.ok) throw new Error(s.reason);
    await w.gateway.runNext();
    return s.job_id;
  }

  test("broker mode: guest answers OK without ever calling INFER => SUCCEEDED, full price, 0 runtime calls", async () => {
    const w = await qworld({ initrd: "initramfs-hostile.cpio.gz", mode: "echo", broker: true });
    const job = await run(w, "texto del comprador");
    const rc = (w.gateway.receipt(job, "buyer-a") as Envelope).body;
    const out = (await w.gateway.result(job, "buyer-a")) as Envelope;
    obs("broker_bypassed_by_guest_ok", { state: rc.state, cost_minor: rc.cost_minor, input_tokens: rc.input_tokens, output_tokens: rc.output_tokens, runtime_calls: w.rt!.calls, output: out.body?.output });
    expect(rc.state).toBe("SUCCEEDED");
    expect(w.rt!.calls).toBe(0);
    expect(rc.cost_minor).toBe(150);
    expect(await w.backend.reconcile()).toEqual([]);
  }, 60_000);

  test("non-broker mode: guest-chosen input_tokens land in the signed receipt", async () => {
    const w = await qworld({ initrd: "initramfs-audit.cpio.gz", mode: "inflate" });
    const job = await run(w);
    const rc = (w.gateway.receipt(job, "buyer-a") as Envelope).body;
    obs("receipt_tokens_from_guest", { state: rc.state, input_tokens: rc.input_tokens, output_tokens: rc.output_tokens });
    expect(rc.input_tokens).toBe(9007199254740991);
    expect(await w.backend.reconcile()).toEqual([]);
  }, 60_000);

  test("non-broker mode: unsafe integer from guest => terminal job WITHOUT receipt", async () => {
    const w = await qworld({ initrd: "initramfs-audit.cpio.gz", mode: "overflow" });
    const job = await run(w);
    const st = (await w.gateway.status(job, "buyer-a")) as Envelope;
    const rc = w.gateway.receipt(job, "buyer-a");
    obs("receipt_missing_on_overflow", { state: st.body?.state, receipt: "ok" in rc ? rc : "present", receipts_logged: w.gateway.receiptLog.length, reconcile: await w.backend.reconcile() });
    expect(st.body.state).toBe("SUCCEEDED");
    expect("ok" in rc && rc.ok === false).toBe(true);
  }, 60_000);

  test("what the guest sees: cmdline, fw_cfg, DMI, CPU model, ports", async () => {
    const w = await qworld({ initrd: "initramfs-audit.cpio.gz", mode: "sees" });
    const job = await run(w);
    const out = (await w.gateway.result(job, "buyer-a")) as Envelope;
    obs("guest_view", out.body.output);
    expect(String(out.body.output)).toContain("cmdline=");
    expect(await w.backend.reconcile()).toEqual([]);
  }, 60_000);

  test("REAL QEMU: buyer cancel during VM boot => VM keeps running after CANCELLED receipt?", async () => {
    const w = await qworld({}); // production image, no broker
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w, { timeout_ms: 15_000 }))));
    if (!s.ok) throw new Error(s.reason);
    const running = w.gateway.runNext();
    await Bun.sleep(150); // QEMU is booting (READY takes ~0.7 s)
    const c = await w.gateway.cancel(wire(await makeCancel(w, s.job_id)));
    const procsAtCancel = qemuProcs().length;
    await running;
    const held = await w.backend.reconcile();
    const procsAfter = qemuProcs().length;
    const unitsAfter = held.length ? await w.backend.scopeProperty(held[0]!, "ActiveState") : "";
    const tasks = held.length ? await w.backend.scopeProperty(held[0]!, "TasksCurrent") : "";
    const v = held.length ? w.backend.vm(held[0]!) : undefined;
    const pidAlive = v ? existsSync(`/proc/${v.pid}`) : false;
    const comm = v && pidAlive ? readFileSync(`/proc/${v.pid}/comm`, "utf8").trim() : "";
    await Bun.sleep(1500);
    const stillAlive = v ? existsSync(`/proc/${v.pid}`) && !w.backend.vm(held[0]!)!.exited : false;
    obs("real_cancel_vm_detail", { tasks, pid: v?.pid, pidAlive, comm, stillAliveAfter1500ms: stillAlive });
    obs("real_cancel_during_boot", { cancel_state: (c as { state: string }).state, procsAtCancel, held, procsAfter, unitsAfter, orphans_reported: await w.gateway.orphans(), metrics: w.backend.metrics });
    // Clean up OUR leaked VM by its exact handle (only what this test created).
    for (const h of held) await w.backend.destroy(h);
    expect(await w.backend.reconcile()).toEqual([]);
    expect(qemuProcs()).toEqual([]);
    expect((c as { state: string }).state).toBe("CANCELLED");
    expect(held.length).toBe(1);
  }, 60_000);
});

describe.skipIf(!vm)("SB5 serial console sink", () => {
  test("guest floods ttyS0: host-side console.log grows unbounded until the scope's memory cap", async () => {
    const w = await fixtureWorld((caps) => new QemuBackend({
      guestDir: AG, runDir: RUN, caps: { ...caps, backend_id: "qemu-kvm.sb5", isolation: "vm" },
      initrd: "initramfs-audit.cpio.gz", guestMode: "serialflood",
    }));
    const spec: SandboxSpec = {
      backend_id: "qemu-kvm.sb5", job_id: "job-serialflood", tenant_id: "buyer-a", allowed_operation: "inference.generate",
      model_id: w.model.model_id, model_digest: w.model.model_digest, runtime_digest: "x", vcpu: 1,
      memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 20_000, network_policy: "deny", channel_policy: "broker-only",
    };
    const h = await w.backend.prepare(spec);
    void w.backend.run(h, { operation: "inference.generate", input: "x", max_output_tokens: 1 });
    const samples: { t: number; console_bytes: number; scope_mem: string; alive: boolean }[] = [];
    const { statSync } = await import("node:fs");
    for (let i = 0; i < 8; i++) {
      await Bun.sleep(1000);
      let sz = -1;
      try { sz = statSync(`${RUN}/${h}/console.log`).size; } catch {}
      samples.push({ t: i + 1, console_bytes: sz, scope_mem: await w.backend.scopeProperty(h, "MemoryCurrent"), alive: !w.backend.vm(h)!.exited });
    }
    obs("serial_flood", samples);
    await w.backend.cancel(h);
    await w.backend.destroy(h);
    expect(await w.backend.reconcile()).toEqual([]);
  }, 60_000);
});
