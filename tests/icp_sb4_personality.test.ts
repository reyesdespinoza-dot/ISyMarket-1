// SB4: OS personalities inside the SB1 VM boundary. Unit tests always run; VM tests are opt-in
// (ICP_SB4=1 + a guest built by sbx/build_personality.sh). Never in CI: they boot VMs on the operator's machine.
// What this does NOT prove: Windows compatibility in general, Windows 11, or any security property of the
// personality (it is not a boundary). It measures five benign API groups and reports what failed or was invented.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { textDigest } from "../src/icp/crypto";
import { fixtureWorld, makeGrant, makeSubmit, type FixtureWorld } from "../src/icp/fixture";
import { coverage, parseGuestReport, parseProbe, type ProbeResult } from "../src/icp/personality";
import { QemuBackend, type Personality } from "../src/icp/qemu_backend";
import type { Envelope } from "../src/icp/schema";

const linuxOk = {
  probe: "apiprobe/v0", os: "linux", bits: 64,
  checks: {
    version: { ok: true }, sysinfo: { ok: true, cpus: 1, total_phys_mib: 200 }, memory: { ok: true },
    tempfile: { ok: true }, threads: { ok: true },
  },
};
const winInvented = {
  probe: "apiprobe/v0", os: "win32", bits: 32, missing_exports: 1,
  checks: {
    getprocaddress_unknown_is_null: { ok: true }, version: { ok: true, major: 6, minor: 1, build: 7601 },
    sysinfo: { ok: true, cpus: 4, total_phys_mib: 8192 }, memory: { ok: true }, tempfile: { ok: false }, threads: { ok: true },
  },
};

describe("SB4 personality report (unit)", () => {
  test("parseProbe rejects untrusted garbage", () => {
    expect(() => parseProbe(null)).toThrow();
    expect(() => parseProbe({ probe: "x" })).toThrow();
    expect(() => parseProbe({ ...linuxOk, os: "win11" })).toThrow();
    expect(() => parseProbe({ ...linuxOk, checks: { "Bad Key": { ok: true } } })).toThrow();
    expect(() => parseProbe({ ...linuxOk, checks: { version: { ok: "yes" } } })).toThrow();
    expect(() => parseProbe({ ...linuxOk, missing_exports: -1 })).toThrow();
    expect(parseProbe(linuxOk).os).toBe("linux");
  });

  test("parseGuestReport validates every field and the nested probe", () => {
    const r = { personality: "win-compat", rc: 0, leftover_files: 0, guest_cpus: 1, guest_memtotal_kb: 200000, stderr_lines: 3 };
    expect(parseGuestReport(JSON.stringify({ ...r, result: null })).result).toBeNull();
    expect(parseGuestReport(JSON.stringify({ ...r, result: winInvented })).result?.os).toBe("win32");
    expect(() => parseGuestReport(JSON.stringify({ ...r, rc: -1, result: null }))).toThrow();
    expect(() => parseGuestReport(JSON.stringify({ ...r, result: { probe: "evil" } }))).toThrow();
    expect(() => parseGuestReport("x".repeat(20000))).toThrow();
  });

  test("coverage never upgrades: failed stays FAILED, invented identity is FABRICATED", () => {
    const rows = coverage(parseProbe(linuxOk), parseProbe(winInvented), { cpus: 1, memtotal_kb: 200 * 1024 });
    const by = Object.fromEntries(rows.map((r) => [r.check, r]));
    expect(by.tempfile!.personality).toBe("FAILED");
    expect(by.sysinfo!.personality).toBe("FABRICATED");
    expect(by.sysinfo!.note).toContain("cpus=4");
    expect(by.version!.note).toContain("not a Windows kernel");
    expect(by.memory!.personality).toBe("DEMONSTRATED");
    // a check the personality never ran is NOT_RUN, never DEMONSTRATED
    expect(coverage(parseProbe(linuxOk), null, { cpus: 1, memtotal_kb: 1 })[0]!.personality).toBe("NOT_RUN");
    // matching identity is not flagged
    const honest = { ...winInvented, checks: { ...winInvented.checks, sysinfo: { ok: true, cpus: 1, total_phys_mib: 190 } } };
    const r2 = coverage(null, parseProbe(honest), { cpus: 1, memtotal_kb: 200 * 1024 });
    expect(r2.find((r) => r.check === "sysinfo")!.personality).toBe("DEMONSTRATED");
  });
});

