// SB3 with real VMs: guest -> virtio-console -> QemuBackend -> InferenceBroker -> runtime.
// Opt-in: ICP_SB3=1 (+ guest from sbx/build_guest.sh). ICP_SB3_REAL=1 also runs the CPU llama.cpp runtime with an
// already-downloaded tiny model (paths via ICP_LLAMA_SERVER / ICP_LLAMA_MODEL / ICP_LLAMA_MODEL_SHA256).
// Synthetic data only. Nothing here gives the guest a GPU, a model path or a runtime flag.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { FakeRuntime, InferenceBroker, type InferenceRuntime } from "../src/icp/broker";
import { fixtureWorld, makeCancel, makeGrant, makeSubmit, type FixtureWorld } from "../src/icp/fixture";
import { LlamaCppRuntime } from "../src/icp/llama_runtime";
import { QemuBackend } from "../src/icp/qemu_backend";
import type { Envelope } from "../src/icp/schema";
import type { SandboxSpec } from "../src/icp/sandbox";

const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const RUN = `${process.env.XDG_RUNTIME_DIR ?? "/tmp"}/isymarket-sbx`;
const enabled = process.env.ICP_SB3 === "1" && existsSync(`${GUEST}/initramfs-hostile.cpio.gz`) && existsSync("/dev/kvm");
const LLAMA = process.env.ICP_LLAMA_SERVER ?? "";
const MODEL_PATH = process.env.ICP_LLAMA_MODEL ?? "";
const MODEL_SHA = process.env.ICP_LLAMA_MODEL_SHA256 ?? "";
const memAvailGiB = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1048576;
// CPU-only 1B model: ~0.3-0.8 GB; refuse to start on a starved host instead of risking an OOM of the desktop.
const realEnabled = enabled && memAvailGiB >= 3 && process.env.ICP_SB3_REAL === "1" && existsSync(LLAMA) && existsSync(MODEL_PATH) && MODEL_SHA.length === 64;
const log: Record<string, any> = {}; // evidence sink, free-form

type W = FixtureWorld<QemuBackend> & { broker: InferenceBroker; rt: FakeRuntime };

async function world(opts: { mode?: string; rtMode?: FakeRuntime["mode"]; brokerOver?: object } = {}): Promise<W> {
  let broker!: InferenceBroker;
  let rt!: FakeRuntime;
  const w = await fixtureWorld((caps) => {
    rt = new FakeRuntime(caps.models, caps.runtime_digest, opts.rtMode ?? "ok");
    broker = new InferenceBroker({ runtime: rt, ...opts.brokerOver });
    return new QemuBackend({
      guestDir: GUEST,
      runDir: RUN,
      caps: { ...caps, backend_id: "qemu-kvm.sb3", isolation: "vm" },
      broker,
      ...(opts.mode ? { initrd: "initramfs-hostile.cpio.gz", guestMode: opts.mode } : {}),
    });
  });
  return Object.assign(w, { broker, rt });
}

const wire = (e: Envelope) => JSON.stringify(e);

async function submitAndRun(w: W, over: { grant_id?: string; idem?: string; input?: string; timeout_ms?: number } = {}) {
  const g = await makeGrant(w, { grant_id: over.grant_id ?? "grant-1", timeout_ms: over.timeout_ms ?? 15_000 });
  const s = await w.gateway.submit(
    wire(await makeSubmit(w, g, { idempotency_key: over.idem ?? "idem-1", ...(over.input ? { input: over.input } : {}) })),
  );
  if (!s.ok) throw new Error(s.reason);
  await w.gateway.runNext();
  return s.job_id;
}

function rc(w: W, job: string) {
  const r = w.gateway.receipt(job, "buyer-a");
  if ("ok" in r) throw new Error(r.reason);
  return r.body;
}

async function output(w: W, job: string): Promise<string> {
  const r = await w.gateway.result(job, "buyer-a");
  if ("ok" in r) throw new Error(r.reason);
  return r.body.output as string;
}

async function noLeftovers(w: { backend: QemuBackend; broker: InferenceBroker }) {
  expect(await w.backend.reconcile()).toEqual([]);
  expect(w.broker.snapshot().leases).toBe(0);
  expect(w.broker.snapshot().in_flight).toBe(0);
  const qemu = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
    try {
      const c = readFileSync(`/proc/${p}/cmdline`, "utf8");
      return c.startsWith("qemu-system") && c.includes(`-name\0icp-${process.pid}-`);
    } catch {
      return false;
    }
  });
  expect(qemu).toEqual([]);
}

