import { sha256Hex } from "../core/util";

function accepts(req: Request, header: string, type: string) {
  return req.headers.get(header)?.toLowerCase().split(",").some(item => {
    const [name, ...params] = item.trim().split(";");
    const q = params.find(value => value.trim().startsWith("q="));
    return name?.trim() === type && (!q || Number(q.split("=")[1]) > 0);
  });
}

function unchanged(req: Request, tag: string) {
  return req.headers.get("if-none-match")?.split(",").some(item => {
    const key = item.trim().replace(/^W\//, "");
    return key === "*" || key === tag.replace(/^W\//, "");
  });
}

// Stable file names must revalidate on deploy. Hash the representation including
// its encoding so an old identity response cannot validate a new gzip response.
export function webResponse(req: Request, bytes: Uint8Array, headers: Headers) {
  headers.set("cache-control", "no-cache");
  headers.set("vary", "Accept-Encoding");
  if (bytes.length > 1024 && accepts(req, "accept-encoding", "gzip")) {
    bytes = Bun.gzipSync(Buffer.from(bytes));
    headers.set("content-encoding", "gzip");
  }
  const tag = `"${sha256Hex(bytes)}"`;
  headers.set("etag", tag);
  if (unchanged(req, tag)) return new Response(null, { status: 304, headers });
  headers.set("content-length", String(bytes.length));
  return new Response(req.method === "HEAD" ? null : Buffer.from(bytes), { headers });
}

// Compile only static UI modules. Keep imports external so every module has
// one browser instance and deferred features still load only when requested.
// Key by content to revalidate edits without restarting the server.
const modules = new Map<string, Promise<Uint8Array>>();
export function compactModule(source: Uint8Array) {
  const hash = sha256Hex(source);
  const hit = modules.get(hash);
  if (hit) return hit;
  const entry = "./module.js";
  const job = Bun.build({
    entrypoints: [entry], files: { [entry]: source }, external: ["*"],
    target: "browser", format: "esm", minify: true, env: "disable",
  }).then(async build => {
    const output = build.outputs[0];
    return output && output.size < source.length ? new Uint8Array(await output.arrayBuffer()) : source;
  }).catch(() => source);
  if (modules.size >= 48) modules.delete(modules.keys().next().value!);
  modules.set(hash, job);
  return job;
}

export async function staticFile(req: Request, file: Bun.BunFile, csp: string) {
  const headers = new Headers({
    "content-type": file.type || "application/octet-stream",
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  if (/\.(html|css|js|mjs|json|svg)$/i.test(file.name ?? "")) {
    const source = new Uint8Array(await file.arrayBuffer());
    const compact = file.name?.endsWith(".js") && source.length > 1024 && source.length < 512 * 1024;
    return webResponse(req, compact ? await compactModule(source) : source, headers);
  }
  return new Response(req.method === "HEAD" ? null : file, { headers });
}

// Variants are disposable. Original uploads, hashes, storage quotas and export
// URLs remain unchanged. Bound both CPU work and the process-local cache.
const variants = new Map<string, Buffer>();
const pending = new Map<string, Promise<Buffer | null>>();
let cachedBytes = 0;
const MAX_CACHE = 24 * 1024 * 1024;

async function convert(bytes: Buffer, width: number, format: "avif" | "webp") {
  const { default: sharp } = await import("sharp");
  const image = sharp(bytes, { limitInputPixels: 24_000_000 });
  const info = await image.metadata();
  if (info.pages && info.pages > 1) return null;
  const resized = image.rotate().resize({ width, withoutEnlargement: true });
  const result = await (format === "avif"
    ? resized.avif({ quality: 54, effort: 2 })
    : resized.webp({ quality: 81, effort: 3 })).toBuffer();
  return result.length < bytes.length ? result : null;
}

export async function photoResponse(req: Request, original: Response, width: string | null) {
  const format = accepts(req, "accept", "image/avif") ? "avif"
    : accepts(req, "accept", "image/webp") ? "webp" : null;
  if (!width || !["480", "960", "1600"].includes(width)) return original;
  original.headers.set("vary", "Accept");
  if (!format) return original;
  const key = `${original.headers.get("etag")}:${width}:${format}`;
  let variant = variants.get(key);
  if (!variant) {
    let job = pending.get(key);
    if (!job) {
      if (pending.size >= 2) {
        original.headers.set("cache-control", "no-store");
        return original;
      }
      job = original.clone().arrayBuffer().then(async data => {
        if (data.byteLength < 4096) return null;
        const result = await convert(Buffer.from(data), Number(width), format);
        if (result) {
          while (cachedBytes + result.length > MAX_CACHE && variants.size) {
            const oldest = variants.keys().next().value!;
            cachedBytes -= variants.get(oldest)!.length;
            variants.delete(oldest);
          }
          variants.set(key, result);
          cachedBytes += result.length;
        }
        return result;
      }).catch(() => null).finally(() => pending.delete(key));
      pending.set(key, job);
    }
    variant = await job ?? undefined;
    if (!variant) return original;
  }
  const headers = new Headers(original.headers);
  headers.set("content-type", "image/" + format);
  headers.set("content-length", String(variant.length));
  const tag = `"${sha256Hex(variant)}"`;
  headers.set("etag", tag);
  return unchanged(req, tag) ? new Response(null, { status: 304, headers }) : new Response(Buffer.from(variant), { headers });
}
