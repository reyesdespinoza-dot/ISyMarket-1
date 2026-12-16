import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  CATALOG_PHOTO_INPUT_BYTES,
  CATALOG_PHOTO_MODEL,
  CATALOG_PHOTO_SIZE,
  analyzeCatalogPhoto,
  isCatalogPhotoModelLoaded,
  releaseCatalogPhotoModel,
} from "../src/commerce/catalog_photo_ai";

/*
 Prueba dirigida del núcleo local de IA de foto de catálogo (u2netp).

 Usa una foto de producto PÚBLICA del repositorio oficial de U-2-Net
 (test_data/test_images/whisk.png — un batidor de cocina) descargada byte a
 byte con SHA-256 registrado (véase el JSON de evidencia). No hay red en la
 prueba: el fixture vive en tests/fixtures/catalog_photo/.

 Deja evidencia en data/browser/catalog_photo_ai/:
   - mask_preview.png  (máscara alfa renderizada, escala de grises)
   - whisk_result.json (métricas, origen del fixture, entorno)
*/

const N = CATALOG_PHOTO_SIZE;
const FIXTURE = "tests/fixtures/catalog_photo/whisk.png";
const FIXTURE_SOURCE = "https://github.com/xuebinqin/U-2-Net/blob/master/test_data/test_images/whisk.png";
const FIXTURE_SHA256 = "4eb7b7e9f73fe4516c66b9c6ab18fbd39de1596e8c16a89e3d7c7f6f6b2b8576";
const EVIDENCE_DIR = "data/browser/catalog_photo_ai";

// ——— PNG: decodificador mínimo (8 bits, RGB/RGBA, sin entrelazo) ———

function readUint32BE(b: Uint8Array, off: number): number {
  return ((b[off]! << 24) | (b[off + 1]! << 16) | (b[off + 2]! << 8) | b[off + 3]!) >>> 0;
}

interface DecodedPng {
  width: number;
  height: number;
  rgb: Uint8Array; // width*height*3, sin alfa
}

function decodePng(bytes: Uint8Array): DecodedPng {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => bytes[i] === v)) throw new Error("El fixture no es un PNG válido.");
  let width = 0;
  let height = 0;
  let depth = 0;
  let color = 0;
  let interlace = 0;
  const idat: Uint8Array[] = [];
  for (let off = 8; off < bytes.length; ) {
    const len = readUint32BE(bytes, off);
    const type = String.fromCharCode(bytes[off + 4]!, bytes[off + 5]!, bytes[off + 6]!, bytes[off + 7]!);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = readUint32BE(data, 0);
      height = readUint32BE(data, 4);
      depth = data[8]!;
      color = data[9]!;
      interlace = data[12]!;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }
  if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) {
    throw new Error(`PNG del fixture no soportado por el decoder de prueba (depth=${depth}, color=${color}, interlace=${interlace}).`);
  }
  const bpp = color === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat.map((c) => Buffer.from(c))));
  if (raw.length < (stride + 1) * height) throw new Error("PNG del fixture truncado.");
  const px = new Uint8Array(width * height * bpp);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = new Uint8Array(raw.buffer, raw.byteOffset + y * (stride + 1) + 1, stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let v = src[i]!;
      if (filter === 1) v = (v + a) & 0xff;
      else if (filter === 2) v = (v + b) & 0xff;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      } else if (filter !== 0) {
        throw new Error(`Filtro PNG desconocido ${filter}.`);
      }
      px[y * stride + i] = v;
    }
    prev = px.subarray(y * stride, (y + 1) * stride);
  }
  // Descartar alfa si lo hay (prueba determinista; el modelo es RGB).
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    rgb[i * 3] = px[i * bpp]!;
    rgb[i * 3 + 1] = px[i * bpp + 1]!;
    rgb[i * 3 + 2] = px[i * bpp + 2]!;
  }
  return { width, height, rgb };
}

