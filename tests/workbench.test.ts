// Agent workbench: a merchant's instruction, an agent working on the site DRAFT through four tools
// with a short-lived site:write token, and the merchant deciding what to publish.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callTool, AgyBackend, ClaudeCodeBackend, CodexBackend, FixtureBackend, NimBackend, parseAgySpec, sessionDone, workbenchFromEnv, type AgentBackend, type WorkbenchConfig } from "../src/agents/workbench";
import { openDb } from "../src/core/db";
import { createApp } from "../src/api/server";
import { harness, type Client } from "./helpers";

const SPEC = { name: "Tacos Lupe", tagline: "Los de siempre", about: "Desde 1990.", theme: "clean-commerce", contact: { whatsapp: "5512345678" } };

async function store(h: { user: (handle: string) => Promise<Client & { id: string }> }, handle = "m" + Math.random().toString(36).slice(2, 8)) {
  const u = await h.user(handle);
  const prov = await u.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Lupe" });
  const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: handle + "-tacos", ...SPEC });
  await u.call("POST", `/v1/sites/${site.json.id}/products`, { products: [{ sku: "PASTOR", name: "Taco al pastor", price_cents: 2500 }] });
  return { u, providerId: prov.json.id as string, siteId: site.json.id as string };
}
const cfg = (backends: AgentBackend[], operatorHandles: string[] = [], dbPath = ":memory:"): WorkbenchConfig => ({ backends, operatorHandles, dbPath });
async function finish(id: string) {
  await sessionDone.get(id);
}

test("workbenchFromEnv: CLI backends need operators and get an absolute database path", () => {
  const c = workbenchFromEnv({ ISYMARKET_AGENT_CODEX: "1", ISYMARKET_AGENT_AGY: "1", ISYMARKET_OPERATOR_HANDLES: "danny" } as any, "data/x.sqlite");
  expect(c.dbPath).toBe(join(process.cwd(), "data/x.sqlite"));
  expect(c.backends.map((b) => [b.id, b.operatorOnly])).toEqual([["codex", true], ["agy", true]]);
  expect(() => workbenchFromEnv({ ISYMARKET_AGENT_CLAUDE_CODE: "1" } as any, "data/x.sqlite")).toThrow(/OPERATOR_HANDLES/);
  expect(() => workbenchFromEnv({ ISYMARKET_AGENT_AGY: "1" } as any, "data/x.sqlite")).toThrow(/OPERATOR_HANDLES/);
  expect(workbenchFromEnv({} as any).backends).toEqual([]);
});

test("AgyBackend: parses account:model spec and stream-json MCP events", () => {
  expect(parseAgySpec("danny:gemini-4-neon-medium")).toEqual({ account: "danny", model: "gemini-4-neon-medium" });
  expect(parseAgySpec("gemini-4-neon-low", "herit")).toEqual({ account: "herit", model: "gemini-4-neon-low" });
  expect(AgyBackend.parse({
    event: "step_update",
    step_update: { state: "ACTIVE", step_type: "tool", tool_name: "call_mcp_tool", tool_info: { parameters: { ServerName: "isymarket", ToolName: "site_get", Arguments: {} } } },
  })).toEqual([{ kind: "tool_call", data: { name: "site_get", arguments: {} } }]);
  expect(AgyBackend.parse({
    event: "step_update",
    step_update: { state: "DONE", step_type: "tool", tool_name: "call_mcp_tool", tool_info: { parameters: { ServerName: "isymarket", ToolName: "site_get", Arguments: {} }, output: "{\"site\":{\"name\":\"Cafe\"}}" } },
  })).toEqual([{ kind: "tool_result", data: { name: "site_get", result: { site: { name: "Cafe" } }, ok: true } }]);
  expect(AgyBackend.parse({
    event: "step_update",
    step_update: { state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: {} },
  })[0]?.kind).toBe("error");
  expect(AgyBackend.parse({
    event: "result",
    result: { status: "SUCCESS", response: "Listo, tienda actualizada.\n" },
  })).toEqual([{ kind: "text", data: { text: "Listo, tienda actualizada.", final: true }, final: "Listo, tienda actualizada." }]);
});

