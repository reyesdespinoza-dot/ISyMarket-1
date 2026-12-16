# Mi cuenta · Piloto central de ISyMarket

Este piloto conecta el perfil de la web con la app iOS 0.8. Cada persona invitada puede crear una cuenta de práctica por correo ficticio y contraseña. El servidor comparte nombre y correo. A partir de la 0.8 puedes activar una copia privada de la tienda y los pedidos de práctica. Un perfil compartido no acredita la titularidad de una tienda.

## Para quien prueba el piloto

1. Pide al organizador una invitación. Abre la dirección indicada en la ventana de invitación y selecciona **Crear una cuenta**.
2. Usa un alias, una dirección como `miga@ejemplo.test` y una frase nueva de al menos 15 caracteres. Evita reutilizar la contraseña de tu correo. Guarda la contraseña en tu gestor. El piloto no verifica el correo ni ofrece recuperación. Google está desactivado en el piloto central.
3. Al volver, usa **Inicia sesión**. La invitación sirve únicamente para crear la cuenta.
4. Con el servicio publicado y la versión central instalada, abre **Cuenta → Vincular con la web** en el iPhone. **Abrir cuenta web** lleva al navegador. En la web toca **Vincular mi iPhone**. Regresa a ISyMarket, vuelve a abrir la vinculación e introduce los ocho dígitos. El código dura dos minutos, sirve una vez y generar otro invalida el anterior. No compartas el código.
5. Cambia tu nombre en la web y toca el perfil en la app para refrescarlo. Comprueba que aparece el nombre nuevo. Las sesiones duran ocho horas.
6. Usa **Cerrar sesión en el iPhone** para volver al perfil local. **Cerrar todas mis sesiones** en la web revoca también los accesos móviles. El teléfono lo detecta en la siguiente consulta.

Si falla la vinculación, comprueba internet, vuelve a abrir tu cuenta y genera un código nuevo. Tras muchos intentos espera dos minutos. La versión 0.6 usa el servidor Wi-Fi anterior. Una instalación sin la configuración central también puede funcionar exclusivamente en local.

## Consultar tu tienda desde la web

1. Con la sesión vinculada, abre **Cuenta → Sincronizar tienda y pedidos**. Revisa el correo de destino antes de tocar **Activar y guardar**. Si cancelas, la copia sigue desactivada. Usa solo datos y fotos de práctica, sin información personal.
2. Espera **Copia guardada en tu cuenta**. Toca **Ver mi copia** en la app o **Ver tienda y pedidos** en la cuenta web. Toca un folio para ver los productos. Usa **Actualizar** en la web para consultar la última versión y su fecha.
3. Con la opción activa y conexión, la app intenta guardar los cambios mientras está en uso. Los pedidos del enlace aparecen cuando el teléfono los recibe. Si se corta la red, abre **Cuenta → Sincronización activada → Actualizar ahora** al recuperarla.
4. Para detener los envíos, toca **Sincronización activada → Pausar sincronización**. Cerrar sesión en el iPhone también detiene la copia. Se conserva la última versión en la cuenta y la tienda local en el teléfono.

Se guarda una tienda por cuenta con nombre, descripción, hasta 40 productos con fotos y disponibilidad, y hasta 200 pedidos de práctica con sus folios, productos, importes y estados. El tamaño máximo de la copia es 1.6 MB. Las ventas de Caja, credenciales y pagos quedan fuera. La copia se consulta en modo lectura. Solo el iPhone que la creó con su clave original puede actualizarla. El piloto aún no permite restaurarla en otro equipo, cambiar el editor ni borrar la copia desde la interfaz. Si hay un conflicto, revisa la cuenta y la fecha de la última copia antes de continuar. Nada de esto cambia el menú publicado.

## Ensayo en Linux sin publicación

Desde la raíz del repositorio usa Bun, Node 22 o posterior, Python 3 con Tk, Requests, cryptography y Playwright, Chrome y Wrangler 4.123.0.

