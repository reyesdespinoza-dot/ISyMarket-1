# Tienda en vivo · operación del piloto

Abre **ISyMarket → Mi tienda → Publicar en internet → Abrir mi tienda en internet**. En el iPhone vinculado puedes usar el nombre `horno-de-miga` y compartir el enlace sin una computadora.

**Solo para pedidos de práctica.** Una sola tienda y un solo iPhone. No guardes la llave de firma ni credenciales de Cloudflare en la app o en el repositorio. La clave de firma se genera en el llavero del iPhone. El servidor reconoce su huella pública. No hay un registro abierto de vendedores.

## Verificación local para el equipo

Desde la raíz del repositorio, prepara los archivos públicos.

```bash
bun --no-env-file movil/nube/preparar.js
```

```text
Recursos públicos preparados
```

Prueba el servicio en local con Python, cryptography, websockets, requests y el ejecutable de Wrangler 4.123.0. El parámetro final representa la ruta local a la CLI de Wrangler. El ensayo crea una clave temporal en memoria y usa el puerto local 18975.

```bash
python3 movil/nube/probar.py node "$WRANGLER_JS"
```

Última línea observada con la ruta absoluta al ejecutable.

```text
OK · tienda cerrada, firma, menú, pedido, folio y desconexión
```

## Señales y soluciones

| Señal | Qué revisar |
|---|---|
| Tienda en vivo | El servidor aceptó la firma del iPhone. Abre el enlace desde otro dispositivo. |
| Identificador de activación | Comprueba conectividad y hora. Solo si cambió el equipo, verifica presencialmente la huella pública antes de autorizarlo. |
| Menú 503 | No hay una tienda conectada con ese nombre. Comprueba el nombre del enlace y deja la app abierta. |
| Menú 504 | El teléfono no respondió a tiempo. Revisa que conserve conexión y vuelve a abrir la tienda. |
| Pedido 409 o 429 | Antes de repetir revisa el folio en el teléfono. Puede haber cambiado el menú o superarse el límite de solicitudes. |

## Precauciones de operación

- La primera vinculación del piloto requiere un operador con acceso al Worker. El identificador es el prefijo de 128 bits de SHA-256 de la clave pública Ed25519. El despliegue de prueba usó Wrangler con la variable PHONE_ID. Conserva esa variable en futuros despliegues. Si falta, se rechazan todos los teléfonos. No se guarda la huella en el código.
- El nombre del servicio y el dominio deben coincidir con EnVivo.swift. Cambiar solo el DNS no cambia el enlace que genera la app.
- La app controla el catálogo. Cloudflare sirve archivos públicos, transmite mensajes y conserva temporalmente identificadores de conexión para impedir repeticiones. El vendedor puede cerrar el acceso desde su teléfono. No hay entrega en segundo plano.
- Si cambia un archivo público, revisa la copia anterior de data/caja-movil/vivo/publico antes de preparar otra versión. El preparador evita sobrescribir versiones diferentes. La carpeta no se incluye en Git.
- El navegador conserva el menú que ya mostró. Cuando la tienda cierra, los pedidos requieren volver a conectar y obtener respuesta del iPhone.
