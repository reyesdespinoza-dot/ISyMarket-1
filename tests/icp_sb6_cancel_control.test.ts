// SB6 H-01 NEGATIVE CONTROL. A backend that ignores cancelJob (the pre-fix behaviour) must FAIL the invariant the
// real backend satisfies: live VM and guest execution after cancel. If this control did not show the bug, the
// regression in icp_sb6_cancel_prepare.test.ts would prove nothing. Opt-in: ICP_SB6_VM=1 (real QEMU/KVM).
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { fixtureWorld, type FixtureWorld } from "../src/icp/fixture";
import { QemuBackend } from "../src/icp/qemu_backend";
import type { SandboxSpec } from "../src/icp/sandbox";

const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled = process.env.ICP_SB6_VM === "1" && existsSync(`${GUEST}/vmlinuz`) && existsSync("/dev/kvm");

/** Pre-fix behaviour: cancellation requests are silently dropped. */
class IgnoresCancel extends QemuBackend {
  override async cancelJob(_jobId: string): Promise<boolean> {
    return false;
  }
}

type W = FixtureWorld<IgnoresCancel>;
const world = (): Promise<W> =>
  fixtureWorld(
    (caps) =>
      new IgnoresCancel({
        guestDir: GUEST,
        runDir: RUN,
        caps: { ...caps, backend_id: "qemu-kvm.sb6-control", isolation: "vm" },
      }),
  ) as Promise<W>;

function spec(w: W, job_id: string): SandboxSpec {
  return {
    backend_id: "qemu-kvm.sb6-control", job_id, tenant_id: "buyer-a", allowed_operation: "inference.generate",
    model_id: w.model.model_id, model_digest: w.model.model_digest, runtime_digest: "x", vcpu: 1,
    memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 8000,
    network_policy: "deny", channel_policy: "broker-only",
  };
}

describe.skipIf(!enabled)("SB6 H-01 negative control (ignores cancelJob)", () => {
  test("control: cancel dropped after prepare => the guest still executes and the VM stays alive", async () => {
    const w = await world();
    const job = `job-ctl-gap-${Date.now()}`;
    const h = await w.backend.prepare(spec(w, job));
    expect(await w.backend.cancelJob(job)).toBe(false); // the request is ignored
    await w.backend.run(h, { operation: "inference.generate", input: "debe ejecutarse", max_output_tokens: 4 });
    const out = await w.backend.collect(h);
    expect(out.error).not.toBe("cancelled"); // the bug: the job was not stopped
    expect((await w.backend.reconcile()).length).toBeGreaterThan(0); // the bug: a VM is still alive
    await w.backend.destroy(h);
    expect(await w.backend.reconcile()).toEqual([]);
  });
});