test("config only advertises Studio to visitors when a public backend is enabled", async () => {
  for (const backends of [[], [new CodexBackend()], [new FixtureBackend()]]) {
    const h = harness(undefined, { workbench: cfg(backends) });
    try {
      const config = await h.anon.call("GET", "/v1/config");
      expect(config.json.studio_available).toBe(backends[0]?.id === "fixture");
    } finally { h.db.close(); }
  }
});

test("disabled by default: no backends, 503", async () => {
  const h = harness();
  const s = await store(h);
  expect((await s.u.call("GET", "/v1/agent/backends")).json.backends).toEqual([]);
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "fixture", task: "cambia el eslogan" });
  expect([r.status, r.json.error.code]).toEqual([503, "WORKBENCH_DISABLED"]);
});

test("fixture agent edits the draft and builds a preview; nothing is published; its token dies with the session", async () => {
  const h = harness(undefined, { workbench: cfg([new FixtureBackend()]) });
  const s = await store(h);
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "fixture", task: "eslogan: El sabor de la Roma" });
  expect(r.status).toBe(201);
  expect(r.json.status).toBe("RUNNING");
  expect(r.json.token_id).toBeUndefined();
  await finish(r.json.id);
  const done = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  expect(done.status).toBe("DONE");
  expect(done.tool_calls).toBe(3);
  expect(done.events.filter((e: any) => e.kind === "tool_call").map((e: any) => e.data.name)).toEqual(["site_get", "site_update_spec", "site_build_preview"]);
  // No preview token ever reaches the agent's context.
  expect(JSON.stringify(done.events)).not.toMatch(/spv_/);
  const site = (await s.u.call("GET", `/v1/sites/${s.siteId}`)).json;
  expect(site.spec.tagline).toBe("El sabor de la Roma");
  expect(site.status).toBe("DRAFT");
  expect(site.published_version).toBeNull();
  expect((await s.u.call("GET", `/v1/sites/${s.siteId}/versions`)).json.length).toBe(1);
  const tok = h.db.query("SELECT kind, scopes, revoked_at, provider_id FROM api_tokens WHERE label = 'workbench'").get() as any;
  expect([tok.kind, JSON.parse(tok.scopes), tok.revoked_at !== null, tok.provider_id]).toEqual(["agent", ["site:write", "ai:generate"], true, s.providerId]);
  const audit = h.db.query("SELECT type FROM events WHERE type LIKE 'agent.%' ORDER BY rowid").all();
  expect(audit).toEqual([{ type: "agent.session_started" }, { type: "agent.session_finished" }]);
  expect((await s.u.call("GET", `/v1/sites/${s.siteId}/agent-sessions`)).json[0].status).toBe("DONE");
  // The merchant publishes, not the agent.
  const v = (await s.u.call("GET", `/v1/sites/${s.siteId}/versions`)).json[0];
  expect((await s.u.call("POST", `/v1/sites/${s.siteId}/publish`, { version_id: v.id })).status).toBe(201);
});

test("who may start, see and cancel: owner only; agents never; operator-only backends hidden from merchants", async () => {
  const fakeOperatorCli = { id: "codex", model: "default", operatorOnly: true, run: async () => "x" } as AgentBackend;
  const h = harness(undefined, { workbench: cfg([new FixtureBackend(), fakeOperatorCli], ["danny"]) });
  const a = await store(h);
  const b = await store(h);
  const op = await store(h, "danny");
  expect((await a.u.call("GET", "/v1/agent/backends")).json.backends.map((x: any) => x.id)).toEqual(["fixture"]);
  expect((await op.u.call("GET", "/v1/agent/backends")).json.backends.map((x: any) => x.id)).toEqual(["fixture", "codex"]);
  expect((await a.u.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "codex", task: "hola mundo" })).status).toBe(400);
  // Another merchant's site and session: 404, never 403.
  expect((await b.u.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "fixture", task: "hola mundo" })).status).toBe(404);
  const r = await a.u.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "fixture", task: "hola mundo" });
  await finish(r.json.id);
  expect((await b.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).status).toBe(404);
  expect((await b.u.call("GET", `/v1/sites/${a.siteId}/agent-sessions`)).status).toBe(404);
  // An agent token (even the store's own) cannot start sessions: no agent spawning agents.
  const tok = await a.u.call("POST", "/v1/tokens/agent", { provider_id: a.providerId, scopes: ["site:write"] });
  const agent = h.client(tok.json.token);
  expect((await agent.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "fixture", task: "hola mundo" })).status).toBe(403);
  expect((await agent.call("GET", `/v1/agent-sessions/${r.json.id}`)).status).toBe(404);
  expect((await a.u.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "fixture", task: "x" })).status).toBe(400);
  const shortOk = await a.u.call("POST", `/v1/sites/${a.siteId}/agent-sessions`, { backend: "fixture", task: "Hola" });
  expect(shortOk.status).toBe(201);
  await finish(shortOk.json.id);
});

