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

## 10. QA simulada de las dos secuencias juntas y 0103 en local (17/12/2026)

Integración de referencia `493cdbb79ea8a01cd12d4a126f6ecc3753e8c34b`. Entorno aislado (MySQL local propio, personas y empresas ficticias, Zadarma y Meta simulados; sin llamadas, SMS, números, ventas ni cambios reales).

**Bandeja a 768 px**: `qa-whatsapp-permiso.mjs` a 768 px sin problemas; con 1440 y 390 px, la bandeja es idéntica con permiso, sin permiso y en empresa cliente.

**Combinación de ambas cadenas** (rama desechable: integración + #1420 + #1395):
- #1420 se aplica limpio sobre integración. #1395 (y por tanto #1394 y la base de recursos) **conflicta con #1417/#1420 en dos ficheros de arnés/rutas**, sin conflicto semántico:
  1. `client/src/App.tsx` (bloque de rutas de telefonía): #1417 envuelve las rutas con `TelephonyAccessGate` y #1394/#1395 añaden la ruta `telefonia/consumo`. Resolución: conservar las rutas de #1417 y añadir `consumo` envuelta también en `TelephonyAccessGate`. Es coherente con el servidor: `usageConflicts`, `usageReport`, `usageReviews` y `usageResolve` no están en la lista de equipo y, por clasificación cerrada, exigen `telephony.manage` (comprobado).
  2. `scripts/mibe/demo-stack.mts`: ambas ramas añaden un bloque de QA y las dos usan la clave `qa` en la línea `ready`. Resolución: conservar ambos bloques, mantener `qa` (permisos) y renombrar la lista de dos empresas a `qaEmpresas`, con `qa-consumo-dos-empresas.mjs` leyendo `stack.qaEmpresas ?? stack.qa`.
- **Quien se fusione segundo resuelve esto** (no hay cambio de comportamiento): si #1417/#1420 entran antes, lo hace #1395; si #1395 entra antes, lo hace #1417. Recomendado: fusionar primero la cadena de permisos (menos superficie) y actualizar #1395 con integración antes de su turno.
- Resultado tras resolver: telefonía, consumo, `callUsage`, e2e de Zadarma (22 pruebas, incluido «permisos corporativos: revocar y volver a entrar con Phone y Voice»), e2e de permisos de telefonía y WhatsApp y de revocación #1415: **todo en verde** (unitarias de `server/zadarma`, `internalTenants`, `_core/corporate`, `_core/capabilities`: 470 pasan).

**Verificación y reversión de 0103 en local** (BD desechable creada desde `db/baseline/0000_baseline.sql`, ejecutor `scripts/db/migrate.ts`):
1. `verify --dir db/migrations`: 103 migraciones válidas (numeración contigua hasta 0103).
2. `up --to 0102 --apply`: aplica 0098–0102; `status` deja solo 0103 pendiente.
3. `up` en seco: «Aplicaría 1 migración: 0103_zadarma_call_usage (2 sentencias)».
4. `up --apply --confirm-database <bd>`: crea `zadarma_call_usage` y `zadarma_call_usage_log`. Repetir no aplica nada (idempotente).
5. `down --steps 1 --apply --confirm-database <bd>`: elimina ambas tablas (la migración lleva `-- allow-destructive` en el `.down`, solo toca tablas de 0103).
6. Reaplicar `up`: vuelve a crearlas. La migración es solo aditiva; no hay datos de otras tablas implicados.
Procedimiento real (no ejecutado): backup verificado → dry-run → `up --apply --confirm-database` solo en el turno autorizado; reversión con `down --steps 1` y, si el código ya no las usa, sin pérdida de datos de negocio (son cantidades de consumo).

## 11. Aviso interno (preparado, SIN enviar)

Borrador en `docs/avisos/aviso-interno-permisos-gestion.md`. Lo envía Dirección antes del despliegue de #1417/#1420; esta sesión no lo envía ni lo difunde.

## 12. Orden fijado y reversión de 0103 que conserva registros

**Orden de preparación fijado por Dirección:** #1415 → #1417 → #1420 y, después, la cadena de consumo #1383 → #1394 → #1395. Quien se fusione en segundo lugar (la cadena de consumo) resuelve los dos conflictos descritos en la sección 10. Una prueba de regresión (`server/internalTenants/secuenciasTelefoniaRegresion.test.ts`, estática) fija tras la combinación que: (1) todo procedimiento `zadarma.usage*` es de gestión y no figura como equipo; (2) las rutas de consumo del panel van envueltas en `TelephonyAccessGate`; (3) la línea `ready` del arnés no repite claves (`qa` = permisos, `qaEmpresas` = dos empresas) y los scripts de QA leen la clave que les corresponde. Hoy pasa sin la cadena de consumo y se vuelve efectiva al combinarla.

**Reversión de 0103 cuando ya hay consumos.** `0103_zadarma_call_usage.down.sql` hace `DROP TABLE` de `zadarma_call_usage` y `zadarma_call_usage_log`: sirve para entornos sin datos y **no se ejecuta en entornos compartidos**. Si ya hay consumos, el orden es:
1. **Preferible: no revertir el esquema.** La migración es solo aditiva. Revertir el código (la PR) deja las tablas inertes y los registros intactos; nada del resto de la aplicación depende de ellas.
2. Si hubiera que retirar las tablas: backup verificado; contar filas (`SELECT COUNT(*)` en ambas); y **archivar sin copiar** con un renombrado atómico: `RENAME TABLE zadarma_call_usage TO zadarma_call_usage_arch_<AAAAMMDD>, zadarma_call_usage_log TO zadarma_call_usage_log_arch_<AAAAMMDD>`. Después `down --steps 1` solo elimina lo que ya no existe con los nombres originales y las tablas archivadas quedan íntegras.
3. Volver atrás de la reversión: `up` recrea las tablas vacías y los registros se restauran con `INSERT INTO … SELECT * FROM …_arch_<AAAAMMDD>` (mismo esquema).

Verificado en local (base desechable, filas ficticias, sin tocar ningún entorno compartido): con 2 llamadas y 1 evento, `RENAME` → `down --steps 1` → las tablas archivadas conservan 2 y 1 filas → `up` crea las originales vacías → restauración devuelve 2 y 1. Un `down` sin archivar destruiría los registros; por eso no se ejecuta en compartidos.

## 13. Regresión real de las dos cadenas juntas (rojo → corrección → verde) y orden de integración ejecutable

Entorno: worktree desechable con `#1420 (e036771d) + #1395 (2c3d0dcb)` y MySQL propio de pruebas; ninguna base compartida; Zadarma simulado; personas y empresas ficticias.

**Prueba roja con el árbol conflictivo** (`secuenciasTelefoniaRegresion.test.ts`, 3 pruebas):
- Resolución ingenua «quedarse con #1395» de los dos ficheros en conflicto → **2 pruebas en rojo**: las rutas de gestión de #1417 (`mis-numeros`, etc.) quedan sin `TelephonyAccessGate` y el arnés pierde el QA de permisos (`DEMO_QA_TELEFONIA`).
- Mutación controlada «clave `qa` repetida» en la línea `ready` → **rojo** (`ready,crm,panel,operator,regDb,qa,qa`). Detecta también los spreads condicionales.
- Resolución correcta (sección 10) → **3/3 en verde**; revertir la mutación → verde.

**Recorrido combinado con la pila de QA** (`scripts/mibe/qa-secuencias-telefonia.mjs`, 1440 px, `DEMO_QA_TELEFONIA=1` y `DEMO_QA_EMPRESAS=1` a la vez): **sin problemas**.
- Coexistencia de fixtures: `qa` (control, cliente, interno) y `qaEmpresas` (qauno, qados) presentes, sin pisarse.
- Equipo (ventas): la ruta `telefonia/consumo` muestra el aviso, no monta cifras y el servidor devuelve 403 en `usageConflicts`, `usageReport`, `usageReviews` y `usageResolve`; las operaciones de equipo (`zadarma.calls`) no las frena este permiso.
- Administración sin permiso: aviso `no_capability` y 403.
- Gestor (permiso concedido por la interfaz del CRM): consumo visible y servidor 200; al retirar el permiso con la sesión abierta, 403 inmediato.
- qauno, qados y la empresa cliente de permisos: consumo visible y sin el aviso de la empresa interna.

**Orden de integración ejecutable** (cada paso en su turno autorizado; nada se ejecuta ahora):
1. Fusionar #1415 en integración y esperar CI; después #1417 (base → integración) y #1420 (ídem), cada una con CI verde sobre su SHA.
2. Fusionar #1383. Actualizar #1394 y #1395 con la integración (`git merge origin/integration/elephant-source`): aparecen los dos conflictos de la sección 10. Resolver con: (a) en `client/src/App.tsx` conservar las rutas de #1417 y añadir `telefonia/consumo` con `<TelephonyAccessGate><ConsumoLlamadas /></TelephonyAccessGate>`; (b) en `scripts/mibe/demo-stack.mts` conservar ambos bloques de QA y la línea `ready` con `...(qa ? { qa } : {}), qaEmpresas: …`; `qa-consumo-dos-empresas.mjs` lee `stack.qaEmpresas ?? stack.qa`.
3. Ejecutar `secuenciasTelefoniaRegresion.test.ts` (debe estar en verde) y, antes de fusionar, el recorrido de QA combinado anterior.
4. Fusionar #1394 y #1395; aplicar 0103 con el procedimiento de la sección 10 (backup, dry-run, `up --apply --confirm-database`).

**Reversión** (orden inverso): revertir #1395 → #1394 → #1383 y después #1420 → #1417 → #1415. **0103 se mantiene aditiva en la reversión ordinaria**: al revertir el código las tablas de consumo quedan inertes con sus registros; el `down` y el archivado con `RENAME TABLE` de la sección 12 solo se usan en una base aislada o con backup verificado y autorización expresa, nunca en entornos compartidos.

## 14. Hitos, pendientes y bloqueos externos (17/12/2026, noche)

- **Hecho:** #1415 verde (`3a8c66be`); #1417 verde (`598bebc7`); #1420 verde (`e036771d`); cadena de consumo verde (#1383 `ca367dc1`, #1394 `cb486e2c`, #1395 `2c3d0dcb`); 0103 verificada arriba/abajo/arriba y con archivado; regresión rojo→verde y recorrido combinado; aviso interno redactado sin enviar.
- **Pendiente (humano):** orden de fusión y turno de producción; envío del aviso interno; concesión real de `telephony.manage` y `whatsapp.manage` a quien corresponda tras desplegar.
- **Bloqueos externos:** (1) ventana de producción en manos de Soporte; (2) aprobación de Meta de la app de WhatsApp IA (fecha estimada, no garantizada). Sin ellos no se fusiona, despliega ni activa nada.

## 15. Qué se integra con WhatsApp IA desactivado y qué depende realmente de Meta

Orden confirmado por Dirección: #1415 → #1417 → #1420 → #1383 → #1394 → #1395.

| Pieza | ¿Se puede integrar con WhatsApp IA desactivado? | ¿Depende de Meta? |
|---|---|---|
| #1415 revocación en sesión abierta | Sí | No |
| #1417 permiso de telefonía | Sí | No (Zadarma simulado en pruebas; sin llamadas) |
| #1420 permiso `whatsapp.manage` | **Sí.** Con la licencia `whatsapp-ai` ausente o suspendida el permiso queda inerte: la guarda de ruta de licencia ya bloquea todo lo de negocio y solo `permissions` informa. No llama a Meta, no lee `ES_WA_*` ni toca el webhook | No |
| #1383 / #1394 / #1395 consumo de llamadas (+0103) | Sí | No |
| Efecto de #1420 al desplegar | La administración interna sin `whatsapp.manage` pierde la gestión; bandeja y clientes no cambian (sección 8) | No |

**Depende realmente de Meta** (nada de esto forma parte de las seis PR ni se hace en esta secuencia):
1. Aprobación de la revisión de la app (fecha estimada, no garantizada) y paso a modo Live.
2. Variables de «Conectar con Meta» (`ES_WA_APP_ID`, `ES_WA_APP_SECRET`, `ES_WA_SIGNUP_CONFIG_ID`, `ES_WA_SIGNUP_TENANTS`) y del servicio de IA, que carga Dirección; la plataforma no las lee ni las escribe.
3. Alta con número real de prueba, recepción y respuesta entregada, y apertura a empresas externas una a una (documento `whatsapp-ai-preparacion-tecnica-meta.md`, #1418).
4. Activación comercial (venta, cobro, aviso a clientes): fuera de este alcance.

## 16. Estado de revisiones, dependencias y reversión del primer PR (#1415)

| Dato | Valor (17/12/2026) |
|---|---|
| PR / rama | #1415 `fix/mibe-revocacion-capacidades` → `integration/elephant-source` |
| SHA de cabeza | `3a8c66be4ac0babe9d59333ad0e1b94255240f6f` |
| Estado | Borrador, `MERGEABLE`/`CLEAN`, **0 revisiones** (falta revisión humana y quitar el borrador) |
| Integración incluida | Sí: contiene `493cdbb79ea8a01cd12d4a126f6ecc3753e8c34b` |
| CI bloqueante | Verde (Validación previa y Secretos) |
| Alcance | 12 ficheros (+772/−8): `server/_core/corporate/currentCaps.ts` (+test), `context.ts`/`access.ts`, `trpc.ts`, `internalTenants/api.ts`, `uploadRoutes.ts`, pruebas e2e de revocación |
| Migraciones / variables | Ninguna / ninguna (usa `CP_COMMERCE_URL/TOKEN` y `CORP_CAPS_TTL_MS/GRACE_MS` si existen; con valores por defecto) |
| Dependientes | #1417 (base) → #1420 (base) |
| Comportamiento a vigilar tras desplegar | Si el plano de control no responde: 10 min con lo último conocido y luego cierre; con estado no verificable se deniegan solo publicaciones/mutaciones de administración de Studio y catálogo |

**Reversión de #1415:** revertir el commit de fusión (`git revert -m 1 <merge>`) y publicar. Sin migraciones ni datos que deshacer. Efecto: la sesión corporativa vuelve a valer por la cookie firmada (hasta 30 días) sin contraste con el plano de control, es decir, la revocación deja de ser inmediata. Si ya estuvieran fusionadas #1417/#1420, revertirlas antes (sus guardas leen `ctx.corporate.verified`, que introduce #1415).

**Antes de fusionar (a cargo de Dirección y revisión):** revisión humana de #1415; confirmar con Web su propia secuencia (Web mantiene esa PR); sacar el borrador; CI verde sobre el SHA final; turno de producción.
