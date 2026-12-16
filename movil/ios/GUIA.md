# ISyMarket en iPhone

En la versión 0.8 central, entra en **Cuenta → Sincronizar tienda y pedidos** para guardar una copia privada. Comprueba el correo antes de activar. Puedes revisar la fecha en **Ver mi copia**. Para pausar, abre **Sincronización activada → Pausar sincronización**. La web muestra la última copia en modo lectura. Para compilar la variante central y usar el piloto, consulta [la guía del piloto central](../cuentas/GUIA.md). Las instrucciones de Wi-Fi de esta página corresponden a la variante local.

La versión 0.6 incluye Cuenta y [avisos de pedidos](../GUIA.md#cuenta-y-avisos-de-pedidos). La app abre el menú permanente de Netlify y permite revisar pedidos al volver a la app. Para compartir el menú en internet o en la misma red, sigue [la guía de Mi negocio](../GUIA.md). Solo los modos en vivo y Wi-Fi requieren dejar la app abierta. El enlace permanente guarda el menú y los pedidos de práctica en Cloudflare. El historial de ventas permanece en el dispositivo. Compartir por Wi-Fi permite consultar el menú y enviar pedidos de práctica desde otro celular. NFC, QR y enlace simulan el pago en esta versión. La Caja no procesa tarjetas ni confirma depósitos reales.

## Prueba rápida

1. Abre ISyMarket y comprueba que aparece **Práctica**.
2. Toca **Pregúntale a CoDiA** y elige **Cóbrale dos cafés y una concha**. Debes ver dos cafés por $60 y una concha por $15. Puedes cerrar la vista sin registrar nada.
3. Para dictarlo, toca el micrófono desde la Caja. La primera vez iOS solicita acceso al reconocimiento de voz y al micrófono. Acepta solo si quieres usar la voz. Si prefieres, escribe el pedido.
4. Di la frase y revisa la transcripción y el total de **$75.00 MXN**. Corrige cualquier error antes de confirmar. Si completas el pago simulado, encontrarás el ticket de práctica en **Mis ventas**.

La app usa el reconocimiento de voz de iOS en español de México. Si el dispositivo admite reconocimiento local, lo solicita. En otros casos Apple puede procesar la voz y necesitar conexión. La captura se detiene al cerrar el asistente, al pasar al fondo o al alcanzar 20 segundos.

## Si la conexión tarda en la versión 0.7.1

Si ves **Cuenta compartida** y falta tu nombre, toca el perfil para actualizarlo. Ante un error temporal la app vuelve a consultar el perfil una sola vez. Una falla de red conserva la sesión. Si el servidor confirma que la sesión venció o fue revocada, vincula otra vez. Puedes cerrar sesión mientras se actualiza el perfil.

Si la conexión se interrumpe mientras introduces los ocho dígitos y sigues viendo **Perfil local**, espera a que se recupere la conexión y genera otro código en la web. Un intento anterior pudo consumir el primero. La app evita enviar automáticamente el mismo código dos veces.

Para probar la lógica de reintentos desde esta carpeta sin usar cuentas ni red, ejecuta lo siguiente con Swift.

```bash
mkdir -p .build
swiftc App/RedCuenta.swift Tests/RedCuentaTest.swift -o .build/prueba-red
.build/prueba-red
```

## Vincular con la web de práctica

Si el IPA incluye el certificado de prueba, en **Cuenta** aparece **Vincular con la web**. Conecta el iPhone y la computadora al mismo Wi-Fi privado. El servicio de cuentas debe estar activo en la computadora.

1. Abre [Mi cuenta](http://localhost:18867/) en la computadora, crea una cuenta ficticia o inicia sesión y elige **Vincular mi iPhone**.
2. En el iPhone toca **Cuenta → Vincular con la web**. Introduce los ocho dígitos en el aviso nativo. Usa únicamente tu propio código. Caduca en dos minutos y generar otro invalida el anterior. Acepta el permiso de red local si quieres conectarte.
3. Comprueba nombre y correo. Para probar la sincronización, guarda un nombre distinto en la web y toca el perfil en el teléfono. El iPhone solo consulta esos dos datos. Las ventas, pedidos, avisos y la tienda siguen asociados al dispositivo.
4. **Cerrar sesión en el iPhone** recupera el perfil local. Si estás sin conexión también cierra todas las sesiones desde la web para revocar la sesión del servidor. **Cerrar todas mis sesiones** invalida los accesos vigentes y se refleja en el iPhone en la siguiente consulta. Las sesiones duran ocho horas.

Si no aparece el botón en la web, revisa la configuración del servicio. Si falla la conexión, comprueba la IP de la computadora, el certificado, el permiso de red local y que la red permita comunicar dispositivos entre sí. Tras varios códigos incorrectos espera dos minutos. No instales perfiles de confianza en el teléfono.

## Preparar el enlace opcional de prueba

El servidor predeterminado escucha solo en la computadora. Para habilitar también el iPhone, elige una dirección privada de tu interfaz Wi-Fi y una carpeta privada **nueva** fuera del repositorio. Desde la raíz del proyecto, con el puerto 18867 libre y en una red de confianza, ejecuta lo siguiente en Bash. Sustituye la dirección de ejemplo antes de continuar.

```bash
umask 077
export ISM_PHONE_IP=192.168.1.100
dir=$(mktemp -d "$HOME/.ism-iphone.XXXXXXXX")
export ISM_PHONE_KEY="$dir/private.pem" ISM_PHONE_CERT="$dir/cert.pem"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days 7 \
  -subj '/CN=ISyMarket practica' -addext "subjectAltName=IP:$ISM_PHONE_IP" \
  -addext 'basicConstraints=critical,CA:false' -addext 'keyUsage=critical,digitalSignature' \
  -addext 'extendedKeyUsage=serverAuth' -keyout "$ISM_PHONE_KEY" -out "$ISM_PHONE_CERT"
bun --no-env-file src/api/identity_sandbox.ts
```

Detén el proceso con Ctrl+C para cerrar el enlace. El servicio HTTPS de la red local usa el puerto 18868. Solo recibe canjes, consultas de perfil y cierres de sesión del teléfono. El formulario y el inicio con Google quedan en la computadora. No publiques este puerto en internet. Para compilar el IPA en otra terminal exporta la misma IP y la ruta al certificado público en `ISM_PHONE_IP` e `ISM_PHONE_CERT`. El empaquetador incorpora ambos al IPA. La clave privada permanece en la computadora. Un cambio de IP o de certificado requiere un nuevo IPA. Sin esas variables el IPA mantiene el perfil local independiente.

## Generar el IPA en Linux

Usa Swift 6, xtool configurado con el SDK de iOS, Bun y Python 3 con Pillow. Desde esta carpeta ejecuta los siguientes comandos con una ruta de salida libre.

```bash
xtool dev build -c release --ipa
python3 empaquetar.py "$HOME/Descargas/ISyMarket.ipa"
```

El segundo comando incorpora la interfaz y los recursos de la Caja al IPA. Rechaza sobrescribir el archivo de destino. Usa ese IPA para la firma. El destino mínimo es iOS 16.

## Instalar con AppLoader

Con el iPhone desbloqueado y conectado por USB, abre sus documentos compartidos en Linux y copia el IPA a la carpeta AppLoader. Dentro de AppLoader elige **Instalar → Elegir archivo .ipa desde Archivos → En mi iPhone → AppLoader → ISyMarket-Identidad-06.ipa**. Verifica el nombre y usa **Firmar e instalar en este iPhone** con tu configuración habitual. Si iOS solicita autorización, revísala en el dispositivo. Cuando caduque el perfil, renueva la firma en AppLoader.
