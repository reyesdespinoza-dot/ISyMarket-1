import { isIPv4 } from "node:net";
import { MarketError } from "../core/util";
import type { phonePairing } from "../market/sandbox_identity";

type Pairing = ReturnType<typeof phonePairing>;

export function phoneEndpoint(pair: Pairing, ip: string, clock = Date.now) {
  if (!isIPv4(ip) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) throw Error("Se necesita una IP de red local.");
  const origin = "https://" + ip + ":18868";
  let reset = 0, attempts = 0;
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
  return async (req: Request) => {
    const url = new URL(req.url);
    if (url.origin !== origin || req.headers.get("host") !== url.host || url.search ||
        req.headers.has("origin") || req.headers.has("cookie") || req.method !== "POST" ||
        req.headers.get("content-type") !== "application/json") return json(null, 403);
    try {
      if (url.pathname === "/pair") {
        // Bound attempts across the entire LAN, including after a code refresh.
        if (clock() >= reset) { attempts = 0; reset = clock() + 120_000; }
        if (++attempts > 10) return json(null, 429);
        const body = await req.json().catch(() => null) as { code?: unknown } | null;
        return json(pair.redeem(body?.code));
      }
      const token = /^Bearer (ism_[A-Za-z0-9_-]+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
      if (url.pathname === "/me") return json({ user: pair.me(token) });
      if (url.pathname === "/logout") { pair.logout(token); return json({}); }
      return json(null, 404);
    } catch (e) { return json(null, e instanceof MarketError ? e.status : 500); }
  };
}