// ---- NIM against a local fake of the OpenAI-compatible endpoint
let script: (body: any, n: number) => Response | Promise<Response> = () => new Response("{}", { status: 500 });
const seen: Array<{ auth: string | null; body: any }> = [];
const fake = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const body = await req.json();
    seen.push({ auth: req.headers.get("authorization"), body });
    return script(body, seen.length);
  },
});
afterAll(() => fake.stop(true));
const call = (name: string, args: unknown, id = "c" + Math.random().toString(36).slice(2, 6)) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const reply = (content: string | null, tool_calls?: unknown[]) => Response.json({ choices: [{ message: { role: "assistant", content, tool_calls } }] });
const nim = () => new NimBackend("nvapi-test-key", "nvidia/test-model", `http://127.0.0.1:${fake.port}/v1`);

test("NIM: request shape, hostile tool calls are refused as data, validation holds", async () => {
  seen.length = 0;
  const h = harness(undefined, { workbench: cfg([nim()]) });
  const s = await store(h);
  let turn = 0;
  script = () => {
    turn++;
    if (turn === 1) return reply("<think>plan</think>Voy.", [call("site_get", {})]);
    if (turn === 2) return reply(null, [call("site_publish", {}), call("site_update_spec", { patch: { contact: { phone: "llámame" } } }), call("site_update_spec", "{bad")]);
    if (turn === 3) return reply(null, [call("site_update_spec", { patch: { about: "<!--<script>x</script>" } })]);
    if (turn === 4) return reply(null, [call("site_update_spec", { patch: { tagline: "Nuevo" } }), call("site_build_preview", {})]);
    return reply("Cambié el eslogan y generé la vista previa.");
  };
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "Cambia el eslogan a Nuevo" });
  await finish(r.json.id);
  const done = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  expect(done.status).toBe("DONE");
  expect(done.result).toBe("Cambié el eslogan y generé la vista previa.");
  const results = done.events.filter((e: any) => e.kind === "tool_result").map((e: any) => [e.data.name, e.data.result.error?.code ?? "ok"]);
  expect(results).toEqual([["site_get", "ok"], ["site_publish", "UNKNOWN_TOOL"], ["site_update_spec", "INVALID_REQUEST"], ["site_update_spec", "BAD_ARGUMENTS"], ["site_update_spec", "INVALID_REQUEST"], ["site_update_spec", "ok"], ["site_build_preview", "ok"]]);
  expect(done.events.find((e: any) => e.kind === "text").data.text).toBe("Voy."); // reasoning blocks stripped
  const site = (await s.u.call("GET", `/v1/sites/${s.siteId}`)).json;
  expect([site.spec.tagline, site.spec.contact.phone, site.status]).toEqual(["Nuevo", "", "DRAFT"]);
  const req = seen[0]!;
  expect(req.auth).toBe("Bearer nvapi-test-key");
  expect(req.body.model).toBe("nvidia/test-model");
  const toolNames = req.body.tools.map((t: any) => t.function.name);
  expect(toolNames).toEqual(expect.arrayContaining(["site_get", "site_update_spec", "site_set_products", "site_list_media", "site_build_preview", "site_recommend_templates", "isymarket_design", "assets_search_candidates", "document_undo", "accounting_summary"]));
  expect(toolNames.every((n: string) => /^[a-zA-Z0-9_-]+$/.test(n))).toBe(true);
  expect(toolNames).not.toContain("site_publish");
  expect(req.body.messages[1].content).toStartWith("<instruccion_del_comerciante>");
  expect(seen[1]!.body.messages.at(-1).role).toBe("tool");
});