/** Escala a plaza 320×320 con letterbox (bilineal, bordes replicados). */
function letterboxTo320(img: DecodedPng): Uint8Array {
  const scale = N / Math.max(img.width, img.height);
  const drawW = Math.max(1, Math.round(img.width * scale));
  const drawH = Math.max(1, Math.round(img.height * scale));
  const offsetX = Math.floor((N - drawW) / 2);
  const offsetY = Math.floor((N - drawH) / 2);
  const sample = (sx: number, sy: number, ch: number): number => {
    const x = Math.min(img.width - 1, Math.max(0, sx));
    const y = Math.min(img.height - 1, Math.max(0, sy));
    return img.rgb[(y * img.width + x) * 3 + ch]!;
  };
  const out = new Uint8Array(N * N * 3);
  for (let ty = 0; ty < N; ty++) {
    for (let tx = 0; tx < N; tx++) {
      const sx = (tx - offsetX + 0.5) / scale - 0.5;
      const sy = (ty - offsetY + 0.5) / scale - 0.5;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let ch = 0; ch < 3; ch++) {
        const top = sample(x0, y0, ch) * (1 - fx) + sample(x0 + 1, y0, ch) * fx;
        const bottom = sample(x0, y0 + 1, ch) * (1 - fx) + sample(x0 + 1, y0 + 1, ch) * fx;
        out[(ty * N + tx) * 3 + ch] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return out;
}

// ——— PNG: escritor mínimo de escala de grises (evidencia visual) ———

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length);
  return out;
}

