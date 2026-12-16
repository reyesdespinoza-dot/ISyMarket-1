// SandboxBackend: execution boundary for ICP jobs. G1 ships ONLY FakeBackend (no VM, no process, no model).
// The spec is built by the provider from a verified grant + local policy; nothing in it comes from the buyer
// except the typed operation input. No command, path, URL, env var, flag or model choice is accepted.

export interface SandboxSpec {
  backend_id: string;
  job_id: string;
  tenant_id: string; // buyer_id, used to keep per-tenant state apart
  allowed_operation: "inference.generate";
  model_id: string;
  model_digest: string;
  runtime_digest: string;
  vcpu: number;
  memory_bytes: number;
  output_bytes: number;
  walltime_ms: number;
  network_policy: "deny";
  channel_policy: "broker-only";
}

export interface GenerateRequest {
  operation: "inference.generate";
  input: string;
  max_output_tokens: number;
}

export interface BackendCapabilities {
  backend_id: string;
  isolation: "none-fixture" | "vm" | "microvm";
  operations: readonly "inference.generate"[];
  models: readonly { model_id: string; model_digest: string }[];
  runtime_digest: string;
}

export interface RunOutcome {
  ok: boolean;
  output: string;
  input_tokens: number;
  output_tokens: number;
  error?: "timeout" | "crash" | "output_limit" | "cancelled";
}

export interface SandboxBackend {
  capabilities(): BackendCapabilities;
  prepare(spec: SandboxSpec): Promise<string>; // returns opaque handle
  run(handle: string, req: GenerateRequest): Promise<void>;
  cancel(handle: string): Promise<void>; // idempotent
  collect(handle: string): Promise<RunOutcome>;
  destroy(handle: string): Promise<void>; // idempotent
  /** Handles the backend still holds (for crash recovery / orphan detection). */
  reconcile(): Promise<string[]>;
}

export type FakeMode = "ok" | "crash" | "hang";

/**
 * Deterministic in-memory backend. isolation = "none-fixture": it proves the contract and lifecycle,
 * not any security property. Output = "fake:" + model_id + token count; no model runs.
 */
export class FakeBackend implements SandboxBackend {
  private handles = new Map<
    string,
    { spec: SandboxSpec; req?: GenerateRequest; cancelled: boolean; outcome?: RunOutcome }
  >();
  private seq = 0;
  public readonly log: string[] = []; // lifecycle trace for tests
  constructor(
    private readonly caps: BackendCapabilities,
    public mode: FakeMode = "ok",
  ) {}

  capabilities(): BackendCapabilities {
    return this.caps;
  }

  async prepare(spec: SandboxSpec): Promise<string> {
    if (spec.network_policy !== "deny" || spec.channel_policy !== "broker-only") throw new Error("policy");
    if (!this.caps.models.some((m) => m.model_id === spec.model_id && m.model_digest === spec.model_digest))
      throw new Error("model not allowlisted");
    const h = `fake-${++this.seq}`;
    this.handles.set(h, { spec, cancelled: false });
    this.log.push(`prepare ${h} ${spec.job_id} tenant=${spec.tenant_id}`);
    return h;
  }

  async run(handle: string, req: GenerateRequest): Promise<void> {
    const s = this.handles.get(handle);
    if (!s) throw new Error("unknown handle");
    s.req = req;
    this.log.push(`run ${handle}`);
    if (s.cancelled) {
      s.outcome = { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "cancelled" };
      return;
    }
    const inputTokens = req.input.split(/\s+/).filter(Boolean).length;
    if (this.mode === "crash") {
      s.outcome = { ok: false, output: "", input_tokens: inputTokens, output_tokens: 0, error: "crash" };
      return;
    }
    if (this.mode === "hang") return; // never produces an outcome; provider must time out
    const n = Math.min(req.max_output_tokens, 4);
    const output = `fake:${s.spec.model_id}:` + Array.from({ length: n }, (_, i) => `t${i}`).join(" ");
    if (new TextEncoder().encode(output).byteLength > s.spec.output_bytes) {
      s.outcome = { ok: false, output: "", input_tokens: inputTokens, output_tokens: 0, error: "output_limit" };
      return;
    }
    s.outcome = { ok: true, output, input_tokens: inputTokens, output_tokens: n };
  }

  async cancel(handle: string): Promise<void> {
    const s = this.handles.get(handle);
    if (!s) return;
    s.cancelled = true;
    if (!s.outcome) s.outcome = { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "cancelled" };
    this.log.push(`cancel ${handle}`);
  }

  async collect(handle: string): Promise<RunOutcome> {
    const s = this.handles.get(handle);
    if (!s) throw new Error("unknown handle");
    return s.outcome ?? { ok: false, output: "", input_tokens: 0, output_tokens: 0, error: "timeout" };
  }

  async destroy(handle: string): Promise<void> {
    if (this.handles.delete(handle)) this.log.push(`destroy ${handle}`);
  }

  async reconcile(): Promise<string[]> {
    return [...this.handles.keys()];
  }
}
