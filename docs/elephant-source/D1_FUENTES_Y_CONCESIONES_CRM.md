# D1 — Gestión de fuentes de datos y concesiones desde el CRM

Borrador apilado sobre D0 (#1378). Alcance autorizado: gestión de fuentes y concesiones por interfaz del CRM, trazabilidad,
aislamiento, revocación y «privado con aviso». **No concede ningún permiso real** (no crea concesiones por sí mismo) **ni abre
acceso entre empresas**: solo da a la administración central la herramienta para hacerlo, con su sesión y su motivo.

## Qué reutiliza (no duplica el motor de autorización)
- `decideAccess` / `DataSourceRegistry` (D0): siguen siendo la única decisión de acceso en lectura. D1 no la toca.
- `DataGrantService` / `DataGrantStore` (D0): validación, vigencia, duplicados, rastro de eventos. D1 solo añade HTTP y permisos.
- Permisos del plano de control: consultar `tenants:read`; escribir una PERSONA con `entitlements:write` (mismo criterio que
  las cortesías). No se crea ningún ámbito nuevo.
- #1415 (revocación de capacidades corporativas): independiente. Las concesiones se evalúan en cada lectura (sin caché), así que
  la revocación es inmediata; #1415 afecta a quién maneja Studio, no a estas concesiones. Cuando D2 conecte Studio, la lectura
  de una fuente concedida seguirá exigiendo que la sesión conserve la capacidad de Studio (ya garantizado por #1415).
- Telefonía: sin solape (otras tablas y rutas). Si Telefonía publica fuentes propias, entran como un descriptor más.

## Cerrado por defecto (decisión de Dirección)
- La lista de fuentes concedibles (`descriptors.ts`) es una **lista permitida explícita y hoy está vacía**: el plano de control no
  ofrece ni admite concesiones de ninguna fuente hasta que D2 valide el catálogo canónico y se añada su descriptor.
- No hay atributos comerciales inventados. Un descriptor `provisional` solo se muestra; no admite concesiones (409 `source_not_authorized`).
- Campos **internos** (`internal: true`: costes, proveedores, márgenes…) jamás se conceden, ni con el aviso confirmado (403 `internal_field`).
- Las pruebas usan solo fuentes ficticias (`descriptors.fixture.ts`), que producción no importa.

## Rutas (`/cp/v1/data-sources`)
| Método y ruta | Permiso | Qué hace |
|---|---|---|
| GET `/data-sources` | tenants:read | Fuentes, colecciones, campos (públicos/privados) y concesiones activas |
| GET `/data-sources/grants?sourceKey&status&granteeId` | tenants:read | Concesiones, con `effective` (vigente ahora) |
| GET `/data-sources/tenants/:tenantId/grants` | tenants:read | Pestaña «Fuentes de datos» de la ficha de empresa |
| GET `/data-sources/grants/:id` | tenants:read | Detalle y línea de tiempo (granted/limited/extended/revoked, quién y cuándo) |
| POST `/data-sources/grants` | persona + entitlements:write | Conceder (fuente, colección o «*», campos, máximo, vigencia, motivo) |
| POST `/data-sources/grants/:id/limit` | ídem | Limitar campos/máximo |
| POST `/data-sources/grants/:id/extend` | ídem | Cambiar vencimiento |
| POST `/data-sources/grants/:id/revoke` | ídem | Revocar (con motivo; efecto en la siguiente lectura) |

Reglas: el destinatario es una empresa existente; solo se conceden fuentes `granted` y autorizadas de la lista permitida; los campos
nombrados deben existir; cuerpo estricto (sin campos desconocidos); motivo obligatorio. Cada cambio queda en el historial de la
concesión (D0) **y** en el de la empresa destinataria (`data_source.*`).

**Privado con aviso.** Una concesión sin lista de campos solo expone los públicos. Nombrar campos no públicos exige
`acknowledgePrivate: true`; sin él, 409 `private_fields` con la lista. Se exige otra vez al limitar hacia un campo privado.

## Interfaz del CRM (repositorio `big-elephant-crm`, pendiente; no incluida en este PR)
1. **Ajustes → Fuentes de datos**: tabla de fuentes con colecciones, campos (insignia «privado») y nº de concesiones activas.
2. **Ficha de empresa → pestaña «Fuentes de datos»**: concesiones de esa empresa con estado (vigente, vencida, revocada),
   botón «Conceder acceso» (asistente: fuente → colección → campos → máximo → vigencia → motivo). Al marcar un campo privado,
   aviso en rojo con casilla obligatoria «Confirmo que esta empresa puede ver estos datos».
3. Acciones por concesión: limitar, ampliar vigencia, revocar (confirmación + motivo), y «Historial» con la línea de tiempo.
4. Solo visible/activo con `entitlements:write`; el resto ve en solo lectura. Textos ES/DE como el resto del CRM.

## Migración
**Ninguna.** Reutiliza `0025_data_source_grants` (D0). No se reserva numeración. Si una fase posterior la necesitara, el
siguiente hueco es 0026, y se confirmaría con Soporte antes de reservarlo.

## Pruebas
- `server/dataSourcesD1.e2e.mysql.test.ts` (MySQL real, plano de control completo): permisos (ventas, token, sin sesión),
  validación, duplicados, limitar/ampliar/revocar con rastro, historial de empresa, aviso de campos privados, aislamiento
  entre empresas y revocación efectiva leyendo con `DataSourceRegistry`.
- D0 sin cambios: `dataSourcesD0.test.ts` y `dataSourcesD0.mysql.test.ts`.

## Fuera de alcance (a propósito)
Conexión de la fuente real de Studio (D2), vista previa de borradores, comisiones/liquidaciones entre empresas, cualquier
concesión real, y la interfaz del CRM (siguiente PR en su repositorio).

## Reversión
Revertir el PR (sin migraciones ni datos). Las rutas solo existen si el registro tiene la tabla de D0.
