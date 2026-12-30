# Logic Lab Market (módulo `market`)

Sistema de **comercio / supermercado** para VARIOS clientes en una sola app y un solo módulo.
Es la versión completa de lo que Piloto y Mauro hacen por separado: escáner de códigos de barras,
cobrar con ticket, fiar (cuenta corriente), clientes, stock, panel de control, mes, turnos con
caja inicial y cierre de caja, y monitoreo para el dueño.

Frontend: `frontend-market` (repo `MoNRaSpGit/frontend-market`). Decidido y construido el 18/12/2026.

## La decisión de diseño (importante)

**Cada cliente tiene sus PROPIAS tablas**: `saas_market_t<id>_products`, `_sales`, `_sale_items`,
`_clients`, `_account_entries`, `_account_payments`, `_shifts`, `_shift_sessions`, `_events`.
Se eligió esto (y no una columna `tenant_id` en tablas compartidas) para conservar el aislamiento
de los proyectos individuales: un error en una consulta no puede mezclar datos de dos clientes,
y respaldar/exportar/borrar un cliente es tocar solo sus tablas.

- Tablas GLOBALES (migración 184): `saas_market_tenants`, `saas_market_users`, `saas_market_sessions`.
- El `tenantId` sale **siempre de la sesión** (token), nunca de lo que manda la app.
  `tenantTable(tenantId, "products")` en `market-schema.ts` valida que sea un entero positivo y es la
  ÚNICA forma de armar un nombre de tabla. No concatenar nombres de tabla a mano en ningún lado.
- `market-schema.ts` es la **única fuente del esquema por cliente**.

## Alta de un cliente

```
cd backend && npm run build
node scripts/create-market-tenant.js <slug> "<Nombre del comercio>" <usuario-admin> <clave-admin> [usuario-operario] [clave-operario] [plan]
```
Crea el cliente, todas sus tablas, los turnos por defecto (Turno 1 / Turno 2) y los usuarios.
Idempotente. Las claves NO se guardan en el repo. El login no distingue mayúsculas (como gym/reservas).

## Cambiar la estructura de las tablas (con clientes existentes)

1. Subir `MARKET_SCHEMA_VERSION` y agregar el paso en `MARKET_UPGRADES` (`market-schema.ts`);
   si es una tabla nueva, agregarla a `TABLES_DDL`.
2. `npm run build && node scripts/upgrade-market-tenants.js` (recorre TODOS los clientes).

## Roles y planes

- Roles: `admin` (dueño) y `operario` (empleado de mostrador).
  - operario: Productos (escáner), Stock, Clientes (cuenta corriente), Panel de control **sin la ganancia**
    (el servidor manda `profitAmount: null`; la app deja la cajita vacía), abrir/cerrar SU turno.
  - admin: todo lo anterior + ganancia, Mes, Turnos y caja, Monitoreo, borrar clientes.
- Planes: hoy solo `full` (`market-plans.ts`). Los planes chicos se arman sacando funciones de
  `MARKET_PLANS`. El **backend verifica el plan y el rol en cada endpoint** (`auth.require(...)`);
  la app además esconde pestañas, pero eso no es seguridad.

## Turnos y caja

- Los turnos son configurables por cliente (`PUT /market/shifts`, solo admin): Turno 1/2, Mañana/Noche...
- Un operario, al entrar, elige turno y declara la **caja inicial**. Si el comercio tiene turnos
  configurados y el operario no abrió el suyo, **no puede vender** (409). El admin vende sin turno.
- Cierre (`POST /market/shifts/close`): desde el 30/12/2026 el operario ve la cuenta hecha (lo que tiene que haber) antes de escribir lo contado; el ticket se imprime solo y el cierre queda en los Movimientos del Panel (`shiftClosures`).
  Esperado = caja inicial + ventas en efectivo + cobros de cuenta - pagos de la caja del turno.
- Ticket de cierre (19/12/2026, `GET /market/shifts/sessions/:id/report`): ya cerrado, el operario ve
  e imprime el resumen de SU turno (incluye lo esperado y la diferencia). El admin lo reimprime desde
  Turnos y caja. Sin ganancia. Front: `services/market.closeTicket.ts`.
- Los cobros de cuenta se asumen en efectivo.

## Monitoreo (solo admin)

- **Historial** (`GET /market/monitor/events?sinceId=`): solo lo IMPORTANTE — altas y cambios de
  producto (precio antes→después, nombre, stock), altas/bajas de cliente, fiados, cobros de cuenta,
  turnos, logins. Las ventas comunes NO se anotan. `MarketEventsService.log` nunca tira error.
- **En vivo** (`GET /market/monitor/live`): carrito que cada usuario tiene escaneado AHORA.
  Vive solo en memoria del servidor (`PUT /market/live-cart`), vence a los 2 min. Con varias
  instancias del backend habría que pasarlo a la base (hoy Render corre una).
- La app consulta cada 5 s **solo mientras la pestaña Monitoreo está a la vista** (cuidar los 5 GB/mes
  de Render). No hay sockets: se consideró y el polling liviano alcanza.

## Pendientes / ideas

- **Mauro** es el primer cliente real de Market, pero hoy usa su propio sistema (`/mauro`, tablas
  `saas_mauro_*`, frontend-mauro) y está **cargando datos reales**: NO tocarlo. Cuando termine, se
  migra copiando (no moviendo) sus productos, stock, clientes, cuenta corriente y ventas a su cliente
  Market, se compara fila por fila y recién ahí se cambia el link. Respaldo previo obligatorio.
- Clientes de PRUEBA en producción: `mkttesta` (#1) y `mkttestb` (#2) con usuarios `mkttesta-admin`,
  `mkttesta-op`, `mkttestb-admin`, `mkttestb-op`. Borrarlos antes de usar Market con clientes reales
  (o dejarlos desactivados: `UPDATE saas_market_tenants SET active = 0`).
- Planes más chicos (Básico/Medio) cuando el usuario diga qué pestañas van en cada uno.
- Logo y teléfono del ticket por cliente (hoy el ticket usa el nombre del comercio de la sesión).
- Compartir códigos de barras entre clientes (tabla global solo con código + nombre sugerido, sin
  precios): idea opcional, no hecha.