describe.skipIf(!enabled)("SB3: guest -> broker over the job's channel (FakeRuntime)", () => {
  afterAll(() => {
    if (process.env.ICP_SB3_LOG) writeFileSync(process.env.ICP_SB3_LOG, JSON.stringify(log, null, 2) + "\n");
  });

  test("production guest: GEN served by the broker; receipt tokens = broker metering, not guest claims", async () => {
    const w = await world();
    const job = await submitAndRun(w, { input: "uno dos tres cuatro cinco" });
    const body = rc(w, job);
    const out = await output(w, job);
    log.happy = { state: body.state, out, input_tokens: body.input_tokens, output_tokens: body.output_tokens };
    expect(body.state).toBe("SUCCEEDED");
    expect(out.startsWith("fake:fake-tiny-1:")).toBe(true);
    expect(body.input_tokens).toBe(5); // FakeRuntime word count via broker; the guest said "0 0"
    expect(body.output_tokens).toBe(4);
    expect(body.cost_minor).toBe(150);
    expect(w.rt.calls).toBe(1);
    await noLeftovers(w);
  }, 60_000);

  const hostile: [string, string, RegExp][] = [
    ["INFER for another job id", "infer-otherjob", /^INFERERR:bad_request/],
    ["INFER with smuggled flags/path", "infer-flags", /^INFERERR:bad_request/],
    ["INFER with invalid base64", "infer-badb64", /^INFERERR:bad_request/],
    ["INFER asking more tokens than the lease", "infer-bigmax", /^INFERERR:output_tokens_exceed_lease/],
    ["INFER with input larger than the buyer's", "infer-bigin", /^INFERERR:input_too_large/],
  ];
  for (const [name, mode, want] of hostile)
    test(`hostile: ${name} => typed refusal, runtime never called`, async () => {
      const w = await world({ mode });
      const job = await submitAndRun(w);
      const out = await output(w, job);
      (log.hostile ??= {} as Record<string, string>)[mode] = out;
      expect(out).toMatch(want);
      expect(w.rt.calls).toBe(0);
      expect(rc(w, job).output_tokens).toBe(0); // nothing metered
      await noLeftovers(w);
    }, 60_000);

  test("hostile: second INFER on the same lease => replay of the same answer or lease_exhausted, one compute", async () => {
    const w = await world({ mode: "infer-twice" });
    const job = await submitAndRun(w);
    const out = await output(w, job);
    log.twice = out;
    expect(out).toMatch(/^r1=INFERRED:\S+;r2=INFERRED:\S+;r3=INFERERR:lease_exhausted$/);
    expect(w.rt.calls).toBe(1);
    expect(rc(w, job).output_tokens).toBe(4); // metered once
    await noLeftovers(w);
  }, 60_000);

  test("hostile: INFER flood => job FAILED, cost 0, no leftovers", async () => {
    const w = await world({ mode: "infer-flood", rtMode: "slow" });
    const job = await submitAndRun(w);
    const body = rc(w, job);
    log.flood = { state: body.state, runtime_calls: w.rt.calls };
    expect(body).toMatchObject({ state: "FAILED", cost_minor: 0 });
    expect(w.rt.calls).toBeLessThanOrEqual(1);
    await noLeftovers(w);
  }, 60_000);

  test("broker crash mid-call: job FAILED cost 0; idempotent retry = same job, one receipt; new grant works", async () => {
    const w = await world({ rtMode: "hang" });
    setTimeout(() => w.broker.crash(), 1500); // guest boots (~1 s), sends INFER, runtime hangs, broker dies
    const job = await submitAndRun(w);
    const body = rc(w, job);
    log.crash = { state: body.state, cost: body.cost_minor, aborted: w.rt.aborted };
    expect(body).toMatchObject({ state: "FAILED", cost_minor: 0, output_tokens: 0 });
    expect(w.rt.aborted).toBe(1);
    // retry of the same submit: same job, no new run, still exactly one receipt
    const g = await makeGrant(w, { grant_id: "grant-1", timeout_ms: 15_000 });
    const again = await w.gateway.submit(wire(await makeSubmit(w, g, { idempotency_key: "idem-1" })));
    expect(again).toMatchObject({ ok: true, job_id: job, replayed: true, state: "FAILED" });
    expect(await w.gateway.runNext()).toBeNull();
    expect(w.gateway.receiptLog.filter((r) => r.body.job_id === job).length).toBe(1);
    // the "restarted" broker serves a new job under a new grant
    w.rt.mode = "ok";
    const job2 = await submitAndRun(w, { grant_id: "grant-2", idem: "idem-2" });
    expect(rc(w, job2)).toMatchObject({ state: "SUCCEEDED", cost_minor: 150 });
    expect(w.gateway.receiptLog.length).toBe(2);
    await noLeftovers(w);
  }, 90_000);

  test("buyer cancel while the device call runs: runtime aborted, CANCELLED, cost 0", async () => {
    const w = await world({ rtMode: "hang" });
    const g = await makeGrant(w, { timeout_ms: 15_000 });
    const s = await w.gateway.submit(wire(await makeSubmit(w, g)));
    if (!s.ok) throw new Error(s.reason);
    const running = w.gateway.runNext();
    await Bun.sleep(2000);
    const c = await w.gateway.cancel(wire(await makeCancel(w, s.job_id)));
    await running;
    log.cancel = { cancel: c.ok && c.state, aborted: w.rt.aborted };
    expect(c).toMatchObject({ ok: true, state: "CANCELLED" });
    expect(rc(w, s.job_id)).toMatchObject({ state: "CANCELLED", cost_minor: 0 });
    expect(w.rt.aborted).toBe(1);
    await noLeftovers(w);
  }, 60_000);

  test("guest stuck after INFER: job EXPIRES at its deadline, lease released, cost 0", async () => {
    const w = await world({ mode: "infer-hang" });
    const job = await submitAndRun(w, { timeout_ms: 4000 });
    w.now.t += 4000;
    await w.gateway.tick();
    expect(rc(w, job)).toMatchObject({ state: "EXPIRED", cost_minor: 0 });
    await noLeftovers(w);
  }, 60_000);
});

