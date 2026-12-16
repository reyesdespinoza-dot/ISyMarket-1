// SB1: real QEMU/KVM guests. Opt-in only: ICP_SB1=1 and a guest built by sbx/build_guest.sh.
// Never runs in CI or in the default suite (it boots VMs on the operator's machine).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { textDigest } from "../src/icp/crypto";
import { fixtureWorld, makeGrant, makeSubmit, type FixtureWorld } from "../src/icp/fixture";
import { QemuBackend } from "../src/icp/qemu_backend";
import type { Envelope } from "../src/icp/schema";

const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled = process.env.ICP_SB1 === "1" && existsSync(`${GUEST}/vmlinuz`) && existsSync("/dev/kvm");

async function qemuWorld(mode?: "hang"): Promise<FixtureWorld<QemuBackend>> {
  const manifest = readFileSync(`${GUEST}/MANIFEST.sha256`, "utf8");
  const runtime_digest = await textDigest(manifest);
  return fixtureWorld(
    (caps) =>
      new QemuBackend({
        guestDir: GUEST,
        runDir: RUN,
        caps: { ...caps, backend_id: "qemu-kvm.sb1", isolation: "vm", runtime_digest },
        ...(mode ? { initrd: "initramfs-hostile.cpio.gz", guestMode: mode } : {}),
      }),
  );
}

const wire = (e: Envelope) => JSON.stringify(e);

describe.skipIf(!enabled)("SB1 QEMU/KVM backend", () => {
  test("happy path: guest computes, receipt signed, VM destroyed, nothing left", async () => {
    const w = await qemuWorld();
    const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    expect(s.ok).toBe(true);
    const jobId = (s as { job_id: string }).job_id;
    await w.gateway.runNext();
    const res = (await w.gateway.result(jobId, "buyer-a")) as Envelope;
    // guest output embeds sha256(input)[0:16]: proves the computation ran inside the VM
    const h = (await textDigest("hola mundo resume esto")).slice(7, 23);
    expect(res.body.output).toBe(`fake:fake-tiny-1:${h} t0 t1 t2 t3`);
    const rc = w.gateway.receipt(jobId, "buyer-a") as Envelope;
    expect(rc.body).toMatchObject({ state: "SUCCEEDED", input_tokens: 4, output_tokens: 4 });
    const m = w.backend.metrics[0]!;
    expect(m.guest_report).toContain("net=lo, blk=none");
    expect(m.boot_ms).toBeGreaterThan(0);
    expect(await w.backend.reconcile()).toEqual([]);
    expect(existsSync(`/proc/${m.qemu_pid}`)).toBe(false);
  }, 60_000);

  test("cgroup limits are applied to the VM scope while it runs", async () => {
    const w = await qemuWorld();
    const spec = {
      backend_id: "qemu-kvm.sb1", job_id: "job-limits", tenant_id: "buyer-a",
      allowed_operation: "inference.generate" as const, model_id: w.model.model_id, model_digest: w.model.model_digest,
      runtime_digest: "x", vcpu: 1, memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 5000,
      network_policy: "deny" as const, channel_policy: "broker-only" as const,
    };
    const h = await w.backend.prepare(spec);
    try {
      expect(await w.backend.scopeProperty(h, "MemoryMax")).toBe(String(512 * 1024 * 1024));
      expect(await w.backend.scopeProperty(h, "TasksMax")).toBe("64");
      expect(await w.backend.scopeProperty(h, "MemorySwapMax")).toBe("0");
    } finally {
      await w.backend.destroy(h);
    }
    expect(await w.backend.reconcile()).toEqual([]);
  }, 60_000);

  test("non-cooperating guest: job EXPIRES, VM killed, dir and scope removed", async () => {
    const w = await qemuWorld("hang");
    const g = await makeGrant(w, { timeout_ms: 4000 });
    const s = await w.gateway.submit(wire(await makeSubmit(w, g)));
    const jobId = (s as { job_id: string }).job_id;
    await w.gateway.runNext(); // waits walltime, guest never answers
    expect(((await w.gateway.status(jobId, "buyer-a")) as Envelope).body.state).toBe("RUNNING");
    w.now.t += 4000;
    await w.gateway.tick();
    expect((w.gateway.receipt(jobId, "buyer-a") as Envelope).body).toMatchObject({ state: "EXPIRED", cost_minor: 0 });
    expect(await w.backend.reconcile()).toEqual([]);
    expect(existsSync(`/proc/${w.backend.metrics[0]!.qemu_pid}`)).toBe(false);
  }, 60_000);

  test("two tenants run in two separate VMs", async () => {
    const w = await qemuWorld();
    await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w))));
    const gB = await makeGrant(w, { grant_id: "grant-b1", buyer_id: "buyer-b" });
    await w.gateway.submit(wire(await makeSubmit(w, gB, { input: "otro texto" }, w.buyerB)));
    await w.gateway.runNext();
    await w.gateway.runNext();
    const [a, b] = w.backend.metrics;
    expect(a!.handle).not.toBe(b!.handle);
    expect(a!.qemu_pid).not.toBe(b!.qemu_pid);
    expect(await w.backend.reconcile()).toEqual([]);
  }, 90_000);
});
