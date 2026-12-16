// SB1 QemuBackend: one disposable QEMU/KVM guest per job. EXPERIMENTAL, local only, not wired into src/api.
// Boundary = KVM + QEMU (-sandbox on) + per-job systemd user scope (MemoryMax/TasksMax/CPUQuota).
// Guest: Ubuntu-signed kernel + busybox initramfs built by sbx/build_guest.sh; RAM-only, no disk, no NIC,
// no host shares. Channel: virtio-console over a per-job unix socket (0700 dir), line-framed, typed GEN only.
// What this does NOT prove: absence of QEMU/KVM escapes, side-channel isolation, honest provider accounting.
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { InferenceBroker } from "./broker";
import type { BackendCapabilities, GenerateRequest, RunOutcome, SandboxBackend, SandboxSpec } from "./sandbox";
import { ID_RE } from "./schema";

export const PERSONALITIES = ["linux-minimal", "win-compat"] as const;
export type Personality = (typeof PERSONALITIES)[number];

export interface QemuBackendOptions {
  guestDir: string; // contains vmlinuz + initramfs.cpio.gz
  runDir: string; // per-job dirs are created here (should be under $XDG_RUNTIME_DIR)
  caps: BackendCapabilities;
  bootTimeoutMs?: number;
  guestMemMiB?: number;
  cgroupMemoryMax?: string; // systemd MemoryMax for QEMU + guest RAM, e.g. "512M"
  cpuQuotaPercent?: number; // default 100 per vCPU
  /** initramfs file name inside guestDir (default production image "initramfs.cpio.gz"). */
  initrd?: string;
  /** TEST ONLY (needs initrd "initramfs-hostile.cpio.gz"): misbehaviour mode. Set by the operator, never by a buyer. */
  guestMode?: string;
  qemuBin?: string;
  /** SB3: logical inference device. If set, the guest gets `icp.dev=broker` and may send typed INFER requests. */
  broker?: InferenceBroker;
  /** SB4 (EXPERIMENTAL, needs initrd "initramfs-personality.cpio.gz" from sbx/build_personality.sh): OS personality
   * the guest runs its FIXED probe under. Chosen by the operator, never by a buyer; it is NOT a security boundary
   * and grants nothing: the boundary is still KVM + QEMU + the scope. */
  personality?: Personality;
  /** Max INFER lines a guest may send per job before the job is failed (flood guard). Default 4. */
  maxInferLines?: number;
}

export interface VmMetrics {
  handle: string;
  qemu_pid: number;
  boot_ms: number;
  run_ms?: number;
  cleanup_ms?: number;
  qemu_vmhwm_kb?: number;
  guest_report: string;
  exit_code?: number | null;
  exited_before_kill?: boolean; // best effort only (process reaping can lag); use scope_result as the authority
  scope_result?: string; // systemd's verdict for the scope before we stop it: "success", "oom-kill", ...
  exit_signal?: string | null;
}

const MAX_LINE = 64 * 1024;
const MAX_QUEUED_LINES = 16; // lines received while nobody is reading (e.g. during a broker call)

class LineSocket {
  private buf = "";
  private lines: string[] = [];
  private waiters: ((l: string | null) => void)[] = [];
  closed = false;
  overflow = false;
  constructor(public sock: { write(d: string): number; end(): void }) {}
  push(chunk: string) {
    this.buf += chunk;
    if (this.buf.length > MAX_LINE) {
      this.overflow = true;
      this.close();
      return;
    }
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, "");
      this.buf = this.buf.slice(i + 1);
      const w = this.waiters.shift();
      if (w) w(line);
      else if (this.lines.push(line) > MAX_QUEUED_LINES) {
        // Too many unread frames: treat like an oversized frame (the guest is flooding the channel).
        this.overflow = true;
        this.close();
        return;
      }
    }
  }
  close() {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w(null);
  }
  next(timeoutMs: number): Promise<string | null> {
    if (this.lines.length) return Promise.resolve(this.lines.shift()!);
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        const k = this.waiters.indexOf(done);
        if (k >= 0) this.waiters.splice(k, 1);
        resolve(null);
      }, timeoutMs);
      const done = (l: string | null) => {
        clearTimeout(t);
        resolve(l);
      };
      this.waiters.push(done);
    });
  }
}

interface VmState {
  spec: SandboxSpec;
  dir: string;
  unit: string;
  proc: ReturnType<typeof Bun.spawn>;
  ch?: LineSocket;
  outcome?: RunOutcome;
  metrics: VmMetrics;
  lease?: string; // broker lease bound to THIS channel by the supervisor; the guest never sees it
}

async function sh(cmd: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  return { code: await p.exited, out };
}

