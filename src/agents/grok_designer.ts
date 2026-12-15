import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MarketError, forbidden } from "../core/util";
import { DESIGN_TOOLS, toolLoop, wireToolName, type RunCtx } from "./workbench";

const tools = DESIGN_TOOLS.map(t => ({ name: wireToolName(t.name), description: t.description, parameters: t.parameters }));
const names = new Set(tools.map(t => t.name));
const rules = `Eres CoDiA Diseñador. Sigue el mensaje de sistema de la conversación JSON.
Devuelve solo JSON. Para llamar una herramienta responde {"tool":"site_get","arguments":{}}.
Espera el resultado antes de seguir. Para terminar responde {"text":"respuesta al comerciante"}.
No ejecutes herramientas propias. El servidor de Studio valida y ejecuta cada petición.`;

// Grok's native CLI returns a single answer per turn. No shell, MCP credentials,
// native memory or store data in argv. The workbench owns the tool loop.
function ask(bin: string, env: Record<string, string>, prompt: string, signal: AbortSignal): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "codia-grok-"));
  const input = join(dir, "input.json");
  writeFileSync(input, prompt, { mode: 0o600 });
  return new Promise<string>((resolve, reject) => {
    const cli = spawn(bin, ["--tools", "", "--deny", "*", "--permission-mode", "dontAsk",
      "--no-memory", "--no-subagents", "--disable-web-search", "--max-turns", "1",
      "--output-format", "plain", "--verbatim", "--system-prompt-override", rules, "--prompt-file", input],
      { env, cwd: dir, stdio: ["ignore", "pipe", "ignore"], signal, killSignal: "SIGKILL" });
    let output = "";
    cli.stdout.setEncoding("utf8");
    cli.stdout.on("data", chunk => {
      output += chunk;
      if (output.length > 64_000) cli.kill("SIGKILL");
    });
    cli.on("error", () => {}); // never expose CLI output or system paths
    cli.on("close", code => {
      if (code !== 0 || signal.aborted || output.length > 64_000)
        reject(new MarketError(502, "GROK_FAILED", "Grok no respondió. Revisa tu sesión y los límites de tu plan."));
      else resolve(output.trim());
    });
  }).finally(() => { unlinkSync(input); rmdirSync(dir); });
}

export async function runGrok(ctx: RunCtx & { profileEnv: Record<string, string> }, bin: string, check: () => void) {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(300_000)]);
  return toolLoop({ ...ctx, signal }, async messages => {
    check();
    const output = await ask(bin, ctx.profileEnv, JSON.stringify({ messages, tools }), signal);
    check();
    let data;
    try { data = JSON.parse(output.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, "")); } catch {}
    if (typeof data?.tool === "string" && data.arguments && typeof data.arguments === "object" && !Array.isArray(data.arguments)) {
      return { text: "", calls: [{ id: crypto.randomUUID(), name: data.tool, arguments: JSON.stringify(data.arguments) }] };
    }
    if (!data?.tool && typeof data?.text === "string" && data.text.trim()) return { text: data.text, calls: [] };
    throw new MarketError(502, "GROK_FORMAT", "Grok no devolvió una instrucción válida. Revisa el borrador antes de reintentar.");
  }, name => {
    if (!names.has(name)) throw forbidden("Esta herramienta no está disponible para diseño.");
  });
}
