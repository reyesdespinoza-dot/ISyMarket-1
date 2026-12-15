/**
 * Reconstruye el catálogo de códigos postales desde la fuente oficial:
 * Correos de México — Servicio Postal Mexicano (Sepomex).
 *   https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx
 *
 * Baja el TXT de cada uno de los 32 estados (postback ASP.NET con __VIEWSTATE),
 * y reduce el catálogo a `cp|municipio|c_estado` (una fila por CP; el CP es la
 * zona, nunca una dirección exacta). También genera `src/web/zonas_mx.js`
 * (estados + municipios) para que el recorrido funcione sin servidor.
 *
 * Uso:  bun run scripts/build_cp_catalog.ts
 * La catálogo congelado vive en src/data/cp_catalog.txt (685 KB, UTF-8);
 * este script sólo hace falta para actualizarlo cuando Sepomex publique cambios.
 */

const BASE = "https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx";
const STATES = [
  "01", "02", "03", "04", "05", "06", "07", "08", "09", "10",
  "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
  "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32",
];

/** Estados según el propio formulario oficial (cboEdo), con su clave INEGI. */
export const STATE_NAMES: Record<string, string> = {
  "01": "Aguascalientes", "02": "Baja California", "03": "Baja California Sur",
  "04": "Campeche", "05": "Coahuila de Zaragoza", "06": "Colima", "07": "Chiapas",
  "08": "Chihuahua", "09": "Ciudad de México", "10": "Durango", "11": "Guanajuato",
  "12": "Guerrero", "13": "Hidalgo", "14": "Jalisco", "15": "México",
  "16": "Michoacán de Ocampo", "17": "Morelos", "18": "Nayarit", "19": "Nuevo León",
  "20": "Oaxaca", "21": "Puebla", "22": "Querétaro", "23": "Quintana Roo",
  "24": "San Luis Potosí", "25": "Sinaloa", "26": "Sonora", "27": "Tabasco",
  "28": "Tamaulipas", "29": "Tlaxcala", "30": "Veracruz de Ignacio de la Llave",
  "31": "Yucatán", "32": "Zacatecas",
};

interface CookieJar { cookie: string }

async function page(jar: CookieJar): Promise<string> {
  const res = await fetch(BASE, { headers: jar.cookie ? { cookie: jar.cookie } : {} });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) jar.cookie = setCookie.split(";")[0]!;
  return await res.text();
}

async function downloadState(edo: string, jar: CookieJar): Promise<string> {
  const html = await page(jar);
  const vs = /name="__VIEWSTATE" id="__VIEWSTATE" value="([^"]+)"/.exec(html)?.[1];
  const ev = /name="__EVENTVALIDATION" id="__EVENTVALIDATION" value="([^"]+)"/.exec(html)?.[1];
  if (!vs || !ev) throw new Error(`no viewstate (estado ${edo})`);
  const body = new URLSearchParams({
    __VIEWSTATE: vs,
    __VIEWSTATEGENERATOR: "BE1A6D2E",
    __EVENTVALIDATION: ev,
    cboEdo: edo,
    rblTipo: "txt",
    "btnDescarga.x": "12",
    "btnDescarga.y": "8",
  });
  const res = await fetch(BASE, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(jar.cookie ? { cookie: jar.cookie } : {}) },
    body: body.toString(),
  });
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 2000) throw new Error(`descarga sospechosamente corta (estado ${edo}, ${bytes.length} bytes)`);
  // El servidor declara iso-8859-1 pero el cuerpo llega en UTF-8; decodificamos con
  // detección: UTF-8 estricto primero, Latin-1 como respaldo.
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

/** Filas (cp, municipio, c_estado) deduplicadas de todo el país, ordenadas por CP. */
export async function buildRows(): Promise<string[]> {
  const jar: CookieJar = { cookie: "" };
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const edo of STATES) {
    const txt = await downloadState(edo, jar);
    let n = 0;
    for (const line of txt.split("\n")) {
      const t = line.trim();
      if (!/^\d{5}\|/.test(t)) continue;
      const f = t.split("|");
      if (f.length < 8) continue;
      const cp = f[0]!, mun = (f[3] ?? "").trim(), cEdo = f[7] ?? "";
      if (!mun) continue;
      const key = `${cp}|${mun}|${cEdo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(key);
      n++;
    }
    console.error(`estado ${edo} -> ${n} filas`);
  }
  return rows.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function zonasFromRows(rows: string[]): string {
  const munis = new Map<string, Set<string>>();
  for (const row of rows) {
    const [, mun, cEdo] = row.split("|");
    if (!mun || !cEdo) continue;
    if (!munis.has(cEdo)) munis.set(cEdo, new Set());
    munis.get(cEdo)!.add(mun);
  }
  const states = Object.entries(STATE_NAMES).map(([id, label]) => ({
    id,
    label,
    municipios: [...(munis.get(id) ?? new Set())].sort((a, b) => a.localeCompare(b, "es")),
  }));
  return `// ISyMarket — estados y municipios de México, derivados del Catálogo Nacional de
// Códigos Postales de Correos de México (fuente oficial, ver scripts/build_cp_catalog.ts).
// Generado: no editar a mano. Sirve de respaldo sin servidor para «No sé mi código postal».
export const ZONAS_MX = ${JSON.stringify(states, null, 0)};
`;
}

if (import.meta.main) {
  const rows = await buildRows();
  const root = import.meta.dir + "/../";
  const dataPath = `${root}src/data/cp_catalog.txt`;
  const zonasPath = `${root}src/web/zonas_mx.js`;
  await Bun.write(dataPath, rows.join("\n") + "\n");
  await Bun.write(zonasPath, zonasFromRows(rows));
  console.error(`TOTAL: ${rows.length} filas -> ${dataPath}`);
}
