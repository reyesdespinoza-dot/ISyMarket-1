# Enlace permanente · Netlify primero, Vercel solo demo

Abre **Mi tienda → Ver mi tienda en internet**. El primer QR y **Compartir enlace** llevan a [Horno de Miga](https://hornodemiga.netlify.app/). El menú sigue recibiendo pedidos de práctica aunque el iPhone esté bloqueado. Si está pausado, usa **Publicar en internet → Publicar con enlace permanente**. Los pedidos llegan a **Pedidos** cuando abres ISyMarket, con el mismo folio que vio el cliente (desde #10001). Debajo sigue la opción **En vivo desde este iPhone**, que no cambió.

**Solo para pedidos de práctica.** Esta demo vincula un iPhone a una sola tienda. No hay registro de otros comercios ni conexión OAuth de usuarios. Comparte solo el menú de ejemplo. Los dos enlaces públicos de la demo usan el mismo menú y la misma bandeja. Pausar o publicar cambia ambos. La tienda en vivo y la de Wi-Fi funcionan por separado.

## Comprobar un pedido sin PC

1. Bloquea el iPhone. Abre la tienda de Netlify desde otro celular y agrega dos cafés y una concha.
2. Con los precios iniciales verás $75.00. Toca **Enviar pedido** y guarda el número del comprobante de práctica.
3. Vuelve a abrir ISyMarket. En **Pedidos** toca **Actualizar** y busca ese folio. Si ya hay 30 pedidos pendientes, completa uno y vuelve a actualizar. Repetir la sincronización conserva el mismo folio.
4. Editar un producto solo cambia la copia local hasta que pulses **Publicar cambios**. El teléfono envía los nombres, precios y fotos disponibles, además del nombre y descripción del negocio. No hace falta volver a desplegar la página.

| Pieza | Qué hace |
|---|---|
| Netlify · `hornodemiga.netlify.app` | Primera opción. Sirve la página del cliente. El uso está sujeto a los [créditos del plan](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/). |
| Vercel · `hornodemiga.vercel.app` | Solo demo personal. El plan Hobby no es para uso comercial. La app no lo ofrece. |
| Worker `isymarket-permanente` | Guarda el menú publicado y los pedidos mientras el iPhone no está. Revisa el origen de las solicitudes del navegador. El comprador no está autenticado. |
| `Permanente.swift` | Firma cada cambio con la llave del llavero del iPhone (la misma de `EnVivo.swift`) y trae los pedidos cada 15 s con la app abierta. |

## Avisos del comercio

Para activar y desactivar avisos, sigue [Cuenta y avisos](../GUIA.md#cuenta-y-avisos-de-pedidos). El perfil de la app solo vive en el dispositivo. Vincular avisos no da acceso al menú privado del vendedor ni permite administrar pedidos.

El teléfono firma la solicitud de un código de un solo uso. El código dura diez minutos y nunca viaja en la URL. Solo la página de Avisos lo intercambia por una suscripción Web Push. El servidor almacena un destino por tienda. Los códigos y destinos son privados y deben quedar fuera de registros y capturas. Al revocar se invalidan el destino, los códigos y los avisos pendientes.

Cada alta envía un mensaje de comprobación. Para los pedidos, la misma transacción que guarda el pedido encola su folio una sola vez. Una alarma del objeto durable cifra y envía cada aviso. Se reintentan errores temporales, con tres reintentos como máximo. Un destino vencido se desactiva. El aviso no tiene autoridad para marcar pagos ni entregas.

Instala las dependencias del Worker con `bun --no-env-file install --cwd movil/permanente --frozen-lockfile --ignore-scripts`. El secreto de Cloudflare `WEB_PUSH` contiene un JSON VAPID con `publicKey` (P-256 sin comprimir), `privateKey` (escalar de 32 bytes), ambas en base64url, y `subject` (URL HTTPS de contacto). Usa `wrangler secret put WEB_PUSH --config movil/permanente/wrangler.toml` solo al configurar una tienda nueva. Rotar esa clave implica volver a suscribir el navegador. La página disponible en `/avisos/` solo recibe la clave pública. Mantén su service worker dentro de esa ruta para que no controle el menú de clientes.

## Preparar y desplegar la página

Para actualizar la interfaz web, ejecuta este comando desde la raíz del repositorio con una carpeta de salida nueva.

```bash
bun --no-env-file movil/permanente/sitio.js sitio-03
```

Por defecto, el generador crea los archivos de Netlify `_redirects` y `_headers` a partir de la configuración compartida de rutas. Para la demo personal de Vercel, usa otro directorio y agrega `vercel` al final del comando. En ambos casos `/menu.json` y `/pedido` van al Worker. Despliega la carpeta estática en el proyecto de Netlify con la cuenta del operador. Si usas la API con ZIP, coloca los archivos en la raíz del ZIP, incluye `_redirects` y `_headers` y excluye `vercel.json`.

```bash
bunx netlify-cli deploy --prod --dir data/caja-movil/permanente/sitio-03 --site hornodemiga
```

Si el enlace responde **401** con una página de inicio de sesión de Netlify, el sitio tiene activado el acceso protegido para visitantes. Revisa [Project configuration → General → Visitor access → Project visibility](https://docs.netlify.com/manage/security/secure-access-to-sites/project-visibility/) solo para el proyecto de demostración. Ante un 404 en `/menu.json`, comprueba que Netlify procesó las cuatro reglas de `_redirects`.

El Worker se despliega con `wrangler deploy --keep-vars --config movil/permanente/wrangler.toml --var PHONE_ID:<huella>`. Usa la misma huella que el Worker en vivo. Si falta, se rechaza todo cambio del iPhone. Para un dominio propio futuro verifica su propiedad en Netlify, configura DNS y HTTPS, añade el host en `CUSTOM_HOST` y, cuando la URL funcione, usa ese host como `PUBLIC_HOST` para el QR. Conserva el anterior en `CUSTOM_HOST` si quieres que siga aceptando pedidos.

## Pruebas locales

```bash
python3 movil/permanente/probar.py node "$WRANGLER_JS"
python3 movil/permanente/probar_app.py
```

```text
OK · firma, repetición, menú publicado, pedidos con folio, recepción en el teléfono y pausa
OK · Netlify primero, publicar, pedido adoptado, cambios sin publicar, compartir y pausa
```

La primera levanta el Worker con Wrangler 4.123.0 y una llave temporal, firma igual que `Permanente.swift` y pasa los pedidos guardados por `adopt()` de `negocio.js`. La segunda usa Playwright con un puente de iOS simulado. Si Playwright pide otro navegador, define `CHROMIUM_PATH`. Ninguna de las dos prueba físicamente el iPhone.

## Señales y soluciones

| Señal | Qué revisar |
|---|---|
| «Este iPhone no está autorizado» | La huella del iPhone no coincide con `PHONE_ID` del Worker permanente. |
| «La tienda cambió en otro momento» | Otra publicación ocurrió antes. Vuelve a intentarlo. |
| «Tienes cambios sin publicar» | Editaste el menú. El enlace muestra el anterior hasta que tocas **Publicar cambios**. |
| Menú 503 | La tienda está pausada. |
| Pedido 409 o 429 | Cambió el menú o se superó el límite de solicitudes. Revisa el folio antes de repetir. |
