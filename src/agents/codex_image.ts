import { spawn } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { MAX_IMAGE_BYTES } from "../commerce/assets";
import { uploadSiteMedia } from "../commerce/sites";
import { authenticate } from "../core/auth";
import { MarketError } from "../core/util";
import type { RunCtx } from "./workbench";

const unavailable = () => new MarketError(502, "IMAGE_UNAVAILABLE", "Codex no devolvió una imagen compatible. Revisa tu plan o prueba otro modelo. Puedes buscar una foto con licencia.");

// Only accept the official completed item. Never interpret a path in model text,
// follow a link outside this ephemeral thread, or log the base64 / profile path.
export function codexImageBytes(item: any, home: string, thread: string) {
  if (item?.type !== "imageGeneration" || item.status !== "completed" || item.failure) throw unavailable();
  if (typeof item.result === "string" && item.result) {
    if (item.result.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw unavailable();
    return Buffer.from(item.result, "base64");
  }
  if (!/^[a-z0-9-]{8,64}$/i.test(thread) || typeof item.savedPath !== "string") throw unavailable();
  const dir = join(home, "generated_images", thread);
  const path = item.savedPath;
  if (dirname(path) !== dir || !/\.(png|jpe?g|webp)$/i.test(path) || realpathSync(path) !== path) throw unavailable();
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_IMAGE_BYTES) throw unavailable();
  return readFileSync(path);
}

// Separate human-requested one-image turn. No tools from ISyMarket, store
// history, shell access, host account fallback, NIM grants, or publication.
export async function generateCodexImage(ctx: RunCtx & { profileEnv: Record<string,string> }, bin: string, check: () => void) {
  const env = ctx.profileEnv;
  ctx.countCall();
  ctx.emit("tool_call", { name: "codex_image", arguments: {} });
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    if (ctx.signal.aborted) return reject(unavailable());
    const child = spawn(bin, ["app-server", "--listen", "stdio://", "-c", 'forced_login_method="chatgpt"',
      "-c", 'cli_auth_credentials_store="file"', "--enable", "image_generation", "--disable", "shell_tool",
      "--disable", "unified_exec", "-c", 'web_search="disabled"'],
      { cwd: env.HOME, env, stdio: ["pipe", "pipe", "ignore"] });
    let finished = false, buffer = "", thread = "";
    const stop = () => finish();
    const timeout = setTimeout(stop, 240_000);
    function finish(result?: Buffer) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      ctx.signal.removeEventListener("abort", stop);
      child.stdin.end();
      if (child.exitCode === null) child.kill();
      if (result?.length) resolve(result);
      else reject(unavailable());
    }
    ctx.signal.addEventListener("abort", stop, { once: true });
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    child.on("error", stop);
    child.on("close", stop);
    child.stdin.on("error", stop);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      buffer += chunk;
      if (buffer.length > MAX_IMAGE_BYTES * 2) return stop();
      let end;
      while (!finished && (end = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0,end);
        buffer = buffer.slice(end+1);
        try {
          const msg = JSON.parse(line);
          if (msg.error || (msg.method && msg.id != null)) return stop();
          if (msg.id === 1) {
            send({ method: "initialized" });
            send({ id: 2, method: "modelProvider/capabilities/read", params: {} });
          } else if (msg.id === 2) {
            if (!msg.result?.imageGeneration) return stop();
            send({ id: 3, method: "thread/start", params: { ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
              model: ctx.modelOverride, config: { mcp_servers: {} },
              developerInstructions: "Genera exactamente una imagen original con image_gen. Solo imagen PNG o JPEG de hasta 1024 por 1024. No uses otras herramientas ni leas archivos." } });
          } else if (msg.id === 3) {
            thread = msg.result?.thread?.id;
            if (!thread) return stop();
            send({ id: 4, method: "turn/start", params: { threadId: thread, input: [{ type: "text", text: ctx.task }] } });
          } else if (thread && msg.params?.threadId === thread) {
            if (msg.method === "item/completed" && msg.params.item?.type === "imageGeneration")
              return finish(codexImageBytes(msg.params.item, env.CODEX_HOME!, thread));
            if (msg.method === "turn/completed") return stop();
          }
        } catch { return stop(); }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "isymarket_studio", version: "1" }, capabilities: { experimentalApi: true } } });
  });
  check();
  if (ctx.signal.aborted) throw unavailable();
  const media = uploadSiteMedia(ctx.db, authenticate(ctx.db, ctx.authz), ctx.siteId, {
    bytes, filename: "ilustracion-gpt", role: "product",
  });
  const title = "Ilustración generada con GPT";
  ctx.emit("tool_result", { name: "codex_image", ok: true, result: {
    generated: true, query: title, candidates: [{
      candidate_id: media.id, local_media: true, source_url: media.url,
      title, alt_text: title, license_code: "IA", publishable: true,
      attribution_text: "Ilustración de referencia. Comprueba que representa lo que vendes.",
    }],
  } });
  return "Guardé la ilustración en tus imágenes. Elige dónde usarla en el borrador.";
}
