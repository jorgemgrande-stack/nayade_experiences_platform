# Permiso corporativo de administración de WhatsApp IA (`whatsapp.manage`)

Estado: borrador para revisión de Dirección. Apilada sobre #1417 (telefonía), que a su vez depende de #1415 (revocación en sesión abierta).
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
