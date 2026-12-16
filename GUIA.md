<a id="jurado"></a>
# Probar ISyMarket desde cero

Descomprime el ZIP y abre una terminal en la carpeta que contiene `wizard` y `requirements.txt`. Usa una cuenta del sistema y un perfil de navegador propios. Necesitas internet y Python 3.10 o posterior. El asistente usa la biblioteca estándar. Lee las versiones de `requirements.txt`, verifica las descargas de Bun y Codex mediante SHA-512 y prepara las dependencias de `bun.lock`.

```bash
python3 wizard setup
```

Mantén abierta la terminal. Si el navegador no aparece, entra en [Configuración](http://127.0.0.1:18842/setup). Si el puerto está ocupado, usa `python3 wizard setup --no-browser --port 18850` y abre la dirección que imprime. Puedes omitir la descarga de Codex con `--no-codex`. Para instalar las dependencias y comprobar qué clientes están disponibles, usa `python3 wizard doctor`.

## Autorizar tus asistentes

1. En **Cuentas**, marca los servicios que quieras. Con uno basta. Para ir directo al pedido, elige **Mensajes** en la barra lateral. **Crear sin IA** abre Modo Fácil.
2. Pulsa **Conectar**, revisa el aviso de Studio y elige el primer cliente. Confirma que el nombre de tu sesión en la terminal coincide con el de Studio. Escribe allí los seis caracteres que ves en pantalla. Si la terminal no muestra la solicitud, despliega la ayuda de Studio y ejecuta el comando que aparece en otra terminal desde la misma carpeta.
3. Completa el acceso en el cliente oficial. Con [Codex](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan), elige **Iniciar sesión con ChatGPT**. Puedes usar el plan Free sujeto a sus límites. Si tu cuenta usa Google, selecciona **Continuar con Google**. Con [Antigravity](https://antigravity.google/docs/install/) abre el enlace mostrado en la terminal, elige tu cuenta Google y sigue sus instrucciones. [Claude Code](https://code.claude.com/docs/es/quickstart) y [Grok](https://docs.grok.com/build/cli/reference) también usan sus clientes locales. Cada proveedor gestiona el acceso, los planes y las cuotas. Reinicia el asistente después de instalar un cliente opcional.
4. Cuando el cliente confirme la sesión, Studio pasa al siguiente servicio seleccionado. Puedes pulsar **Omitir**. La pestaña recuerda los pasos durante la sesión. Si se interrumpe un acceso, termina o cancela el proceso pendiente en la terminal y vuelve a intentarlo. Evita pegar contraseñas, códigos de autorización o claves en el chat.
5. En Studio, elige el modelo y pide un cambio sobre un borrador de ejemplo. El modelo puede recibir el texto y los datos de tienda que consulte. Comprueba la vista previa antes de publicar.

## Del chat al recibo

En **Mensajes**, pulsa **Probar ahora**. Se abre una panadería de ejemplo independiente de tus tiendas. En el chat pulsa **Buscar cerca**, **Elegir Horno**, **Pedir pan · $15** y **Sí**. En la bandeja del comercio propone un tiempo. Acepta con **Sí** en el chat, pulsa **Simular pago** y comprueba la confirmación. Termina en la bandeja con **Preparar**, **Marcar listo** y **Entregar**. El pedido y el cobro de esta panadería son ficticios. Los datos del ejemplo se reinician al cerrar el servidor.

## Comprobar tus cuentas de Linq y Pey

Si necesitas pausar los enlaces de pago y conservar CoDi, consulta la [guía de protección de cobros](src/payments/GUIA.md).

Son pasos opcionales. El acceso al portal con Google, si aparece, solo inicia sesión en ese portal. La API de cada proveedor requiere una credencial independiente. Usa **Verificar Linq** con la terminal del asistente. Para Pey abre [Cobros](http://127.0.0.1:18842/setup?paso=cobros) en tu servidor local. Ambos pasos son consultas de lectura. La demo sigue en simulación.

- `python3 wizard linq` consulta las líneas y suscripciones de [tu panel de Linq](https://dashboard.linqapp.com/api-tooling). Puedes empezar por el [entorno de prueba](https://linqapp.com/s/sandbox). El acceso a una línea y los permisos de la [API de Linq](https://docs.linqapp.com/channel/imessage/getting-started/authentication/) dependen de tu cuenta.
- Para comprobar el acceso sin ID, abre **Cobros → Solo API key**, pega la [clave de Desarrollador](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/) y pulsa **Probar API key**. El servidor local consulta [la ruta de transacciones de la clave](https://docs.pey.mx/docs/api/get-api-key-transactions/) y descarta el cuerpo de la respuesta sin procesar ni guardar movimientos. El resultado confirma únicamente el acceso a esa ruta. La demo sigue en simulación.
- Para consultar el registro bancario, elige **Cuenta CoDi**. Usa el [identificador bancario de Pey](https://docs.pey.mx/docs/types/bank-account/) (`bankAccountId`, 26 caracteres) de la respuesta de registro por API y la clave vinculada a esa cuenta. Pulsa **Consultar cuenta**. El ID de Usuario de 36 caracteres de **Ajustes** identifica tu perfil. Si solo dispones de ese ID, vuelve a **Solo API key**. Si [Pey no encuentra la cuenta](https://docs.pey.mx/docs/api/get-bank-account/), comprueba que la registraste con esa clave.
- También puedes ejecutar `python3 wizard pey --solo-clave` para probar la clave o `python3 wizard pey` para consultar la cuenta bancaria. Los campos se ocultan al pegar. Pulsa Intro después de cada uno o deja el campo vacío para cancelar. La clave solo se usa para esa consulta.

### Recibir un evento de tu propia línea

Para una prueba de entrada real necesitas una línea dedicada de Linq y un origen HTTPS que controles. Configura tu túnel **solo al puerto 18844** (puerto elegido + 2). Mantén privados Studio y la panadería en 18842 y 18843. En Linq crea una suscripción activa a `message.received` con filtro exclusivo para esa línea y destino `https://TU-DOMINIO/v1/webhooks/linq?version=2026-02-03`. Conserva el secreto de firma en privado. Evita líneas de otras aplicaciones.

Detén el asistente con Ctrl+C y ejecuta `python3 wizard setup --linq`. Introduce tu clave, el número internacional, el origen HTTPS sin ruta y el secreto cuando se soliciten. El asistente verifica la línea y la suscripción. Consulta **Mensajes** para ver cuántos eventos procesó. Solo se abre el receptor de Linq. Las respuestas al comprador y los pagos siguen simulados. Utiliza datos de prueba porque los eventos pueden quedar registrados localmente. Al terminar detén el túnel y desactiva la suscripción de prueba en Linq.

## Al terminar

En Studio abre **Gestionar CoDiA** y usa **Desvincular** en las cuentas que quieras dejar de usar. El cliente oficial conserva su sesión local. Para cerrar el acceso en el proveedor, sigue sus opciones de cierre de sesión o revocación. Ctrl+C detiene los servidores locales. Tus tiendas y perfiles locales permanecen en `$XDG_DATA_HOME/isymarket/jurado` o `~/.local/share/isymarket/jurado`. Vuelve con el mismo navegador y puerto para retomar tu sesión. El asistente omite los archivos `.env` del proyecto.

Probado en Linux x64 con perfiles aislados y clientes de prueba. **NO PROBADO** con credenciales externas reales, un túnel público, macOS ni Windows.

## Comprobar el servidor de desarrollo clásico

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8798/studio
```

Salida verificada el 2026-12-03:

```text
200
```

La regla: **guardar o compilar un borrador nunca equivale a publicarlo ni a realizar un pago.** Revisa antes de publicar; los pagos de prueba no demuestran cobros reales.

## Elegir el aspecto de tu tienda

1. Abre la portada, cambia entre **Cafetería**, **Flores** y **Discos** y toca **Usar este estilo**. Si ya tienes un borrador, se conserva. Para cambiarlo abre **Estilo y fotos**.
2. Elige el estilo de página y el dibujo por separado. **Auto** elige según el nombre del negocio y el estilo. Una foto de portada tiene prioridad. Pulsa **Quitar** para recuperar el dibujo.
3. Comprueba la vista en **Celular** y **Computadora**. Los productos sin foto aparecen numerados. Revisa el nombre, el precio y el destino de **Pedir** antes de compartir la tienda.
4. En la portada, **Ver catálogo 3D** abre una muestra interactiva. Si el dispositivo tiene poca memoria, ahorra datos o carece de WebGL, verás la versión en dos dimensiones. La tienda compilada se puede leer sin cargar React ni Three.js.
5. En Studio con servidor, abre **Plantillas**, busca por nombre o giro y pulsa una miniatura. **Previsualizar** te permite comparar sin modificar el borrador. **Aplicar** cambia el diseño del borrador y conserva los productos. Para mostrarlo a tus clientes debes publicar la versión revisada.

En la demo de GitHub Pages, las tiendas que creas en Modo Fácil se guardan en ese navegador. **Abrir aquí** muestra la portada y el carrito juntos. Para compartir una tienda con otra persona necesitas la publicación del servidor.

## Editar con Studio

### Conectar CoDiA Diseñador

Para trabajar con tu propia cuenta en Linux, instala el cliente que uses en esta computadora. Studio admite [Codex con ChatGPT](https://developers.openai.com/codex/auth/), [Claude Code](https://code.claude.com/docs/es/quickstart) y [Grok CLI](https://grok.com/build). Necesitas que tu plan permita usar ese cliente. El proveedor determina los modelos, el consumo y los límites. La aplicación no comparte la cuenta del administrador ni cambia a una clave de API si se acaba tu cuota.

En la raíz de ISyMarket, ejecuta

```bash
bun install --frozen-lockfile
bash scripts/studio-codia.sh
```

1. Abre [Studio local](http://127.0.0.1:18837/studio?conectar=1). Pulsa **Conectar** junto al cliente que quieras usar. Para instalar un cliente nuevo, reinicia Studio después de instalarlo.
2. Comprueba que en la terminal aparece tu usuario de Studio y escribe el código de seis caracteres. Si la ventana no se abrió, despliega las instrucciones y copia el comando en otra terminal desde el repositorio. El vínculo caduca en diez minutos. Para usar siempre el modo manual, arranca con `ISYMARKET_CODIA_DESKTOP=0 bash scripts/studio-codia.sh`.
3. Inicia sesión directamente en el cliente oficial. En Claude Code elige tu suscripción a Claude. Studio recuerda el vínculo de esta sesión de navegador. En la barra del chat abre el nombre del modelo. Studio muestra los modelos visibles que devuelve Codex para tu perfil y las variantes de Claude Code. La marca indica tu selección. **Automático** deja que Codex use su modelo predeterminado y también funciona si el catálogo no responde. Para fijar el esfuerzo de razonamiento de Codex pulsa el indicador de barras. Elige, por ejemplo, **GPT-6 Luna** y **Medio** si están disponibles. Se guarda en este navegador para el siguiente mensaje. El menú admite las flechas, Enter y Escape. Durante una petición los controles quedan bloqueados.
4. Abre tu tienda y prueba «Lee mi tienda y dime qué cambiarías en la portada. Todavía no edites». Después pide un cambio de borrador y revisa la vista previa. La publicación sigue en tus manos.
5. Para retomar el trabajo con otro modelo, marca **Compartir con el modelo** antes de enviar. El agente recibe fragmentos de hasta seis turnos terminados de tu usuario en esa tienda, con nombres de herramientas, campos y resultados resumidos. La opción está apagada inicialmente. Desmarcarla evita enviar el resumen en la siguiente petición y conserva el historial local. El modelo siempre recibe el encargo actual y los datos que consulte con sus herramientas. Evita escribir secretos.
6. En **Gestionar CoDiA**, pulsa **Desvincular** para retirar el acceso de Studio. Si hay una tarea activa, detenla primero. Las credenciales las administra cada cliente en un perfil aislado bajo `~/.local/share/isymarket/codia-local/profiles` (o en `$XDG_DATA_HOME`). Desvincular conserva el perfil local. Si quieres revocar el acceso del cliente, hazlo también desde tu cuenta del proveedor.

El servidor de prueba escucha solo en la computadora local y usa una base separada de la demo estática y de producción. No lo publiques mediante un túnel o proxy. Codex y Claude Code emplean MCP para el borrador local. Grok solicita las mismas herramientas de diseño mediante JSON validado. Ningún cliente personal requiere exponer el servidor MCP a internet. No se habilitan herramientas de pagos, contabilidad ni generación de imágenes con cargo.

#### Workspace Agents opcional

Si ya tienes un agente publicado, define `ISYMARKET_CODIA_TRIGGER_ID` con el identificador público `agtch_…` del canal API antes de iniciar el servidor.

1. Abre **Conectar CoDiA → Workspace Agents**. Cada persona necesita acceso al agente en su espacio de trabajo y permiso para [crear un token de Workspace Agents](https://learn.chatgpt.com/workspace-agents/authentication).
2. Pega el token personal solo en el campo oculto de Studio local o HTTPS. **Probar y guardar** envía una prueba sin datos de la tienda que puede utilizar créditos del espacio. Si ChatGPT la acepta, el servidor cifra el token para esa sesión de ISyMarket. Funciona al recargar. Otra sesión requiere su propia conexión. **Desconectar** retira la copia de Studio. Para revocarlo en origen ve a ChatGPT.
3. Revisa las aplicaciones del agente. Configura ISyMarket Commerce sobre HTTPS en `/mcp/commerce` mediante una integración compatible con la autenticación del servidor y restringida al proveedor. Lee [MCP](docs/MCP.md). El identificador del sitio en el texto orienta al agente y los permisos del servidor controlan el acceso. Nunca compartas una conexión de escritura privilegiada entre comerciantes. El servidor local necesita una conexión autorizada para que ChatGPT acceda a las herramientas. El token de Workspace Agents solo sirve para iniciar y seguir las tareas.
4. Comprueba en la vista previa del agente que puede leer la tienda correcta con `site_get` y `document_get` sin escribir. Prueba primero con un borrador. [El canal de ChatGPT](https://learn.chatgpt.com/workspace-agents/trigger-runs) puede devolver el estado de la tarea y un enlace a la conversación. Detener el seguimiento local no cancela una tarea ya recibida en ChatGPT. Comprueba el cambio antes de publicar.

En la demo local del puerto 18836, abre tu tienda y pulsa **Conectar CoDiA → Copiar borrador a Studio local**. En la nueva pestaña de 18837 acepta el aviso y confirma **Crear borrador local**. La copia conserva nombre, estilo base y catálogo básico. Quedan fuera fotos, contactos, cobros y pedidos. Cada copia es independiente. Al volver a abrirla conservas las modificaciones del servidor. En GitHub Pages el asistente solo muestra instrucciones y no recibe tokens.

### Editar una tienda

**Editar tienda → Editor visual** abre el lienzo de la tienda seleccionada. Arrastra una sección o selecciónala y pulsa **Subir sección** o **Bajar sección**. Haz doble clic para editar texto. Usa **Deshacer** y **Rehacer** en la barra. La demo estática conserva los últimos 25 cambios del diseño por tienda en este navegador y los muestra también en Modo Fácil. El enlace de pedido de la demo sigue abriendo el catálogo de cobro. Para compilar y publicar el sitio completo utiliza Studio con servidor. Si vas a pasar de la demo al servidor, copia primero los datos básicos y realiza los cambios de composición en el servidor.

Desde la vista **Editar** en Modo Fácil (botón **Tienda** tras crear tu página), pulsa **Edita tu página con CoDiA**. Termina de guardar cualquier ficha de producto o dato de cobro pendiente. Studio abre esa tienda. Elige una idea, ajusta la petición y envíala cuando quieras. Revisa el borrador antes de publicar. En la demo estática puedes volver a Modo Fácil desde la bienvenida de Studio. La conversación con un agente requiere el servidor.

Para configurar **CoDiA Diseñador**, copia [el encargo para el creador de agentes](docs/codia/crear-disenador.txt) y adjunta [el catálogo de funciones](docs/codia/codia-tools.json). El archivo sirve de referencia. El acceso a las herramientas depende de la conexión y los permisos del servidor.

Abre http://127.0.0.1:8798/studio y selecciona una tienda. Abre «Ver vista previa» y la pestaña «Editor».

- Toca un bloque. Sus controles aparecen en una franja contextual encima del lienzo, sin tapar el texto. Cambia ancho, esquinas, alineación, sombra o fondo; usa ↑/↓ para ordenar.
- Haz doble clic en texto editable. Enter guarda, Shift+Enter permite otra línea y Escape descarta. La nota del pie y las respuestas FAQ se guardan en sus campos propios. Abre la pregunta antes de editar su respuesta.
- Los nombres de productos vienen del catálogo: edítalos mediante el catálogo o el agente, no como texto del encabezado.
- Usa «+ Bloque» para añadir texto, CTA o FAQ. El CTA conserva título, descripción y etiqueta del botón.
- Ctrl+Z y Ctrl+Y (también Cmd+Z y Cmd+Shift+Z) controlan el historial cuando el foco está en el lienzo. Dentro de un campo de texto respetan la edición local; termina de escribir antes de deshacer operaciones del documento.
- Mientras se guarda, el lienzo espera a terminar la recarga. Los cambios rápidos de controles se procesan en orden. Si hay un conflicto con otro editor, se muestra el error y se recarga el documento: revisa y repite el cambio rechazado.
- «Compilar borrador» genera la vista previa. La nueva versión del compilador evita reutilizar HTML de antes de estas correcciones. Las versiones publicadas anteriores siguen siendo inmutables; revisa una nueva compilación antes de publicar cambios.
- Cancelar al agente interrumpe nuevas solicitudes y escrituras del orquestador. Los cambios de etapas ya guardadas antes de cancelar permanecen en el borrador y se pueden revisar/deshacer.

Para verificar las regresiones (requiere Bun y Chromium en `/usr/bin/google-chrome`):

```bash
/home/danny/.bun/bin/bun test
```

Salida de la ejecución final, conservada completa en `evidence/audit_fixes_20261203/suite.log`:

```text
173 pass
0 fail
1709 expect() calls
Ran 173 tests across 25 files. [23.85s]
```

| Estado | Significado y siguiente paso |
|---|---|
| READY_FOR_REVIEW | El build superó controles estructurales. Revisa visualmente la vista previa. |
| BLOCKED | Hay problemas bloqueantes, por ejemplo catálogo vacío. Corrígelos y vuelve a ejecutar. |
| PLACEHOLDER | Falta la imagen; sube una o usa el flujo indicado para generarla. |
| CANCELLED / token revocado | El trabajo no puede seguir escribiendo. Revisa los cambios parciales ya guardados. |
| REVISION_CONFLICT | Otro cambio ganó la carrera. El documento se recarga; revisa antes de repetir. |

Trampas: las tres etapas del orquestador son deterministas, no tres agentes independientes. Su auditoría es **estructural**, ligada al hash del build, y declara `visual_verified: false`. El editor mantiene el iframe aislado y carga su puente desde el propio servidor; no habilites `allow-same-origin` ni relajes la CSP para arreglar interacciones. La prueba de Chromium no sustituye una prueba con el dedo en un dispositivo real.

## Apartar productos con existencias controladas

En la lista de pedidos de la tienda, revisa la solicitud y elige los minutos de preparación. **Al proponer el tiempo apartas las unidades** aunque tengas desactivado el acuerdo de tiempo para otros productos. Un pedido recién llegado todavía no descuenta existencias. Si alguien apartó la última unidad antes, revisa el inventario antes de volver a ofrecerla.

El comprador debe aceptar el tiempo en su pedido para poder pagar. Si rechaza la propuesta, se liberan las unidades. Verifica el estado del pago antes de entregar la compra.

## Probar pedidos por iMessage con Linq

Desde la raíz de ISyMarket, con Bun y las dependencias del proyecto instaladas, ejecuta

```bash
bun --no-env-file scripts/demo_linq.ts
```

Abre [la demo en tu computadora](http://127.0.0.1:18839/demo). La pantalla junta el chat del cliente y la bandeja de **Studio → Tienda y cobro → Pedidos por iMessage**. Usa un perfil ficticio, una base en memoria y una panadería de ejemplo. Tanto Linq como Pey son simulados. No necesitas credenciales. No escribas datos reales.

1. Pulsa **Buscar cerca** para consultar bolillos en el CP 06700. Elige **Elegir Horno** o escribe `tienda:horno`.
2. Pulsa **Pedir pan · $15**. Revisa dos bolillos a $2.50 y una concha a $10. Pulsa **Sí** para solicitar el pedido.
3. En Studio, revisa el total, elige entre 10 y 240 minutos y pulsa **Proponer tiempo**. El cliente puede responder **No** para cancelar.
4. Cuando el chat muestre los minutos, pulsa **Sí**. El enlace `fixture://` identifica la simulación. Pulsa **Simular pago** para que Pey envíe la confirmación de prueba. Escribir «ya pagué» no cambia el estado.
5. En Studio pulsa **Preparar**, **Marcar listo** y **Entregar**. El chat recibe los avisos. En móvil, desliza hacia abajo para ver Studio.
6. También puedes escribir `hablar con la tienda` y responder desde Studio. `BAJA` silencia el número y `ALTA` lo reactiva. El número compartido concentra todas sus tiendas en una conversación. Para cambiar usa `tienda:nombre`.

La demo ocupa el puerto 18839 de la interfaz local. Para usar otro puerto agrega el número al comando. Recargar conserva la sesión del simulador mientras el proceso siga vivo. Para reiniciar la demo, detén **ese proceso** con Ctrl+C y vuelve a iniciarlo. Al detenerlo se pierde la tienda de prueba.

### Administrar una tienda

En servidores con Linq habilitado, abre la tienda en Studio, entra a **Tienda y cobro** y abre **Configurar canal**. Activa el canal, define la bienvenida y guarda. Puedes dejar solo consultas, pedir aprobación antes de cobrar o permitir pedidos directos. Si el inventario o la tienda exigen aprobación, se respeta siempre. La bandeja muestra hasta 20 pedidos priorizando los activos. Para apartar, se usa el precio de la versión publicada. Las opciones de talla o sabor se eligen en la web.

Para aparecer en las búsquedas, publica la tienda, activa **De vecinito** en el panel clásico, indica tu CP y define un horario diario como `08:00-20:00` o `24/7`. El horario se comparte con De vecinito. Se usa la hora de Ciudad de México. La búsqueda muestra hasta tres opciones abiertas del mismo municipio y estado, primero las del mismo CP y después por precio. Es una aproximación por zona. El pedido del chat es para recoger en tienda.

Si un aviso tarda, espera el siguiente ciclo del servidor (20 segundos) y pulsa **Actualizar pedidos**. Revisa el límite de mensajes de las últimas 24 horas, el canal y si el comprador solicitó la baja. Si necesitas un número propio, el servidor debe estar en modo real. En Studio conecta la línea y la clave de Linq por HTTPS. Si la desconectas, retira además la suscripción desde Linq. Consulta las [notas para el servidor](docs/LINQ_POR_TIENDA.md) antes de usar líneas reales.

### Revisar una línea de Linq sin mandar mensajes

Si ya tienes una clave en un archivo de entorno local, puedes inspeccionar las rutas de entrada. Sustituye la ruta de ejemplo por la de tu archivo privado. La clave se lee desde `LINQ_API_KEY`. Evita pegar su valor en el comando, en el chat o en el repositorio.

```bash
bun --env-file="/ruta/privada/.linq.env" scripts/linq_check.ts --inspect
```

Cada fila corresponde a una línea. La columna **otras** cuenta las suscripciones activas a mensajes entrantes que llegan a rutas distintas de `/v1/webhooks/linq`. La columna **sin filtro** indica cuántas se aplican a todas las líneas de esa cuenta. Si hay otros destinos, revisa su uso antes de conectar la tienda. Una línea adicional en la misma cuenta también puede recibir mensajes en esos destinos.

Para una instalación de ISyMarket con su propia configuración, revisa primero el formato local. El segundo comando consulta la línea y la suscripción a través de la API de Linq.

```bash
bun --env-file="/ruta/privada/market.env" scripts/linq_check.ts
bun --env-file="/ruta/privada/market.env" scripts/linq_check.ts --online
```

Ambas consultas remotas usan solo GET. El diagnóstico oculta teléfonos, claves y destinos privados. El secreto de firma debe corresponder a la suscripción de ISyMarket. Solo una entrega firmada permite comprobar ese secreto y la accesibilidad del webhook. La prueba local en memoria sigue disponible sin configurar una línea real.

## Medir el rendimiento en local

Con Bun 1.4.2, Node 24 y Chrome instalados, ejecuta desde la raíz del proyecto

```bash
bun install --frozen-lockfile --ignore-scripts
bun run perf:install
bun run perf:audit
```

La auditoría abre un servidor temporal en tu PC y crea una panadería de prueba en memoria. Mide la primera visita móvil al inicio, Studio, Modo Fácil, Descubre y la tienda publicada. No necesita tus cuentas ni modifica tus tiendas. Muestra la mediana de tres ejecuciones y la carpeta de informes, con `summary.json` y los reportes completos en `.lighthouseci/`. En GitHub Actions se conservan como artefacto durante siete días.

Usa `PERF_RUNS=1 bun run perf:audit` para una revisión rápida. Con `CHROME` puedes indicar la ruta del navegador y con `PERF_DIR` la carpeta de informes. La prueba falla si la mediana de JavaScript transferido supera 95 000 bytes en alguna ruta. Las puntuaciones y el tiempo de carga del contenido principal generan avisos porque dependen del equipo. La primera visita puede mostrar el aviso de privacidad. Esta medición no reproduce una sesión de edición.

## Probar CoDiA en modo consulta

Puedes ensayar la pregunta «¿Qué me queda con dos piezas o menos?» sin conectar tu tienda real. Desde la carpeta del proyecto ejecuta lo siguiente.

```bash
bun --no-env-file test tests/mcp.test.ts -t "CoDiA commerce"
```

El ensayo abre un cliente MCP local con dos negocios de ejemplo. Comprueba que la concha aparece con dos piezas, que la otra tienda queda fuera y que el asistente pierde el acceso al revocarlo. Verás una prueba aprobada si todo funciona. Si falla, revisa la primera comprobación marcada en la terminal antes de usar datos propios.

La prueba usa el protocolo del asistente sin llamar a ningún modelo ni procesar pagos. Para conectar un cliente compatible, consulta [permisos y revocación](docs/MCP.md#consulta-comercial-desde-un-cliente-mcp).