export class QemuBackend implements SandboxBackend {
  private vms = new Map<string, VmState>();
  /** Per-job cancellation, keyed by job_id: works BEFORE prepare() returns a handle (SB5 H-01). */
  private jobs = new Map<string, { cancelled: boolean; handle?: string }>();
  public readonly metrics: VmMetrics[] = [];
  private seq = 0;
  constructor(private readonly o: QemuBackendOptions) {
    mkdirSync(o.runDir, { recursive: true, mode: 0o700 });
  }

  capabilities(): BackendCapabilities {
    return this.o.caps;
  }

  async prepare(spec: SandboxSpec): Promise<string> {
    if (spec.network_policy !== "deny" || spec.channel_policy !== "broker-only") throw new Error("policy");
    if (!ID_RE.test(spec.job_id) || !ID_RE.test(spec.model_id)) throw new Error("bad id");
    if (this.o.personality !== undefined && !PERSONALITIES.includes(this.o.personality)) throw new Error("personality");
    if (!this.o.caps.models.some((m) => m.model_id === spec.model_id && m.model_digest === spec.model_digest))
      throw new Error("model not allowlisted");
    const handle = `icp-${process.pid}-${++this.seq}-${spec.job_id.slice(0, 32)}`.replace(/[^a-z0-9-]/g, "-");
    const dir = join(this.o.runDir, handle);
    this.jobs.set(spec.job_id, { cancelled: false, handle });
    mkdirSync(dir, { mode: 0o700 });
    const sockPath = join(dir, "icp.sock");
    const mem = this.o.guestMemMiB ?? 256;
    const append = [
      "console=ttyS0",
      "panic=-1",
      "quiet",
      "max_loop=0",
      `icp.job=${spec.job_id}`,
      `icp.model=${spec.model_id}`,
      ...(this.o.guestMode ? [`icp.mode=${this.o.guestMode}`] : []),
      ...(this.o.broker ? ["icp.dev=broker"] : []),
      ...(this.o.personality ? [`icp.personality=${this.o.personality}`] : []),
    ].join(" ");
    const t0 = performance.now();
    // systemd-run --scope execs QEMU in place: proc.pid is QEMU's pid, and stopping the unit kills it.
    const proc = Bun.spawn(
      [
        "systemd-run", "--user", "--scope", "--quiet", "--unit", handle,
        "-p", `MemoryMax=${this.o.cgroupMemoryMax ?? "512M"}`, "-p", "MemorySwapMax=0",
        "-p", "TasksMax=64", "-p", `CPUQuota=${this.o.cpuQuotaPercent ?? 100 * Math.max(1, spec.vcpu)}%`,
        this.o.qemuBin ?? "qemu-system-x86_64",
        "-name", handle, "-machine", "q35,accel=kvm", "-cpu", "host", "-smp", String(Math.max(1, spec.vcpu)),
        "-m", `${mem}M`, "-nodefaults", "-no-user-config", "-display", "none", "-no-reboot", "-nic", "none",
        "-kernel", join(this.o.guestDir, "vmlinuz"), "-initrd", join(this.o.guestDir, this.o.initrd ?? "initramfs.cpio.gz"),
        "-append", append,
        "-serial", `file:${join(dir, "console.log")}`,
        "-device", "virtio-serial-pci",
        "-chardev", `socket,id=icp,path=${sockPath},server=on,wait=off`,
        "-device", "virtconsole,chardev=icp",
        "-sandbox", "on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
      ],
      { stdin: "ignore", stdout: "ignore", stderr: Bun.file(join(dir, "qemu.stderr")) },
    );
    const st: VmState = {
      spec,
      dir,
      unit: handle,
      proc,
      metrics: { handle, qemu_pid: proc.pid, boot_ms: -1, guest_report: "" },
    };
    this.vms.set(handle, st);
    try {
      const deadline = Date.now() + (this.o.bootTimeoutMs ?? 15_000);
      while (!exists(sockPath)) {
        if (this.jobs.get(spec.job_id)?.cancelled) throw new Error("cancelled");
        if (Date.now() > deadline || proc.exitCode !== null) throw new Error("qemu did not start");
        await Bun.sleep(20);
      }
      const ch = new LineSocket({ write: () => 0, end: () => {} });
      const sock = await Bun.connect({
        unix: sockPath,
        socket: {
          data: (_s, d) => ch.push(new TextDecoder().decode(d)),
          close: () => ch.close(),
          error: () => ch.close(),
        },
      });
      ch.sock = sock;
      st.ch = ch;
      const ready = await ch.next(Math.max(1, deadline - Date.now()));
      if (!ready || !ready.startsWith(`ICP1 READY ${spec.job_id} `)) throw new Error("guest not ready");
      // The guest's self-report is untrusted; it is recorded and checked, never used for authorization.
      if (!ready.includes(" net=lo, ") || !ready.includes(" blk=none ")) throw new Error(`guest devices: ${ready}`);
      if (this.jobs.get(spec.job_id)?.cancelled) throw new Error("cancelled");
      st.metrics.boot_ms = Math.round(performance.now() - t0);
      st.metrics.guest_report = ready;
      return handle;
    } catch (e) {
      await this.destroy(handle);
      throw e;
    }
  }

