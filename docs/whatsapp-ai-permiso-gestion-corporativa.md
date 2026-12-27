# Permiso corporativo de administración de WhatsApp IA (`whatsapp.manage`)

Estado: para revisión de Dirección (27/12). Rebasada sobre la cabeza actual de #1417 (telefonía), que ya está sobre integración con #1415 publicada. Solo restringe: no amplía ningún privilegio.
Alcance: solo la empresa interna de Big Elephant (Mi Big Elephant). Empresas clientes y soporte delegado no cambian.
Sin Meta real: pruebas con Meta simulado (sin `ES_WA_*`, sin red, sin números, contactos, ventas ni cobros).

## 1. Qué resuelve

Hoy, en la empresa interna, cualquier persona con rol de administración puede configurar la IA de WhatsApp, editar su conocimiento
y tocar la conexión con Meta. Se añade un permiso explícito, **independiente de la licencia y del rol de panel**:

| Condición | Origen | Se concede por defecto |
|---|---|---|
| Licencia `whatsapp-ai` activa | Registro de capacidades (Módulos) | No aplica |
| Rol de panel de administración (`settings.manage`) | Rol del panel | Como hasta ahora |
| Permiso `whatsapp.manage` | Pase corporativo de Mi Big Elephant | **Solo superadministrador**; el administrador no lo recibe |

Para gestionar hacen falta las tres a la vez (AND). Ninguna sustituye a otra: el permiso no escala el rol (ventas con el permiso
sigue sin administrar) y la licencia no concede el permiso.

## 2. Reutilización sin duplicar la guarda

La guarda de #1417 se generaliza, no se copia:

- `server/internalTenants/corporateManagement.ts`: contrato `ManagementArea` y utilidades comunes (`ManagementCapabilityError`, `managementAllowed`).
- `corporateManagementGate` en `server/_core/trpc.ts` sustituye a `corporateTelephonyGate` y recorre las áreas `[TELEPHONY_AREA, WHATSAPP_AREA]`.
- Cada área solo declara su capacidad y su clasificación de rutas (`telephonyPermissions.ts`, `whatsappPermissions.ts`).
- La revocación en sesión abierta, la caducidad de pase, el margen con el plano de control caído y la regla «estado no verificable ⇒ se deniegan las mutaciones» vienen de #1415 vía `ctx.corporate` (`caps` ∩ capacidades vigentes, `verified`). No se toca `server/_core/corporate/*`.
- Capacidad registrada en `capabilities.ts` (`whatsapp.manage`, «Administrar WhatsApp IA»); el valor por defecto del administrador excluye `telephony.manage` y `whatsapp.manage`.

## 3. Clasificación de rutas (fail-closed: lo no listado como equipo es gestión)

| Grupo | Rutas | Requiere `whatsapp.manage` |
|---|---|---|
| Conexión del proveedor | `whatsappCloud.verify`, `setup`, `metaRequirements`, `subscribe`, `metaSignup`, `metaStart`, `metaComplete`, `metaContinue` | Sí |
| Credenciales del proveedor | `integrations.save`, `clear`, `test` **solo si** `input.provider === "whatsapp_cloud"` (decide la entrada, no el nombre) | Sí |
| Configuración e IA | `whatsappCloud.saveSettings` | Sí |
| Conocimiento de la IA | `whatsappCloud.knowledge`, `addKnowledge`, `updateKnowledge`, `archiveKnowledge` | Sí |
| Equipo (bandeja y respuestas) | `conversations`, `conversation`, `markRead`, `setNeedsHuman`, `reply`, `sendTemplate`, `suggest`, `aiLog` | No (rol y licencia, como hoy) |
| Consulta de estado | `status`, `templates`, `settings` (lectura) | No |
| Informativa | `permissions` | No (informa a la interfaz; no es una barrera) |
| Otros proveedores de integraciones | `integrations.*` con otro `provider` | No (sin cambios) |

Decisión D2 igual que en telefonía: las operaciones de equipo no cambian; el permiso protege la administración.

## 4. Comportamiento

