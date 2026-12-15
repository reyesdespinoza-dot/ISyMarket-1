import { spawn } from "node:child_process";

// Only short, bounded interactive turns. Persistent and delegated tasks are
// outside the lifetime and permissions of this one-store workbench.
const levels = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);
export type CodexModel = {
  id: string;
  label: string;
  isDefault: boolean;
  efforts: string[];
  defaultEffort?: string;
};

function parseModels(data: unknown): CodexModel[] {
  if (!Array.isArray(data)) return [];
  const result = new Map<string, CodexModel>();
  for (const m of data) {
    if (m?.hidden !== false || typeof m.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(m.id) || m.id === "default") continue;
    const efforts = new Set<string>();
    if (Array.isArray(m.supportedReasoningEfforts)) for (const entry of m.supportedReasoningEfforts) {
      if (levels.has(entry?.reasoningEffort)) efforts.add(entry.reasoningEffort);
    }
    const label = typeof m.displayName === "string" ? m.displayName.trim().slice(0, 80) : "";
    result.set(m.id, {
      id: m.id, label: label || m.id, isDefault: m.isDefault === true, efforts: [...efforts],
      defaultEffort: efforts.has(m.defaultReasoningEffort) ? m.defaultReasoningEffort : undefined,
    });
  }
  return [...result.values()];
}

// One metadata-only RPC channel per linked profile. Never read auth files,
// open a conversation or run inference to populate a menu.
function discover(bin: string, env: Record<string, string>) {
  return new Promise<CodexModel[]>((resolve) => {
    const child = spawn(bin, ["app-server", "--listen", "stdio://", "-c", 'forced_login_method="chatgpt"',
      "-c", 'cli_auth_credentials_store="file"'], { env, cwd: env.HOME, stdio: ["pipe", "pipe", "ignore"] });
    let done = false;
    const timeout = setTimeout(() => finish([]), 5000);
    function finish(models: CodexModel[]) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      child.stdin.end();
      if (child.exitCode === null) child.kill();
      resolve(models);
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    child.on("error", () => finish([]));
    child.on("close", () => finish([]));
    child.stdin.on("error", () => finish([]));
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      buffer += chunk;
      if (buffer.length > 1_000_000) return finish([]);
      let end;
      while (!done && (end = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.error) return finish([]);
        if (msg?.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "model/list", params: { includeHidden: false, limit: 100 } });
        }
        if (msg?.id === 2) finish(parseModels(msg.result?.data));
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "isymarket_studio", version: "1" } } });
  });
}

const cache = new Map<string, { expires: number; models: Promise<CodexModel[]> }>();
export function codexModels(bin: string, env: Record<string, string>) {
  const key = env.CODEX_HOME!;
  const now = Date.now();
  for (const [k, entry] of cache) if (entry.expires <= now) cache.delete(k);
  const current = cache.get(key);
  if (current) return current.models;
  const entry = { expires: now + 300_000, models: discover(bin, env).catch(() => []) };
  cache.set(key, entry);
  entry.models.then(models => { if (!models.length) entry.expires = Date.now() + 15_000; });
  return entry.models;
}
