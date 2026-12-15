// An ephemeral, credential-free storefront. Never use a merchant database or public report storage.
import { join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { harness } from "../../tests/helpers";
import sharp from "sharp";

const runs = Number(process.env.PERF_RUNS ?? 3);
assert([1, 3, 5, 7, 9].includes(runs), "PERF_RUNS debe ser 1, 3, 5, 7 o 9");
const parent = resolve(process.env.PERF_DIR || tmpdir());
mkdirSync(parent, { recursive: true });
const out = mkdtempSync(join(parent, "isymarket-lhci-"));
console.log("Informes locales en", out);
const h = harness(undefined, { webDir: join(import.meta.dir, "../../src/web") });
const merchant = await h.user("demo_rendimiento");
async function post(path: string, body: object) {
  const r = await merchant.call("POST", "/v1/" + path, body);
  assert(r.status < 300, `${path} HTTP ${r.status}`);
  return r.json;
}
const provider = await post("providers", { kind: "HUMAN", display_name: "Panadería de prueba" });
const site = await post("sites", { provider_id: provider.id, slug: "luna-demo", name: "Luna de Trigo", tagline: "Pan artesanal" });
const base = "sites/" + site.id;
const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#e7b777" } }).png().toBuffer();
const image = await post(base + "/media", { filename: "muestra.png", data_base64: png.toString("base64"), mime: "image/png" });
await post(base + "/products", { products: [
  { sku: "PAN", name: "Bolillo", price_cents: 250, image_url: image.url },
  { sku: "CONCHA", name: "Concha", price_cents: 1000 },
] });
await post(base + "/publish", {});
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => h.app(req) });
const paths = ["/", "/studio", "/facil", "/descubre", "/s/luna-demo/"];
const config = {
  ci: {
    collect: { url: paths.map(p => server.url.origin + p), numberOfRuns: runs,
      settings: { onlyCategories: ["performance", "accessibility"], locale: "es", formFactor: "mobile",
        chromeFlags: "--headless --disable-background-networking" } },
    assert: { assertions: {
      "categories:performance": ["warn", { minScore: 0.75 }],
      "categories:accessibility": ["warn", { minScore: 0.9 }],
      "largest-contentful-paint": ["warn", { maxNumericValue: 2500 }],
      "resource-summary:script:size": ["error", { maxNumericValue: 95000, aggregationMethod: "median" }],
    } },
  },
};
async function lhci(command: string) {
  const proc = Bun.spawn(["node", join(import.meta.dir, "node_modules/@lhci/cli/src/cli.js"), command], {
    cwd: out, stdout: "inherit", stderr: "inherit",
    env: { ...process.env, CHROME_PATH: process.env.CHROME || "/usr/bin/google-chrome" },
  });
  return proc.exited;
}
try {
  for (const url of config.ci.collect.url) {
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    if (url.endsWith("/s/luna-demo/")) assert((await res.text()).includes("Bolillo"));
  }
  await Bun.write(join(out, "lighthouserc.json"), JSON.stringify(config, null, 2));
  assert.equal(await lhci("collect"), 0, "Falló Lighthouse");
  const dir = join(out, ".lighthouseci");
  type Metric = "performance" | "accessibility" | "fcp_ms" | "lcp_ms" | "js_bytes";
  const results: Array<{ path: string } & Record<Metric, number>> = [];
  for (const file of readdirSync(dir).filter(n => /^lhr-.*\.json$/.test(n))) {
    const lhr = await Bun.file(join(dir, file)).json();
    assert(!lhr.runtimeError && lhr.audits["network-requests"].details.items[0]?.statusCode === 200, file);
    const metric = (id: string) => Math.round(lhr.audits[id].numericValue);
    results.push({ path: new URL(lhr.finalDisplayedUrl || lhr.finalUrl).pathname,
      performance: lhr.categories.performance.score * 100, accessibility: lhr.categories.accessibility.score * 100,
      fcp_ms: metric("first-contentful-paint"), lcp_ms: metric("largest-contentful-paint"),
      js_bytes: lhr.audits["resource-summary"].details.items.find((i: any) => i.resourceType === "script")?.transferSize ?? 0 });
  }
  const medians = paths.map(path => {
    const group = results.filter(row => row.path === path);
    assert.equal(group.length, runs, path);
    const median = (key: Metric) =>
      group.map(row => row[key]).sort((a,b) => a-b)[Math.floor(runs / 2)];
    return { path, performance: median("performance"), accessibility: median("accessibility"),
      fcp_ms: median("fcp_ms"), lcp_ms: median("lcp_ms"), js_bytes: median("js_bytes") };
  });
  console.table(medians);
  await Bun.write(join(out, "summary.json"), JSON.stringify({ runs, medians, results }, null, 2));
  process.exitCode = await lhci("assert");
} finally {
  server.stop(true);
  h.db.close();
}
