import { spawn } from "node:child_process";
import type { CodexModel } from "./codex_models";

const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const EFFORT_RE = /-(minimal|low|medium|high|xhigh|max)$/;
const LABEL_SUFFIX_RE = /\s*\((?:Minimal|Low|Medium|High|XHigh|Max)\)\s*$/i;
const LINE_RE = /^([a-z0-9][a-z0-9._-]{0,79})\t(.{1,80})$/;

export type AgyCatalog = {
  catalog: CodexModel[];
  rawIds: Set<string>;
};

export function parseAgyModelsOutput(output: string): AgyCatalog {
  const rawIds = new Set<string>();
  const groups = new Map<string, { id: string; label: string; efforts: Set<string> }>();

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = LINE_RE.exec(line);
    if (!match) continue;
    const rawId = match[1]!;
    const rawLabel = match[2]!.trim();
    if (rawId === "default") continue;
    rawIds.add(rawId);

    const effMatch = EFFORT_RE.exec(rawId);
    const base = effMatch ? rawId.slice(0, -effMatch[0].length) : rawId;
    const effort = effMatch?.[1];
    const cleanLabel = effMatch ? rawLabel.replace(LABEL_SUFFIX_RE, "").trim() : rawLabel;

    let group = groups.get(base);
    if (!group) {
      group = { id: base, label: cleanLabel || base, efforts: new Set<string>() };
      groups.set(base, group);
    }
    if (effort) group.efforts.add(effort);
  }

  const hasNeon = groups.has("gemini-4-neon");
  let markedDefault = false;
  const catalog: CodexModel[] = [];
  for (const g of groups.values()) {
    const efforts = EFFORT_ORDER.filter((lvl) => g.efforts.has(lvl));
    const isDefault = hasNeon ? g.id === "gemini-4-neon" : !markedDefault;
    if (isDefault) markedDefault = true;
    const defaultEffort = efforts.includes("medium") ? "medium" : efforts[0];
    catalog.push({
      id: g.id,
      label: g.label,
      isDefault,
      efforts,
      defaultEffort,
    });
  }
  return { catalog, rawIds };
}

function discover(bin: string, env: Record<string, string>): Promise<AgyCatalog> {
  return new Promise<AgyCatalog>((resolve) => {
    const child = spawn(bin, ["models"], {
      cwd: env.HOME,
      env: { ...env, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" },
      stdio: ["ignore", "pipe", "ignore"],
    });
    let done = false;
    let out = "";
    const finish = (res: AgyCatalog) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (child.exitCode === null) child.kill();
      resolve(res);
    };
    const timeout = setTimeout(() => finish({ catalog: [], rawIds: new Set() }), 15_000);
    child.on("error", () => finish({ catalog: [], rawIds: new Set() }));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
      if (out.length > 200_000) finish({ catalog: [], rawIds: new Set() });
    });
    child.on("close", (code) => {
      if (code !== 0) return finish({ catalog: [], rawIds: new Set() });
      finish(parseAgyModelsOutput(out));
    });
  });
}

const cache = new Map<string, { expires: number; result: Promise<AgyCatalog> }>();
export function agyModels(bin: string, env: Record<string, string>): Promise<AgyCatalog> {
  const key = env.HOME!;
  const now = Date.now();
  for (const [k, entry] of cache) if (entry.expires <= now) cache.delete(k);
  const current = cache.get(key);
  if (current) return current.result;
  const entry = {
    expires: now + 300_000,
    result: discover(bin, env).catch(() => ({ catalog: [], rawIds: new Set<string>() })),
  };
  cache.set(key, entry);
  entry.result.then((res) => {
    if (!res.catalog.length) entry.expires = Date.now() + 15_000;
  });
  return entry.result;
}
