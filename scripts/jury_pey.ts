import { HttpPeyClient, PeyError } from "../src/payments/pey_client";

// A status check never activates live payments or copies credentials into Studio.
const descriptions = {
  ACTIVE: "La cuenta de Pey está activa.",
  PENDING: "Pey recibió la cuenta y aún no inicia el registro.",
  PROCESSING: "El registro de CoDi sigue en proceso.",
  ERROR: "Pey informó un error de registro. Consulta los detalles en el portal de Pey.",
};
const failure = (message:string) => ({ok:false, message});
const mismatch = "Pey no encontró esa cuenta con esta API key. Comprueba el bankAccountId y que la clave esté vinculada a esa cuenta CoDi.";

const isUserId = (value:string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const keyProblem = (key:string) => {
  if (isUserId(key)) return failure("Parece el ID de Usuario de Ajustes. Copia tu API key en Desarrollador.");
  if (!/^[\x21-\x7e]{1,2048}$/.test(key) || /^\d{18}$/.test(key.replace(/-/g,"")))
    return failure("Pega únicamente la API key de Pey, sin el prefijo Bearer ni espacios internos.");
};

// Explicit key-only check. The endpoint identifies the key from the Authorization header.
// Discard the response stream without parsing, persisting or returning any transaction data.
export async function verifyPeyKey(rawKey: unknown) {
  const key = typeof rawKey === "string" ? rawKey.trim() : "";
  const problem = keyProblem(key);
  if (problem) return problem;
  try {
    const response = await fetch("https://api.pey.mx/transaction/api-key", {
      method:"GET", headers:{authorization:"Bearer "+key, accept:"application/json"},
      redirect:"error", cache:"no-store", signal:AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    if (response.status === 200 && /^application\/json\b/i.test(response.headers.get("content-type") ?? "")) {
      return {ok:true, status:"KEY_ACCEPTED", message:"Pey aceptó la API key. El estado bancario sigue sin comprobarse. La demo continúa en simulación."};
    }
    if ([401,403].includes(response.status)) return failure("Pey rechazó la API key. Revisa la clave y sus permisos en Desarrollador.");
    if (response.status === 429) return failure("Pey alcanzó el límite de consultas. Espera antes de reintentar.");
    return failure("Pey no confirmó el acceso. Comprueba la clave o vuelve a intentarlo más tarde.");
  } catch {
    return failure("No se pudo contactar a Pey. Comprueba tu conexión y vuelve a intentarlo.");
  }
}

export async function verifyPey(rawKey: unknown, rawId: unknown) {
  const id = typeof rawId === "string" ? rawId.replace(/[\s\u200B]+/g,"") : "";
  const key = typeof rawKey === "string" ? rawKey.trim() : "";
  if (id.length === 36) return failure("Parece el ID de Usuario de Ajustes. Para revisar la cuenta CoDi necesitas el bankAccountId de 26 caracteres. También puedes probar solo la API key.");
  // Only the bank account ULID can enter the URL. Never send a pasted CLABE or API key as an ID.
  if (/^\d{18}$/.test(id.replace(/-/g,""))) return failure("Parece una CLABE. Busca el ID de cuenta de Pey (bankAccountId) de 26 caracteres.");
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(id)) return failure("Revisa el ID de cuenta de Pey. Debe tener 26 caracteres (ULID).");
  const problem = keyProblem(key);
  if (problem) return problem;
  if (key===id) return failure("Copia la API key de Desarrollador en el campo de la clave.");
  try {
    const account = await new HttpPeyClient(key).getBankAccount(id);
    if (!account) return failure(mismatch);
    const status = account.codiStatus.toUpperCase();
    if (account.id.toUpperCase() !== id.toUpperCase() || !Object.hasOwn(descriptions,status))
      return failure("La respuesta de Pey no permite confirmar el estado de esta cuenta.");
    return {ok:true, status, message:descriptions[status as keyof typeof descriptions] + " La demo sigue en simulación."};
  } catch (error) {
    // Do not reflect provider response bodies, account details or tokens.
    if (error instanceof PeyError) {
      switch (error.httpStatus) {
        case 400: return failure("Pey rechazó el identificador. Copia el bankAccountId de la cuenta CoDi.");
        case 401:
        case 403: return failure("Pey rechazó la API key. Revisa la clave y sus permisos en Desarrollador.");
        case 404: return failure(mismatch);
        case 429: return failure("Pey alcanzó el límite de consultas. Espera un momento antes de reintentar.");
        case null: return failure("No se pudo contactar a Pey. Comprueba tu conexión y vuelve a intentarlo.");
        case 200: return failure("Pey devolvió una respuesta incompleta. Vuelve a intentarlo más tarde.");
      }
    }
    return failure("Pey no pudo completar la consulta. Vuelve a intentarlo más tarde.");
  }
}

if (import.meta.main) {
  const result = process.argv[2] === "--solo-clave" ? await verifyPeyKey(process.env.PEY_API_KEY)
    : await verifyPey(process.env.PEY_API_KEY,process.env.PEY_ACCOUNT_ID);
  console.log(result.message);
  if (!result.ok) process.exitCode = 1;
}
