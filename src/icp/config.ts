// SB6 (ADR 0006): opt-in configuration for the inference broker journal. EXPERIMENTAL.
// ISYMARKET_ICP_JOURNAL unset => no journal (memory-only broker, exactly as before).
// Set => the broker MUST persist to that file; if it cannot open it, construction throws. No silent fallback to
// memory: a broker that promised durability and lost it would replay or re-run in ways nobody asked for.
import { InferenceBroker, type InferenceRuntime } from "./broker";

export function brokerFromEnv(
  env: Record<string, string | undefined>,
  runtime: InferenceRuntime,
): InferenceBroker {
  const journal = env.ISYMARKET_ICP_JOURNAL;
  const cap = env.ISYMARKET_ICP_TENANT_CAP === undefined ? undefined : Number(env.ISYMARKET_ICP_TENANT_CAP);
  if (cap !== undefined && (!Number.isSafeInteger(cap) || cap < 1)) throw new Error("ISYMARKET_ICP_TENANT_CAP must be an integer >= 1");
  if (journal !== undefined && journal.trim() === "") throw new Error("ISYMARKET_ICP_JOURNAL is set but empty");
  return new InferenceBroker({
    runtime,
    ...(journal ? { journal } : {}),
    ...(cap !== undefined ? { maxTenantConcurrency: cap } : {}),
  });
}