test("NIM: a long brief and over 30 rounds of distinct work reach the final answer", async () => {
  const h = harness(undefined, { workbench: cfg([nim()]) });
  const s = await store(h);
  let round = 0;
  const task = "Panadería artesanal ".repeat(300) + "No publiques.";
  script = body => {
    if (++round === 1) expect(body.messages[1].content).toContain(task);
    return round <= 36 ? reply(null, [call("site_update_spec", { patch: { tagline: `Pan ${round}` } })]) : reply("Terminado");
  };
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task });
  await finish(r.json.id);
  const session = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  expect([session.status, session.tool_calls, session.result]).toEqual(["DONE", 36, "Terminado"]);
  expect((await s.u.call("GET", `/v1/sites/${s.siteId}`)).json.spec.tagline).toBe("Pan 36");
});

test("history rejects cycles across document reads but allows undo after a new edit", async () => {
  const h = harness(undefined, { workbench: cfg([nim()]) });
  const s = await store(h);
  const edit = (value: string) => call("document_patch", { ops: [
    { op: "node.set_text", node_id: "hero_main", field: "title", value },
  ] });
  const steps = [edit("Luna"), call("document_undo", {}), call("document_get", {}), call("document_redo", {}),
    call("document_undo", {}), edit("Trigo"), call("document_undo", {})];
  let i = 0;
  script = () => i < steps.length ? reply(null, [steps[i++]]) : reply("Listo");
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "Revisa el documento" });
  await finish(r.json.id);
  const session = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  const results = session.events.filter((e: any) => e.kind === "tool_result");
  expect(results.map((e: any) => e.data.ok)).toEqual([true, true, true, true, false, true, true]);
  expect(results[4].data.result.error.code).toBe("HISTORY_LOOP");
});

test("NIM: identical rounds without progress stop, provider errors do not leak the key", async () => {
  const h = harness(undefined, { workbench: cfg([nim()]) });
  const s = await store(h);
  script = () => reply(null, [call("site_get", {})]);
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "dale vueltas" });
  // One running session per person.
  expect((await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "otra más" })).status).toBe(409);
  await finish(r.json.id);
  const looped = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  expect([looped.status, looped.result.split(":")[0], looped.tool_calls]).toEqual(["FAILED", "AGENT_STALLED", 4]);
  expect(h.db.query("SELECT count(*) AS n FROM api_tokens WHERE label = 'workbench' AND revoked_at IS NULL").get()).toEqual({ n: 0 });

  script = () => Response.json({ error: { message: "bad key nvapi-test-key" } }, { status: 401 });
  const r2 = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "cambia algo" });
  await finish(r2.json.id);
  const failed = (await s.u.call("GET", `/v1/agent-sessions/${r2.json.id}`)).json;
  expect([failed.status, failed.result]).toEqual(["FAILED", "AGENT_BACKEND_FAILED: NIM answered 401"]);
  expect(JSON.stringify(failed)).not.toContain("nvapi-test-key");
});

test("cancel: the session stops and its token is revoked at once", async () => {
  const h = harness(undefined, { workbench: cfg([nim()]) });
  const s = await store(h);
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  script = async () => {
    await gate;
    return reply(null, [call("site_get", {})]);
  };
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "nim", task: "algo lento" });
  const delegated = await s.u.call("POST", "/v1/tokens/delegate", {});
  const delegate = h.client(delegated.json.token);
  expect((await delegate.call("GET", `/v1/sites/${s.siteId}/agent-sessions`)).status).toBe(403);
  expect((await delegate.call("GET", `/v1/agent-sessions/${r.json.id}`)).status).toBe(403);
  expect((await delegate.call("POST", `/v1/agent-sessions/${r.json.id}/cancel`)).status).toBe(403);
  expect(h.db.query("SELECT revoked_at FROM api_tokens WHERE label = 'workbench'").get()).toEqual({ revoked_at: null });
  const c = await s.u.call("POST", `/v1/agent-sessions/${r.json.id}/cancel`);
  expect(c.status).toBe(201);
  expect(h.db.query("SELECT revoked_at FROM api_tokens WHERE label = 'workbench'").get()).not.toEqual({ revoked_at: null });
  const audit = h.db.query("SELECT actor, data FROM events WHERE type = 'agent.session_cancel_requested' AND entity_id = ?").get(s.siteId) as { actor: string; data: string };
  expect([audit.actor, JSON.parse(audit.data).session_id]).toEqual([s.u.id, r.json.id]);
  release();
  await finish(r.json.id);
  expect((await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json.status).toBe("CANCELLED");
  expect((await s.u.call("POST", `/v1/agent-sessions/${r.json.id}/cancel`)).status).toBe(409);
});

