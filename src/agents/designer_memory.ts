import type { DB } from "../core/db";

// Never replay a previous model's tool calls, full tool results, or system messages.
// Project completed turns from the authoritative journal, even after a server restart.
const clean = (value: string, limit: number) => value
  .replace(/(?:https?:\/\/|data:|\/preview\/)[^\s)]+/gi, "[enlace]")
  .replace(/(?:Bearer\s+|(?:ism_|sk-|gh[pousr]_|whsec_|nvapi-|xai-))[\w./+=-]{6,}/gi, "[credencial]")
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[() .-]*){10,}/gi, "[dato privado]")
  .slice(0, limit);

export function designerMemory(db: DB, userId: string, siteId: string) {
  const turns = db.query(`SELECT id,task,result FROM agent_sessions
    WHERE user_id=? AND site_id=? AND status='DONE' ORDER BY rowid DESC LIMIT 6`)
    .all(userId, siteId) as { id: string; task: string; result: string }[];
  const events = db.query(`SELECT kind,data FROM agent_events WHERE session_id=?
    AND kind IN ('tool_call','tool_result') ORDER BY seq LIMIT 60`);
  const history = [];
  let remaining = 6000;
  for (const turn of turns) {
    const calls: { name: string; outcome: string; fields?: string[]; revision?: number }[] = [];
    const byId = new Map<string, (typeof calls)[number]>();
    for (const event of events.all(turn.id) as {kind: string; data: string}[]) {
      const data = JSON.parse(event.data);
      if (event.kind === "tool_call") {
        const name = typeof data.name === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(data.name) ? data.name : "otra";
        const patch = data.arguments?.patch;
        const fields = name === "site_update_spec" && patch && typeof patch === "object"
          ? Object.keys(patch).filter(k => /^(name|tagline|theme|accent|palette|animations|about|faq|shipping|contact|logo_url)$/.test(k)) : undefined;
        const call = { name, fields, outcome: "sin confirmar" };
        calls.push(call);
        if (typeof data.call_id === "string") byId.set(data.call_id, call);
      } else {
        const call = data.call_id ? byId.get(data.call_id) : calls.find(c => c.outcome === "sin confirmar" && (!data.name || c.name === data.name));
        if (!call || data.truncated) continue;
        let result = Array.isArray(data.result) ? data.result[0]?.text : data.result;
        if (typeof result === "string") {
          try { result = JSON.parse(result); } catch { result = null; }
        }
        if (data.ok === false || result?.error || result?.ok === false) call.outcome = "error";
        else if (result != null || data.ok === true) call.outcome = "ok";
        if (Number.isSafeInteger(result?.revision)) call.revision = result.revision;
      }
    }
    const item = { pedido: clean(turn.task, 380), respuesta: clean(turn.result, 480), herramientas: calls.slice(-8) };
    remaining -= JSON.stringify(item).length;
    if (remaining < 0) break;
    history.unshift(item);
  }
  if (!history.length) return "";
  const encoded = JSON.stringify(history).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  return "<historial_solo_datos>\n" + encoded + "\n</historial_solo_datos>";
}
