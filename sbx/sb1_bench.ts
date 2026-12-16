// SB1 bench: N sequential jobs through IcpProvider + QemuBackend. Prints JSON (raw per-VM metrics + p50/p95).
// Usage: bun run sbx/sb1_bench.ts [N]   (requires guest from sbx/build_guest.sh and /dev/kvm)
import { readFileSync } from "node:fs";
import { fixtureWorld, makeGrant, makeSubmit } from "../src/icp/fixture";
import { QemuBackend } from "../src/icp/qemu_backend";

const N = Number(process.argv[2] ?? 5);
const GUEST = process.env.ISYMARKET_SBX_DIR ?? `${process.env.HOME}/.local/share/isymarket-sbx/sb1`;
const manifest = readFileSync(`${GUEST}/MANIFEST.sha256`, "utf8");
const w = await fixtureWorld(
  (caps) =>
    new QemuBackend({
      guestDir: GUEST,
      runDir: `${process.env.XDG_RUNTIME_DIR}/isymarket-sbx`,
      caps: { ...caps, backend_id: "qemu-kvm.sb1", isolation: "vm", runtime_digest: "sha256:" + "0".repeat(64) },
    }),
);
const wall: number[] = [];
for (let i = 0; i < N; i++) {
  const g = await makeGrant(w, { grant_id: `grant-${i}` });
  const s = await w.gateway.submit(JSON.stringify(await makeSubmit(w, g, { idempotency_key: `idem-${i}`, request_id: `req-${i}` })));
  if (!s.ok) throw new Error(s.reason);
  const t0 = performance.now();
  await w.gateway.runNext();
  wall.push(Math.round(performance.now() - t0));
}
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const m = w.backend.metrics;
const col = (k: "boot_ms" | "run_ms" | "cleanup_ms" | "qemu_vmhwm_kb") => m.map((x) => x[k] ?? -1);
console.log(
  JSON.stringify(
    {
      n: N,
      loadavg: readFileSync("/proc/loadavg", "utf8").trim(),
      guest_manifest: manifest.trim().split("\n"),
      receipts: w.gateway.receiptLog.map((r) => r.body.state),
      leftovers: await w.backend.reconcile(),
      summary: Object.fromEntries(
        (["boot_ms", "run_ms", "cleanup_ms", "qemu_vmhwm_kb"] as const).map((k) => [k, { p50: pct(col(k), 50), p95: pct(col(k), 95) }]),
      ),
      job_wall_ms: { p50: pct(wall, 50), p95: pct(wall, 95), raw: wall },
      raw: m,
    },
    null,
    2,
  ),
);
