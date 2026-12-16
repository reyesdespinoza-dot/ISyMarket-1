// SB6 (SB5 H-01 fix): cancellation that arrives while prepare() is still booting the VM, or between prepare() and
// run(), must end with NO live VM and NO guest execution. Opt-in: ICP_SB6_VM=1 (boots real QEMU/KVM guests).
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { fixtureWorld, type FixtureWorld } from "../src/icp/fixture";
import { QemuBackend } from "../src/icp/qemu_backend";
import type { SandboxSpec } from "../src/icp/sandbox";

const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled = process.env.ICP_SB6_VM === "1" && existsSync(`${GUEST}/vmlinuz`) && existsSync("/dev/kvm");

type W = FixtureWorld<QemuBackend>;
const world = () =>
  fixtureWorld(
    (caps) =>
      new QemuBackend({
        guestDir: GUEST,
        runDir: RUN,
        caps: { ...caps, backend_id: "qemu-kvm.sb6", isolation: "vm" },
      }),
  );

function spec(w: W, job_id: string): SandboxSpec {
  return {
    backend_id: "qemu-kvm.sb6", job_id, tenant_id: "buyer-a", allowed_operation: "inference.generate",
    model_id: w.model.model_id, model_digest: w.model.model_digest, runtime_digest: "x", vcpu: 1,
    memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 8000,
    network_policy: "deny", channel_policy: "broker-only",
  };
}

describe.skipIf(!enabled)("SB6 cancel during prepare (QEMU/KVM)", () => {
  test("cancel while the VM is still booting: prepare fails, no VM survives", async () => {
    const w = await world();
    const job = `job-h01-boot-${Date.now()}`;
    const p = w.backend.prepare(spec(w, job));
    await Bun.sleep(120); // QEMU is up, the guest is not READY yet
    expect(await w.backend.cancelJob(job)).toBe(true);
    await expect(p).rejects.toThrow();
    expect(await w.backend.reconcile()).toEqual([]);
  });

  test("cancel after prepare, before run: the guest never executes and the outcome is cancelled", async () => {
    const w = await world();
    const job = `job-h01-gap-${Date.now()}`;
    const h = await w.backend.prepare(spec(w, job));
    expect(await w.backend.cancelJob(job)).toBe(true);
    await w.backend.run(h, { operation: "inference.generate", input: "no debe ejecutarse", max_output_tokens: 4 });
    const out = await w.backend.collect(h);
    expect(out.ok).toBe(false);
    expect(out.error).toBe("cancelled");
    expect(out.output).toBe("");
    await w.backend.destroy(h);
    expect(await w.backend.reconcile()).toEqual([]);
  });

  test("cancelJob for an unknown job is a no-op", async () => {
    const w = await world();
    expect(await w.backend.cancelJob("job-never-existed")).toBe(false);
  });
});