describe.skipIf(!realEnabled)("SB3 real CPU runtime (llama.cpp, tiny model already on disk)", () => {
  let rt: LlamaCppRuntime;
  const runtime = async () =>
    (rt ??= await new LlamaCppRuntime({
      serverBin: LLAMA,
      libDirs: (process.env.ICP_LLAMA_LIBDIRS ?? "").split(":").filter(Boolean),
      model: { model_id: "gemma-3-1b-it-q4km", path: MODEL_PATH, sha256: MODEL_SHA },
      runDir: `${RUN}/rt`,
      threads: 4,
      memoryMax: "1536M",
    }).init());

  afterAll(() => {
    if (process.env.ICP_SB3_REAL_LOG)
      writeFileSync(process.env.ICP_SB3_REAL_LOG, JSON.stringify({ ...log.real as object, metrics: rt?.metrics }, null, 2) + "\n");
  });

  test("model digest pinned: wrong sha256 => runtime refuses to start", async () => {
    const bad = new LlamaCppRuntime({
      serverBin: LLAMA, libDirs: [], model: { model_id: "x", path: MODEL_PATH, sha256: "0".repeat(64) }, runDir: `${RUN}/rt`,
    });
    await expect(bad.init()).rejects.toThrow(/digest mismatch/);
  }, 60_000);

  test("runtime sandbox: no network, no GPU device nodes, model read-only, no host home", async () => {
    const r = await runtime();
    const unit = `icp-rt-probe-${process.pid}`;
    const dir = `${RUN}/rt/${unit}`;
    require("node:fs").mkdirSync(dir, { mode: 0o700, recursive: true });
    const probe = "cat /proc/net/dev | tail -n +3 | cut -d: -f1 | tr -d ' ' | tr '\\n' ,; echo;" +
      "ls /dev | tr '\\n' ,; echo; (echo x >> /rt/model.gguf) 2>/dev/null && echo model=rw || echo model=ro;" +
      `ls ${process.env.HOME} 2>/dev/null | wc -l`;
    const p = Bun.spawn(r.argv(unit, dir, ["/bin/sh", "-c", probe]), { stdout: "pipe", stderr: "pipe" });
    const out = (await new Response(p.stdout).text()).trim().split("\n");
    await p.exited;
    require("node:fs").rmSync(dir, { recursive: true, force: true });
    (log.real ??= {} as Record<string, unknown>) && ((log.real as Record<string, unknown>).probe = out);
    expect(out[0]).toBe("lo,");
    expect(out[1]).not.toContain("nvidia");
    expect(out[2]).toBe("model=ro");
    expect(out[3]).toBe("0");
  }, 60_000);

  test("broker -> llama.cpp CPU: deterministic answer, real token usage, scope cleaned", async () => {
    const r = await runtime();
    const broker = new InferenceBroker({ runtime: r, callTimeoutMs: 60_000 });
    const s = (job: string): SandboxSpec => ({
      backend_id: "llama", job_id: job, tenant_id: "buyer-a", allowed_operation: "inference.generate",
      model_id: r.models[0]!.model_id, model_digest: r.models[0]!.model_digest, runtime_digest: r.runtime_digest,
      vcpu: 1, memory_bytes: 1 << 28, output_bytes: 1 << 15, walltime_ms: 60_000, network_policy: "deny", channel_policy: "broker-only",
    });
    const input = "Responde solo con la capital de Francia.";
    const a = await broker.call(broker.issueLease(s("job-r1"), { max_input_bytes: 4096, max_output_tokens: 16 }).lease_id, { op: "generate", input, max_output_tokens: 16 });
    const b = await broker.call(broker.issueLease(s("job-r2"), { max_input_bytes: 4096, max_output_tokens: 16 }).lease_id, { op: "generate", input, max_output_tokens: 16 });
    (log.real as Record<string, unknown>).direct = { a, b };
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.text).toBe(b.text); // temperature 0, fixed seed
    expect(a.text.toLowerCase()).toContain("par");
    expect(a.input_tokens).toBeGreaterThan(5);
    expect(a.output_tokens).toBeGreaterThan(0);
    expect(a.output_tokens).toBeLessThanOrEqual(16);
    expect(a.cache_hit_tokens).toBe(0); // kv_reuse = none
    const units = await Bun.spawn(["systemctl", "--user", "list-units", "--plain", "--no-legend", "--all", `icp-rt-${process.pid}-*`], { stdout: "pipe" });
    expect((await new Response(units.stdout).text()).trim()).toBe("");
    expect(readdirSync(`${RUN}/rt`).filter((d) => d.startsWith("icp-rt-"))).toEqual([]);
  }, 120_000);

  test("end to end: VM guest -> broker -> llama.cpp CPU, through the provider (fixture money only)", async () => {
    const r = await runtime();
    const model = r.models[0]!;
    let broker!: InferenceBroker;
    const w = await fixtureWorld((caps) => {
      broker = new InferenceBroker({ runtime: r as InferenceRuntime, callTimeoutMs: 60_000 });
      return new QemuBackend({
        guestDir: GUEST, runDir: RUN, broker,
        caps: { ...caps, backend_id: "qemu-kvm.sb3", isolation: "vm", models: [model], runtime_digest: r.runtime_digest },
      });
    });
    w.model.model_id = model.model_id;
    w.model.model_digest = model.model_digest;
    const g = await makeGrant(w, { timeout_ms: 60_000 });
    const sub = await w.gateway.submit(wire(await makeSubmit(w, g, { input: "Responde solo con la capital de Francia." })));
    if (!sub.ok) throw new Error(sub.reason);
    const t0 = performance.now();
    await w.gateway.runNext();
    const wall = Math.round(performance.now() - t0);
    const body = rc(w as unknown as W, sub.job_id);
    const out = await output(w as unknown as W, sub.job_id);
    (log.real as Record<string, unknown>).e2e = { state: body.state, out, wall_ms: wall, input_tokens: body.input_tokens, output_tokens: body.output_tokens, vm: w.backend.metrics };
    expect(body.state).toBe("SUCCEEDED");
    expect(out.toLowerCase()).toContain("par");
    expect(body.runtime_digest).toBe(r.runtime_digest);
    expect(body.model_digest).toBe(model.model_digest);
    expect(body.output_tokens).toBeGreaterThan(0);
    await noLeftovers({ backend: w.backend, broker });
  }, 120_000);
});
