// Interactive local helper. Provider credentials always stay with the native CLI.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { openDb } from "../src/core/db";
import { clients, clientEnv, confirmLocal, pendingProfile, profilePath } from "../src/agents/local_accounts";

async function main() {
  process.umask(0o077);
  const dbPath = process.env.ISYMARKET_DB || join(process.env.XDG_DATA_HOME || join(process.env.HOME!, ".local/share"), "isymarket/codia-local/studio.sqlite");
  const profile = process.argv[2] || "";
  const home = profilePath(dbPath, profile);
  if (!await Bun.file(dbPath).exists()) throw new Error("Abre Studio local y solicita un vínculo.");
  const db = openDb(dbPath);
  const { provider, handle } = pendingProfile(db, profile);
  const client = clients[provider];
  const bin = Bun.which(provider);
  if (!bin) throw new Error("Instala el cliente oficial y vuelve a intentarlo.");
  console.log("CoDiA Diseñador · " + client.label + " · @" + handle);
  console.log("Continúa solo si solicitaste la conexión en esta computadora.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question("Código de seis caracteres que muestra Studio: ");
  prompt.close();
  if (answer.trim().toLowerCase() !== profile.slice(-6)) throw new Error("Código incorrecto.");
  pendingProfile(db, profile);
  mkdirSync(join(home, ".."), { mode: 0o700, recursive: true });
  mkdirSync(home, { mode: 0o700 });
  const env = clientEnv(home, true);
  if (provider === "agy") env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
  for (const key of ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "GROK_HOME"]) mkdirSync(env[key]!, { mode: 0o700 });
  if (provider === "agy") mkdirSync(join(home, ".gemini", "antigravity-cli"), { mode: 0o700, recursive: true });
  const login = Bun.spawn([bin, ...client.login], { cwd: home, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  if (await login.exited !== 0) throw new Error("El cliente oficial no confirmó el inicio de sesión.");
  if (provider === "agy") {
    const status = Bun.spawn([bin, "login", "--status"], { cwd: home, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    if (await status.exited !== 0) throw new Error("Antigravity no confirmó la sesión en este perfil.");
  }
  confirmLocal(db, profile);
  console.log("Cuenta vinculada. Regresa a Studio.");
}

try { await main(); } catch (e) {
  console.error(e instanceof Error && !("errno" in e) ? e.message : "Vuelve a iniciar la conexión en Studio.");
  process.exitCode = 1;
}
