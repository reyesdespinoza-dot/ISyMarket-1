// ICP provider gateway (fixture, in-memory). Deny-by-default: every check runs BEFORE any reservation.
// Not wired into src/api: nothing here is reachable from the network in G1.
import { jsonDigest, sha256Hex, textDigest, type SigningKey } from "./crypto";
import { IcpVerifyError, KeyRegistry, openEnvelope, signEnvelope, verifyEnvelopeSignature } from "./envelope";
import type { Json } from "./json";
import type { Envelope, JobState } from "./schema";
import type { RunOutcome, SandboxBackend, SandboxSpec } from "./sandbox";

export interface ProviderConfig {
  providerId: string;
  providerKey: SigningKey;
  registry: KeyRegistry; // issuer keys (grant/revoke) + buyer keys (submit/cancel)
  backend: SandboxBackend;
  policyDigest: string; // digest of the provider's local policy; grants must pin it
  clock: () => number; // ms since epoch
  skewMs?: number; // accepted clock skew for issued_at
  maxGrantLifetimeMs?: number;
  maxRequestLifetimeMs?: number;
  sandbox?: { vcpu: number; memory_bytes: number; output_bytes: number };
}

export type Deny = { ok: false; reason: string };
export type SubmitOk = { ok: true; job_id: string; state: JobState; replayed: boolean };

interface Job {
  job_id: string;
  request_id: string;
  buyer_id: string;
  grant: Record<string, Json>;
  request_digest: string;
  input: string;
  max_output_tokens: number;
  state: JobState;
  seq: number;
  fence: number; // bumped on every transition; a stale runner cannot commit
  queued_at: number;
  updated_at: number;
  deadline: number;
  handle?: string;
  outcome?: RunOutcome;
  receipt?: Envelope;
}

const TRANSITIONS: Record<JobState, readonly JobState[]> = {
  QUEUED: ["RUNNING", "CANCELLED", "EXPIRED"],
  RUNNING: ["SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"],
  SUCCEEDED: [],
  FAILED: [],
  CANCELLED: [],
  EXPIRED: [],
};
export const TERMINAL: readonly JobState[] = ["SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED"];

export class IllegalTransition extends Error {}

const deny = (reason: string): Deny => ({ ok: false, reason });

export class IcpProvider {
  private readonly skew: number;
  private readonly maxGrantLife: number;
  private readonly maxReqLife: number;
  private nonces = new Map<string, { digest: string; expires_at: number }>();
  private idem = new Map<string, { digest: string; job_id: string }>();
  private consumedGrants = new Map<string, string>(); // grant_id -> job_id
  private revokedGrants = new Set<string>();
  private jobs = new Map<string, Job>();
  /** Every terminal receipt ever issued, in order. Used by tests to prove "one receipt per job". */
  public readonly receiptLog: Envelope[] = [];

  constructor(private readonly cfg: ProviderConfig) {
    this.skew = cfg.skewMs ?? 30_000;
    this.maxGrantLife = cfg.maxGrantLifetimeMs ?? 15 * 60_000;
    this.maxReqLife = cfg.maxRequestLifetimeMs ?? 5 * 60_000;
  }

  // ---------- provider-signed offers ----------

  async capabilities(): Promise<Envelope> {
    const now = this.cfg.clock();
    const caps = this.cfg.backend.capabilities();
    return signEnvelope(
      "capabilities",
      {
        provider_id: this.cfg.providerId,
        operations: [...caps.operations],
        models: caps.models.map((m) => ({ model_id: m.model_id, model_digest: m.model_digest })),
        limits: { max_input_tokens: 4096, max_output_tokens: 1024, max_total_bytes: 65536, timeout_ms: 60_000, max_concurrency: 1 },
        issued_at: now,
        expires_at: now + 10 * 60_000,
      },
      this.cfg.providerKey,
    );
  }

  // ---------- grant verification ----------

  private timeWindow(b: Record<string, Json>, maxLife: number, now: number): string | null {
    const issued = b.issued_at as number;
    const expires = b.expires_at as number;
    if (issued > now + this.skew) return "not_yet_valid";
    if (now >= expires) return "expired";
    if (expires - issued > maxLife) return "lifetime_too_long";
    return null;
  }