test("late provider results after cancellation are discarded and large events stay readable", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const backend: AgentBackend = {
    id: "fixture", model: "test", operatorOnly: false,
    async run(ctx) {
      ctx.emit("text", { text: "x".repeat(25_000) });
      await gate;
      ctx.emit("text", { text: "must not persist" });
      return "late success";
    },
  };
  const h = harness(undefined, { workbench: cfg([backend]) });
  const s = await store(h);
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "fixture", task: "revisar inventario" });
  expect(r.status).toBe(201);
  expect(r.json.events.find((e: any) => e.kind === "text").data).toEqual({ truncated: true });
  expect((await s.u.call("POST", `/v1/agent-sessions/${r.json.id}/cancel`)).status).toBe(201);
  release();
  await finish(r.json.id);
  const done = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
  expect(done.status).toBe("CANCELLED");
  expect(done.result).toBe("");
  expect(done.events.some((e: any) => e.data.text === "must not persist")).toBe(false);
});

test("session access is denied when the merchant no longer operates the site", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const backend: AgentBackend = { id: "fixture", model: "test", operatorOnly: false, run: async () => { await gate; return "ok"; } };
  const h = harness(undefined, { workbench: cfg([backend]) });
  const s = await store(h);
  const other = await store(h);
  const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "fixture", task: "revisar inventario" });
  h.db.query("UPDATE providers SET operator_user_id = ? WHERE id = ?").run(other.u.id, s.providerId);
  expect((await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).status).toBe(404);
  expect((await s.u.call("POST", `/v1/agent-sessions/${r.json.id}/cancel`)).status).toBe(404);
  expect((await other.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).status).toBe(404);
  release();
  await finish(r.json.id);
});

test("commerce MCP rejects a foreign site even for proposal and metadata tools", async () => {
  const h = harness();
  const a = await store(h);
  const b = await store(h);
  const invoke = (siteId: string, name: string, args: Record<string, unknown>) => a.u.call(
    "POST", "/mcp/commerce",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { site_id: siteId, ...args } } },
    { accept: "application/json, text/event-stream" },
  );
  const offer = { sku: "PASTOR", name: "Taco", price_cents: 1900 };
  const own = await invoke(a.siteId, "catalog_propose_change", { offer });
  expect(own.json.result.isError).toBe(false);
  expect(own.json.result.structuredContent.mutated).toBe(false);
  for (const [name, args] of [["catalog_propose_change", { offer }], ["framework_list_profiles", {}]] as const) {
    const foreign = await invoke(b.siteId, name, args);
    expect(foreign.json.result.isError).toBe(true);
    expect(foreign.json.result.structuredContent.error.code).toBe("NOT_FOUND");
  }
});

test("agent authority ends when its issuer no longer operates the provider", async () => {
  const h = harness();
  const a = await store(h);
  const b = await store(h);
  const minted = await a.u.call("POST", "/v1/tokens/agent", { provider_id: a.providerId, scopes: ["site:write"] });
  const agent = h.client(minted.json.token);
  expect((await agent.call("GET", `/v1/sites/${a.siteId}`)).status).toBe(200);
  h.db.query("UPDATE providers SET operator_user_id = ? WHERE id = ?").run(b.u.id, a.providerId);
  expect((await agent.call("GET", `/v1/sites/${a.siteId}`)).status).toBe(404);
  const result = await agent.call("POST", "/mcp/commerce",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "framework_list_profiles", arguments: { site_id: a.siteId } } },
    { accept: "application/json, text/event-stream" });
  expect(result.json.result.isError).toBe(true);
  expect(result.json.result.structuredContent.error.code).toBe("NOT_FOUND");
});