```bash
bun --no-env-file install --cwd movil/cuentas --ignore-scripts --frozen-lockfile
python3 movil/cuentas/preparar.py
python3 movil/cuentas/probar.py bunx wrangler@4.123.0
python3 movil/cuentas/invitar.py --local bunx wrangler@4.123.0
```

La prueba automatizada usa el puerto 18871, comprueba la web con Chrome y simula las peticiones del iPhone. El último comando abre una ventana privada con una invitación para el ensayo de navegador en [localhost](http://localhost:18872/). Cierra el servidor con Ctrl+C. El almacenamiento del ensayo manual está en `movil/cuentas/.wrangler/practica`. La nube, el ensayo automático, el ensayo manual y la base anterior en 18867 están separados. No se migran cuentas entre ellos.

El exportador copia únicamente la interfaz y los recursos enumerados en `preparar.py`. Si encuentra una versión distinta, prepara la nueva compilación en un directorio de trabajo limpio. Nunca incluyas bases, claves, archivos .env ni registros en `public-08/`.

## Publicar en una cuenta autorizada

Comprueba que el subdominio asignado en Cloudflare coincide con `ORIGIN` en `wrangler.toml`, la dirección de `invitar.py`, `Cuenta.swift` y `empaquetar.py`. Verifica que el nombre del Worker está libre o que corresponde al mismo piloto. La URL prevista es `https://isymarket-cuentas-practica.danielbaanksyy.workers.dev`. El servidor de pedidos públicos sigue independiente de esta base. Este piloto usa [Durable Objects con SQLite](https://developers.cloudflare.com/durable-objects/platform/limits/) y un único objeto para un grupo pequeño.

Después de preparar los recursos, revisa la simulación de publicación. El segundo comando sí publica. Ejecuta el tercero para generar una invitación cuando quieras dar de alta una cuenta.

```bash
bunx wrangler@4.123.0 deploy --dry-run --config movil/cuentas/wrangler.toml
bunx wrangler@4.123.0 deploy --keep-vars --config movil/cuentas/wrangler.toml
python3 movil/cuentas/invitar.py --cloud bunx wrangler@4.123.0
```

La interfaz queda accesible por HTTPS. El registro permanece cerrado hasta que se configure la huella de una invitación. La herramienta envía únicamente la huella SHA-256 a Cloudflare y muestra el valor original en la ventana. El piloto admite una invitación pendiente a la vez. Generar otra invalida la anterior. La invitación pendiente sigue vigente hasta que se utilice o se sustituya. Para cerrar el registro retira el secreto `INVITACION_SHA256` desde la configuración del Worker. Esto conserva las cuentas ya creadas.

Además de la copia opcional y la huella de su clave pública, el objeto guarda alias, correo ficticio, sal, verificador Argon2id, huellas de sesión e invitaciones, fechas y eventos de cuenta. No almacena contraseñas en claro. Mantiene contadores temporales por huella de IP y globales. Los perfiles de prueba persisten tras cerrar sesión. Antes de admitir datos reales se requiere verificación de correo, recuperación, políticas de conservación y borrado, y autorización por negocio.

## Compilar la app

Tras verificar el servicio remoto, entra en `movil/ios`, compila con xtool y empaqueta la variante central. No combines `ISM_CENTRAL` con `ISM_PHONE_IP`.

```bash
xtool dev build -c release --ipa
ISM_CENTRAL=1 python3 empaquetar.py "$HOME/Descargas/ISyMarket-Sync-08.ipa"
```

Sigue [la guía del iPhone](../ios/GUIA.md) para firmar la actualización con AppLoader. Comprueba el identificador de la aplicación y la versión 0.8.0 (9). El dispositivo usa la validación HTTPS normal de iOS, rechaza redirecciones de la API y separa su sesión de práctica en el llavero de la sesión Wi-Fi anterior.
