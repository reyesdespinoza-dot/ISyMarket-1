// Check the shared line without opening the database or starting the background worker.
import { configIssues, inspectRouting, remoteIssues } from "../src/channels/linq_readiness";

const args = process.argv.slice(2);
if (args.length > 1 || args.some(arg => !["--inspect", "--online"].includes(arg))) {
  console.error("Uso · bun scripts/linq_check.ts [--inspect | --online]");
  process.exitCode = 2;
} else if (args.includes("--inspect")) {
  try {
    const lines = await inspectRouting(process.env);
    if (!lines.length) console.log("Linq no muestra líneas asignadas.");
    for (const line of lines) {
      console.log(`Línea ${line.index} · ${line.active ? "activa" : "sin confirmar"} · rutas de entrada de ISyMarket ${line.market} · otras ${line.other} · sin filtro ${line.allNumbers}`);
      if (line.other) console.log("Hay otros destinos para esta línea. Revisa el uso compartido antes de activar ISyMarket.");
    }
  } catch {
    console.error("No se pudo consultar Linq. Revisa LINQ_API_KEY y los permisos de lectura.");
    process.exitCode = 1;
  }
} else {
  const online = process.argv.includes("--online");
  const issues = online ? await remoteIssues(process.env) : configIssues(process.env);
  console.log(online ? "Linq · revisión de la línea compartida" : "Linq · revisión local sin red");
  for (const issue of issues) console.error("• " + issue);
  if (issues.length) process.exitCode = 1;
  else if (online) console.log("Línea activa y suscripción compatible. Aún falta comprobar la entrega y firma de un evento real.");
  else console.log("Formato válido. Usa --online para consultar la línea y la suscripción.");
}
console.log("No se envió ningún mensaje ni se modificó la configuración.");
