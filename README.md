<div align="center">

<img src="src/web/icon.svg" width="56" height="56" alt="" />

# ISyMarket

**Abre tu tienda sin programar, recibe pedidos y cobra con CoDi a través de Pey.**

[**Probar una compra**](https://nodannybaanks.github.io/ISyMarket/tienda.html?slug=tacos-lupe) · [Crear una tienda](https://nodannybaanks.github.io/ISyMarket/facil.html) · [Ver el cobro real](evidence/golive_20261207/RESULTADO.md)

[Hackatón México 2026](docs/HACKATHON.md) · [Guía de uso](GUIA.md) · [Documentación técnica](#arquitectura)

</div>

<a id="hackaton-mexico-2026"></a>

Doña Lupe tiene dos pedidos de $25 en el mostrador. Acaba de recibir un pago. **¿Cuál de los dos puede entregar?**

ISyMarket vincula cada cobro con su pedido, desde el catálogo hasta el recibo. El servidor verifica el aviso firmado de Pey y consulta la transacción antes de marcar el pedido como pagado. Así, Doña Lupe puede identificar la venta aunque los importes coincidan. El dinero llega a la cuenta del comercio sin pasar por ISyMarket.

**La demo pública simula los pagos.** Puedes recorrerla sin cuenta ni aplicación bancaria. También puedes revisar la [evidencia de un cobro real de $0.01 MXN](#evidencia-y-rigor) a la cuenta del equipo.

<a id="demo-en-vivo"></a>

## Una compra en tres minutos

1. **Arma el pedido.** Abre [Tacos Doña Lupe](https://nodannybaanks.github.io/ISyMarket/tienda.html?slug=tacos-lupe). En la primera visita, revisa el aviso y pulsa **Aceptar y continuar** si estás de acuerdo. Agrega un taco al pastor con **+** y pulsa **Pedir y pagar**.
2. **Comprueba el importe.** Verás **$25.00 MXN** y **Pendiente de pago**. Pulsa **Pagar con CoDi**. El QR es de prueba. Sin escanearlo, baja hasta **Simular pago (modo prueba)** y pulsa el botón.
3. **Comprueba el folio.** El número de pedido se conserva y el estado cambia a **Pago simulado · modo prueba**. Descarga el comprobante en PNG o el **Recibo de prueba (JSON)**.

<a id="galeria"></a>

| 1 · Pedido | 2 · QR de prueba | 3 · Comprobante |
| :---: | :---: | :---: |
| [![Un taco al pastor de $25 pendiente de pago](docs/assets/demo-pedido.png)](docs/assets/demo-pedido.png) | [![El mismo pedido con un QR simulado por $25](docs/assets/demo-qr.png)](docs/assets/demo-qr.png) | [![Pago simulado con descarga del comprobante](docs/assets/demo-pagado.png)](docs/assets/demo-pagado.png) |

[GitHub Pages](https://nodannybaanks.github.io/ISyMarket/) guarda tus cambios en este navegador. Usa datos ficticios. Las tiendas que crees aquí solo se pueden abrir desde el mismo perfil. Puedes compartir el enlace de la [tienda de ejemplo](https://nodannybaanks.github.io/ISyMarket/s/tacos-lupe/).

<a id="evidencia-y-rigor"></a>

## Qué pasó cuando venció el primer QR

El **7 de diciembre de 2026**, el primer QR de un pedido de prueba venció sin pago. El equipo generó otro para **el mismo pedido** y el comprador aprobó **$0.01 MXN** en la aplicación de BBVA. Así quedó registrado el cobro real.

| Qué se comprobó | Dónde verlo |
|---|---|
| El primer QR venció y se pudo reintentar el cobro. | [Cronología e intentos](evidence/golive_20261207/RESULTADO.md) |
| El servidor verificó la firma del aviso de Pey y procesó el evento de pago. | [Registro del webhook](evidence/golive_20261207/webhook_verificado.json) |
| La consulta a Pey confirmó la liquidación de un centavo. | [Transacción](evidence/golive_20261207/transaccion.json) |
| El recibo vincula el pedido con esa transacción e incluye su huella SHA-256. | [Recibo JSON](evidence/golive_20261207/receipt.json) · [Hashes de los archivos](evidence/golive_20261207/SHA256SUMS.txt) |

**Alcance de la prueba.** La Integradora cobró en su propia cuenta de demostración (`OWN_ACCOUNT`). Quedan pendientes las credenciales productivas, la autorización de Pey y la validación de cobros para terceros.

<details>
<summary>Verificar la integridad del recibo con Bun</summary>

Desde la raíz del repositorio, recalcula la huella del contenido con la misma función que usa ISyMarket.

```bash
bun --no-env-file -e '
import { canonical, sha256Hex } from "./src/core/util";
import data from "./evidence/golive_20261207/receipt.json";
if (sha256Hex(canonical(data.receipt)) !== data.receipt_sha256) throw Error("SHA-256 distinto");
console.log("La huella del recibo coincide");
'
```

Esta comprobación compara el contenido con la huella guardada. Para revisar cómo se confirmó el pago, consulta la [bitácora del cobro](evidence/golive_20261207/RESULTADO.md).

</details>

<a id="capacidades"></a>

## Del lado del comercio

- **Publica tu menú.** En [Modo Fácil](https://nodannybaanks.github.io/ISyMarket/facil.html) agrega productos, fotos y precios. En **Editar tienda → Editor visual**, arrastra una sección o haz doble clic en un título. Revisa la vista móvil antes de publicar.
- **Diseña con CoDiA.** Explora el editor de [Studio en la demo pública](https://nodannybaanks.github.io/ISyMarket/studio.html). Para usar el chat, conecta un asistente en tu servidor local y pídele «Pon el horario junto al nombre de la tienda y conserva los precios». Revisa el borrador y decide cuándo publicarlo.
- **Vende también en mostrador.** Usa el catálogo en Caja, controla existencias y consulta los pedidos. La [guía de Mi clientela](docs/CLIENTELA.md) explica cómo registrar ventas a crédito y abonos.

<details>
<summary>Ver Modo Fácil y Studio</summary>

| Modo Fácil | Studio |
| :---: | :---: |
| [![Edición guiada con vista previa en celular](docs/assets/facil-desktop.png)](docs/assets/facil-desktop.png) | [![Área de conversación y diseño de Studio](docs/assets/studio-dark.png)](docs/assets/studio-dark.png) |

Capturas del 3 de diciembre de 2026 en modo de prueba.

</details>

<a id="inicio-rapido"></a>

## Prueba local para el jurado

Para ver al comprador y al comercio en la misma pantalla, abre una terminal en la carpeta que contiene `wizard`. Necesitas Python 3.10 o posterior y conexión a internet.

```bash
python3 wizard setup --no-codex
```

Mantén abierta la terminal. En [Configuración](http://127.0.0.1:18842/setup) elige **Mensajes → Probar ahora**. La panadería de ejemplo simula Linq y Pey. Puedes completar el pedido sin iniciar sesión, enviar mensajes reales ni mover dinero.

1. **Cliente.** Pulsa **Buscar cerca → Elegir Horno → Pedir pan · $15 → Sí**. El pedido incluye dos bolillos de $2.50 y una concha de $10.
2. **Panadería.** Pulsa **Proponer tiempo**. Regresa al chat, acepta con **Sí** y pulsa **Simular pago**.
3. **Entrega.** En la bandeja, pulsa **Preparar → Marcar listo → Entregar**. Comprueba que el cliente recibe los avisos en el chat.

Para probar CoDiA con tu cuenta, ejecuta `python3 wizard setup` y sigue la [guía de conexión](GUIA.md#jurado). Cada proveedor gestiona su propio acceso.

<a id="arquitectura"></a>

## Cómo funciona

| Componente | Responsabilidad |
|---|---|
| [Editor y DocumentIR](src/commerce/document.ts) | Modo Fácil y Studio trabajan sobre un documento que describe la tienda. La publicación genera una versión que se puede consultar y recuperar. |
| [Catálogo y pedidos](src/commerce/orders.ts) | El servidor calcula el total con los [precios de la tienda](src/commerce/quote.ts) y conserva el detalle del pedido. |
| [Pagos](docs/PAYMENTS.md) | La integración con Pey distingue una solicitud de cobro de una transacción confirmada y emite el recibo. |
| [Mercado de servicios](docs/ARCHITECTURE.md) | Permite contratar personas, cómputo y agentes mediante ofertas y contratos versionados. La entrega, la aceptación y el pago se registran por separado. |
| [Herramientas MCP](docs/MCP.md) | Los agentes usan los permisos del núcleo de comercio. Firmar y aceptar contratos requiere intervención humana. |

<details>
<summary>Desarrollo local, pruebas y configuración</summary>

Usa [Bun](https://bun.sh/) y una terminal compatible con Bash. El repositorio fija la versión de Bun en [package.json](package.json).

```bash
bun install --frozen-lockfile
ISYMARKET_DEV_SIGNUP=1 PEY_MODE=fixture ISYMARKET_DB=data/demo.sqlite bun --no-env-file src/api/main.ts
```

Abre [Inicio](http://127.0.0.1:8787/), [Modo Fácil](http://127.0.0.1:8787/facil) o [Studio](http://127.0.0.1:8787/studio). El alta rápida de cuentas es para desarrollo local. El modo `fixture` usa pagos simulados. Por defecto, `PEY_MODE` está en `off`.

Para habilitar la búsqueda por código postal, ejecuta `bun run scripts/build_cp_catalog.ts`. También puedes seleccionar estado y municipio manualmente.

```bash
bunx tsc --noEmit
bun test

# Recorridos de comercio y cobro simulado
bun run scripts/demo_slice.ts
bun run scripts/demo_payment_fixture.ts
bun run scripts/ui_payment_check.ts

# Compilar y probar la demo estática
bun run build:pages
bun run scripts/ui_pages_check.ts
```

Las pruebas de navegador requieren Chrome o Chromium. Las pruebas de aislamiento del worker usan Linux y `bwrap`. Consulta los [resultados de CI de main](https://github.com/nodannybaanks/ISyMarket/actions/workflows/ci.yml) y el [despliegue de Pages](https://github.com/nodannybaanks/ISyMarket/actions/workflows/pages.yml).

</details>

[API](docs/API.md) · [Modelo de amenazas](docs/THREAT_MODEL.md) · [Decisiones técnicas](docs/adr/) · [Aceptación](docs/ACCEPTANCE.md) · [Escrow simulado](docs/ESCROW.md) · [Hoja de ruta](docs/ROADMAP.md) · [Investigación](docs/RESEARCH.md) · [Bitácora](docs/LOG.md)

<a id="alcance-y-licencia"></a>

## Independencia y licencia

ISyMarket es un proyecto independiente para el Hackatón México 2026, sin afiliación oficial con Pey ni con Banco de México. El proyecto figura como `UNLICENSED` en [package.json](package.json). Los recursos de terceros conservan sus [licencias y atribuciones](vendor/).
