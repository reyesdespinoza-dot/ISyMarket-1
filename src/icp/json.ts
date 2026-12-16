// ICP strict JSON: parser that rejects ambiguous input + RFC 8785 (JCS) canonicalization.
// Isolated module: no imports from worker/, payments/ or commerce/.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export class IcpJsonError extends Error {
  constructor(public readonly code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export interface ParseLimits {
  maxBytes: number; // UTF-8 bytes of the whole frame
  maxDepth: number; // nesting of arrays/objects (top-level container = 1)
  integersOnly: boolean; // ICP messages: only safe integers allowed
}

export const ICP_LIMITS: ParseLimits = { maxBytes: 64 * 1024, maxDepth: 8, integersOnly: true };

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

/** Parse bytes or a string. Size is checked on bytes BEFORE parsing. */
export function parseStrict(input: Uint8Array | string, limits: ParseLimits = ICP_LIMITS): Json {
  let text: string;
  if (typeof input === "string") {
    const n = new TextEncoder().encode(input).byteLength;
    if (n > limits.maxBytes) throw new IcpJsonError("too_large", `${n} > ${limits.maxBytes} bytes`);
    text = input;
  } else {
    if (input.byteLength > limits.maxBytes)
      throw new IcpJsonError("too_large", `${input.byteLength} > ${limits.maxBytes} bytes`);
    try {
      text = decoder.decode(input);
    } catch {
      throw new IcpJsonError("bad_utf8", "invalid UTF-8");
    }
  }
  if (text.charCodeAt(0) === 0xfeff) throw new IcpJsonError("bom", "byte order mark not allowed");
  const p = new Parser(text, limits);
  p.ws();
  const v = p.value(0);
  p.ws();
  if (p.i !== text.length) throw new IcpJsonError("trailing", `garbage at offset ${p.i}`);
  return v;
}

class Parser {
  i = 0;
  constructor(private readonly s: string, private readonly lim: ParseLimits) {}

  fail(code: string, msg: string): never {
    throw new IcpJsonError(code, `${msg} at offset ${this.i}`);
  }

  ws() {
    while (this.i < this.s.length) {
      const c = this.s.charCodeAt(this.i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.i++;
      else break;
    }
  }

  value(depth: number): Json {
    const c = this.s[this.i];
    if (c === "{") return this.object(depth + 1);
    if (c === "[") return this.array(depth + 1);
    if (c === '"') return this.string();
    if (c === "t") return this.lit("true", true);
    if (c === "f") return this.lit("false", false);
    if (c === "n") return this.lit("null", null);
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) return this.number();
    return this.fail("syntax", "unexpected token");
  }

  lit<T extends Json>(word: string, v: T): T {
    if (this.s.startsWith(word, this.i)) {
      this.i += word.length;
      return v;
    }
    return this.fail("syntax", "bad literal");
  }

  object(depth: number): Json {
    if (depth > this.lim.maxDepth) this.fail("too_deep", `depth > ${this.lim.maxDepth}`);
    this.i++;
    const out: { [k: string]: Json } = Object.create(null);
    const seen = new Set<string>();
    this.ws();
    if (this.s[this.i] === "}") {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') this.fail("syntax", "expected key");
      const k = this.string();
      if (seen.has(k)) this.fail("duplicate_key", `duplicate key ${JSON.stringify(k)}`);
      seen.add(k);
      this.ws();
      if (this.s[this.i] !== ":") this.fail("syntax", "expected ':'");
      this.i++;
      this.ws();
      out[k] = this.value(depth);
      this.ws();
      const c = this.s[this.i++];
      if (c === "}") return out;
      if (c !== ",") this.fail("syntax", "expected ',' or '}'");
    }
  }

  array(depth: number): Json {
    if (depth > this.lim.maxDepth) this.fail("too_deep", `depth > ${this.lim.maxDepth}`);
    this.i++;
    const out: Json[] = [];
    this.ws();
    if (this.s[this.i] === "]") {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      out.push(this.value(depth));
      this.ws();
      const c = this.s[this.i++];
      if (c === "]") return out;
      if (c !== ",") this.fail("syntax", "expected ',' or ']'");
    }
  }

  string(): string {
    this.i++; // opening quote
    let out = "";
    for (;;) {
      if (this.i >= this.s.length) this.fail("syntax", "unterminated string");
      const c = this.s.charCodeAt(this.i++);
      if (c === 0x22) break;
      if (c < 0x20) this.fail("syntax", "control character in string");
      if (c !== 0x5c) {
        out += String.fromCharCode(c);
        continue;
      }
      const e = this.s[this.i++];
      switch (e) {
        case '"': out += '"'; break;
        case "\\": out += "\\"; break;
        case "/": out += "/"; break;
        case "b": out += "\b"; break;
        case "f": out += "\f"; break;
        case "n": out += "\n"; break;
        case "r": out += "\r"; break;
        case "t": out += "\t"; break;
        case "u": {
          const hex = this.s.slice(this.i, this.i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("syntax", "bad \\u escape");
          out += String.fromCharCode(parseInt(hex, 16));
          this.i += 4;
          break;
        }
        default:
          this.fail("syntax", "bad escape");
      }
    }
    // I-JSON (RFC 7493) / RFC 8785: lone surrogates are not allowed.
    for (let j = 0; j < out.length; j++) {
      const u = out.charCodeAt(j);
      if (u >= 0xd800 && u <= 0xdbff) {
        const n = out.charCodeAt(j + 1);
        if (!(n >= 0xdc00 && n <= 0xdfff)) this.fail("lone_surrogate", "unpaired surrogate");
        j++;
      } else if (u >= 0xdc00 && u <= 0xdfff) this.fail("lone_surrogate", "unpaired surrogate");
    }
    return out;
  }

  number(): number {
    const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(this.s.slice(this.i, this.i + 400));
    if (!m) return this.fail("syntax", "bad number");
    const raw = m[0];
    this.i += raw.length;
    if (this.lim.integersOnly && (m[2] !== undefined || m[3] !== undefined))
      this.fail("not_integer", "only integers are allowed");
    const v = Number(raw);
    if (!Number.isFinite(v)) this.fail("non_finite", "number out of range");
    if (this.lim.integersOnly && !Number.isSafeInteger(v)) this.fail("unsafe_integer", "integer beyond 2^53-1");
    if (Object.is(v, -0) && this.lim.integersOnly) this.fail("negative_zero", "-0 not allowed");
    return v;
  }
}

/** RFC 8785 JSON Canonicalization Scheme. Throws on values JSON cannot represent. */
export function canonicalize(v: unknown): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean":
      return v ? "true" : "false";
    case "number":
      if (!Number.isFinite(v)) throw new IcpJsonError("non_finite", "NaN/Infinity cannot be canonicalized");
      return Object.is(v, -0) ? "0" : String(v); // ES Number::toString == RFC 8785 §3.2.2.3
    case "string":
      return JSON.stringify(v); // ES JSON.stringify string escaping == RFC 8785 §3.2.2.2
    case "object": {
      if (Array.isArray(v)) return "[" + v.map(canonicalize).join(",") + "]";
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).sort(); // UTF-16 code unit order (RFC 8785 §3.2.3)
      return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(o[k])).join(",") + "}";
    }
    default:
      throw new IcpJsonError("unsupported", `cannot canonicalize ${typeof v}`);
  }
}

export function canonicalBytes(v: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(v));
}
