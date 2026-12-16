# ISyMarket Móvil · Mi negocio · iPhone 0.5 y Android 0.2

Abre **ISyMarket → Mi tienda → Ver menú** para hacer tu primer pedido desde el mismo celular.

**Es una práctica.** El enlace permanente guarda los pedidos en la nube, los cobros son simulados y entregar un pedido jamás lo marca como pagado. No compartas datos bancarios ni personales.

## Prueba en un minuto

1. En **Mi tienda**, toca **Editar tienda** y guarda el nombre y la descripción. Toca un producto para cambiar su precio o marcarlo como agotado. **Agregar** crea uno nuevo. En iOS y navegador puedes elegir una foto. Si quieres ofrecer solo tus productos, desmarca la disponibilidad de los de ejemplo.
2. En **Ver menú**, agrega dos cafés y una concha. Con los precios iniciales verás $75.00. Pulsa **Enviar pedido**. Aparece un folio.
3. En **Pedidos**, abre el folio y toca **Empezar a preparar**, **Marcar como listo** y **Entregar pedido**. También puedes cancelar antes de entregarlo. La opción **Cobrar** usa los importes que tenía el pedido al enviarse.
4. En **Inicio**, toca **Pregúntale a CoDiA**. Prueba «Se acabaron las conchas». Toca **Revisar disponibilidad** y luego **Guardar cambios**. Para recuperarlas prueba «Ya hay conchas». Puedes usar «Ver pedidos», «Agregar producto» y «Ver mi tienda». Los cambios requieren tu confirmación.

## Cuenta y avisos de pedidos

Abre **Cuenta → Mi perfil** para elegir un nombre y, si quieres, un correo. Es un perfil local de práctica. Puedes quitar esos datos sin borrar los pedidos. La cuenta compartida con la web sigue pendiente.

