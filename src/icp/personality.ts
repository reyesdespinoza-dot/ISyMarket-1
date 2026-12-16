// SB4: OS-personality coverage report (EXPERIMENTAL, local only, not wired into src/api).
// A personality (P0 linux-minimal, P1 win-compat via WINS winrun32) runs a FIXED probe inside the SB1 VM boundary.
// This module only parses what the guest reports and compares it against the Linux baseline (and, optionally,
// a Wine oracle run on the host). It never upgrades a claim: a check is DEMONSTRATED only if the probe ran and
// said ok, and an identity value that disagrees with the guest's own measurement is flagged as FABRICATED.
// Nothing here is a security property: the personality is not a boundary and grants no privilege.

export const PROBE_CHECKS = ["version", "sysinfo", "memory", "tempfile", "threads"] as const;
export type ProbeCheck = (typeof PROBE_CHECKS)[number];

export interface ProbeResult {
  probe: "apiprobe/v0";
  os: "win32" | "linux";
  bits: number;
  checks: Record<string, { ok: boolean } & Record<string, unknown>>;
  missing_exports?: number;
}

export interface GuestReport {
  personality: string;
  rc: number;
  leftover_files: number;
  guest_cpus: number;
  guest_memtotal_kb: number;
  stderr_lines: number;
  result: ProbeResult | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** Validates a probe line. Throws on anything unexpected (the guest is untrusted). */
export function parseProbe(v: unknown): ProbeResult {
  if (!isObj(v) || v.probe !== "apiprobe/v0") throw new Error("probe: bad header");
  if (v.os !== "win32" && v.os !== "linux") throw new Error("probe: bad os");
  if (v.bits !== 32 && v.bits !== 64) throw new Error("probe: bad bits");
  if (!isObj(v.checks)) throw new Error("probe: no checks");
  for (const [k, c] of Object.entries(v.checks)) {
    if (!/^[a-z_]{1,40}$/.test(k) || !isObj(c) || typeof c.ok !== "boolean") throw new Error(`probe: bad check ${k}`);
  }
  if (v.missing_exports !== undefined && !isNat(v.missing_exports)) throw new Error("probe: bad missing_exports");
  return v as unknown as ProbeResult;
}

/** Parses the guest's GEN output (one JSON object built by sbx/guest/init_personality). */
export function parseGuestReport(text: string): GuestReport {
  if (text.length > 16 << 10) throw new Error("report: too large");
  const v: unknown = JSON.parse(text);
  if (!isObj(v)) throw new Error("report: not an object");
  for (const k of ["rc", "leftover_files", "guest_cpus", "guest_memtotal_kb", "stderr_lines"] as const)
    if (!isNat(v[k])) throw new Error(`report: bad ${k}`);
  if (typeof v.personality !== "string") throw new Error("report: bad personality");
  return {
    personality: v.personality,
    rc: v.rc as number,
    leftover_files: v.leftover_files as number,
    guest_cpus: v.guest_cpus as number,
    guest_memtotal_kb: v.guest_memtotal_kb as number,
    stderr_lines: v.stderr_lines as number,
    result: v.result === null ? null : parseProbe(v.result),
  };
}

export type Status = "DEMONSTRATED" | "FAILED" | "NOT_RUN" | "FABRICATED";

export interface CoverageRow {
  check: string;
  baseline: Status;
  personality: Status;
  oracle?: Status;
  note?: string;
}

const st = (r: ProbeResult | null, k: string): Status =>
  !r || !r.checks[k] ? "NOT_RUN" : r.checks[k]!.ok ? "DEMONSTRATED" : "FAILED";

/**
 * Coverage matrix. `truth` is what the GUEST kernel measured (nproc, MemTotal), never what a personality claims.
 * sysinfo is marked FABRICATED when the personality's cpus or total memory disagree with that truth
 * (memory tolerance: the guest kernel reserves some RAM, so only > 2x or < 0.5x counts as disagreement).
 */
export function coverage(
  baseline: ProbeResult | null,
  personality: ProbeResult | null,
  truth: { cpus: number; memtotal_kb: number },
  oracle?: ProbeResult | null,
): CoverageRow[] {
  const keys = new Set<string>([...PROBE_CHECKS, ...Object.keys(personality?.checks ?? {})]);
  const rows: CoverageRow[] = [];
  for (const k of keys) {
    const row: CoverageRow = { check: k, baseline: st(baseline, k), personality: st(personality, k) };
    if (oracle !== undefined) row.oracle = st(oracle, k);
    if (k === "sysinfo" && personality?.checks.sysinfo?.ok) {
      const c = personality.checks.sysinfo;
      const cpus = c.cpus as number;
      const mib = c.total_phys_mib as number | undefined;
      const realMib = truth.memtotal_kb / 1024;
      const badCpu = cpus !== truth.cpus;
      const badMem = mib !== undefined && (mib > 2 * realMib || mib < 0.5 * realMib);
      if (badCpu || badMem) {
        row.personality = "FABRICATED";
        row.note = `claims cpus=${cpus} mem=${mib ?? "?"}MiB; guest kernel measured cpus=${truth.cpus} mem=${Math.round(realMib)}MiB`;
      }
    }
    if (k === "version" && personality?.os === "win32" && personality.checks.version?.ok) {
      const v = personality.checks.version;
      row.note = `reports Windows NT ${v.major}.${v.minor}.${v.build} (an identity string, not a Windows kernel)`;
    }
    rows.push(row);
  }
  return rows;
}