  /** Full grant check. Does NOT consume it. */
  async verifyGrant(grant: Envelope): Promise<Deny | { ok: true }> {
    let signer;
    try {
      signer = await verifyEnvelopeSignature(grant, this.cfg.registry);
    } catch (e) {
      return deny(`grant_${(e as IcpVerifyError).reason ?? "invalid"}`);
    }
    const g = grant.body;
    if (signer.ownerId !== g.issuer_id) return deny("grant_issuer_key_mismatch");
    if (g.audience !== this.cfg.providerId || g.provider_id !== this.cfg.providerId) return deny("grant_wrong_audience");
    const tw = this.timeWindow(g, this.maxGrantLife, this.cfg.clock());
    if (tw) return deny(`grant_${tw}`);
    if (this.revokedGrants.has(g.grant_id as string)) return deny("grant_revoked");
    if (g.policy_digest !== this.cfg.policyDigest) return deny("grant_wrong_policy");
    if ((g.price_minor as number) > (g.max_cost_minor as number)) return deny("grant_price_exceeds_max_cost");
    const caps = this.cfg.backend.capabilities();
    if (!caps.operations.includes(g.operation as "inference.generate")) return deny("grant_operation_not_offered");
    if (!caps.models.some((m) => m.model_id === g.model_id && m.model_digest === g.model_digest))
      return deny("grant_model_not_offered");
    return { ok: true };
  }

  // ---------- submit ----------

  private pruneNonces(now: number) {
    for (const [k, v] of this.nonces) if (v.expires_at + this.skew < now) this.nonces.delete(k);
  }

  async submit(raw: Uint8Array | string | unknown): Promise<SubmitOk | Deny> {
    const now = this.cfg.clock();
    this.pruneNonces(now);
    let env: Envelope, signer;
    try {
      ({ env, signer } = await openEnvelope(raw, "submit", this.cfg.registry));
    } catch (e) {
      return deny((e as IcpVerifyError).reason ?? "invalid");
    }
    const b = env.body;
    const buyer = b.buyer_id as string;
    if (signer.ownerId !== buyer) return deny("buyer_key_mismatch");
    if (b.provider_id !== this.cfg.providerId) return deny("wrong_audience");
    const tw = this.timeWindow(b, this.maxReqLife, now);
    if (tw) return deny(`request_${tw}`);

    const requestDigest = await jsonDigest(b);
    const idemKey = `${buyer}\u0000${b.idempotency_key as string}`;
    const prior = this.idem.get(idemKey);
    if (prior) {
      if (prior.digest !== requestDigest) return deny("idempotency_conflict");
      const j = this.jobs.get(prior.job_id)!;
      return { ok: true, job_id: j.job_id, state: j.state, replayed: true };
    }
    const nonceKey = `${buyer}\u0000${b.nonce as string}`;
    if (this.nonces.has(nonceKey)) return deny("replay");

    const input = b.input as string;
    if ((await textDigest(input)) !== b.input_digest) return deny("input_digest_mismatch");

    const grantEnv = b.grant as unknown as Envelope;
    const gv = await this.verifyGrant(grantEnv);
    if (!gv.ok) return gv;
    const g = grantEnv.body;
    if (g.buyer_id !== buyer) return deny("grant_not_for_buyer");
    if (g.operation !== b.operation || g.model_id !== b.model_id || g.model_digest !== b.model_digest)
      return deny("grant_scope_mismatch");
    if (new TextEncoder().encode(input).byteLength > (g.max_total_bytes as number)) return deny("input_too_large");
    if (input.split(/\s+/).filter(Boolean).length > (g.max_input_tokens as number)) return deny("input_too_many_tokens");
    if ((b.max_output_tokens as number) > (g.max_output_tokens as number)) return deny("output_tokens_exceed_grant");
    if (this.consumedGrants.has(g.grant_id as string)) return deny("grant_already_used");

    // --- all checks passed: reserve ---
    const job_id = "job-" + (await sha256Hex(`${this.cfg.providerId}\u0000${idemKey}`)).slice(0, 24);
    this.nonces.set(nonceKey, { digest: requestDigest, expires_at: b.expires_at as number });
    this.idem.set(idemKey, { digest: requestDigest, job_id });
    this.consumedGrants.set(g.grant_id as string, job_id);
    this.jobs.set(job_id, {
      job_id,
      request_id: b.request_id as string,
      buyer_id: buyer,
      grant: g,
      request_digest: requestDigest,
      input,
      max_output_tokens: b.max_output_tokens as number,
      state: "QUEUED",
      seq: 0,
      fence: 0,
      queued_at: now,
      updated_at: now,
      deadline: now + (g.timeout_ms as number),
    });
    return { ok: true, job_id, state: "QUEUED", replayed: false };
  }