1. En el iPhone vinculado entra en **Cuenta → Avisos de pedidos → Copiar código y abrir Avisos**. La app copia un código de un solo uso que dura 10 minutos y abre [Avisos](https://hornodemiga.netlify.app/avisos/). Si se abre en otro navegador, usa Safari.
2. En Safari toca **Compartir → Agregar a inicio**. Abre el nuevo icono **Avisos** desde la pantalla de inicio. La siguiente vez puedes ir directo al icono.
3. Mantén presionado el campo del código, pega y pulsa **Activar avisos → Permitir**. Nunca envíes el código por chat. La primera notificación confirma la configuración.
4. Cierra ISyMarket y haz un pedido desde el enlace permanente. El aviso muestra el folio de práctica. Tócalo y elige **Abrir pedidos en ISyMarket**. Si no ves el pedido, toca **Actualizar**.
5. Para dejar de recibir avisos, pulsa **Cuenta → Avisos de pedidos → Desactivar avisos**. Si vas a cambiar de teléfono, desvincula primero el anterior.

Los avisos requieren internet y una app web en la pantalla de inicio con [iOS 16.4 o posterior](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Revisa **Configuración → Notificaciones → Avisos** y los modos de concentración si no aparece la alerta. Solo se avisa de pedidos nuevos del enlace permanente. El pedido queda guardado aunque el aviso se retrase o se pierda. No se envían avisos por los pedidos locales, en vivo o por Wi-Fi.

## Publicar con enlace permanente (Netlify)

En el iPhone vinculado abre **Mi tienda → Ver mi tienda en internet**. El primer QR abre [Horno de Miga](https://hornodemiga.netlify.app/). Toca **Compartir enlace** para enviarlo. Puedes bloquear el teléfono y apagar la PC. Al volver a ISyMarket revisa **Pedidos → Actualizar** y busca el mismo folio que recibió el cliente.

Al editar el menú, toca **Publicar cambios** para que los visitantes lo vean. Usa solo datos de ejemplo. Para cerrarla toca **Pausar tienda**. Para volver a abrirla entra en **Publicar en internet → Publicar con enlace permanente**. Detalles en [la guía del enlace permanente](permanente/GUIA.md). `hornodemiga.vercel.app` queda solo como demo.

## Abrir la tienda en vivo desde el iPhone

1. En **Mi tienda → Publicar en internet → En vivo desde este iPhone**, elige el nombre del enlace. Para el ensayo de Horno de Miga usa `horno-de-miga`.
2. Pulsa **Abrir en vivo**. Cuando veas **Tienda en vivo**, muestra el QR o toca **Compartir enlace**. El enlace de la demo es [Horno de Miga](https://isymarket-vivo.danielbaanksyy.workers.dev/horno-de-miga/).
3. Deja ISyMarket en pantalla. La app mantendrá el iPhone despierto y consumirá batería. Puedes cerrar la ventana del QR con la cruz y seguir usando **Pedidos** o **Caja** dentro de ISyMarket. La computadora puede apagarse.
4. Si cambias de app, bloqueas el teléfono, pierdes la conexión o editas el catálogo, vuelve a abrir la tienda y reutiliza el mismo nombre. Comprueba que diga **Tienda en vivo** antes de invitar a comprar. Al compartir por otra app puedes interrumpir la sesión.
5. Para terminar toca **Mi tienda → Ver mi tienda en internet → Cerrar tienda**. El enlace muestra la tienda cerrada. Si un cliente ya tenía abierto el menú, no recibirá un folio nuevo sin respuesta del vendedor.

Cualquier persona con el enlace puede ver el menú y enviar pedidos de práctica. No hay cobros reales ni verificación de identidad de compradores. Cloudflare entrega la página base, las imágenes de ejemplo y los mensajes de conexión. El iPhone entrega el catálogo actual y registra cada pedido antes de devolver su número. No hay una copia de la tienda que acepte pedidos automáticamente al desconectarse.

Esta prueba admite un solo iPhone vinculado. Si la conexión falla y aparece un identificador, comprueba primero internet. Para cambiar de dispositivo, el operador del servicio debe verificar y registrar la nueva huella pública. Nunca compartas una clave privada. El Android de prueba aún no publica por internet.

## Compartir por Wi-Fi local desde el iPhone

En la app instalada, conecta ambos dispositivos al mismo Wi-Fi de confianza. Ve a **Mi tienda → Compartir por Wi-Fi → Crear QR del menú**. Revisa el permiso de red local si iOS lo solicita. El cliente escanea el QR desde el otro dispositivo, elige productos en el navegador y envía el pedido. El vendedor ve el contador en la pantalla del QR y puede ir a **Pedidos**.

| Indicación | Qué hacer |
|---|---|
| Nuevo | Revisa cantidades, importe y folio antes de preparar. |
| En preparación | Cuando termines toca **Marcar como listo**. |
| Listo para recoger | Entrega el pedido y registra la entrega. |
| Entregado o Cancelado | Queda en Anteriores. No se genera una venta automática. |
| Ver QR de mi tienda | El menú sigue disponible. Entra aquí y pulsa **Dejar de compartir** para cerrarlo. |
| El cliente no ve el menú | Comprueba la red. Las redes de invitados pueden aislar a los clientes. Genera otro QR después de salir de la app, editar, bloquear o cambiar de red. |

Solo funciona en primer plano. El QR del menú abre una página HTTP local sin cifrado y con una dirección nueva cada vez. Cualquier persona con la dirección y acceso a la red puede consultar el menú y enviar pedidos. Comparte solo información pública de práctica. El servidor expone el menú y sus recursos, sin acceso a la Caja ni a las ventas. Este modo local no publica en internet. No hay sincronización, reparto ni pagos reales. La app Android y el navegador permiten probar el menú en la misma pantalla. El QR de **Caja** es un ensayo de cobro distinto.

Se guardan hasta 40 productos y 200 pedidos en el dispositivo, con un máximo de 30 pendientes. La tienda compartida admite un menú de hasta 2.5 MB. Las fotos y el almacenamiento del navegador pueden limitar el espacio disponible. Cerrar la app conserva los datos locales. Al borrar los datos de la app se pierde el historial.


## Primera venta

1. Abre el enlace de la práctica en Safari. Puedes elegir Compartir y Agregar a la pantalla de inicio en el iPhone.
2. En **Inicio** o **Caja**, toca el micrófono y acepta el permiso de voz si aparece. Di «Cóbrale dos cafés y una concha». También puedes usar el micrófono del teclado, escribir el pedido o elegir Productos.
3. Revisa las cantidades. Cada café cuesta $30 y la concha cuesta $15. El total es $75 MXN. Si algo no coincide, corrige la frase. El lector no autoriza pagos.
4. Toca Confirmar y elige Sin contacto. Selecciona Simular pago para ver el recibo. Con Simular rechazo puedes ensayar el reintento. El historial está en el reloj de Caja o al tocar el número de ventas en Inicio.
5. En la versión web, elige QR o Enlace para practicar con un segundo celular. El cliente abre el enlace, pulsa Simular pago y la Caja recibe la confirmación mientras siga en esa pantalla. El enlace vence en cinco minutos. Nadie tiene que introducir datos bancarios.

## Alcance

La demo usa un catálogo de ejemplo de Horno de Miga. Una parte de CoDiA clasifica consultas breves en español por similitud con ejemplos locales. Otras reglas reconocen productos, cantidades e importes en centavos. Todo ocurre en el dispositivo. No se requiere cuenta de IA. No hay un modelo de conversación general.

Al tocar Hablar, Safari o el servicio de voz de Android pueden procesar audio a través de sus propios proveedores. ISyMarket no graba el audio ni envía las frases al servidor. Los resultados parciales sustituyen al anterior. Si el dispositivo entrega únicamente el resultado final, la Caja lo espera. Si no aparece texto, revisa el permiso del sitio, vuelve a Safari o usa el dictado del teclado. La versión web necesita HTTPS o localhost para activar directamente el micrófono.

La Caja guarda las últimas 200 ventas de ensayo localmente y muestra las del día. El servidor en memoria solo mantiene identificadores aleatorios, importes, caducidad y estado simulado para los enlaces. Quien tenga un enlace de compra de ensayo puede completarlo. No comparte usuarios, bases, pedidos, secretos ni rutas con el servidor del hackatón. Ningún botón mueve dinero. El APK detecta la disponibilidad del NFC con el SDK de Android. No lee tarjetas. Para aceptar pagos reales por proximidad habría que habilitar un proveedor compatible y verificar las transacciones desde el servidor.

## Arranque local

Desde la raíz de la rama feat/caja-movil, con Bun y las dependencias de ISyMarket disponibles, ejecuta

```bash
bun --no-env-file movil/servidor.js
```

Abre http://127.0.0.1:18864/ en la computadora. El servidor sirve una lista cerrada de archivos. Para otra sesión HTTPS temporal, con autorización para exponer esta demo, abre en otra terminal

```bash
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:18864
```

Abre el enlace HTTPS que aparezca. Caduca cuando se detiene el túnel. El móvil y la computadora necesitan conexión. La primera carga en Safari debe hacerse con internet. La carga sin red depende del almacenamiento del navegador.

## Android

Compila en Linux con JDK 21, SDK 35, Build Tools 35.0.0, zip y la firma de depuración local de Android Studio.

```bash
bash movil/android/compilar.sh
```

La última línea indica la ruta y la huella SHA-256 del APK. Es una compilación de prueba. Ábrela en tu Android de pruebas y permite el micrófono al usar el dictado. Si tu celular carece de reconocimiento de voz compatible, usa el teclado. El APK incluye los recursos locales de la Caja. El APK funciona en un solo dispositivo. El servidor del menú por Wi-Fi está disponible en iPhone.

## Verificación

Con el servidor de práctica local activo y Playwright para Python con WebKit y Chromium instalados, ejecuta

```bash
bun --no-env-file test
bunx tsc --noEmit
python3 movil/probar.py http://127.0.0.1:18864/
```

Las variables WEBKIT_PATH y CHROMIUM_PATH permiten indicar ejecutables locales compatibles. Las pruebas de voz inyectan transcripciones parciales, finales y tardías. Los tiempos miden el procesamiento tras recibir texto y dos repintados. No incluyen el tiempo de reconocimiento del micrófono. Se comprueban el rechazo, la confirmación desde otro navegador, el recibo, la cantidad de ventas y el comportamiento del puente Android simulado. Guarda las capturas en data/caja-movil.

## Prueba del menú empaquetado

Con WebKit y Chromium de Playwright disponibles, la prueba admite la ruta del IPA y un directorio de salida nuevo. Usa el HTML y JavaScript incluidos en el IPA y simula el puente de red de iOS. No acredita que el servicio Wi-Fi esté activo en un teléfono.

```bash
python3 movil/probar_tienda.py data/caja-movil/centro/prueba.ipa data/caja-movil/centro/flow1
```

```text
webkit OK · IPA web, edición y foto, dictado por texto, disponibilidad, dos pedidos, puente simulado y venta de práctica
chromium OK · IPA web, edición y foto, dictado por texto, disponibilidad, dos pedidos, puente simulado y venta de práctica
```

Las fotos provienen de Horno de Miga, con fuentes en FOTOS.txt. En iOS se adaptó IOSWorkspace de ISyCodeMovil para guardar el menú en un archivo privado. La licencia MIT acompaña el código Swift.

## Cuenta compartida en el sandbox local

Esta prueba conecta una pantalla web de cuenta y la pestaña **Cuenta** de la versión móvil en el navegador. El [iPhone 0.6](ios/GUIA.md#vincular-con-la-web-de-práctica) puede consultar la misma cuenta con un código de un solo uso en Wi-Fi. La demo pública y las cuentas del servidor comercial siguen independientes.

### Probar con dos sesiones

1. Desde la raíz del repositorio ejecuta `bun --no-env-file src/api/identity_sandbox.ts` si el servicio no está ya iniciado. Abre [Mi cuenta](http://localhost:18867/) en Chrome. Usa el nombre de host `localhost` y un perfil de pruebas.
2. Pulsa **Crear una cuenta**. Prueba con un nombre ficticio, una dirección como `luz@example.test` y una frase única de 15 caracteres o más. Por seguridad, nunca reutilices la contraseña de tu correo. El sandbox no envía mensajes, no verifica la propiedad de la dirección escrita y no permite restablecer la contraseña por correo.
3. Abre [Cuenta móvil](http://localhost:18867/movil/#cuenta) en una ventana de incógnito en la misma computadora. Pulsa **Cuenta ISyMarket**, entra con el mismo correo y selecciona **Abrir mi cuenta en la versión móvil**.
4. Cambia el nombre en la ventana original y pulsa **Guardar nombre**. Al volver a **Cuenta** en la segunda ventana verás el nombre nuevo. El catálogo, las ventas y el perfil local anterior quedan en el dispositivo. Los datos locales de práctica pertenecen al navegador y no se aíslan por cuenta.
5. **Cerrar sesión** afecta al navegador actual. **Cerrar todas mis sesiones** revoca las sesiones de esa identidad. Recarga la otra ventana para comprobar que vuelve a pedir acceso.

La sesión dura ocho horas. El servidor escucha solo en la dirección local de la computadora. Si está en marcha como servicio de usuario, consulta `systemctl --user status isymarket-cuentas-demo` y detenlo con `systemctl --user stop isymarket-cuentas-demo`. En primer plano se detiene con Ctrl+C. Los perfiles permanecen en `data/cuentas-sandbox/accounts.sqlite`, fuera de Git. Ese archivo contiene nombres y direcciones de prueba en texto legible, hashes Argon2id de contraseña y huellas de sesión. No compartas la base ni expongas el servicio por un túnel.

### Activar Google en el entorno de desarrollo

El administrador necesita un cliente OAuth web dedicado a la prueba. Registra exactamente `http://localhost:18867/auth/google/callback` como URI de redirección. Con el servicio detenido, inyecta `ISM_GOOGLE_CLIENT_ID` e `ISM_GOOGLE_CLIENT_SECRET` desde el gestor de secretos del entorno y ejecuta el comando de inicio. El botón se habilita cuando están ambas variables. No pegues el secreto en el chat, el código, el navegador ni el historial de comandos.

El flujo [OpenID Connect de Google](https://developers.google.com/identity/openid-connect/openid-connect) solicita `openid email`. Recibe el identificador de cuenta y la dirección de correo, sin acceso a mensajes, Drive ni contactos. El código se canjea en el servidor. No se guardan tokens de Google. La cuenta se reconoce por el identificador de Google. Si el correo ya pertenece a una cuenta con contraseña, usa el método original. El sistema no vincula cuentas por coincidencia de correo.

Antes de admitir usuarios reales faltan la verificación y recuperación de correo, el aislamiento del contenido comercial por cuenta, un servicio de producción y el acceso nativo fuera de la red local. Para ensayar sin contactar a Google, ejecuta `CHROME=/usr/bin/google-chrome bun --no-env-file test tests/identity_sandbox.test.ts tests/identity_browser.test.ts`. Las pruebas generan firmas temporales y usan una base en memoria.