const GUEST = process.env.ISYMARKET_SBX4_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb4`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled =
  process.env.ICP_SB4 === "1" && existsSync(`${GUEST}/initramfs-personality.cpio.gz`) && existsSync("/dev/kvm");

async function world(personality: Personality): Promise<FixtureWorld<QemuBackend>> {
  const runtime_digest = await textDigest(readFileSync(`${GUEST}/MANIFEST.sha256`, "utf8"));
  return fixtureWorld(
    (caps) =>
      new QemuBackend({
        guestDir: GUEST, runDir: RUN, initrd: "initramfs-personality.cpio.gz", personality,
        caps: { ...caps, backend_id: `qemu-kvm.sb4.${personality}`, isolation: "vm", runtime_digest },
      }),
  );
}

const wire = (e: Envelope) => JSON.stringify(e);
const log: Record<string, unknown> = { started: new Date().toISOString() };

async function runOnce(p: Personality, input?: string) {
  const w = await world(p);
  const s = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w), input ? { input } : {})));
  expect(s.ok).toBe(true);
  const jobId = (s as { job_id: string }).job_id;
  await w.gateway.runNext();
  const res = (await w.gateway.result(jobId, "buyer-a")) as Envelope;
  const rc = (w.gateway.receipt(jobId, "buyer-a") as Envelope).body;
  const m = w.backend.metrics[0]!;
  expect(await w.backend.reconcile()).toEqual([]);
  expect(existsSync(`/proc/${m.qemu_pid}`)).toBe(false);
  return { rep: parseGuestReport(res.body.output as string), receipt: rc, metrics: m };
}

describe.skipIf(!enabled)("SB4 personalities in QEMU/KVM", () => {
  let base: ProbeResult | null = null;

  test("P0 linux-minimal baseline: all five API groups, nothing left behind", async () => {
    const { rep, receipt, metrics } = await runOnce("linux-minimal");
    expect(metrics.guest_report).toContain("net=lo, blk=none");
    expect(metrics.guest_report).toContain("personality=linux-minimal");
    expect(receipt).toMatchObject({ state: "SUCCEEDED" });
    expect(rep).toMatchObject({ personality: "linux-minimal", rc: 0, leftover_files: 0 });
    for (const k of ["version", "sysinfo", "memory", "tempfile", "threads"]) expect(rep.result!.checks[k]!.ok).toBe(true);
    expect(rep.result!.checks.sysinfo!.cpus).toBe(rep.guest_cpus);
    base = rep.result;
    log.linux = { rep, boot_ms: metrics.boot_ms, vmhwm_kb: metrics.qemu_vmhwm_kb };
  }, 60_000);

  test("P1 win-compat (WINS winrun32): honest coverage vs baseline", async () => {
    const { rep, receipt, metrics } = await runOnce("win-compat");
    expect(metrics.guest_report).toContain("net=lo, blk=none");
    expect(metrics.guest_report).toContain("personality=win-compat");
    expect(receipt).toMatchObject({ state: "SUCCEEDED" });
    expect(rep).toMatchObject({ personality: "win-compat", rc: 0, leftover_files: 0 });
    expect(rep.result!.os).toBe("win32");
    expect(rep.result!.bits).toBe(32);
    const oraclePath = process.env.ICP_SB4_ORACLE;
    const oracle = oraclePath && existsSync(oraclePath) ? parseProbe(JSON.parse(readFileSync(oraclePath, "utf8"))) : undefined;
    const rows = coverage(base, rep.result, { cpus: rep.guest_cpus, memtotal_kb: rep.guest_memtotal_kb }, oracle);
    // Assert what was MEASURED, including what is wrong: the report must not hide it.
    const by = Object.fromEntries(rows.map((r) => [r.check, r]));
    for (const k of ["version", "memory", "tempfile", "threads", "getprocaddress_unknown_is_null"])
      expect(by[k]!.personality).toBe("DEMONSTRATED");
    expect(["DEMONSTRATED", "FABRICATED"]).toContain(by.sysinfo!.personality);
    log.win = { rep, boot_ms: metrics.boot_ms, vmhwm_kb: metrics.qemu_vmhwm_kb, coverage: rows };
  }, 60_000);

  test("buyer input cannot change what runs (fixed program per personality)", async () => {
    const evil = "TVqQAAMAAAAEAAAA//8AALgAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAA== ; rm -rf / ; $(reboot)";
    const a = await runOnce("win-compat", evil);
    expect(a.rep.rc).toBe(0);
    expect(Object.keys(a.rep.result!.checks).sort()).toEqual(
      ["getprocaddress_unknown_is_null", "memory", "sysinfo", "tempfile", "threads", "version"],
    );
    log.fixed_program = { input_len: evil.length, checks: Object.keys(a.rep.result!.checks) };
  }, 60_000);

  test("an unknown personality is refused before any VM starts", async () => {
    const w = await world("bogus" as Personality);
    const spec = {
      backend_id: "qemu-kvm.sb4", job_id: "job-bogus", tenant_id: "buyer-a",
      allowed_operation: "inference.generate" as const, model_id: w.model.model_id, model_digest: w.model.model_digest,
      runtime_digest: "x", vcpu: 1, memory_bytes: 256 << 20, output_bytes: 32 << 10, walltime_ms: 5000,
      network_policy: "deny" as const, channel_policy: "broker-only" as const,
    };
    await expect(w.backend.prepare(spec)).rejects.toThrow("personality");
    expect(w.backend.metrics.length).toBe(0);
    expect(await w.backend.reconcile()).toEqual([]);
    if (process.env.ICP_SB4_LOG) writeFileSync(process.env.ICP_SB4_LOG, JSON.stringify(log, null, 2) + "\n");
  }, 30_000);
});