  async run(handle: string, req: GenerateRequest): Promise<void> {
    const st = this.vms.get(handle);
    if (!st || !st.ch) throw new Error("unknown handle");
    if (req.operation !== "inference.generate") throw new Error("operation");
    if (this.jobs.get(st.spec.job_id)?.cancelled) {
      st.outcome = { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "cancelled" };
      return;
    }
    const broker = this.o.broker;
    if (broker && !st.lease)
      st.lease = broker.issueLease(st.spec, {
        max_input_bytes: Math.max(1, Buffer.byteLength(req.input, "utf8")),
        max_output_tokens: req.max_output_tokens,
      }).lease_id;
    const t0 = performance.now();
    const deadline = Date.now() + st.spec.walltime_ms;
    const fail = (error: RunOutcome["error"]) =>
      (st.outcome = { ok: false, output: "", input_tokens: 0, output_tokens: 0, error });
    const b64 = Buffer.from(req.input, "utf8").toString("base64");
    st.ch.sock.write(`ICP1 GEN ${st.spec.job_id} ${req.max_output_tokens} ${b64}\n`);
    let inferLines = 0;
    for (;;) {
      const line = await st.ch.next(Math.max(1, deadline - Date.now()));
      st.metrics.run_ms = Math.round(performance.now() - t0);
      if (st.outcome) return; // cancelled meanwhile
      if (line === null) {
        if (st.ch.overflow) fail("output_limit");
        else if (st.ch.closed) fail("crash");
        return; // no outcome => provider sees timeout and expires the job
      }
      if (line.startsWith("ICP1 INFER ")) {
        // Typed device request from the guest. Its identity is the lease bound to this channel, not its words.
        if (!broker || !st.lease || ++inferLines > (this.o.maxInferLines ?? 4)) return void fail("crash");
        const im = /^ICP1 INFER (\S+) (\d{1,7}) ([A-Za-z0-9+/]*={0,2})$/.exec(line);
        const input = im ? strictB64Utf8(im[3]!) : null;
        if (!im || im[1] !== st.spec.job_id || input === null) {
          st.ch.sock.write(`ICP1 INFERERR ${st.spec.job_id} bad_request\n`);
          continue;
        }
        const r = await broker.call(st.lease, { op: "generate", input, max_output_tokens: Number(im[2]) });
        if (st.outcome) return;
        st.ch.sock.write(
          r.ok
            ? `ICP1 INFERRED ${st.spec.job_id} ${Buffer.from(r.text, "utf8").toString("base64")}\n`
            : `ICP1 INFERERR ${st.spec.job_id} ${r.reason}\n`,
        );
        continue;
      }
      const m = /^ICP1 OK (\S+) (\d+) (\d+) ([A-Za-z0-9+/=]*)$/.exec(line);
      if (!m || m[1] !== st.spec.job_id) return void fail("crash");
      const output = Buffer.from(m[4]!, "base64").toString("utf8");
      if (Buffer.byteLength(output) > st.spec.output_bytes) return void fail("output_limit");
      if (broker && st.lease) {
        // Metering comes from the broker (what really ran), never from the guest's self-report.
        const u = broker.usage(st.lease);
        st.outcome = { ok: true, output, input_tokens: u.input_tokens, output_tokens: u.output_tokens };
      } else {
        const outTok = Math.min(Number(m[3]), req.max_output_tokens);
        st.outcome = { ok: true, output, input_tokens: Number(m[2]), output_tokens: outTok };
      }
      return;
    }
  }

  /** Supervisor cancel by job: valid even while prepare() is still booting the VM. Idempotent. */
  async cancelJob(jobId: string): Promise<boolean> {
    const j = this.jobs.get(jobId);
    if (!j) return false;
    j.cancelled = true;
    if (j.handle) await this.cancel(j.handle);
    return true;
  }

  async cancel(handle: string): Promise<void> {
    const st = this.vms.get(handle);
    if (!st) return;
    const j = this.jobs.get(st.spec.job_id);
    if (j) j.cancelled = true;
    if (!st.outcome) st.outcome = { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "cancelled" };
    await this.kill(st);
  }

