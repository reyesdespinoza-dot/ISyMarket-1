// isymarket.icp/v0 message schema. Every field is required; unknown fields are rejected.
// See docs/icp/SCHEMA.md (kept in sync with this file by tests/icp_schema.test.ts).
import { PROTOCOL } from "./crypto";
import type { Json } from "./json";

export const MESSAGE_TYPES = [
  "capabilities",
  "quote",
  "grant",
  "submit",
  "status",
  "result",
  "cancel",
  "receipt",
  "revoke",
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const JOB_STATES = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const OPERATIONS = ["inference.generate"] as const;
export const CURRENCIES = ["MXN"] as const;
export const REVOKE_REASONS = ["buyer_request", "provider_request", "key_compromise", "policy_change", "superseded"] as const;

export const MAX_INT = Number.MAX_SAFE_INTEGER;
export const MAX_INPUT_CHARS = 16_384;
export const MAX_OUTPUT_CHARS = 32_768;

type FieldSpec =
  | { k: "id" }
  | { k: "digest" }
  | { k: "nonce" }
  | { k: "int"; min: number; max: number }
  | { k: "enum"; values: readonly string[] }
  | { k: "text"; max: number }
  | { k: "digest_or_null" }
  | { k: "list"; of: FieldSpec; max: number }
  | { k: "obj"; fields: Record<string, FieldSpec> }
  | { k: "envelope"; type: MessageType };

const id: FieldSpec = { k: "id" };
const digest: FieldSpec = { k: "digest" };
const nonce: FieldSpec = { k: "nonce" };
const ts: FieldSpec = { k: "int", min: 0, max: MAX_INT }; // ms since Unix epoch
const int = (min: number, max: number): FieldSpec => ({ k: "int", min, max });
const en = (values: readonly string[]): FieldSpec => ({ k: "enum", values });

const LIMITS_FIELDS: Record<string, FieldSpec> = {
  max_input_tokens: int(1, 32_768),
  max_output_tokens: int(1, 8_192),
  max_total_bytes: int(1, 64 * 1024),
  timeout_ms: int(100, 600_000),
  max_concurrency: int(1, 64),
};

export const BODY_SPECS: Record<MessageType, Record<string, FieldSpec>> = {
  capabilities: {
    provider_id: id,
    operations: { k: "list", of: en(OPERATIONS), max: 8 },
    models: { k: "list", of: { k: "obj", fields: { model_id: id, model_digest: digest } }, max: 16 },
    limits: { k: "obj", fields: LIMITS_FIELDS },
    issued_at: ts,
    expires_at: ts,
  },
  quote: {
    quote_id: id,
    provider_id: id,
    buyer_id: id,
    operation: en(OPERATIONS),
    model_id: id,
    model_digest: digest,
    max_input_tokens: LIMITS_FIELDS.max_input_tokens!,
    max_output_tokens: LIMITS_FIELDS.max_output_tokens!,
    price_minor: int(0, 100_000_000),
    currency: en(CURRENCIES),
    issued_at: ts,
    expires_at: ts,
  },
  grant: {
    grant_id: id,
    contract_id: id,
    quote_id: id,
    issuer_id: id,
    buyer_id: id,
    provider_id: id,
    audience: id,
    operation: en(OPERATIONS),
    model_id: id,
    model_digest: digest,
    policy_digest: digest,
    max_input_tokens: LIMITS_FIELDS.max_input_tokens!,
    max_output_tokens: LIMITS_FIELDS.max_output_tokens!,
    max_total_bytes: LIMITS_FIELDS.max_total_bytes!,
    timeout_ms: LIMITS_FIELDS.timeout_ms!,
    price_minor: int(0, 100_000_000),
    max_cost_minor: int(0, 100_000_000),
    currency: en(CURRENCIES),
    issued_at: ts,
    expires_at: ts,
    nonce,
  },
  submit: {
    request_id: id,
    idempotency_key: id,
    buyer_id: id,
    provider_id: id,
    operation: en(OPERATIONS),
    model_id: id,
    model_digest: digest,
    input: { k: "text", max: MAX_INPUT_CHARS },
    input_digest: digest,
    max_output_tokens: LIMITS_FIELDS.max_output_tokens!,
    grant: { k: "envelope", type: "grant" },
    issued_at: ts,
    expires_at: ts,
    nonce,
  },
  status: {
    job_id: id,
    request_id: id,
    state: en(JOB_STATES),
    seq: int(0, MAX_INT),
    updated_at: ts,
  },
  result: {
    job_id: id,
    request_id: id,
    output: { k: "text", max: MAX_OUTPUT_CHARS },
    output_digest: digest,
    seq: int(0, MAX_INT),
  },
  cancel: {
    job_id: id,
    request_id: id,
    buyer_id: id,
    issued_at: ts,
    expires_at: ts,
    nonce,
  },
  receipt: {
    receipt_id: id,
    job_id: id,
    request_id: id,
    grant_id: id,
    contract_id: id,
    buyer_id: id,
    provider_id: id,
    state: en(["SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"]),
    request_digest: digest,
    result_digest: { k: "digest_or_null" },
    model_digest: digest,
    runtime_digest: digest,
    policy_digest: digest,
    queued_at: ts,
    finished_at: ts,
    input_tokens: int(0, MAX_INT),
    output_tokens: int(0, MAX_INT),
    price_minor: int(0, 100_000_000),
    cost_minor: int(0, 100_000_000),
    currency: en(CURRENCIES),
  },
  revoke: {
    grant_id: id,
    issuer_id: id,
    reason: en(REVOKE_REASONS),
    issued_at: ts,
  },
};

export const ID_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
export const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const NONCE_RE = /^[A-Za-z0-9_-]{22,64}$/; // >= 128 bits base64url
export const SIG_RE = /^[A-Za-z0-9_-]{86}$/; // 64 bytes base64url, no padding

export const ENVELOPE_FIELDS = ["v", "type", "key_id", "body", "sig"] as const;

export interface Envelope<B = Record<string, Json>> {
  v: typeof PROTOCOL;
  type: MessageType;
  key_id: string;
  body: B;
  sig: string;
}

export class IcpSchemaError extends Error {
  constructor(public readonly path: string, message: string) {
    super(`schema: ${path}: ${message}`);
  }
}

function isObj(v: unknown): v is Record<string, Json> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkField(path: string, spec: FieldSpec, v: Json | undefined): void {
  const bad = (m: string): never => {
    throw new IcpSchemaError(path, m);
  };
  if (v === undefined) bad("missing");
  switch (spec.k) {
    case "id":
      if (typeof v !== "string" || !ID_RE.test(v)) bad("expected id");
      return;
    case "digest":
      if (typeof v !== "string" || !DIGEST_RE.test(v)) bad("expected sha256 digest");
      return;
    case "digest_or_null":
      if (v !== null && (typeof v !== "string" || !DIGEST_RE.test(v))) bad("expected sha256 digest or null");
      return;
    case "nonce":
      if (typeof v !== "string" || !NONCE_RE.test(v)) bad("expected nonce");
      return;
    case "int":
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < spec.min || v > spec.max)
        bad(`expected integer in [${spec.min}, ${spec.max}]`);
      return;
    case "enum":
      if (typeof v !== "string" || !spec.values.includes(v)) bad(`expected one of ${spec.values.join("|")}`);
      return;
    case "text":
      if (typeof v !== "string" || v.length > spec.max) bad(`expected string <= ${spec.max} chars`);
      return;
    case "list":
      if (!Array.isArray(v) || v.length > spec.max) bad(`expected list <= ${spec.max}`);
      (v as Json[]).forEach((x, i) => checkField(`${path}[${i}]`, spec.of, x));
      return;
    case "obj":
      if (!isObj(v)) bad("expected object");
      checkExact(path, spec.fields, v as Record<string, Json>);
      return;
    case "envelope":
      validateEnvelope(v, spec.type, path);
      return;
  }
}

