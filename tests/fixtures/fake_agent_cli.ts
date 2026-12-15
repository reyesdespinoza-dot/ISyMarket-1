// Stand-in for the Codex / Claude Code CLIs in tests: parses the MCP server config the workbench
// passes (Codex `-c mcp_servers.isymarket.*` or Claude `--mcp-config`), connects to the REAL
// workbench MCP server over stdio and drives the tools, printing events in that CLI's JSONL format.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const codex = argv[0] === "exec";
let server: { command: string; args: string[]; env: Record<string, string> };
if (codex) {
  const cmd = argv.find((a) => a.startsWith("mcp_servers.isymarket.command="))!.slice("mcp_servers.isymarket.command=".length);
  const args = argv.find((a) => a.startsWith("mcp_servers.isymarket.args="))!.slice("mcp_servers.isymarket.args=".length);
  const env = argv.find((a) => a.startsWith("mcp_servers.isymarket.env="))!.slice("mcp_servers.isymarket.env=".length);
  server = { command: JSON.parse(cmd), args: JSON.parse(args), env: Object.fromEntries([...env.matchAll(/(\w+)=("(?:[^"\\]|\\.)*")/g)].map((m) => [m[1]!, JSON.parse(m[2]!)])) };
} else {
  server = JSON.parse(argv[argv.indexOf("--mcp-config") + 1]!).mcpServers.isymarket;
}
const prompt = await new Response(Bun.stdin.stream()).text();
if (process.env.FAKE_CLI_DUMP) writeFileSync(process.env.FAKE_CLI_DUMP, JSON.stringify({ argv, env: Object.keys(process.env).sort(), prompt_has_task: prompt.includes("<instruccion_del_comerciante>") }));
const emit = (o: unknown) => console.log(JSON.stringify(o));

const client = new Client({ name: "fake-cli", version: "0" });
await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: { ...server.env, PATH: process.env.PATH ?? "" } }));
const listed = (await client.listTools()).tools.map((t) => t.name);
const steps: Array<[string, Record<string, unknown>]> = [
  ["site_get", {}],
  ["site_update_spec", { patch: { tagline: "Hecho por el CLI" } }],
  ["site_publish", {}],
  ["site_build_preview", {}],
];
if (prompt.includes("prueba catálogo largo")) {
  for (let i = 0; i < 32; i++) steps.unshift(["site_get", {}]);
}
let n = 0;
for (const [name, args] of steps) {
  n++;
  const res = (await client.callTool({ name, arguments: args })) as any;
  const text = res.content?.[0]?.text ?? "";
  if (codex) {
    emit({ type: "item.started", item: { id: `i${n}`, type: "mcp_tool_call", server: "isymarket", tool: name, arguments: args } });
    emit({ type: "item.completed", item: { id: `i${n}`, type: "mcp_tool_call", server: "isymarket", tool: name, result: { content: res.content, structured_content: res.structuredContent ?? null } } });
  } else {
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${n}`, name: `mcp__isymarket__${name}`, input: args }] } });
    emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${n}`, content: [{ type: "text", text }] }] } });
  }
}
const final = `Listo (${listed.join(",")})`;
if (codex) emit({ type: "item.completed", item: { id: "m", type: "agent_message", text: final } });
else {
  emit({ type: "assistant", message: { content: [{ type: "text", text: final }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: final });
}
await client.close();