  async collect(handle: string): Promise<RunOutcome> {
    const st = this.vms.get(handle);
    if (!st) throw new Error("unknown handle");
    return st.outcome ?? { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "timeout" };
  }

  private async kill(st: VmState): Promise<void> {
    // Channel already closed => the VM is probably dying on its own (panic, OOM kill): let it finish so the
    // scope verdict below reflects what happened, bounded to 2 s.
    const selfClosed = st.ch?.closed && !st.ch.overflow; // overflow = WE cut the channel; the VM is still alive
    if (selfClosed && st.proc.exitCode === null && st.proc.signalCode === null)
      await Promise.race([st.proc.exited, Bun.sleep(2000)]);
    if (selfClosed) await Bun.sleep(50); // let systemd record the unit result
    const dead = st.proc.exitCode !== null || st.proc.signalCode !== null;
    if (st.metrics.exited_before_kill === undefined) st.metrics.exited_before_kill = dead;
    if (!dead && st.metrics.qemu_vmhwm_kb === undefined) st.metrics.qemu_vmhwm_kb = vmHwm(st.proc.pid);
    st.ch?.close();
    if (st.lease) this.o.broker?.release(st.lease); // aborts any in-flight device call; lease unusable after
    if (st.metrics.scope_result === undefined)
      st.metrics.scope_result = (await sh(["systemctl", "--user", "show", "-p", "Result", "--value", `${st.unit}.scope`])).out.trim();
    // Stop only the unit this backend created (by its exact name); clear its failed state so it does not linger.
    await sh(["systemctl", "--user", "stop", `${st.unit}.scope`]);
    await sh(["systemctl", "--user", "reset-failed", `${st.unit}.scope`]);
    if (st.proc.exitCode === null && st.proc.signalCode === null) st.proc.kill("SIGKILL");
    await st.proc.exited;
    if (st.metrics.exit_code === undefined) {
      st.metrics.exit_code = st.proc.exitCode;
      st.metrics.exit_signal = st.proc.signalCode === null ? null : String(st.proc.signalCode);
    }
  }

  async destroy(handle: string): Promise<void> {
    const st = this.vms.get(handle);
    if (!st) return;
    const t0 = performance.now();
    await this.kill(st);
    // Remove only this job's own directory, created by prepare() under runDir.
    if (st.dir.startsWith(this.o.runDir + "/icp-")) rmSync(st.dir, { recursive: true, force: true });
    this.vms.delete(handle);
    this.jobs.delete(st.spec.job_id);
    st.metrics.cleanup_ms = Math.round(performance.now() - t0);
    this.metrics.push(st.metrics);
  }

  /** Handles still alive: tracked VMs + leftover job dirs + live icp-* scopes owned by this process. */
  async reconcile(): Promise<string[]> {
    const found = new Set(this.vms.keys());
    const prefix = `icp-${process.pid}-`;
    for (const d of safeReaddir(this.o.runDir)) if (d.startsWith(prefix)) found.add(d);
    const u = await sh(["systemctl", "--user", "list-units", "--plain", "--no-legend", "--all", `${prefix}*.scope`]);
    for (const line of u.out.split("\n")) {
      const name = line.trim().split(/\s+/)[0];
      if (name?.endsWith(".scope")) found.add(name.slice(0, -6));
    }
    return [...found];
  }

  /** Observe a live VM (tests): QEMU pid, and whether its process has already exited. */
  vm(handle: string): { pid: number; exited: boolean; exitCode: number | null; signal: string | null } | undefined {
    const st = this.vms.get(handle);
    return st && { pid: st.proc.pid, exited: st.proc.exitCode !== null || st.proc.signalCode !== null, exitCode: st.proc.exitCode, signal: st.proc.signalCode === null ? null : String(st.proc.signalCode) };
  }

  /** Read a live property of a VM's scope (for tests): e.g. MemoryMax. */
  async scopeProperty(handle: string, prop: string): Promise<string> {
    return (await sh(["systemctl", "--user", "show", "-p", prop, "--value", `${handle}.scope`])).out.trim();
  }
}

function exists(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

/** Canonical base64 of well-formed UTF-8, or null. Rejects non-canonical padding and invalid UTF-8. */
function strictB64Utf8(b64: string): string | null {
  const buf = Buffer.from(b64, "base64");
  if (buf.toString("base64") !== b64) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

function safeReaddir(d: string): string[] {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
}

function vmHwm(pid: number): number | undefined {
  try {
    const s = require("node:fs").readFileSync(`/proc/${pid}/status`, "utf8") as string;
    const m = /VmHWM:\s+(\d+) kB/.exec(s);
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}
