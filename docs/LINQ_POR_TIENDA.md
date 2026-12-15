# Linq por tienda en ISyMarket: diseño corto

Implementación del 12 de diciembre de 2026. La [guía de prueba](../GUIA.md#probar-pedidos-por-imessage-con-linq) reproduce el flujo sin credenciales. Las pruebas usan adaptadores simulados. El tráfico con Linq y los cobros de producción quedan sin verificar.

## Configuración del servidor

- `LINQ_MODE=off` es el valor predeterminado. En Pages estáticas el canal permanece fuera de la interfaz. El servidor con `LINQ_MODE=fixture` usa un emisor local. Con `PEY_MODE=fixture` usa pagos simulados. Para firmar entradas de prueba proporciona `LINQ_WEBHOOK_SECRET`. La demo ya genera sus propias claves en memoria.
- Para operar una línea real se requieren `LINQ_MODE=live`, `LINQ_NUMBER` en formato E.164, `LINQ_API_KEY`, `LINQ_WEBHOOK_SECRET` e `ISYMARKET_PUBLIC_URL` con HTTPS. Usa una base separada de la demo y la configuración de [Pey](PAYMENTS.md) apropiada. Mantén `ISYMARKET_LINQ_KEY_FILE` fuera del repositorio con permisos 0600 y respáldalo por separado. Si falta, el servidor genera una llave nueva. La llave nueva no recupera datos cifrados con la anterior.
- Para el número compartido configura en Linq la [suscripción](https://docs.linqapp.com/channel/imessage/guides/webhooks/subscriptions/) a `message.received` con filtro para esa línea y destino `/v1/webhooks/linq?version=2026-02-03` bajo la URL pública. Para una línea propia, Studio crea la suscripción en `/v1/webhooks/linq/<site_id>?version=2026-02-03`. La baja en Studio es local. El operador debe retirar la suscripción externa.
- Se verifican los [encabezados Standard Webhooks](https://docs.linqapp.com/channel/imessage/guides/webhooks/) sobre el cuerpo original antes de interpretar los datos. La deduplicación usa `webhook-id` por canal. El agente interpreta frases con reglas de catálogo y no requiere un modelo. Pedidos y pagos quedan en las tablas normales de esa instancia, con notificaciones al comercio y avisos al cliente en la cola del canal.
- La proximidad usa el [catálogo postal de Correos de México](https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx) que procesa `scripts/build_cp_catalog.ts`. Se compara CP, municipio y estado. La distancia GPS, la geocodificación y la entrega a domicilio por chat quedan fuera de esta versión.
- Para verificar ejecuta `bun test tests/linq.test.ts` y `CHROME=/usr/bin/brave-browser bun --no-env-file scripts/ui_linq_check.ts 18841`. El segundo comando crea su propio servidor temporal. Ajusta `CHROME` a tu navegador Chromium.

## Diseño original y auditoría previa

Las secciones siguientes conservan la propuesta que sirvió de referencia, incluidas sus fases y alternativas. La base revisada fue ISyMarket `main` después del PR de plantillas e ISyPocket `pocket-server` (commit ec65627).

## La idea

Cada tienda de ISyMarket puede activar un agente por iMessage (vía Linq). Un cliente le escribe a la tienda ("¿tienen papas?", "apártame 2 kilos") y el agente contesta con el catálogo publicado, arma el pedido y manda el link de pago. Como extra, un número general de ISyMarket responde "¿qué tienda cerca de mí tiene papas?" y hace de intermediario entre el cliente y las tiendas.

## Lo que ya existe y sirve

En ISyMarket:

- **Catálogo:** `site_products` (sku, precio, `stock_qty`, `active`), versionado por `site_versions`. El agente solo debe leer la versión publicada, igual que el checkout.
- **Pedidos:** `orders` con canal, apartado de inventario (`reservation_expires_at`), token del comprador guardado como hash (`access_hash`) y la negociación de tiempo (`order_negotiations`, `negotiation_required`).
- **Pagos:** `order_payments` con Pey (QR, link). El pago solo se confirma por webhook firmado de Pey. El agente nunca confirma un pago.
- **Proximidad:** el modo "De vecinito" (`vecinito_enabled`, `vecinito_radius_m`, horario, capacidad, minutos de preparación). Falta la ubicación de la tienda: hoy no hay latitud ni longitud.
- **Infra de seguridad:** `verifyStandardWebhook` (mismo esquema que usa Linq), `webhook_receipts`, `idempotency`, `rate_buckets`, `appendEvent` (bitácora con cadena de hashes) y `site_notifications` para avisarle al comerciante en Studio.
- **Cifrado de llaves:** CoDiA guarda su token sellado con AES-256-GCM, pero la llave sale del bearer del usuario en cada request. Eso no sirve para Linq: el webhook llega sin el comerciante presente. Linq necesita una llave maestra del servidor (archivo aparte, como `audit-anchor.key`).

De ISyPocket (`pocket-server`):

| Pieza | ¿Se reutiliza? |
|---|---|
| `linq.mjs` `parseInbound` | Sí, se porta a TS tal cual (soporta webhook 2026-02-03 y 2025-01-01). |
| `linq.mjs` `LinqSender` | Sí: valida chatId, timeout de 8 s, no reintenta el webhook si falla el envío, no registra la llave. |
| `linq.mjs` `verifyWebhook` | No hace falta: ISyMarket ya tiene `verifyStandardWebhook`, equivalente. |
| `tasks.mjs` (patrón) | Sí, el patrón: dedupe por event_id, rate limit por remitente, catálogo cerrado de acciones, aprobación de un solo uso con vencimiento, "completado" solo con prueba. El estado en memoria no: en ISyMarket va a SQLite. |
| `planner.mjs` `validatePlan` | Sí, el patrón: el modelo solo elige una acción de una lista cerrada y el resultado se valida. |
| `linq-subscribe.mjs` | Sí, como flujo de Studio: crea la suscripción y guarda el secreto sin mostrarlo. |
| Identidad por handle del dueño, dispositivo, MCP | No. Es para un solo dueño; una tienda atiende a desconocidos. |

## Arquitectura propuesta

### Dos modos de número

1. **Número de ISyMarket (compartido).** Un solo número de Linq de la plataforma. El cliente escribe y el agente pregunta con qué tienda quiere hablar, o lo deduce de un link `imessage` con el slug de la tienda (por ejemplo, un botón "Pide por iMessage" en el sitio que abre el chat con el texto `tienda:la-esquina`). Este es el único modo que permite la búsqueda entre tiendas.
2. **Linq propio de la tienda (opcional, después).** El comerciante pega su llave de Linq en Studio y ISyMarket suscribe el webhook a `/v1/linq/webhooks/:site_id`.

### Cómo conecta el comerciante desde Studio

- Studio > Ajustes > "Pedidos por iMessage": interruptor, mensaje de bienvenida, horario (reusa `vecinito_hours`) y qué puede hacer el agente (solo responder dudas, o también apartar y mandar link de pago).
- Modo propio: pega la llave de Linq. El servidor prueba la llave, crea la suscripción y guarda llave y secreto sellados. Nunca se muestran de vuelta; solo "conectado, termina en ...abcd".
- Solo HTTPS o localhost, igual que CoDiA.

### Dónde viven las llaves

Tabla nueva `site_linq_connections (site_id, mode, sealed_api_key, sealed_webhook_secret, linq_number, status, created_at)`, cifrada con AES-256-GCM y una llave maestra de servidor en archivo (`ISYMARKET_LINQ_KEY_FILE`, modo 600, fuera de la base). El AAD liga cada registro a su `site_id` para que una fila copiada a otra tienda no se pueda abrir. La llave de Linq de la plataforma va en variable de entorno, como las demás.

### Flujo de un mensaje

1. Webhook firmado → `verifyStandardWebhook` → `webhook_receipts` (dedupe persistente por event_id).
2. Ruteo a la tienda (por número propio, o por la tienda elegida en el chat compartido).
3. Rate limit en `rate_buckets`: por remitente, por tienda y un presupuesto diario de mensajes salientes por tienda.
4. Planner con lista cerrada: `buscar_producto`, `ver_horario`, `apartar` (crea `orders` ONLINE, OPEN, con apartado), `link_de_pago` (crea `order_payments` LINK), `estado_pedido`, `hablar_con_la_tienda` (crea `site_notifications`). Cualquier otra cosa: "eso lo ve la tienda", y se avisa al comerciante.
5. Si la tienda tiene `negotiation_required`, el pedido espera a que el comerciante proponga tiempo en Studio, y el agente le pasa la propuesta al cliente.
6. El pago se confirma solo por el webhook de Pey; entonces el agente manda el recibo.

El cliente queda identificado por un hash de su handle por tienda (no se guarda el número en claro). Si quiere fiado o cuenta, el comerciante lo da de alta en `customer_accounts` a mano, como hoy.

### Búsqueda "¿qué tienda cerca tiene X?"

- Campo nuevo opcional por tienda: punto de ubicación aproximado (el comerciante lo pone en Studio; se publica redondeado a unos 200 m) más el radio de "De vecinito" que ya existe.
- El cliente da su colonia o código postal, o comparte ubicación si Linq la manda (no lo verifiqué en la documentación de Linq). Se calcula la distancia y se descarta la ubicación del cliente; no se guarda.
- Solo participan tiendas con "De vecinito" activo, abiertas en ese momento y con el producto activo y con stock. Se responden máximo 3, sin contar cuántas unidades exactas tienen.
- El agente no compra entre tiendas: le da al cliente el link o le ofrece pasarlo con la tienda elegida, que sigue el flujo normal.

## Riesgos y cómo los cubro

- **Privacidad de ubicación:** pedir colonia o CP primero; no guardar coordenadas del cliente; ubicación de la tienda redondeada; nada de "tiendas que tienen X" a quien no dio una zona.
- **Spam y costo:** el agente nunca escribe primero; responde solo a quien le escribió, con rate limit por remitente y tienda y un tope diario por tienda; "BAJA" o "STOP" bloquea al remitente para esa tienda. A desconocidos en el número compartido que no eligen tienda, una sola respuesta corta.
- **Pagos:** el agente solo genera links de Pey del pedido que el cliente pidió; el monto sale del catálogo publicado, nunca del texto del chat (ISyMarket ya ignora montos que manda el cliente). Nunca confirma pagos, nunca reembolsa, nunca cambia CLABE; la puerta de seguridad del editor conversacional ya rechaza mover dinero y cambiar CLABE, y se reutiliza.
- **Inyección de instrucciones:** el texto del cliente y las descripciones de productos son datos; la salida del modelo se valida contra la lista cerrada, como en ISyPocket.
- **Chats de grupo:** responder solo en chats 1 a 1 (ver hallazgo 2 abajo).
- **Datos del comerciante:** el agente no ve ventas, clientela ni fiado; solo catálogo publicado, horario y los pedidos de ese mismo cliente.

## Auditoría de ISyPocket (pocket-server)

Las 25 pruebas pasan (`npm test`). Lo que está bien:

- **Solo responde al dueño:** `TaskService` busca el remitente en un mapa con un solo handle (`POCKET_OWNER_HANDLE`); cualquier otro remitente no recibe respuesta y la bitácora no guarda el texto. Si el formato del número no coincide exacto (por ejemplo +52 contra +521), falla cerrado: no responde.
- **Webhook:** firma verificada antes de parsear, tolerancia de 5 minutos, comparación en tiempo constante, cuerpo máximo de 64 KB.
- **Llaves:** `.linq.env` está en `.gitignore`, con permisos 600, nunca se ha commiteado, y el cargador corrige permisos y solo imprime nombres. `linq-subscribe.mjs` guarda el secreto sin mostrarlo. `LinqSender` y el planner no registran la llave.
- **Acciones:** lista cerrada; el ejecutor MCP tiene su propia lista blanca (memoria, proyectos, disco, nota) y nunca shell. Escrituras siempre con aprobación de un solo uso.

Hallazgos (ninguno urgente):

1. **El token de la app se imprime en consola** cuando `POCKET_APP_TOKEN` no está puesto. Si la salida queda en un log o captura, alguien con ese token y acceso al túnel puede aprobar tareas. Sugerencia: ponerlo fijo en `.linq.env`.
2. **No se revisa que el chat sea 1 a 1.** Si el dueño escribe desde un grupo, la respuesta (memoria, proyectos) le llega a todo el grupo. Sugerencia: ignorar chats con más de un participante o fijar el chatId del dueño.
3. **Lecturas automáticas.** `.linq.env` define `POCKET_AUTO_APPROVE_READS` (no vi el valor). Si está en 1, las búsquedas en ISyMem se responden por iMessage sin aprobar, y ese texto pasa por Linq y por el proveedor del planner.
4. **Estado en memoria:** dedupe, tareas y bitácora se pierden al reiniciar y la bitácora crece sin límite. Bien para demo; para producción, a disco con tope.
5. **El túnel expone también `/api/*`** (protegido por el token de la app). Sugerencia: que el túnel solo publique `/webhooks/linq`.
6. **Normalizar el handle** a E.164 antes de comparar, para no quedar fuera por formato.

## Plan por fases

1. **Fase 0 (1 día):** portar `parseInbound` y `LinqSender` a TS en `src/channels/linq.ts`, con las pruebas de ISyPocket. Tabla `site_linq_connections` y llave maestra. Sin tráfico real.
2. **Fase 1, número compartido, solo dudas:** buscar producto, horario y "hablar con la tienda". Sin pedidos. Prueba con una tienda demo y tu número.
3. **Fase 2, pedidos:** `apartar` y `link_de_pago` con Pey en modo fixture; negociación de tiempo; recibo al confirmar. Pruebas de rate limit, dedupe y montos.
4. **Fase 3, cercanía:** ubicación aproximada de la tienda en Studio y la búsqueda entre tiendas con "De vecinito".
5. **Fase 4, Linq propio por tienda:** conectar llave desde Studio, suscripción automática y presupuesto por tienda.

## Decisiones que te tocan

- Número compartido primero (recomendado) o directo Linq propio por tienda.
- Si en Fase 2 el agente puede apartar inventario sin que el comerciante lo vea antes, o todo pedido por iMessage pasa primero por Studio.

## Comprobaciones antes de recibir mensajes reales

`scripts/linq_check.ts --inspect` usa el [inventario de líneas](https://docs.linqapp.com/channel/imessage/api/resources/phone_numbers/methods/list/) y la [lista de suscripciones](https://docs.linqapp.com/channel/imessage/api/resources/webhook_subscriptions/methods/list/) para contar rutas activas de entrada. Reconoce la ruta compartida por su nombre y cuenta las demás como otros destinos. Usa `--online` para comprobar también el origen, la versión de la URL y el filtro de la línea configurada. Ambos comandos son de lectura y requieren los permisos de consulta correspondientes.

Al conectar una línea propia, Studio rechaza el número compartido, conexiones simultáneas para una misma tienda o línea y números ya asignados a otra tienda. La validación se repite dentro de la transacción. Si el evento incluye `chat.owner_handle` y no coincide con la línea configurada, el servidor lo descarta. La firma sigue siendo obligatoria.
