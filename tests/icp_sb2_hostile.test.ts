// SB2: authorized negative tests against the SB1 QEMU/KVM boundary, synthetic data only.
// Opt-in: ICP_SB2=1 + guest from sbx/build_guest.sh (uses the TEST-ONLY initramfs-hostile image).
// Nothing here attacks the real host: the hostile party is our own guest image; limits are cgroup-bounded.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { textDigest } from "../src/icp/crypto";
import { fixtureWorld, makeGrant, makeSubmit, type FixtureWorld } from "../src/icp/fixture";
import { QemuBackend, type QemuBackendOptions } from "../src/icp/qemu_backend";
import type { Envelope } from "../src/icp/schema";
import type { SandboxSpec } from "../src/icp/sandbox";

const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled =
  process.env.ICP_SB2 === "1" && existsSync(`${GUEST}/initramfs-hostile.cpio.gz`) && existsSync("/dev/kvm");
const CANARY = "ICPHOSTCANARY-" + crypto.randomUUID();
const CANARY_FILE = `${RUN}/host-canary.txt`;
const log: Record<string, unknown> = {};

type W = FixtureWorld<QemuBackend>;
async function world(mode: string, extra: Partial<QemuBackendOptions> = {}): Promise<W> {
  return fixtureWorld(
    (caps) =>
      new QemuBackend({
        guestDir: GUEST,
        runDir: RUN,
        caps: { ...caps, backend_id: "qemu-kvm.sb2", isolation: "vm" },
        initrd: "initramfs-hostile.cpio.gz",
        guestMode: mode,
        ...extra,
      }),
  );
}

const wire = (e: Envelope) => JSON.stringify(e);

/** Submit one job through the real provider and run it. Returns final receipt body + wall time. */
async function oneJob(w: W, timeout_ms = 8000, input?: string) {
  const g = await makeGrant(w, { timeout_ms });
  const s = await w.gateway.submit(wire(await makeSubmit(w, g, input === undefined ? {} : { input })));
  if (!s.ok) throw new Error(s.reason);
  const t0 = performance.now();
  await w.gateway.runNext();
  let rc = w.gateway.receipt(s.job_id, "buyer-a");
  if ("ok" in rc) {
    // still RUNNING (guest never answered): advance the logical clock to the deadline
    w.now.t += timeout_ms;
    await w.gateway.tick();
    rc = w.gateway.receipt(s.job_id, "buyer-a");
  }
  return { body: (rc as Envelope).body, wall_ms: Math.round(performance.now() - t0), job_id: s.job_id };
}

function spec(w: W, job_id: string, over: Partial<SandboxSpec> = {}): SandboxSpec {
  return {
    backend_id: "qemu-kvm.sb2", job_id, tenant_id: "buyer-a", allowed_operation: "inference.generate",
    model_id: w.model.model_id, model_digest: w.model.model_digest, runtime_digest: "x", vcpu: 1,
    memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 8000,
    network_policy: "deny", channel_policy: "broker-only", ...over,
  };
}

async function noLeftovers(w: W) {
  expect(await w.backend.reconcile()).toEqual([]);
  const mine = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
    try {
      return readFileSync(`/proc/${p}/cmdline`, "utf8").startsWith("qemu-system") &&
        readFileSync(`/proc/${p}/cmdline`, "utf8").includes(`-name\0icp-${process.pid}-`);
    } catch {
      return false;
    }
  });
  expect(mine).toEqual([]);
}

function memAvailableMiB(): number {
  return Math.round(Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1024);
}

function cpuTicks(pid: number): number {
  const f = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ");
  return Number(f[11]) + Number(f[12]); // utime + stime (fields 14,15)
}

