// Linq (iMessage) adapter: inbound parsing, outbound sender and webhook subscription.
// Ported from ISyPocket pocket-server/src/linq.mjs. Contract: docs.linqapp.com (Standard Webhooks,
// message.received, webhook versions 2026-02-03 and 2025-01-01). Signature verification reuses
// src/payments/standard_webhooks.ts (same scheme pey uses), so there is one audited verifier.
//
// Nothing in this file logs a key, a signing secret, a handle or message text.

export const LINQ_API_BASE = "https://api.linqapp.com/api/partner";
export const MAX_LINQ_TEXT = 2000;
export const MAX_LINQ_WEBHOOK_BYTES = 64 * 1024;

export interface LinqInbound {
  eventId: string;
  chatId: string;
  sender: string;
  owner: string;
  text: string;
  /** true only when Linq says the chat is a group. null = Linq did not say (we fail closed). */
  isGroup: boolean | null;
  /** true when the message was written by our own number (echo of an outbound message). */
  fromMe: boolean;
  createdAt: string | null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function handleOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as { handle?: unknown }).handle === "string") return (v as { handle: string }).handle;
  return "";
}

/**
 * Normalise a `message.received` event (2026-02-03, with the 2025-01-01 layout as fallback).
 * Returns null for any other event type: those are acknowledged and ignored.
 */
export function parseInbound(event: unknown): LinqInbound | null {
  if (!event || typeof event !== "object") return null;
  const e = event as Record<string, any>;
  if ((e.event_type ?? e.type) !== "message.received") return null;
  const data = (e.data && typeof e.data === "object" ? e.data : {}) as Record<string, any>;
  const message = (data.message && typeof data.message === "object" ? data.message : {}) as Record<string, any>;
  const parts: unknown[] = Array.isArray(data.parts) ? data.parts : Array.isArray(message.parts) ? message.parts : [];
  const text = parts
    .filter((p): p is { type: string; value?: unknown } => !!p && typeof p === "object" && (p as { type?: unknown }).type === "text")
    .map((p) => String(p.value ?? ""))
    .join("\n")
    .trim();
  const sender = handleOf(data.sender_handle) || handleOf(data.from_handle) || str(data.from);
  const chat = (data.chat && typeof data.chat === "object" ? data.chat : {}) as Record<string, any>;
  const groupFlag = typeof chat.is_group === "boolean" ? chat.is_group : typeof data.is_group === "boolean" ? data.is_group : null;
  const fromMe = data.direction === "outbound" || data.is_from_me === true || message.is_from_me === true || (data.sender_handle && data.sender_handle.is_me === true);
  return {
    eventId: String(e.event_id ?? ""),
    chatId: String(chat.id ?? data.chat_id ?? ""),
    sender,
    owner: handleOf(chat.owner_handle),
    text: text.slice(0, MAX_LINQ_TEXT),
    isGroup: groupFlag,
    fromMe: !!fromMe,
    createdAt: typeof e.created_at === "string" ? e.created_at : null,
  };
}

/**
 * Canonical form of a sender handle so «+52 55 1234 5678», «+5215512345678» and «5512345678»
 * land in the same conversation. Emails are lower-cased. Anything else is kept trimmed.
 */
export function normalizeHandle(raw: string): string {
  const h = raw.trim();
  if (h.includes("@")) return h.toLowerCase();
  const digits = h.replace(/[^0-9]/g, "");
  if (!digits) return h;
  if (/^521\d{10}$/.test(digits)) return "+52" + digits.slice(3); // legacy Mexican mobile prefix
  if (/^52\d{10}$/.test(digits)) return "+" + digits;
  if (/^\d{10}$/.test(digits) && !h.startsWith("+")) return "+52" + digits;
  return "+" + digits;
}

export type SendResult = { ok: true; id?: string | null; mock?: boolean } | { ok: false; error: string };

export interface LinqSenderLike {
  readonly mock: boolean;
  send(chatId: string, text: string): Promise<SendResult>;
}

const CHAT_ID_RE = /^[0-9a-fA-F-]{8,64}$/;

/**
 * Real outbound sender: POST /v3/chats/{chatId}/messages with one text part.
 * Failures are reported, not thrown: a webhook is never retried because a reply failed.
 */
export class LinqSender implements LinqSenderLike {
  readonly mock = false;
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = LINQ_API_BASE,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 8000,
  ) {
    if (!apiKey) throw new Error("LinqSender needs an API key");
  }

  async send(chatId: string, text: string): Promise<SendResult> {
    if (!CHAT_ID_RE.test(chatId ?? "")) return { ok: false, error: "bad_chat_id" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v3/chats/${encodeURIComponent(chatId)}/messages`, {
        method: "POST",
        signal: controller.signal,
        redirect: "error",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ message: { parts: [{ type: "text", value: String(text).slice(0, MAX_LINQ_TEXT) }] } }),
      });
      if (!res.ok) return { ok: false, error: `http_${res.status}` };
      const body = (await res.json().catch(() => ({}))) as { message?: { id?: string } };
      return { ok: true, id: body?.message?.id ?? null };
    } catch (err) {
      return { ok: false, error: (err as Error)?.name === "AbortError" ? "timeout" : "network" };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Test mode: records what would have been sent. Nothing leaves the server. */
export class RecordingSender implements LinqSenderLike {
  readonly mock = true;
  readonly sent: Array<{ chatId: string; text: string }> = [];
  async send(chatId: string, text: string): Promise<SendResult> {
    if (!CHAT_ID_RE.test(chatId ?? "")) return { ok: false, error: "bad_chat_id" };
    this.sent.push({ chatId, text });
    return { ok: true, mock: true };
  }
}

/** Creates the `message.received` webhook subscription for a store's own Linq number (Fase 4). */
export interface LinqSubscriber {
  readonly mock: boolean;
  subscribe(apiKey: string, targetUrl: string, number: string): Promise<{ id: string; signingSecret: string }>;
}

export class LinqHttpSubscriber implements LinqSubscriber {
  readonly mock = false;
  constructor(private readonly baseUrl = LINQ_API_BASE, private readonly fetchImpl: typeof fetch = fetch) {}
  async subscribe(apiKey: string, targetUrl: string, number: string) {
    const res = await this.fetchImpl(`${this.baseUrl}/v3/webhook-subscriptions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ subscribed_events: ["message.received"], target_url: targetUrl, phone_numbers: [number] }),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    const body = (await res.json().catch(() => ({}))) as { id?: unknown; signing_secret?: unknown };
    if (!res.ok) throw new Error(`linq_http_${res.status}`);
    if (typeof body.signing_secret !== "string" || !body.signing_secret) throw new Error("linq_no_signing_secret");
    return { id: typeof body.id === "string" ? body.id : "", signingSecret: body.signing_secret };
  }
}

/** Test mode subscriber: pretends Linq created the subscription and hands back a fresh secret. */
export class FixtureLinqSubscriber implements LinqSubscriber {
  readonly mock = true;
  readonly calls: Array<{ targetUrl: string }> = [];
  async subscribe(_apiKey: string, targetUrl: string) {
    this.calls.push({ targetUrl });
    const secret = "whsec_" + Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64");
    return { id: "sub_fixture_" + this.calls.length, signingSecret: secret };
  }
}
