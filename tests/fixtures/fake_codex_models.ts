// Model metadata and bounded fake image generation for Codex app-server tests.
import { createInterface } from "node:readline";
const reply = (id: number, result: object) => console.log(JSON.stringify({ id, result }));
const notify = (method: string, params: object) => console.log(JSON.stringify({ method, params }));
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let ready = false;
let threadId = "";
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (request.method === "initialize") reply(request.id, {});
  else if (request.method === "initialized") ready = true;
  else if (request.method === "model/list" && ready && request.params.includeHidden === false) {
    const names = ["6.3-Astra", "6.2-Sol", "6.2-Astra", "6.1-Terra", "6.1-Sol", "6-Astra", "6-Sol", "6-Luna", "5.6-Luna"];
    const data = names.map(name => ({
      id: "gpt-" + name.toLowerCase(), displayName: "GPT-" + name, hidden: false,
      isDefault: name === "6.2-Sol", defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "persistent", "ultra"].map(reasoningEffort => ({ reasoningEffort })),
    }));
    reply(request.id, { data: [...data, { id: "internal", hidden: true }, { id: "--invalid", hidden: false }] });
    break;
  } else if (request.method === "modelProvider/capabilities/read" && ready) {
    reply(request.id, { imageGeneration: true });
  } else if (request.method === "thread/start" && ready) {
    threadId = "thread-test-1234";
    reply(request.id, { thread: { id: threadId } });
  } else if (request.method === "turn/start" && ready && request.params?.threadId === threadId) {
    reply(request.id, { turn: { id: "turn-1" } });
    notify("item/completed", { threadId, item: { type: "imageGeneration", status: "completed", result: PNG_1X1 } });
    notify("turn/completed", { threadId });
    break;
  } else process.exit(1);
}