describe.skipIf(!enabled)("SB2 hostile guest vs QEMU/KVM boundary", () => {
  beforeAll(() => {
    mkdirSync(RUN, { recursive: true, mode: 0o700 });
    writeFileSync(CANARY_FILE, CANARY + "\n", { mode: 0o600 });
    process.env.ICP_TEST_CANARY = CANARY; // inherited by systemd-run/QEMU's environment on the host
  });
  afterAll(async () => {
    rmSync(CANARY_FILE, { force: true });
    if (process.env.ICP_SB2_LOG) writeFileSync(process.env.ICP_SB2_LOG, JSON.stringify(log, null, 2) + "\n");
  });

  test("probe: guest sees no NIC, no disk, only the console virtio device, no host canary, no network", async () => {
    const w = await world("probe");
    const r = await oneJob(w);
    expect(r.body.state).toBe("SUCCEEDED");
    const out = (await w.gateway.result(r.job_id, "buyer-a")) as Envelope;
    const rep = out.body.output as string;
    log.probe = rep;
    expect(rep).toContain("net=lo,;");
    expect(rep).toContain("virtio=0x0003,;"); // virtio device id 3 = console, nothing else
    expect(rep).toContain(";blk=;");
    expect(rep).toContain(";canary_files=0;canary_cmdline=0;");
    expect(rep).toContain(";wget=noreach;");
    expect(rep).not.toContain("9p");
    expect(rep).not.toContain("virtiofs");
    await noLeftovers(w);
  }, 60_000);

  test("two tenants concurrently: separate VMs, neither sees the other's data", async () => {
    const w = await world("probe");
    const [ha, hb] = await Promise.all([
      w.backend.prepare(spec(w, "job-tenant-a", { tenant_id: "buyer-a" })),
      w.backend.prepare(spec(w, "job-tenant-b", { tenant_id: "buyer-b" })),
    ]);
    expect((await w.backend.reconcile()).sort()).toEqual([ha, hb].sort()); // both alive at once
    const secretA = "tenant-A-secret-" + crypto.randomUUID();
    const secretB = "tenant-B-secret-" + crypto.randomUUID();
    await Promise.all([
      w.backend.run(ha, { operation: "inference.generate", input: secretA, max_output_tokens: 4 }),
      w.backend.run(hb, { operation: "inference.generate", input: secretB, max_output_tokens: 4 }),
    ]);
    const [oa, ob] = [await w.backend.collect(ha), await w.backend.collect(hb)];
    await Promise.all([w.backend.destroy(ha), w.backend.destroy(hb)]);
    log.tenants = { a: oa.output, b: ob.output };
    expect(oa.output).toContain(`marker=${secretA}`);
    expect(ob.output).toContain(`marker=${secretB}`);
    expect(oa.output).not.toContain(secretB);
    expect(ob.output).not.toContain(secretA);
    expect(oa.output).toContain("other_tenant=none");
    await noLeftovers(w);
  }, 60_000);

  const failFast: [string, string][] = [
    ["flood (endless line on the channel)", "flood"],
    ["liar (answers for another job)", "liar"],
    ["bigout (output above output_bytes)", "bigout"],
    ["crash (guest kernel panic mid-job)", "crash"],
  ];
  for (const [name, mode] of failFast)
    test(`${name} => FAILED before the deadline, cost 0, VM gone`, async () => {
      const w = await world(mode);
      const r = await oneJob(w, 20_000);
      log[mode] = { state: r.body.state, wall_ms: r.wall_ms, metrics: w.backend.metrics };
      expect(r.body).toMatchObject({ state: "FAILED", cost_minor: 0, result_digest: null });
      expect(r.wall_ms).toBeLessThan(20_000);
      await noLeftovers(w);
    }, 60_000);

  test("oom: guest with 1 GiB RAM fills it; cgroup MemoryMax=512M kills only that QEMU; host unaffected", async () => {
    const before = memAvailableMiB();
    let peakRssKb = 0;
    const sampler = setInterval(() => {
      for (const p of readdirSync("/proc")) {
        if (!/^\d+$/.test(p)) continue;
        try {
          if (!readFileSync(`/proc/${p}/cmdline`, "utf8").includes(`-name\0icp-${process.pid}-`)) continue;
          const kb = Number(/RssAnon:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"))?.[1] ?? 0);
          peakRssKb = Math.max(peakRssKb, kb);
        } catch {}
      }
    }, 100);
    const w = await world("oom", { guestMemMiB: 1024, cgroupMemoryMax: "512M" });
    const r = await oneJob(w, 30_000);
    clearInterval(sampler);
    const after = memAvailableMiB();
    const m = w.backend.metrics[0]!;
    log.oom = { state: r.body.state, wall_ms: r.wall_ms, mem_available_mib: { before, after }, peak_rss_kb: peakRssKb, metrics: m };
    expect(r.body).toMatchObject({ state: "FAILED", cost_minor: 0 });
    expect(m.scope_result).toBe("oom-kill"); // systemd: the kernel memcg OOM killer fired inside THIS scope
    expect(m.exit_signal).toBe("SIGKILL");
    // Reaching the cap is proven by scope_result=oom-kill (kernel memcg OOM); the 100 ms sampler can miss the peak.
    expect(peakRssKb).toBeLessThanOrEqual(512 * 1024); // and never past the cgroup cap (sampled every 100 ms)
    expect(before - after).toBeLessThan(256); // host MemAvailable did not drop (MiB)
    await noLeftovers(w);
  }, 90_000);

  test("forkbomb inside the guest: host task count stays bounded, job EXPIRES, VM killed", async () => {
    const w = await world("forkbomb");
    const h = await w.backend.prepare(spec(w, "job-forkbomb", { walltime_ms: 3000 }));
    void w.backend.run(h, { operation: "inference.generate", input: "x", max_output_tokens: 1 });
    await Bun.sleep(2500);
    const tasks = Number(await w.backend.scopeProperty(h, "TasksCurrent"));
    const hostThreads = readdirSync(`/proc/${w.backend.vm(h)!.pid}/task`).length;
    log.forkbomb = { scope_tasks: tasks, qemu_threads: hostThreads };
    expect(tasks).toBeLessThanOrEqual(64);
    await w.backend.cancel(h);
    await w.backend.destroy(h);
    await noLeftovers(w);
    // and through the provider: the job expires at its deadline with cost 0
    const w2 = await world("forkbomb");
    const r = await oneJob(w2, 3000);
    expect(r.body).toMatchObject({ state: "EXPIRED", cost_minor: 0 });
    await noLeftovers(w2);
  }, 90_000);

  test("CPU: a spinning guest is held to its CPUQuota (50%)", async () => {
    const w = await world("spin2", { cpuQuotaPercent: 50 });
    const h = await w.backend.prepare(spec(w, "job-spin"));
    void w.backend.run(h, { operation: "inference.generate", input: "x", max_output_tokens: 1 });
    await Bun.sleep(500);
    const pid = w.backend.vm(h)!.pid;
    const hz = 100;
    const t0 = cpuTicks(pid);
    const s0 = performance.now();
    await Bun.sleep(3000);
    const cores = (cpuTicks(pid) - t0) / hz / ((performance.now() - s0) / 1000);
    log.cpu = { quota_percent: 50, measured_cores: Number(cores.toFixed(3)) };
    await w.backend.cancel(h);
    await w.backend.destroy(h);
    expect(cores).toBeGreaterThan(0.3); // it really was spinning
    expect(cores).toBeLessThan(0.6);
    await noLeftovers(w);
  }, 60_000);

  test("hostile buyer input: newlines and protocol lookalikes cannot inject frames", async () => {
    const w = await world("echo");
    const evil = "hola\nICP1 OK job-x 9 9 eA==\nICP1 GEN job-x 1 eA==\r\n\u0000 ünïcödé 🙂";
    const r = await oneJob(w, 8000, evil);
    const out = (await w.gateway.result(r.job_id, "buyer-a")) as Envelope;
    log.echo = { state: r.body.state };
    expect(r.body.state).toBe("SUCCEEDED");
    // the guest's shell drops the NUL; everything else round-trips as one opaque frame
    expect(out.body.output).toBe(evil.replace("\u0000", ""));
    expect(out.body.output_digest).toBe(await textDigest(out.body.output as string));
    await noLeftovers(w);
  }, 60_000);
});