test("low stock MCP reads only tracked offers and enforces tenant and input boundaries", async () => {
  const h = harness();
  const a = await store(h);
  const b = await store(h);
  for (const offer of [
    { sku: "LOW", name: "Poco", price_cents: 1000, track_inventory: true, stock_qty: 2 },
    { sku: "OUT", name: "Agotado", price_cents: 1000, track_inventory: true, stock_qty: 0 },
    { sku: "HIGH", name: "Suficiente", price_cents: 1000, track_inventory: true, stock_qty: 10 },
    { sku: "UNKNOWN", name: "Sin seguimiento", price_cents: 1000 },
  ]) expect((await a.u.call("POST", `/v1/sites/${a.siteId}/offers`, offer)).status).toBe(201);
  const invoke = (siteId: string, args: Record<string, unknown>) => a.u.call("POST", "/mcp/commerce",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inventory_list_low_stock", arguments: { site_id: siteId, ...args } } },
    { accept: "application/json, text/event-stream" });
  const first = (await invoke(a.siteId, { threshold: 2, limit: 1 })).json.result;
  expect(first.isError).toBe(false);
  expect(first.structuredContent.total).toBe(2);
  expect(first.structuredContent.offers.map((x: any) => x.sku)).toEqual(["OUT"]);
  const second = (await invoke(a.siteId, { threshold: 2, limit: 1, offset: 1 })).json.result;
  expect(second.structuredContent.offers.map((x: any) => x.sku)).toEqual(["LOW"]);
  expect((await invoke(a.siteId, { threshold: -1 })).json.result.isError).toBe(true);
  expect((await invoke(a.siteId, { threshold: "2" })).json.result.isError).toBe(true);
  expect((await invoke(b.siteId, { threshold: 2 })).json.result.structuredContent.error.code).toBe("NOT_FOUND");
  expect((await a.u.call("GET", `/v1/sites/${a.siteId}/offers/LOW`)).json.stock_qty).toBe(2);
});

test("inventory adjustments reject stale reviews and conflicting replays", async () => {
  const h = harness();
  const a = await store(h);
  const b = await store(h);
  const created = await a.u.call("POST", `/v1/sites/${a.siteId}/offers`, { sku: "REVIEW", name: "Producto", price_cents: 1000, track_inventory: true, stock_qty: 2 });
  const revision = created.json.revision;
  const path = `/v1/sites/${a.siteId}/inventory/adjust`;
  const body = { sku: "REVIEW", delta: 3, reason: "RESTOCK", idempotency_key: "review-1", expected_stock: 2, expected_revision: revision };
  expect((await b.u.call("POST", path, body)).status).toBe(404);
  const first = await a.u.call("POST", path, body);
  expect(first.status).toBe(201);
  expect(first.json.movement.balance_after).toBe(5);
  const replay = await a.u.call("POST", path, body);
  expect(replay.json.replayed).toBe(true);
  expect(replay.json.movement.id).toBe(first.json.movement.id);
  const modified = await a.u.call("POST", path, { ...body, delta: 4 });
  expect([modified.status, modified.json.error.code]).toEqual([409, "IDEMPOTENCY_CONFLICT"]);
  const stale = await a.u.call("POST", path, { ...body, idempotency_key: "review-2" });
  expect([stale.status, stale.json.error.code]).toEqual([409, "INVENTORY_STALE"]);
  const invalid = await a.u.call("POST", path, { ...body, idempotency_key: "review-3", expected_revision: "1" });
  expect(invalid.status).toBe(400);
  const current = await a.u.call("GET", `/v1/sites/${a.siteId}/offers/REVIEW`);
  expect(current.json.stock_qty).toBe(5);
});