function encodeGrayPng(gray: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0);
  ihdr.writeUInt32BE(N, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type: escala de grises
  // scanlines con filtro 0
  const scan = Buffer.alloc((N + 1) * N);
  for (let y = 0; y < N; y++) {
    scan[y * (N + 1)] = 0;
    Buffer.from(gray.subarray(y * N, (y + 1) * N)).copy(scan, y * (N + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", new Uint8Array(ihdr)),
    pngChunk("IDAT", new Uint8Array(deflateSync(scan, { level: 9 }))),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

// ——— Métricas de máscara ———

function cornerMeans(mask: Uint8Array, patch: number): { tl: number; tr: number; bl: number; br: number } {
  const mean = (x0: number, y0: number) => {
    let sum = 0;
    for (let y = y0; y < y0 + patch; y++) for (let x = x0; x < x0 + patch; x++) sum += mask[y * N + x]!;
    return sum / (patch * patch);
  };
  return {
    tl: mean(0, 0),
    tr: mean(N - patch, 0),
    bl: mean(0, N - patch),
    br: mean(N - patch, N - patch),
  };
}

describe("CoDIA: núcleo local de IA de foto de catálogo (u2netp)", () => {
  test("valida la entrada antes de cargar cualquier modelo", async () => {
    expect(isCatalogPhotoModelLoaded()).toBe(false);
    await expect(analyzeCatalogPhoto(new Uint8Array(10))).rejects.toThrow(/exactamente \d+ bytes/);
    await expect(analyzeCatalogPhoto(new Uint8Array(CATALOG_PHOTO_INPUT_BYTES - 1))).rejects.toThrow(/exactamente \d+ bytes/);
    await expect(analyzeCatalogPhoto(new Uint8Array(CATALOG_PHOTO_INPUT_BYTES + 1))).rejects.toThrow(/exactamente \d+ bytes/);
    await expect(analyzeCatalogPhoto("rgb" as unknown as Uint8Array)).rejects.toThrow(/Uint8Array/);
    await expect(analyzeCatalogPhoto(new Float32Array(CATALOG_PHOTO_INPUT_BYTES) as unknown as Uint8Array)).rejects.toThrow(/Uint8Array/);
    // Ningún rechazo anterior debe haber cargado el modelo.
    expect(isCatalogPhotoModelLoaded()).toBe(false);
  });

  test(
    "inferencia real con foto de producto pública: máscara alfa no degenerada + bounds",
    async () => {
      const fixtureBytes = new Uint8Array(readFileSync(FIXTURE));
      const fixtureSha = new Bun.CryptoHasher("sha256").update(fixtureBytes).digest("hex");
      expect(fixtureSha).toBe(FIXTURE_SHA256); // el fixture no cambió desde su descarga pública
      const img = decodePng(fixtureBytes);
      expect(img.width).toBe(400);
      expect(img.height).toBe(300);

      const rgb = letterboxTo320(img);
      expect(rgb.length).toBe(CATALOG_PHOTO_INPUT_BYTES);

      const analysis = await analyzeCatalogPhoto(rgb);
      expect(analysis.model).toBe("u2netp");
      expect(analysis.mask.length).toBe(N * N);
      // Inferencia local: la sesión ya debió cargarse de forma diferida.
      expect(isCatalogPhotoModelLoaded()).toBe(true);

      // ——— máscara no degenerada ———
      // 1) Cobertura en rango sano: ni "todo sujeto" ni "sin nada".
      expect(analysis.coverage).toBeGreaterThan(0.02);
      expect(analysis.coverage).toBeLessThan(0.9);
      // 2) Bounds presentes, dentro del marco y con área significativa.
      expect(analysis.bounds).not.toBeNull();
      const b = analysis.bounds!;
      for (const v of [b.x, b.y, b.w, b.h]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(b.w).toBeGreaterThan(0.04);
      expect(b.h).toBeGreaterThan(0.1);
      // 3) Contraste real sujeto/fondo: esquinas mayormente fondo, franja central con sujeto.
      const corners = cornerMeans(analysis.mask, 12);
      for (const [, m] of Object.entries(corners)) {
        expect(m).toBeLessThan(50); // esquinas = fondo, no sujeto
      }
      let centerMax = 0;
      for (let y = 0; y < N; y++) centerMax = Math.max(centerMax, analysis.mask[y * N + (N >> 1)]!);
      expect(centerMax).toBeGreaterThanOrEqual(220);
      // 4) El bounds debe contener la franja central detectada.
      const cx = (N >> 1) / N;
      expect(cx).toBeGreaterThanOrEqual(b.x);
      expect(cx).toBeLessThanOrEqual(b.x + b.w);

      // ——— evidencia ———
      mkdirSync(EVIDENCE_DIR, { recursive: true });
      writeFileSync(`${EVIDENCE_DIR}/mask_preview.png`, encodeGrayPng(analysis.mask));
      const bright = Array.from(analysis.mask).filter((v) => v >= 128).length;
      const dark = Array.from(analysis.mask).filter((v) => v <= 32).length;
      const evidence = {
        level: "OBSERVED",
        what: "Inferencia u2netp local sobre foto de producto pública; evidencia de máscara alfa no degenerada",
        model: CATALOG_PHOTO_MODEL,
        runtime: {
          bun: Bun.version,
          platform: `${process.platform}/${process.arch}`,
          backend: "onnxruntime-node (CPU, local)",
        },
        input: {
          source: FIXTURE_SOURCE,
          file: FIXTURE,
          sha256: fixtureSha,
          original: `${img.width}x${img.height}`,
          analyzed: `${N}x${N} (letterbox)`,
        },
        result: {
          elapsedMs: Math.round(analysis.elapsedMs * 100) / 100,
          coverage: analysis.coverage,
          bounds: analysis.bounds,
          subjectPixels: bright,
          backgroundPixels: dark,
          cornerMeans: corners,
        },
        localOnly: true,
      };
      writeFileSync(`${EVIDENCE_DIR}/whisk_result.json`, JSON.stringify(evidence, null, 2) + "\n");
    },
    60000,
  );

  test(
    "sesión diferida y liberación de recursos",
    async () => {
      // Estado tras la prueba anterior: cargada.
      expect(isCatalogPhotoModelLoaded()).toBe(true);
      // Liberar es idempotente y devuelve al estado sin modelo.
      await releaseCatalogPhotoModel();
      expect(isCatalogPhotoModelLoaded()).toBe(false);
      await releaseCatalogPhotoModel(); // segunda liberación: sin error
      expect(isCatalogPhotoModelLoaded()).toBe(false);
      // La carga diferida reaparece con la siguiente inferencia (los recursos
      // se pueden devolver al SO entre lotes de fotos).
      const gray = new Uint8Array(CATALOG_PHOTO_INPUT_BYTES).fill(128);
      const again = await analyzeCatalogPhoto(gray);
      expect(again.mask.length).toBe(N * N);
      expect(isCatalogPhotoModelLoaded()).toBe(true);
      // Una imagen plana sin sujeto produce un resultado válido (bounds/coverage
      // lo reflejan); nunca un crash ni una máscara fuera de rango.
      expect(again.coverage).toBeGreaterThanOrEqual(0);
      expect(again.coverage).toBeLessThanOrEqual(1);
      for (const v of [again.bounds?.x ?? 0, again.bounds?.y ?? 0, again.bounds?.w ?? 0, again.bounds?.h ?? 0]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      await releaseCatalogPhotoModel();
      expect(isCatalogPhotoModelLoaded()).toBe(false);
    },
    60000,
  );
});
