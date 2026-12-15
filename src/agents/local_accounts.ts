import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { appendEvent } from "../core/audit";
import { refreshPrincipal, requireScope, type Principal } from "../core/auth";
import type { DB } from "../core/db";
import { conflict, forbidden, invalid, MarketError, nowIso } from "../core/util";
import { AgyBackend, ClaudeCodeBackend, CodexBackend, type AgentBackend, type WorkbenchConfig } from "./workbench";
import { agyModels } from "./agy_models";
import { codexModels } from "./codex_models";
import { generateCodexImage } from "./codex_image";
import { runGrok } from "./grok_designer";

export const clients = {
  codex: { login: ["login", "-c", 'forced_login_method="chatgpt"', "-c", 'cli_auth_credentials_store="file"'], label: "ChatGPT · Codex" },
  claude: { login: ["auth", "login"], label: "Claude Code" },
  grok: { login: ["login", "--oauth"], label: "Grok" },
  agy: { login: ["login", "--no-browser"], label: "Google · Antigravity" },
};
type Provider = keyof typeof clients;
type Profile = { profile: string; provider: Provider; user_id: string; active: number; expires: number };
export type LocalConfig = { desktop: boolean; binaries?: Partial<Record<Provider, string>> };
export const profilePath = (dbPath: string, id: string) => {
  if (!/^[a-f0-9]{32}$/.test(id)) throw invalid("Vínculo inválido.");
  return join(dirname(resolve(dbPath)), "profiles", id);
};

// An allowlist prevents accidental fallback to the operator's API keys, logins,
// plugins or other clients running on this computer.
export function clientEnv(home: string, interactive = false) {
  const env: Record<string, string> = {
    HOME: home, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", PATH: process.env.PATH || "/usr/bin:/bin", LANG: "C.UTF-8",
    CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    GROK_HOME: join(home, ".grok"), XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local/share"),
  };
  if (interactive) for (const k of ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "TERM"]) {
    if (process.env[k]) env[k] = process.env[k]!;
  }
  return env;
}
function binary(provider: Provider, cfg: LocalConfig) {
  return cfg.binaries?.[provider] ?? Bun.which(provider);
}
export function localOptions(req: Request, cfg?: WorkbenchConfig) {
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  if (!cfg?.local || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      (origin && origin !== url.origin) || req.headers.has("forwarded") || req.headers.has("x-forwarded-for")) return;
  return Object.keys(clients).map(k => ({ provider: k, installed: !!binary(k as Provider, cfg.local!) }));
}
function validate(db: DB, p: Principal, req: Request, cfg: WorkbenchConfig | undefined, key: unknown): Provider {
  if (!localOptions(req, cfg)) throw forbidden("Abre Studio en esta computadora.");
  const current = refreshPrincipal(db, p);
  requireScope(current, "site:write");
  if (current.kind !== "human" || current.agentProviderId) throw forbidden("Solo la persona titular puede vincular su cuenta.");
  if (typeof key !== "string" || !Object.hasOwn(clients, key)) throw invalid("Elige un cliente compatible.");
  return key as Provider;
}
function row(db: DB, p: Principal, provider: Provider) {
  return db.query("SELECT * FROM codia_profiles WHERE token_id=? AND user_id=? AND provider=?")
    .get(p.tokenId, p.userId, provider) as Profile | null;
}

