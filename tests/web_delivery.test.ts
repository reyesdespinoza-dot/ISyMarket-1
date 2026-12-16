import { expect, test } from "bun:test";
import { join } from "node:path";
import sharp from "sharp";
import { harness } from "./helpers";

async function verifyCache(h: ReturnType<typeof harness>, path: string) {
  const fetchFile = (method: string, headers: Record<string,string>) =>
    h.app(new Request("http://local" + path, { method, headers }));
  const gzip = { "accept-encoding": "gzip" };
  const response = await fetchFile("GET", gzip);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-cache");
  expect(response.headers.get("vary")).toBe("Accept-Encoding");
  expect(response.headers.get("content-encoding")).toBe("gzip");
  expect(response.headers.has("content-security-policy")).toBe(true);
  const tag = response.headers.get("etag")!;
  expect(tag).toBeTruthy();
  const head = await fetchFile("HEAD", gzip);
  expect(head.headers.get("etag")).toBe(tag);
  expect(await head.text()).toBe("");
  const hit = await fetchFile("GET", { ...gzip, "if-none-match": "W/" + tag });
  expect(hit.status).toBe(304);
  expect(await hit.text()).toBe("");
  const identity = await fetchFile("GET", { "accept-encoding": "gzip;q=0", "if-none-match": tag });
  expect(identity.status).toBe(200);
  expect(identity.headers.has("content-encoding")).toBe(false);
  const text = await identity.text();
  expect(new TextDecoder().decode(Bun.gunzipSync(await response.arrayBuffer())) === text).toBe(true);
  return text;
}

test("HTML and scripts revalidate the same representation on GET and HEAD", async () => {
  const h = harness(undefined, { webDir: join(import.meta.dir, "../src/web") });
  try {
    for (const path of ["/studio", "/app.js", "/facil", "/descubre"]) await verifyCache(h, path);
  } finally { h.db.close(); }
});

test("published shops serve responsive AVIF and WebP without modifying original uploads", async () => {
  const h = harness();
  try {
    const u = await h.user("perf_demo");
    const provider = (await u.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Luna" })).json;
    const site = (await u.call("POST", "/v1/sites", { provider_id: provider.id, name: "Luna", slug: "luna-demo" })).json;
    const base = "/v1/sites/" + site.id;
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#e7b777" } }).png().toBuffer();
    const media = await u.call("POST", base + "/media", { mime: "image/png", filename: "pan.png", data_base64: png.toString("base64") });
    const url = "http://local" + media.json.url;
    const photo = (suffix: string, accept: string, tag = "") =>
      h.app(new Request(url + suffix, { headers: { accept, "if-none-match": tag } }));
    for (const format of ["avif", "webp"]) {
      const mime = "image/" + format;
      const res = await photo("?w=480", mime);
      expect(res.headers.get("content-type")).toBe(mime);
      expect(res.headers.get("vary")).toBe("Accept");
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(bytes.length).toBeLessThan(png.length);
      expect((await sharp(bytes).metadata()).width).toBe(480);
      expect((await photo("?w=480", mime, res.headers.get("etag")!)).status).toBe(304);
    }
    for (const suffix of ["", "?w=99999", "?w=480"]) {
      const raw = await photo(suffix, suffix === "?w=480" ? "image/webp;q=0" : "image/avif");
      expect(Buffer.from(await raw.arrayBuffer()).equals(png)).toBe(true);
    }
    await u.call("POST", base + "/products", { products: [
      { name: "Bolillo", sku: "PAN", price_cents: 250, image_url: media.json.url },
    ] });
    await u.call("POST", base + "/publish", {});
    const html = await verifyCache(h, "/s/luna-demo/");
    expect(html.includes(media.json.url + "?w=480 480w")).toBe(true);
  } finally { h.db.close(); }
});

test("the home module shrinks while its static and deferred imports stay external", async () => {
  const webDir = join(import.meta.dir, "../src/web");
  const h = harness(undefined, { webDir });
  try {
    const source = await Bun.file(join(webDir, "app.js")).text();
    const served = await verifyCache(h, "/app.js");
    expect(Bun.gzipSync(Buffer.from(served)).length).toBeLessThan(Bun.gzipSync(Buffer.from(source)).length);
    const parser = new Bun.Transpiler({ loader: "js" });
    const imports = (code: string) => parser.scanImports(code).map(i => [i.kind, i.path]).sort();
    expect(imports(served)).toEqual(imports(source));
  } finally { h.db.close(); }
});
