// ICP inference route (SB7). EXPERIMENTAL, opt-in, fail-closed.
// The route exists only when the API is built with an InferenceBroker (AppOptions.icpBroker). Without one, the
// route is not registered at all. The broker itself never executes a model in this process: it only meters and
// replays a call that a sandboxed runtime performs. Callers must not wire an in-process runtime here (see SB7 notes).
import { MarketError } from "../core/util";
import type { BrokerReply, InferenceBroker } from "./broker";
import type { SandboxSpec } from "./sandbox";

export const ICP_MAX_INPUT_BYTES = 8192;
export const ICP_MAX_OUTPUT_TOKENS = 256;
const BODY_KEYS = ["input", "job_id", "max_output_tokens", "model_digest", "model_id", "runtime_digest"];
const JOB_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface IcpGenerateBody {
  job_id: string;
  model_id: string;
  model_digest: string;
  runtime_digest: string;
  input: string;
  max_output_tokens: number;
}

/** Strict parse: exact key set, typed fields, bounded sizes. Anything else is a 400 (no defaults, no coercion). */
export function parseIcpGenerate(raw: unknown): IcpGenerateBody {
  const bad = (m: string) => new MarketError(400, "invalid_body", m);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw bad("body must be a JSON object");
  const r = raw as Record<string, unknown>;
  const keys = Object.keys(r).sort();
  if (keys.length !== BODY_KEYS.length || keys.some((k, i) => k !== BODY_KEYS[i])) throw bad("unexpected or missing fields");
  if (typeof r.job_id !== "string" || !JOB_RE.test(r.job_id)) throw bad("job_id must match [A-Za-z0-9._-]{1,64}");
  for (const k of ["model_id", "model_digest", "runtime_digest"] as const)
    if (typeof r[k] !== "string" || r[k] === "") throw bad(`${k} must be a non-empty string`);
  if (typeof r.input !== "string" || !r.input.isWellFormed()) throw bad("input must be well-formed text");
  if (Buffer.byteLength(r.input) > ICP_MAX_INPUT_BYTES) throw new MarketError(413, "input_too_large", "input exceeds the limit");
  const n = r.max_output_tokens;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > ICP_MAX_OUTPUT_TOKENS) throw bad("max_output_tokens out of range");
  return { job_id: r.job_id, model_id: r.model_id as string, model_digest: r.model_digest as string, runtime_digest: r.runtime_digest as string, input: r.input, max_output_tokens: n };
}

/** Maps a broker deny to an HTTP status. busy => 429 (no spend), everything else => 422 (nothing was billed). */
function denyStatus(reason: string): number {
  return reason === "busy" ? 429 : 422;
}

/**
 * Runs one metered generation for the authenticated tenant. The server is the supervisor: it issues the lease
 * itself, so the caller never chooses limits or digests beyond the strict body above.
 */
export async function icpGenerate(broker: InferenceBroker, tenant: string, raw: unknown): Promise<unknown> {
  const b = parseIcpGenerate(raw);
  const spec: SandboxSpec = {
    backend_id: "icp-api.v0",
    job_id: b.job_id,
    tenant_id: tenant,
    allowed_operation: "inference.generate",
    model_id: b.model_id,
    model_digest: b.model_digest,
    runtime_digest: b.runtime_digest,
    vcpu: 1,
    memory_bytes: 256 << 20,
    output_bytes: 32 << 10,
    walltime_ms: 8000,
    network_policy: "deny",
    channel_policy: "broker-only",
  };
  let lease;
  try {
    lease = broker.issueLease(spec, { max_input_bytes: ICP_MAX_INPUT_BYTES, max_output_tokens: b.max_output_tokens });
  } catch {
    throw new MarketError(422, "lease_refused", "model or policy not allowed");
  }
  const reply: BrokerReply = await broker.call(lease.lease_id, {
    op: "generate",
    input: b.input,
    max_output_tokens: b.max_output_tokens,
  });
  if (!reply.ok) throw new MarketError(denyStatus(reply.reason), "icp_" + reply.reason, "generation refused");
  return reply;
}