test("inventory MCP preview is structured, read-only and tenant-scoped", async () => {
  const h = harness();
  const a = await store(h);
  const b = await store(h);
  const created = await a.u.call("POST", `/v1/sites/${a.siteId}/offers`, { sku: "PREVIEW", name: "Producto", price_cents: 1000, track_inventory: true, stock_qty: 2 });
  const invoke = (siteId: string, args: Record<string, unknown>) => a.u.call("POST", "/mcp/commerce", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inventory_preview_adjustment", arguments: { site_id: siteId, ...args } } }, { accept: "application/json, text/event-stream" });
  const result = (await invoke(a.siteId, { sku: "PREVIEW", delta: 3 })).json.result;
  expect(result.isError).toBe(false);
  expect(result.structuredContent).toMatchObject({ status: "SUGGESTION", current_stock: 2, proposed_stock: 5, expected_revision: created.json.revision, requires_human_approval: true, persisted: false, executed: false });
  expect((await invoke(a.siteId, { sku: "PREVIEW", delta: -3 })).json.result.isError).toBe(true);
  expect((await invoke(a.siteId, { sku: "PREVIEW", delta: "3" })).json.result.isError).toBe(true);
  expect((await invoke(b.siteId, { sku: "PREVIEW", delta: 3 })).json.result.isError).toBe(true);
  expect((await a.u.call("GET", `/v1/sites/${a.siteId}/offers/PREVIEW`)).json.stock_qty).toBe(2);
});

// ---- operator-only CLIs (Codex / Claude Code), with a fake CLI that speaks to the REAL workbench MCP server
for (const kind of ["codex", "claude-code"] as const) {
  test(`${kind}: official-CLI path over MCP, token via a file that is deleted, minimal env, no publish tool`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "isym-wb-test-"));
    try {
      // Body in an IIFE: on exit its scope (app/db/RateLimiter) is unreachable, so the finally's
      // forced GC can finalize the limiter's second sqlite connection (comment in the finally).
      await (async () => {
      const dbPath = join(dir, "db.sqlite");
      const db = openDb(dbPath);
      const fakeBin = join(dir, "fake-cli");
      const dump = join(dir, "dump.json"); // the wrapper sets it: the workbench forwards no env to CLIs
      await Bun.write(fakeBin, `#!/bin/sh\nFAKE_CLI_DUMP="${dump}" exec "${process.execPath}" run "${join(import.meta.dir, "fixtures/fake_agent_cli.ts")}" "$@"\n`);
      await Bun.$`chmod +x ${fakeBin}`;
      const backend = kind === "codex" ? new CodexBackend("default", fakeBin, 60_000) : new ClaudeCodeBackend("default", fakeBin, 60_000);
      const app = createApp(db, { devSignup: true, workbench: cfg([backend], ["danny"], dbPath) });
      const client = (token?: string): Client => ({
        token,
        call: async (method, path, body) => {
          const res = await app(new Request("http://t" + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
          return { status: res.status, json: await res.json(), headers: res.headers };
        },
      });
      const user = async (handle: string) => {
        const r = await client().call("POST", "/v1/users", { handle });
        return { ...client(r.json.token), id: r.json.user.id as string };
      };
      const s = await store({ user }, "danny");
      const r = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: kind, task: "pon el eslogan Hecho por el CLI" });
      expect(r.status).toBe(201);
      await finish(r.json.id);
      const done = (await s.u.call("GET", `/v1/agent-sessions/${r.json.id}`)).json;
      expect(done.status).toBe("DONE");
      expect(done.result).toStartWith("Listo (site_get,site_update_spec,site_set_products,site_list_media,site_build_preview");
      expect(done.result).toContain("isymarket_design");
      expect(done.result).toContain("site_recommend_templates");
      expect(done.result).not.toContain("site_publish");
      expect(done.events.filter((e: any) => e.kind === "tool_call").map((e: any) => e.data.name)).toEqual(["site_get", "site_update_spec", "site_publish", "site_build_preview"]);
      expect(JSON.stringify(done.events)).toContain("UNKNOWN_TOOL");
      expect((await s.u.call("GET", `/v1/sites/${s.siteId}`)).json.spec.tagline).toBe("Hecho por el CLI");
      expect((await s.u.call("GET", `/v1/sites/${s.siteId}`)).json.status).toBe("DRAFT");
      const d = JSON.parse(readFileSync(dump, "utf8"));
      expect(JSON.stringify(d.argv)).not.toMatch(/ism_/); // the token is never in argv
      expect(d.env.filter((k: string) => /^(ISYMARKET|PEY|ANTHROPIC|OPENAI|NVIDIA)/.test(k))).toEqual([]);
      expect(d.env.filter((k: string) => !["FAKE_CLI_DUMP", "HOME", "PATH", "PWD", "SHLVL", "_", "OLDPWD", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"].includes(k))).toEqual([]);
      expect(d.prompt_has_task).toBe(true);
      if (kind === "codex") expect(d.argv).toEqual(expect.arrayContaining(["--ignore-user-config", "--sandbox", "read-only", "--disable", "shell_tool"]));
      else expect(d.argv).toEqual(expect.arrayContaining(["--restricted", "--strict-mcp-config", "--tools", "", "--no-session-persistence"]));
      // The token was revoked and its file is gone with the scratch dir.
      expect(db.query("SELECT count(*) AS n FROM api_tokens WHERE label = 'workbench' AND revoked_at IS NULL").get()).toEqual({ n: 0 });
      expect(existsSync(join(dir, ".token"))).toBe(false);
      db.close();
      })();
    } finally {
      // createApp's RateLimiter keeps a SECOND sqlite connection to db.sqlite open (src/core/ratelimit.ts
      // limiterConnection, no close() API). On Windows that handle locks the scratch dir and the cleanup
      // rmSync fails with EBUSY, masking the test's real failure (e.g. the /bin/sh wrapper below). With the
      // body's IIFE scope gone, a forced GC finalizes that connection and releases the OS handle; the retry
      // only guards against the usual short Windows AV/indexer transients. A genuinely stuck dir still fails.
      Bun.gc(true);
      for (let i = 0; ; i++) {
        try {
          rmSync(dir, { recursive: true, force: true });
          break;
        } catch (e) {
          if (i >= 9) throw e; // a genuinely stuck dir must still fail the test
          await Bun.sleep(250);
        }
      }
    }
  }, 60_000);
}

test("Agy denies commands before launch and a policy violation fails the session and revokes its token", async () => {
  const backend = new AgyBackend("primary:gemini-4-neon-medium", join(import.meta.dir, "fixtures/agy_policy.ts"), 10_000, join(import.meta.dir, "fixtures"));
  const h = harness(undefined, { workbench: cfg([backend], ["danny"]) });
  const s = await store(h, "danny");
  const start = await s.u.call("POST", `/v1/sites/${s.siteId}/agent-sessions`, { backend: "agy", task: "ver tienda" });
  expect(start.status).toBe(201);
  await finish(start.json.id);
  const session = (await s.u.call("GET", `/v1/agent-sessions/${start.json.id}`)).json;
  expect(session.status).toBe("FAILED");
  expect(session.result).toContain("TOOL_FORBIDDEN");
  expect(JSON.stringify(session.events)).not.toContain("unexpected success");
  expect(h.db.query("SELECT COUNT(*) n FROM events WHERE type = 'agent.policy_violation'").get()).toEqual({ n: 1 });
  expect(h.db.query("SELECT COUNT(*) n FROM api_tokens WHERE label = 'workbench' AND revoked_at IS NULL").get()).toEqual({ n: 0 });
  h.db.close();
});

test("workbench checks read grants on both spellings even without the commerce MCP handler", async () => {
  const h = harness();
  try {
    const a = await store(h);
    const b = await store(h);
    const grant = await a.u.call("POST", "/v1/tokens/agent", { provider_id: a.providerId, scopes: ["site:read"], ttl_s: 300 });
    const run = (name: string, id = a.siteId) => callTool(h.db, "Bearer " + grant.json.token, id, name, {});
    for (const name of ["catalog.list", "catalog_list"]) {
      expect(await run(name)).toHaveProperty("offers");
      expect(await run(name, b.siteId)).toMatchObject({ error: { code: "NOT_FOUND" } });
    }
    for (const name of ["site_update_spec", "assets.generate_image", "catalog.propose_import", "inventory_preview_adjustment"]) {
      expect(await run(name)).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
    await a.u.call("POST", `/v1/tokens/${grant.json.token_id}/revoke`);
    expect(await run("catalog_list")).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  } finally {
    h.db.close();
  }
});