- **Acceso por defecto cerrado a gestión**: sin el permiso en el pase vigente ⇒ `WHATSAPP_CAPABILITY_REQUIRED` (403).
- **Licencia y rol independientes**: `whatsappCloud.permissions` devuelve `{restricted, canManage, panelAdmin, licensed, licenseReason, session, state}` con estados `session_unverifiable | no_capability | no_panel_role | no_license | ok`. Se exime de la guarda de licencia de ruta (`PUBLIC_PROCEDURES`) solo para poder explicar la falta de licencia; sigue exigiendo sesión y no lee datos del módulo.
- **Revocación en sesión abierta**: pase ∩ capacidades vigentes del plano de control (≤15 s). Retirar el permiso cierra la gestión sin reentrar; concederlo no amplía una cookie antigua hasta reentrar.
- **Plano de control caído**: dentro del margen se mantiene lo último conocido; sin margen se cierra; lo revocado no se reabre; con estado no verificable se deniegan las mutaciones de gestión.
- **No escalada**: sin cookie corporativa (entrada local con contraseña) ⇒ gestión denegada; cookie de otra empresa o manipulada ⇒ denegada; ventas con el permiso no administra (falta rol de panel).
- **Interfaz**: la página lee `whatsappCloud.permissions`; sin permiso muestra un aviso con la causa y el camino autorizado (Mi Big Elephant → Permisos) y deja solo la bandeja del equipo; no monta «Configuración de la IA», «Conocimiento» ni «Conexión con Meta». Textos es/de. El servidor sigue siendo la autoridad.
- **P0**: la concesión se hace desde la interfaz autorizada del CRM (`PUT /internal-tenants/:t/permissions/:persona`), la misma que usa una persona.

## 5. Pruebas

