// SB3 LlamaCppRuntime: an already-installed llama.cpp `llama-server`, CPU ONLY, one process per call.
// EXPERIMENTAL, local only. Isolation of the runtime process (it parses untrusted prompts):
//   systemd user scope (MemoryMax, no swap, TasksMax, CPUQuota)  +  bwrap --unshare-all (no network, own pid/ipc/uts
//   namespaces), read-only /usr + the one binary + the one model file, a private 0700 dir for its unix socket,
//   minimal /dev WITHOUT /dev/nvidia* (so no GPU even though the binary links CUDA), CUDA_VISIBLE_DEVICES="".
// No TCP port is opened: llama-server listens on a unix socket inside the job dir.
// KV/prefix cache: none survives a call (the process dies), so cross-tenant reuse is impossible by construction.
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { InferenceRuntime, ModelRef, RuntimeCall, RuntimeResult } from "./broker";

export interface LlamaRuntimeOptions {
  serverBin: string; // absolute path to llama-server
  libDirs: string[]; // extra read-only library dirs the binary needs (outside /usr)
  model: { model_id: string; path: string; sha256: string }; // pinned digest, checked at init()
  runDir: string;
  threads?: number;
  ctx?: number;
  memoryMax?: string;
  cpuQuotaPercent?: number;
  startTimeoutMs?: number;
}

export interface LlamaCallMetrics {
  unit: string;
  start_ms: number;
  gen_ms: number;
  memory_peak_bytes?: number;
  result: "ok" | "aborted" | "error";
}

async function sh(cmd: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  return { code: await p.exited, out };
}

async function fileSha256(path: string): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  const stream = Bun.file(path).stream();
  for await (const chunk of stream) h.update(chunk);
  return h.digest("hex");
}

export class LlamaCppRuntime implements InferenceRuntime {
  readonly runtime_id = "llama.cpp-server.cpu.v0";
  readonly kv_reuse = "none" as const;
  runtime_digest = "";
  models: ModelRef[] = [];
  readonly metrics: LlamaCallMetrics[] = [];
  private seq = 0;
  private binSha = "";

  constructor(private readonly o: LlamaRuntimeOptions) {
    mkdirSync(o.runDir, { recursive: true, mode: 0o700 });
  }

  /** Hash the model and the binary; refuse to serve if the model does not match its pinned digest. */
  async init(): Promise<this> {
    const got = await fileSha256(this.o.model.path);
    if (got !== this.o.model.sha256) throw new Error(`model digest mismatch: ${got}`);
    this.binSha = await fileSha256(this.o.serverBin);
    this.models = [{ model_id: this.o.model.model_id, model_digest: `sha256:${got}` }];
    const flags = this.flags("/rt/run/s.sock").join(" ");
    this.runtime_digest =
      "sha256:" + new Bun.CryptoHasher("sha256").update(`${this.runtime_id}\u0000${this.binSha}\u0000${flags}`).digest("hex");
    return this;
  }

  private flags(sock: string): string[] {
    return [
      "-m", "/rt/model.gguf", "--host", sock, "-ngl", "0", "--device", "none",
      "-t", String(this.o.threads ?? 4), "-c", String(this.o.ctx ?? 2048), "-np", "1", "--no-webui",
    ];
  }

  /** argv for one sandboxed runtime process. Exposed for the isolation probe test. */
  argv(unit: string, dir: string, inner: string[]): string[] {
    const ro = this.o.libDirs.flatMap((d) => ["--ro-bind", d, d]);
    return [
      "systemd-run", "--user", "--scope", "--quiet", "--unit", unit,
      "-p", `MemoryMax=${this.o.memoryMax ?? "1536M"}`, "-p", "MemorySwapMax=0", "-p", "TasksMax=64",
      "-p", `CPUQuota=${this.o.cpuQuotaPercent ?? 400}%`,
      "bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
      "--setenv", "CUDA_VISIBLE_DEVICES", "",
      "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
      "--symlink", "usr/bin", "/bin", ...ro,
      "--ro-bind", this.o.serverBin, "/rt/llama-server", "--ro-bind", this.o.model.path, "/rt/model.gguf",
      "--bind", dir, "/rt/run", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
      ...inner,
    ];
  }

  async generate(c: RuntimeCall): Promise<RuntimeResult> {
    const m = this.models.find((x) => x.model_id === c.model.model_id && x.model_digest === c.model.model_digest);
    if (!m) throw new Error("model not served by this runtime");
    const unit = `icp-rt-${process.pid}-${++this.seq}`;
    const dir = join(this.o.runDir, unit);
    mkdirSync(dir, { mode: 0o700 });
    const sock = join(dir, "s.sock");
    const t0 = performance.now();
    const met: LlamaCallMetrics = { unit, start_ms: -1, gen_ms: -1, result: "error" };
    const proc = Bun.spawn(this.argv(unit, dir, ["/rt/llama-server", ...this.flags("/rt/run/s.sock")]), {
      stdin: "ignore",
      stdout: "ignore",
      stderr: Bun.file(join(dir, "server.log")),
    });
    try {
      const deadline = Date.now() + (this.o.startTimeoutMs ?? 30_000);
      for (;;) {
        if (c.signal.aborted) throw new Error("aborted");
        if (Date.now() > deadline || proc.exitCode !== null) throw new Error("runtime did not start");
        if (exists(sock)) {
          const h = await fetch("http://rt/health", { unix: sock, signal: c.signal }).catch(() => null);
          if (h?.ok) break;
        }
        await Bun.sleep(50);
      }
      met.start_ms = Math.round(performance.now() - t0);
      const t1 = performance.now();
      const res = await fetch("http://rt/v1/chat/completions", {
        unix: sock,
        signal: c.signal,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: c.input }],
          max_tokens: c.max_output_tokens,
          temperature: 0,
          seed: 1,
          cache_prompt: false,
        }),
      });
      const raw = await res.text();
      if (!res.ok || raw.length > 512 * 1024) throw new Error("runtime http error");
      // The runtime parsed untrusted input: treat its answer as untrusted too and take only typed fields.
      const j = JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[]; usage?: Record<string, unknown> };
      const text = j.choices?.[0]?.message?.content;
      const pin = j.usage?.prompt_tokens;
      const pout = j.usage?.completion_tokens;
      if (typeof text !== "string" || !Number.isSafeInteger(pin) || !Number.isSafeInteger(pout)) throw new Error("runtime shape");
      met.gen_ms = Math.round(performance.now() - t1);
      met.result = "ok";
      return { text, input_tokens: pin as number, output_tokens: Math.min(pout as number, c.max_output_tokens), cache_hit_tokens: 0 };
    } catch (e) {
      met.result = c.signal.aborted ? "aborted" : "error";
      throw e;
    } finally {
      const peak = (await sh(["systemctl", "--user", "show", "-p", "MemoryPeak", "--value", `${unit}.scope`])).out.trim();
      if (/^\d+$/.test(peak)) met.memory_peak_bytes = Number(peak);
      await sh(["systemctl", "--user", "stop", `${unit}.scope`]);
      await sh(["systemctl", "--user", "reset-failed", `${unit}.scope`]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      await proc.exited;
      if (dir.startsWith(this.o.runDir + "/icp-rt-")) rmSync(dir, { recursive: true, force: true });
      this.metrics.push(met);
    }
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