  // ---------- state machine ----------

  private async transition(j: Job, to: JobState): Promise<void> {
    if (!TRANSITIONS[j.state].includes(to)) throw new IllegalTransition(`${j.state} -> ${to}`);
    j.state = to;
    j.seq++;
    j.fence++;
    j.updated_at = this.cfg.clock();
    if (TERMINAL.includes(to)) {
      if (j.handle) {
        await this.cfg.backend.destroy(j.handle);
        j.handle = undefined;
      }
      j.receipt = await this.issueReceipt(j);
      this.receiptLog.push(j.receipt);
    }
  }

  private spec(j: Job): SandboxSpec {
    const caps = this.cfg.backend.capabilities();
    const s = this.cfg.sandbox ?? { vcpu: 1, memory_bytes: 256 * 1024 * 1024, output_bytes: 32 * 1024 };
    return {
      backend_id: caps.backend_id,
      job_id: j.job_id,
      tenant_id: j.buyer_id,
      allowed_operation: "inference.generate",
      model_id: j.grant.model_id as string,
      model_digest: j.grant.model_digest as string,
      runtime_digest: caps.runtime_digest,
      vcpu: s.vcpu,
      memory_bytes: s.memory_bytes,
      output_bytes: s.output_bytes,
      walltime_ms: j.grant.timeout_ms as number,
      network_policy: "deny",
      channel_policy: "broker-only",
    };
  }

  /** Expire jobs past their deadline. Kills the sandbox even if the guest never cooperates. */
  async tick(): Promise<void> {
    const now = this.cfg.clock();
    for (const j of this.jobs.values()) {
      if ((j.state === "QUEUED" || j.state === "RUNNING") && now >= j.deadline) {
        if (j.handle) await this.cfg.backend.cancel(j.handle);
        // The backend call yields: runNext() may have closed the job meanwhile. Never transition twice.
        if (!TERMINAL.includes(j.state)) await this.transition(j, "EXPIRED");
      }
    }
  }

  /** Run the oldest QUEUED job to completion (or leave it RUNNING if the backend hangs). */
  async runNext(): Promise<string | null> {
    await this.tick();
    const j = [...this.jobs.values()].find((x) => x.state === "QUEUED");
    if (!j) return null;
    await this.transition(j, "RUNNING");
    const fence = j.fence;
    try {
      j.handle = await this.cfg.backend.prepare(this.spec(j));
      await this.cfg.backend.run(j.handle, {
        operation: "inference.generate",
        input: j.input,
        max_output_tokens: j.max_output_tokens,
      });
      const out = await this.cfg.backend.collect(j.handle);
      if (j.fence !== fence) return j.job_id; // cancelled/expired meanwhile: stale result is dropped
      if (out.error === "timeout") return j.job_id; // still running; tick() will expire it
      j.outcome = out;
      if (out.ok && new TextEncoder().encode(out.output).byteLength <= this.spec(j).output_bytes)
        await this.transition(j, "SUCCEEDED");
      else await this.transition(j, out.error === "cancelled" ? "CANCELLED" : "FAILED");
    } catch {
      if (j.fence === fence) await this.transition(j, "FAILED");
    }
    return j.job_id;
  }

  // ---------- cancel / revoke ----------

  async cancel(raw: Uint8Array | string | unknown): Promise<{ ok: true; state: JobState; receipt?: Envelope } | Deny> {
    const now = this.cfg.clock();
    this.pruneNonces(now);
    let env: Envelope, signer;
    try {
      ({ env, signer } = await openEnvelope(raw, "cancel", this.cfg.registry));
    } catch (e) {
      return deny((e as IcpVerifyError).reason ?? "invalid");
    }
    const b = env.body;
    if (signer.ownerId !== b.buyer_id) return deny("buyer_key_mismatch");
    const tw = this.timeWindow(b, this.maxReqLife, now);
    if (tw) return deny(`request_${tw}`);
    const j = this.jobs.get(b.job_id as string);
    // Same answer for "missing" and "someone else's": never leak other tenants' job ids.
    if (!j || j.buyer_id !== b.buyer_id || j.request_id !== b.request_id) return deny("job_not_found");
    const digest = await jsonDigest(b);
    const nonceKey = `${b.buyer_id as string}\u0000${b.nonce as string}`;
    const seen = this.nonces.get(nonceKey);
    if (seen && seen.digest !== digest) return deny("replay");
    if (!seen) this.nonces.set(nonceKey, { digest, expires_at: b.expires_at as number });
    if (!TERMINAL.includes(j.state)) {
      if (j.handle) await this.cfg.backend.cancel(j.handle);
      if (!TERMINAL.includes(j.state)) await this.transition(j, "CANCELLED"); // runNext may have won the race

    }
    return { ok: true, state: j.state, receipt: j.receipt };
  }

