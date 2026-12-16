# ISyMarket Práctica en Android 0.8.0

## Instalar o actualizar

Descarga el APK desde las [versiones del proyecto](https://github.com/nodannybaanks/ISyMarket/releases) en un Android 8 o posterior con WebView actualizado. Es una compilación de prueba firmada con la clave de depuración local. El paquete es `mx.isymarket.caja.demo` y la versión interna es 10.

Si ya tienes la 0.2, elige **Actualizar**. Si Android indica una firma incompatible, conserva la instalación y los datos actuales. Pide al equipo una compilación con la misma firma. El permiso de instalación del navegador se puede quitar al terminar.

## Probar con Diego

1. Abre **ISyMarket Práctica**. La primera pantalla sigue mostrando el negocio de ejemplo. Toca **Pregúntale a CoDiA** y di o escribe «Cóbrale dos cafés y una concha». Verifica el total de $75 y elige **Código QR → Simular pago aquí**. El dictado depende del reconocedor de voz instalado y del permiso de micrófono. Los cobros son de práctica.
2. Abre **Mi tienda**, agrega un producto y elige una foto. Para compartir usa **Compartir por Wi-Fi → Crear QR del menú**. El comprador debe estar en la misma red de confianza, con comunicación entre clientes. Usa solo datos ficticios. El menú temporal usa HTTP y se cierra al salir, bloquear o cambiar el catálogo.
3. Entra en **Cuenta → Vincular con la web → Abrir cuenta web**. Usa tu propia [cuenta de práctica por invitación](https://isymarket-cuentas-practica.danielbaanksyy.workers.dev/). En la web el botón aún se llama **Vincular mi iPhone**. El código también funciona en Android, dura dos minutos y se usa una vez. Regresa a la app y vuelve a tocar **Vincular con la web**.
4. Si ya hay una copia, toca **Ver mi copia**. Para crear una con tu propia cuenta usa **Sincronizar tienda y pedidos → Activar y guardar**. Comprueba antes el correo y usa fotos de práctica. Revisa el resultado desde **Ver tienda y pedidos** en la cuenta web. La primera copia queda asociada al dispositivo que la firmó. Otro dispositivo vinculado puede consultarla, pero no reemplazarla ni restaurarla sobre su catálogo local.
5. **Sincronización activada** permite actualizar o pausar los envíos. Al cerrar sesión se conserva el negocio local y la última copia remota. Los cambios se envían mientras usas la app. La copia contiene productos y pedidos de práctica. Excluye ventas de Caja y datos de pago.

## Enlaces y avisos

Los servicios de publicación del piloto comprueban la firma de un solo teléfono autorizado. Vincular la cuenta no concede permiso de publicación. El dispositivo autorizado puede publicar o pausar su enlace permanente, recibir pedidos al volver a la app y abrir un enlace en vivo con la app visible. En **Pedidos → Actualizar** puedes comprobar la conexión. Si el teléfono carece de autorización, usa la opción Wi-Fi. No reemplaces la clave del iPhone para hacer una prueba.

Con el enlace permanente autorizado, abre **Cuenta → Avisos de pedidos** y usa Chrome para pegar el código temporal y permitir Web Push. El aviso llega por el navegador y el botón para abrir pedidos regresa a la app. El piloto solo tiene una suscripción de avisos a la vez. El código dura diez minutos y debes tratarlo como privado.

## Compilar y comprobar

Necesitas Linux, JDK 21, SDK Android 35, Build Tools 35.0.0, curl, zip, sha256sum y una clave local de depuración de Android Studio. Desde la raíz del repositorio ejecuta

```bash
bash movil/android/compilar.sh
python3 movil/android/prueba.py "ruta/al/ISyMarket-Practica.apk"
```

La última línea de compilación indica la huella y la ruta real del APK. La prueba usa Java, Python 3, Playwright y Chrome. Ejecuta la prueba junto a los archivos de compilación. Compara los recursos con las fuentes, verifica las firmas con el JDK y comprueba la interfaz con un puente Android simulado. La cámara, el dictado, las notificaciones y el uso entre redes requieren ensayos en dispositivos compatibles.

La compilación descarga las dependencias de Maven Central y valida sus huellas en `deps.sha256`. Las licencias se incluyen en el APK. La clave de firma del APK es independiente de la clave privada de la tienda. La sesión y la semilla Ed25519 se cifran con una clave de Android Keystore. El piloto de cuentas y la publicación mantienen permisos separados.
