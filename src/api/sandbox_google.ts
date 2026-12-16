import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { unauthenticated } from "../core/util";

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const random = () => randomBytes(32).toString("base64url");
type Pending = { browser: string; until: number; nonce: string; verifier: string };
export type GoogleConfig = { clientId: string; secret: string };
export const callback = "/auth/google/callback";

export function googleFlow(config: GoogleConfig, origin: string, keys: JWTVerifyGetKey = googleKeys,
  exchange: (body: URLSearchParams) => Promise<Response> = body => fetch("https://oauth2.googleapis.com/token", {
    method: "POST", body, redirect: "error", signal: AbortSignal.timeout(8000),
  })) {
  const pending = new Map<string, Pending>();
  const redirect_uri = origin + callback;
  return {
    start() {
      for (const [id, flow] of pending) if (flow.until <= Date.now()) pending.delete(id);
      if (pending.size >= 64) throw unauthenticated();
      const state = random(), browser = random(), nonce = random(), verifier = random();
      pending.set(state, { browser, nonce, verifier, until: Date.now() + 300000 });
      const params = new URLSearchParams({
        client_id: config.clientId, redirect_uri, response_type: "code", scope: "openid email",
        state, nonce, prompt: "select_account", code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      });
      return { browser, url: "https://accounts.google.com/o/oauth2/v2/auth?" + params };
    },
    async finish(params: URLSearchParams, browser: string) {
      const state = params.get("state") ?? "";
      const flow = pending.get(state);
      if (!flow || !browser || flow.browser !== browser) throw unauthenticated();
      pending.delete(state);
      const code = params.get("code");
      if (flow.until <= Date.now() || !code || params.has("error")) throw unauthenticated();
      const reply = await exchange(new URLSearchParams({
        code, client_id: config.clientId, client_secret: config.secret, redirect_uri,
        code_verifier: flow.verifier, grant_type: "authorization_code",
      }));
      if (!reply.ok) throw unauthenticated();
      const { id_token } = await reply.json() as { id_token?: string };
      if (!id_token) throw unauthenticated();
      const { payload } = await jwtVerify(id_token, keys, {
        algorithms: ["RS256"], issuer: ["accounts.google.com", "https://accounts.google.com"],
        audience: config.clientId, requiredClaims: ["iat", "exp", "sub", "nonce"], maxTokenAge: 300,
      });
      if (payload.nonce !== flow.nonce || payload.email_verified !== true || !payload.sub ||
          typeof payload.email !== "string" || (payload.azp !== undefined && payload.azp !== config.clientId) ||
          (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.clientId)) {
        throw unauthenticated();
      }
      return { sub: payload.sub, email: payload.email };
    },
  };
}