  async revoke(raw: Uint8Array | string | unknown): Promise<{ ok: true } | Deny> {
    let env: Envelope, signer;
    try {
      ({ env, signer } = await openEnvelope(raw, "revoke", this.cfg.registry));
    } catch (e) {
      return deny((e as IcpVerifyError).reason ?? "invalid");
    }
    if (signer.ownerId !== env.body.issuer_id) return deny("issuer_key_mismatch");
    const gid = env.body.grant_id as string;
    this.revokedGrants.add(gid);
    const jid = this.consumedGrants.get(gid);
    const j = jid ? this.jobs.get(jid) : undefined;
    if (j && j.state === "QUEUED") await this.transition(j, "CANCELLED"); // not started yet: never runs
    return { ok: true };
  }

  // ---------- reads (caller identity comes from the authenticated transport, G2) ----------

  async status(jobId: string, requesterId: string): Promise<Envelope | Deny> {
    const j = this.jobs.get(jobId);
    if (!j || j.buyer_id !== requesterId) return deny("job_not_found");
    return signEnvelope(
      "status",
      { job_id: j.job_id, request_id: j.request_id, state: j.state, seq: j.seq, updated_at: j.updated_at },
      this.cfg.providerKey,
    );
  }

  async result(jobId: string, requesterId: string): Promise<Envelope | Deny> {
    const j = this.jobs.get(jobId);
    if (!j || j.buyer_id !== requesterId) return deny("job_not_found");
    if (j.state !== "SUCCEEDED" || !j.outcome) return deny("no_result");
    return signEnvelope(
      "result",
      {
        job_id: j.job_id,
        request_id: j.request_id,
        output: j.outcome.output,
        output_digest: await textDigest(j.outcome.output),
        seq: j.seq,
      },
      this.cfg.providerKey,
    );
  }

  receipt(jobId: string, requesterId: string): Envelope | Deny {
    const j = this.jobs.get(jobId);
    if (!j || j.buyer_id !== requesterId) return deny("job_not_found");
    return j.receipt ?? deny("not_terminal");
  }

  /** Handles the backend still holds that no live job owns (should always be empty). */
  async orphans(): Promise<string[]> {
    const live = new Set([...this.jobs.values()].map((j) => j.handle).filter(Boolean));
    return (await this.cfg.backend.reconcile()).filter((h) => !live.has(h));
  }

  private async issueReceipt(j: Job): Promise<Envelope> {
    const g = j.grant;
    const out = j.outcome;
    const succeeded = j.state === "SUCCEEDED";
    return signEnvelope(
      "receipt",
      {
        receipt_id: "rcpt-" + j.job_id.slice(4),
        job_id: j.job_id,
        request_id: j.request_id,
        grant_id: g.grant_id as string,
        contract_id: g.contract_id as string,
        buyer_id: j.buyer_id,
        provider_id: this.cfg.providerId,
        state: j.state,
        request_digest: j.request_digest,
        result_digest: succeeded && out ? await textDigest(out.output) : null,
        model_digest: g.model_digest as string,
        runtime_digest: this.cfg.backend.capabilities().runtime_digest,
        policy_digest: g.policy_digest as string,
        queued_at: j.queued_at,
        finished_at: j.updated_at,
        input_tokens: out?.input_tokens ?? 0,
        output_tokens: succeeded ? (out?.output_tokens ?? 0) : 0,
        price_minor: g.price_minor as number,
        // Fixture accounting only: no money moves. Only SUCCEEDED carries the agreed price, capped by the grant.
        cost_minor: succeeded ? Math.min(g.price_minor as number, g.max_cost_minor as number) : 0,
        currency: g.currency as string,
      },
      this.cfg.providerKey,
    );
  }
}
