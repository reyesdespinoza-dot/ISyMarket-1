# Protección de enlaces de cobro en ISyMarket

Desde la raíz del repositorio, prueba el flujo con el proveedor simulado y Chromium local.

```bash
bun --no-env-file test tests/link_guard.test.ts tests/commerce.test.ts
```

**Regla de operación.** Entrega el pedido cuando ISyMarket confirme el pago completo. Si hay una discrepancia, revisa la transacción en Pey antes de solicitar otro pago. Nunca pidas datos de tarjeta por chat, voz o formulario de ISyMarket.

## Resultado de la prueba local

```text
 23 pass
 0 fail
 276 expect() calls
Ran 23 tests across 2 files. [5.16s]
```

## Pausar la creación de enlaces

1. En la configuración del servidor de la tienda, establece `ISYMARKET_PAUSE_NEW_LINKS=1` y reinicia todas las instancias de la API con la configuración habitual. La pausa está desactivada de forma predeterminada.
2. Comprueba en `/v1/config` que `new_links_paused` vale `true`. Recarga la tienda. Debe ofrecer CoDi y avisar que los enlaces están en pausa.
3. Si la Caja ya había creado el pedido, pulsa **Cobrar este pedido con QR CoDi** cuando aparezca. Comprueba el importe antes de enseñarle el código al cliente.
4. Para reanudar, establece `ISYMARKET_PAUSE_NEW_LINKS=0`, reinicia las instancias y recarga. El campo de pausa desaparece.

La pausa afecta a los enlaces nuevos, incluso si el comprador pensaba elegir CoDi dentro del enlace. Los QR directos y las solicitudes CoDi al celular siguen disponibles. Los enlaces ya emitidos pueden seguir activos en Pey. Si sospechas abuso, revisa esos enlaces con el proveedor. Mantén activa la recepción de confirmaciones.

## Interpretar el resultado

| Señal | Acción |
|---|---|
| `LINK_LIMITED` | Espera a que baje el volumen o selecciona CoDi. Revisa los eventos `payment.link_limited` de la tienda. |
| `LINK_PAUSED` | La API suspendió la emisión. Usa CoDi directo. |
| `UNKNOWN` | Pey pudo haber creado un enlace. Revisa el pedido y consulta al proveedor antes de reintentar. |
| `TRANSACTION_MISMATCH` | Revisa el identificador, moneda, método, saldo y monto base. Vuelve a consultar a Pey. |
| `PAID` | El pedido está liquidado. Confirma que sea una venta real antes de entregar mercancía. |

## Alcance y límites

Los límites iniciales cuentan intentos de creación de enlaces sin confirmar, incluidos fallos y solicitudes en curso. Se admiten hasta 3 por pedido en 15 minutos, 12 por tienda en 1 minuto y 60 por base de datos en 15 minutos. Se comparten entre procesos sobre la misma base. Un enlace abierto se reutiliza. Al confirmarse, deja de consumir cupo. El registro de bloqueos agrupa los avisos por tienda y minuto.

Son valores iniciales para comercios pequeños. Una ráfaga legítima también puede activar la pausa temporal. Revisa los eventos antes de ajustarlos en `src/payments/link_guard.ts`. Un comprador puede pedir un enlace por el saldo completo. El comercio conserva la opción de preparar abonos.

La API de pedidos solo acepta los campos previstos. El formulario de tarjeta está en Pey. ISyMarket no ve cuántos intentos ocurren dentro de un enlace, el CVV ni el resultado de un reto 3DS en esta integración. Confirma con el proveedor sus controles antes de habilitar tarjeta si necesitas autorización explícita en cada compra. Consulta también la [guía del procesador sobre protección contra pruebas de tarjetas](https://docs.stripe.com/disputes/prevention/card-testing).

La validación del destino acepta los formatos conocidos de enlaces de pago en app.pey.mx. Si Pey cambia de dominio o formato, revisa su documentación antes de modificar la validación. Los controles cubren los pedidos gestionados por el servidor de ISyMarket. La aplicación de práctica en el teléfono continúa aislada.