- Unitarias: clasificación y matriz de roles (`whatsappPermissions.test.ts`), ajuste de la telefonía al nuevo valor por defecto.
- E2E MySQL (`whatsappPermisoCorporativo.e2e.mysql.test.ts`, 9 pruebas): defecto, concesión/retirada, licencia independiente, no escalada, empresa cliente y cookie ajena, plano de control caído, estados de `permissions`, clasificación en vivo (gestión cerrada, equipo e integraciones de otros proveedores intactos).
- Regresión: e2e de telefonía y de revocación (#1415), `server/_core/capabilities`, `server/_core/corporate`, `shared`.
- Navegador (Playwright, 1440 / 768 / 390 px, roles ficticios, Meta simulado): `scripts/mibe/qa-whatsapp-permiso.mjs` sin problemas.

## 6. Activación, reversión y límites

- Sin migraciones ni variables nuevas. Al publicarse, el administrador pierde la gestión de WhatsApp IA en la empresa interna hasta que un superadministrador conceda `whatsapp.manage` a quien corresponda (acción humana, en Mi Big Elephant → Permisos). Esto no toca empresas clientes ni la bandeja.
- Orden de integración: #1415 → #1417 → esta PR. Reversión: revertir esta PR devuelve la gestión al rol de administración; los permisos ya concedidos quedan inertes.
- No activa ventas, cobros, llamadas/SMS, números ni contactos con Meta, ni modifica accesos reales ni variables de entorno.

## 7. Exención de `whatsappCloud.permissions`: qué devuelve y qué NO queda exento

La exención (`PUBLIC_PROCEDURES`) es de **un único procedimiento**; una prueba la fija en exactamente `whatsappCloud.permissions`.

- **Sin sesión**: 401/403 sin datos (sigue siendo `protectedProcedure`).
- **Sin licencia contratada o con licencia suspendida**: solo devuelve siete campos (`restricted`, `canManage`, `panelAdmin`, `licensed`, `licenseReason`, `session`, `state`): booleanos, un estado y el motivo de licencia («Capacidad … suspendida»). Ni credenciales, ni configuración, ni conversaciones, ni conocimiento, ni números. La prueba comprueba las claves exactas y que el JSON no contiene términos de credenciales o datos de WhatsApp.
- **Nada de negocio queda exento**: con licencia ausente o suspendida, incluso el superadministrador recibe 403 de capacidad en las lecturas (`status`, `settings`, `conversations`, `aiLog`, `templates`, `knowledge`, `setup`, `metaRequirements`) y en las mutaciones (`markRead`, `reply`, `sendTemplate`, `saveSettings`, `addKnowledge`, `verify`, `subscribe`). Igual en una empresa cliente.
- Prueba: `whatsappPermisoCorporativo.e2e.mysql.test.ts` (10 pruebas con MySQL, Meta simulado).

## 8. Efecto del despliegue sobre administradores internos sin `whatsapp.manage`

| Quién (empresa interna) | Antes | Tras desplegar #1420 |
|---|---|---|
| Superadministrador | Gestiona | Igual (el permiso va en su pase por defecto) |
| Administración sin permiso concedido | Gestionaba | **Pierde la gestión**: IA, conocimiento, conexión con Meta y credenciales de WhatsApp. Ve el aviso con el camino autorizado y conserva la bandeja |
| Ventas / equipo | Bandeja y respuestas | Igual |
| Empresas clientes y soporte delegado | Sin cambios | Sin cambios (verificado en interfaz: la bandeja es idéntica con permiso, sin permiso y en empresa cliente) |

- **Pases ya emitidos**: la guarda usa pase ∩ capacidades vigentes (#1415): el efecto es inmediato en la siguiente petición (≤15 s), sin cerrar sesiones.
- **Aviso previo** (a enviar por Dirección, no por esta sesión): a las personas de administración de la empresa interna que hoy configuran WhatsApp IA, antes de desplegar: «Desde [fecha] la gestión de WhatsApp IA requiere el permiso “Administrar WhatsApp IA”, que concede un superadministrador en Mi Big Elephant → Permisos. La bandeja y las respuestas no cambian.»
- **Concesión**: solo por la interfaz autorizada del CRM y por una persona; esta sesión no concede el permiso en ningún entorno real (las pruebas usan entornos aislados y personas ficticias).
- **Reversión**: revertir #1420 devuelve la gestión al rol de administración sin migraciones; los permisos ya concedidos quedan inertes. Una reversión parcial (solo la lista por defecto del administrador) no hace falta.

## 9. Matriz única de dependencias, CI y migraciones (lectura de integración a 17/12/2026)

Integración `integration/elephant-source` = `493cdbb79ea8a01cd12d4a126f6ecc3753e8c34b`. Los SHAs son de la cabeza de cada rama en el momento de la lectura (sin contar commits posteriores de documentación).

| Orden | PR / rama | Base | SHA completo de la cabeza | CI bloqueante | Migración | Conflictos con integración |
|---|---|---|---|---|---|---|
| 1 | #1415 `fix/mibe-revocacion-capacidades` | integración | `3a8c66be4ac0babe9d59333ad0e1b94255240f6f` | verde | ninguna | no |
| 2 | #1417 `feat/telefonia-permiso-gestion` | #1415 | `598bebc7702fec675364b9bda7a18782bea6a521` | verde (Validación previa y Secretos) | ninguna | no (vía #1415) |
| 3 | #1420 `feat/whatsapp-permiso-gestion` | #1417 | ver «Cabeza de #1420» en la PR | en curso al redactar | ninguna | no |
| A | #1383 `feat/telefonia-recursos` | integración | `ca367dc1b0eb1f7c1cc096746619bb5ea747135d` | verde | ninguna | — |
| B | #1394 `feat/telefonia-reconciliacion` | recursos | `cb486e2c874a35a6babf9f958d573b8f7506ed1c` | verde | **0103** `zadarma_call_usage` | no |
| C | #1395 `feat/telefonia-revision-conflictos` | #1394 | `2c3d0dcb9c191ca2e8e02ff5e509e19aa33319fa` | verde | (hereda 0103) | no |

Cadenas: la de permisos (1 → 2 → 3) y la de consumo de llamadas (A → B → C) son independientes y no se pisan: se comprobó que cada rama contiene a su base (`merge-base --is-ancestor`) y que las puntas #1420 y #1395 se combinan con la integración actual sin conflictos (`merge-tree`).

**Migraciones (lectura de integración).** El árbol activo es `db/migrations/`: la última en integración es **0102** (`zadarma_numeracion`). Ninguna rama de las cadenas de permisos añade migraciones; de todas las PR abiertas, solo #1394/#1395 añaden `db/migrations/0103_zadarma_call_usage` (con su `.down`). No hay migraciones precedentes pendientes ni ninguna otra reclamando 0103 en `db/migrations/`. Nota: el árbol `drizzle/` (RRHH/fiscal) también tiene ficheros con prefijo 0103…0119, pero es otra numeración y no interfiere con `db/migrations/`.

**Secuencia propuesta (sin ejecutar nada):** 1) #1415; 2) #1417; 3) #1420; en paralelo e independiente: #1383 → #1394 (aplica 0103) → #1395. Antes de cada fusión, repetir la regresión sobre la cabeza real y esperar turno de producción (Soporte conserva la ventana). Reversión: orden inverso; 0103 tiene `.down`.