function checkExact(path: string, fields: Record<string, FieldSpec>, o: Record<string, Json>): void {
  for (const k of Object.keys(o)) if (!(k in fields)) throw new IcpSchemaError(`${path}.${k}`, "unknown field");
  for (const [k, s] of Object.entries(fields)) checkField(`${path}.${k}`, s, o[k]);
}

/** Validate shape only (no signature check). Returns the typed envelope. */
export function validateEnvelope(v: unknown, expectType?: MessageType, path = "$"): Envelope {
  if (!isObj(v)) throw new IcpSchemaError(path, "expected envelope object");
  for (const k of Object.keys(v))
    if (!(ENVELOPE_FIELDS as readonly string[]).includes(k)) throw new IcpSchemaError(`${path}.${k}`, "unknown field");
  if (v.v !== PROTOCOL) throw new IcpSchemaError(`${path}.v`, `expected ${PROTOCOL}`);
  if (typeof v.type !== "string" || !(MESSAGE_TYPES as readonly string[]).includes(v.type))
    throw new IcpSchemaError(`${path}.type`, "unknown message type");
  if (expectType && v.type !== expectType) throw new IcpSchemaError(`${path}.type`, `expected ${expectType}`);
  if (typeof v.key_id !== "string" || !ID_RE.test(v.key_id)) throw new IcpSchemaError(`${path}.key_id`, "expected id");
  if (typeof v.sig !== "string" || !SIG_RE.test(v.sig)) throw new IcpSchemaError(`${path}.sig`, "expected signature");
  if (!isObj(v.body)) throw new IcpSchemaError(`${path}.body`, "expected object");
  const type = v.type as MessageType;
  checkExact(`${path}.body`, BODY_SPECS[type], v.body);
  const b = v.body as Record<string, Json>;
  if ("issued_at" in b && "expires_at" in b && (b.expires_at as number) <= (b.issued_at as number))
    throw new IcpSchemaError(`${path}.body.expires_at`, "must be after issued_at");
  return v as unknown as Envelope;
}
