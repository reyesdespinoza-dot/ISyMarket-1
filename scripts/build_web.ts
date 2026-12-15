// Builds the panel's static assets from pinned packages (no CDN):
//   src/web-src/showcase.ts -> src/web/showcase.js  (three.js, tree-shaken, minified)
//   @fontsource-variable/{fraunces,inter} latin woff2 -> src/web/font-*.woff2
// and writes vendor/web-assets/PROVENANCE.json (package, version, license, sha256) + license texts.
//   bun run scripts/build_web.ts          build
//   bun run scripts/build_web.ts --check  exit 1 if src/web differs from a fresh build
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const web = join(root, "src/web");
const prov = join(root, "vendor/web-assets");
const check = process.argv.includes("--check");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const pkg = (name: string) => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8"));

const res = await Bun.build({ entrypoints: [join(root, "src/web-src/showcase.ts")], target: "browser", format: "esm", minify: true, sourcemap: "none" });
if (!res.success) { console.error(res.logs); process.exit(1); }
const js = new Uint8Array(await res.outputs[0]!.arrayBuffer());

const gallery = await Bun.build({
  entrypoints: [join(root, "src/web-src/colecciones.jsx")],
  target: "browser", format: "esm", minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!gallery.success) throw new Error(gallery.logs.join("\n"));

const fonts = [
  // The home panel uses only variable weights. Keep optical sizes for storefronts and Studio.
  { pkg: "@fontsource-variable/fraunces", file: "files/fraunces-latin-wght-normal.woff2", out: "font-fraunces-text.woff2" },
  { pkg: "@fontsource-variable/fraunces", file: "files/fraunces-latin-opsz-normal.woff2", out: "font-fraunces.woff2" },
  { pkg: "@fontsource-variable/inter", file: "files/inter-latin-wght-normal.woff2", out: "font-inter.woff2" },
];
const outputs: Array<{ out: string; bytes: Uint8Array; from: string }> = [
  { out: "colecciones.js", bytes: new Uint8Array(await gallery.outputs[0]!.arrayBuffer()), from: "react-dom" },
  { out: "showcase.js", bytes: js, from: "three" },
  ...fonts.map((f) => ({ out: f.out, bytes: new Uint8Array(readFileSync(join(root, "node_modules", f.pkg, f.file))), from: f.pkg })),
];

if (check) {
  const stale = outputs.filter((o) => { try { return sha(readFileSync(join(web, o.out))) !== sha(o.bytes); } catch { return true; } });
  console.log(JSON.stringify({ stale: stale.map((s) => s.out) }));
  process.exit(stale.length ? 1 : 0);
}
mkdirSync(prov, { recursive: true });
const manifest = outputs.map((o) => {
  const path = join(web, o.out);
  if (!Bun.file(path).size || sha(readFileSync(path)) !== sha(o.bytes)) writeFileSync(path, o.bytes);
  const p = pkg(o.from);
  return { file: `src/web/${o.out}`, bytes: o.bytes.length, sha256: sha(o.bytes), package: p.name, version: p.version, license: p.license };
});
for (const name of ["react", "react-dom", "scheduler", "three", "@fontsource-variable/fraunces", "@fontsource-variable/inter"]) {
  const from = join(root, "node_modules", name, "LICENSE");
  const to = join(prov, `LICENSE.${name.replace(/[@/]/g, "_")}`);
  if (!Bun.file(to).size || sha(readFileSync(to)) !== sha(readFileSync(from))) copyFileSync(from, to);
}
writeFileSync(join(prov, "PROVENANCE.json"), JSON.stringify(manifest, null, 1) + "\n");
console.log(JSON.stringify(manifest.map((m) => ({ file: m.file, kb: +(m.bytes / 1024).toFixed(1), v: m.version }))));
