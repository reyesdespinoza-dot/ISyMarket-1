// The diagnostic only reads line metadata. Never return keys, handles, target URLs or response bodies.
import { LINQ_API_BASE } from "./linq";

type Env = Record<string, string | undefined>;
export const LINQ_VERSION = "2026-02-03";
export function linqWebhookUrl(base: string, siteId?: string) {
  return base.replace(/\/$/, "") + "/v1/webhooks/linq" + (siteId ? "/" + siteId : "") + "?version=" + LINQ_VERSION;
}

export function configIssues(env: Env): string[] {
  const issues: string[] = [];
  if (!/^\S+$/.test(env.LINQ_API_KEY ?? "")) issues.push("Falta una LINQ_API_KEY sin espacios.");
  const raw = env.LINQ_WEBHOOK_SECRET ?? "";
  if (!/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(raw) || Buffer.from(raw.slice(6), "base64").length < 16)
    issues.push("Revisa LINQ_WEBHOOK_SECRET. Usa el secreto de firma de la suscripción.");
  if (!/^\+[1-9]\d{9,14}$/.test(env.LINQ_NUMBER ?? "")) issues.push("Revisa LINQ_NUMBER en formato internacional E.164.");
  const url = URL.parse(env.ISYMARKET_PUBLIC_URL ?? "");
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    issues.push("ISYMARKET_PUBLIC_URL debe ser el origen HTTPS público sin ruta, credenciales ni parámetros.");
  return issues;
}

type Line = { phone_number: string; line_status: string };
type Subscription = { is_active: boolean; target_url: string; subscribed_events: string[]; phone_numbers?: string[] | null };

async function lookup(key: string, resource: "phone_numbers" | "webhook-subscriptions", request: typeof fetch) {
  const response = await request(LINQ_API_BASE + "/v3/" + resource, {
    method: "GET", headers: { authorization: "Bearer " + key }, redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("HTTP_" + response.status);
  }
  return response.json();
}

export async function remoteIssues(env: Env, request: typeof fetch = fetch): Promise<string[]> {
  const problems = configIssues(env);
  if (problems.length) return problems;
  try {
    const lines = await lookup(env.LINQ_API_KEY!, "phone_numbers", request) as { phone_numbers: Line[] };
    const line = lines.phone_numbers.find(l => l.phone_number === env.LINQ_NUMBER);
    if (!line) return ["La cuenta de Linq no tiene asignada la línea configurada."];
    if (line.line_status !== "ACTIVE") return ["Linq no confirma el estado ACTIVE de la línea."];
    const data = await lookup(env.LINQ_API_KEY!, "webhook-subscriptions", request) as { subscriptions: Subscription[] };
    const target = new URL(linqWebhookUrl(env.ISYMARKET_PUBLIC_URL!));
    const matches = data.subscriptions.filter(s => {
      const u = URL.parse(s.target_url);
      return s.is_active === true && s.subscribed_events.includes("message.received") &&
        u?.origin === target.origin && u.pathname === target.pathname;
    });
    if (matches.length !== 1) return [matches.length ? "Hay suscripciones duplicadas para el número compartido." :
      "Falta una suscripción activa a message.received para /v1/webhooks/linq."];
    const sub = matches[0]!;
    if (new URL(sub.target_url).href !== target.href)
      problems.push("Revisa la URL de destino y la versión " + LINQ_VERSION + " del webhook.");
    if (sub.phone_numbers?.length !== 1 || sub.phone_numbers[0] !== env.LINQ_NUMBER)
      problems.push("Configura el filtro de la suscripción para recibir solo la línea compartida.");
    return problems;
  } catch (err) {
    if (err instanceof Error && /^HTTP_40[13]$/.test(err.message))
      return ["Linq rechazó el acceso. Verifica la clave y sus permisos de lectura."];
    return ["No se pudo verificar el estado de la línea y la suscripción con Linq."];
  }
}

// A key may belong to another application. Inventory never assumes its signing secret is ours.
export async function inspectRouting(env: Env, request: typeof fetch = fetch) {
  const key = env.LINQ_API_KEY;
  if (!key || /\s/.test(key)) throw new Error("Hace falta LINQ_API_KEY.");
  try {
    const lines = await lookup(key, "phone_numbers", request) as { phone_numbers: Line[] };
    const data = await lookup(key, "webhook-subscriptions", request) as { subscriptions: Subscription[] };
    return lines.phone_numbers.map((line, index) => {
      const routes = data.subscriptions.filter(s => s.is_active === true &&
        s.subscribed_events.includes("message.received") &&
        (!s.phone_numbers?.length || s.phone_numbers.includes(line.phone_number)));
      const market = routes.filter(s => URL.parse(s.target_url)?.pathname === "/v1/webhooks/linq");
      return {
        index: index + 1, active: line.line_status === "ACTIVE",
        market: market.length, other: routes.length - market.length,
        allNumbers: routes.filter(s => !s.phone_numbers?.length).length,
      };
    });
  } catch {
    throw new Error("Linq no permitió consultar las líneas y suscripciones o devolvió una respuesta inesperada.");
  }
}