export function pairLocal(db: DB, p: Principal, req: Request, cfg: WorkbenchConfig | undefined, key: unknown) {
  const provider = validate(db, p, req, cfg, key);
  if (!binary(provider, cfg!.local!)) throw invalid("Instala el cliente oficial y vuelve a iniciar Studio.");
  const profile = crypto.randomUUID().replaceAll("-", "");
  db.transaction(() => {
    const prev = row(db, p, provider);
    if (prev?.active) throw conflict("Desconecta primero la cuenta anterior.");
    if (prev && prev.expires > Date.now() + 590_000) throw conflict("Hay una solicitud en curso. Espera unos segundos.");
    db.query(`INSERT INTO codia_profiles(token_id,user_id,provider,profile,expires) VALUES(?,?,?,?,?)
       ON CONFLICT(token_id,provider) DO UPDATE SET profile=excluded.profile,expires=excluded.expires,active=0`)
      .run(p.tokenId, p.userId, provider, profile, Date.now() + 600_000);
    appendEvent(db, { actor: p.userId, type: "codia.pair_requested", entity: "user", entityId: p.userId, data: { provider } });
  }).immediate();
  const terminal = cfg!.local!.desktop && req.headers.get("origin") === new URL(req.url).origin && Bun.which("gnome-terminal");
  if (terminal) {
    // No shell, filenames, arguments or environment overrides from the request.
    const desktopEnv: Record<string, string> = { ISYMARKET_DB: cfg!.dbPath };
    for (const k of ["HOME", "PATH", "USER", "LANG", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS", "XAUTHORITY"]) {
      if (process.env[k]) desktopEnv[k] = process.env[k]!;
    }
    const child = spawn(terminal, ["--", process.execPath, "--no-env-file", "run",
      resolve(import.meta.dir, "../../scripts/codia-login.ts"), profile], {
      stdio: "ignore", env: desktopEnv,
    });
    child.on("error", () => {}); // A manual command remains available.
    child.unref();
  }
  return { profile, terminal: !!terminal };
}

// Only the local terminal can complete pairing. No HTTP route accepts a profile ID,
// token, browser callback or successful-login claim.
export function pendingProfile(db: DB, profile: string) {
  const row = db.query(`SELECT c.*,u.handle FROM codia_profiles c JOIN api_tokens a ON c.token_id=a.id
    JOIN users u ON u.id=c.user_id WHERE c.profile=? AND c.active=0 AND c.expires>?
    AND a.user_id=u.id AND a.kind='human' AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>?)`)
    .get(profile, Date.now(), nowIso()) as (Profile & { handle: string }) | null;
  if (!row) throw invalid("El vínculo caducó. Vuelve a Studio e inténtalo de nuevo.");
  return row;
}

export function confirmLocal(db: DB, profile: string) {
  db.transaction(() => {
    const { provider, user_id } = pendingProfile(db, profile);
    db.query("UPDATE codia_profiles SET active=1 WHERE profile=?").run(profile);
    appendEvent(db, { actor: user_id, type: "codia.linked", entity: "user", entityId: user_id, data: { provider } });
  }).immediate();
}

export function unlinkLocal(db: DB, p: Principal, req: Request, cfg: WorkbenchConfig | undefined, key: unknown) {
  const provider = validate(db, p, req, cfg, key);
  db.transaction(() => {
    if (db.query("SELECT 1 FROM agent_sessions WHERE user_id=? AND backend=? AND status='RUNNING'").get(p.userId, "personal-" + provider))
      throw conflict("Detén la tarea de esta cuenta antes de desconectarla.");
    db.query("DELETE FROM codia_profiles WHERE token_id=? AND user_id=? AND provider=?").run(p.tokenId, p.userId, provider);
    appendEvent(db, { actor: p.userId, type: "codia.unlinked", entity: "user", entityId: p.userId, data: { provider } });
  }).immediate();
  return { connected: false };
}

export async function localWorkbench(db: DB, p: Principal, req: Request, cfg?: WorkbenchConfig, requested?: unknown): Promise<WorkbenchConfig | undefined> {
  if (!cfg?.local || p.kind !== "human" || p.agentProviderId || !localOptions(req, cfg)) return cfg;
  const backends = [...cfg.backends];
  for (const provider of Object.keys(clients) as Provider[]) {
    const binding = row(db, p, provider);
    if (!binding?.active) continue;
    const home = profilePath(cfg.dbPath, binding.profile);
    const bin = binary(provider, cfg.local);
    const check = () => {
      validate(db, p, req, cfg, provider);
      if (row(db, p, provider)?.profile !== binding.profile) throw forbidden("Se desconectó la cuenta.");
    };
    const needsCodexModels = provider === "codex" && (requested === undefined || requested === "personal-codex");
    const needsAgyModels = provider === "agy" && (requested === undefined || requested === "personal-agy");
    const catalog = needsCodexModels && bin && existsSync(home)
      ? await codexModels(bin, clientEnv(home)) : [];
    const agyCatalog = needsAgyModels && bin && existsSync(home)
      ? await agyModels(bin, { ...clientEnv(home), DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" })
      : { catalog: [], rawIds: new Set<string>() };
    check();
    const backend: AgentBackend = {
      id: `personal-${provider}`, model: "default", operatorOnly: false,
      ...(provider === "codex" ? { models: ["default", ...catalog.map(m => m.id)], catalog } : {}),
      ...(provider === "agy" ? { models: ["default", ...agyCatalog.catalog.map(m => m.id)], catalog: agyCatalog.catalog } : {}),
      ...(provider === "claude" ? { models: ["default", "sonnet", "opus", "haiku"] } : {}),
      async run(ctx) {
        check();
        if (!bin || !existsSync(home)) throw new MarketError(409, "LOCAL_MISSING", "Revisa la instalación o vuelve a vincular tu cuenta.");
        const local = { ...ctx, profileEnv: clientEnv(home) };
        const model = ctx.modelOverride || "default";
        if (provider === "codex" && ctx.mode === "image") return generateCodexImage(local, bin, check);
        if (provider === "codex") return new CodexBackend(model, bin).run(local);
        if (provider === "claude") return new ClaudeCodeBackend(model, bin).run(local);
        if (provider === "agy") {
          const entry = ctx.modelOverride
            ? agyCatalog.catalog.find(m => m.id === ctx.modelOverride)
            : (agyCatalog.catalog.find(m => m.isDefault) ?? agyCatalog.catalog[0]);
          if (!entry) throw invalid("No hay modelos disponibles en tu cuenta de Antigravity.");
          const effort = entry.efforts.length ? (ctx.reasoningEffort || entry.defaultEffort) : undefined;
          const fullId = effort ? `${entry.id}-${effort}` : entry.id;
          if (!agyCatalog.rawIds.has(fullId)) throw invalid("El modelo o esfuerzo elegido no está disponible en Antigravity.");
          return new AgyBackend(`personal:${fullId}`, bin, 300_000, undefined, home).run(local);
        }
        return runGrok(local, bin, check);
      },
    };
    backends.push(backend);
  }
  return { ...cfg, backends };
}
