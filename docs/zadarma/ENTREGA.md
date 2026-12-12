# Zadarma en Elephant Connect — entrega (12/12/2026, segunda misión)

PR #1293 **en borrador, sin fusionar**. Rama `feat/zadarma-connect`, base `integration/elephant-source` (última fusión: `665e1b1d`, incluye #1284 «Conectar con Meta»). SHA final y enlaces de CI: ver el último comentario del PR (se actualizan en cada push). Todo está **apagado** salvo que se defina `ZADARMA_MODE=simulated|live`. No se ha comprado numeración, recargado saldo, enviado SMS ni hecho llamadas; no se tocó el cobro, los interruptores de compra ni el Price de Stripe Live.

**Convención de estados** (aparecen siempre por separado): **Implementado** = el código existe y está cubierto por pruebas · **Probado en simulación** = recorrido completo contra el simulador de Zadarma (no prueba el comportamiento real del proveedor) · **Verificado con Zadarma real** = ninguno todavía.

## 1. Los cuatro bloqueantes

| | Cómo queda | Prueba que lo demuestra |
|---|---|---|
| **A. Aislamiento y permisos** | Encontrar una cuenta por correo ya no prueba titularidad. Antes de adoptarla o guardar claves se reserva en un **índice global del plano de control** (registro, migración `db/registry/0021`, canal firmado Core → plano de control como el de cuentas de cobro): clave única por (proveedor, usuario) y un solo usuario por empresa; el correo se guarda como huella. El alta usa un `beginRegistration` atómico (dos peticiones simultáneas → una sola alta; timeout → estado «alta en curso», nunca se repite a ciegas). Si la cuenta no es de esta empresa → `rejected` y **sin claves**. Estado de confirmación (código/enlace) se conserva hasta tener evidencia. `assign`, `unassign`, `suggestions` y `orderNumber` exigen la licencia del **módulo nombrado**, no solo acceso general. | `blockers.test.ts` (dos empresas, alta concurrente, timeout), `accountIndex.test.ts` (canal firmado: token ajeno/caducado/repetido, 404, 501, falla cerrado), `providerAccountIndex.mysql.test.ts` (MySQL real: 25 reservas simultáneas → un ganador), `zadarma.e2e.mysql.test.ts` (dos empresas aprovisionadas, licencia por módulo) |
| **B. Contratar un +34 dentro de WhatsApp AI** | «Usar mi número» / «Contratar un número»; destino y número; coste inicial + cuota + requisitos antes de confirmar; **asistente de documentos** (crear grupo → subir JPG/PNG/PDF → comprobar estado → ver motivos de rechazo y sustituir el documento); el pedido y su evolución sobreviven a recargar; paso a Meta solo con número activo y elegible (reutiliza el flujo `WhatsAppMetaConnect`); la confirmación de la cuenta Zadarma y la verificación de Meta son pasos distintos. El servidor verifica que el grupo es de la empresa, del destino y no está en otro pedido, y lo vincula al pedido. Compra con resultado dudoso → se consulta al proveedor antes de repetir; reintentar no crea un segundo pedido. Los números elegibles de «Mis números» se siguen ofreciendo. | `blockers.test.ts` (documentos, con/sin documentos, reintento sin segundo pedido, grupo ajeno), `zadarma.e2e.mysql.test.ts` (flujo completo y recarga sobre MySQL), `numbers.test.ts` |
| **C. Controles de piloto y centralita repetible** | Además del interruptor global (`ZADARMA_REAL_ACTIONS=1`), la empresa debe estar en `ZADARMA_PILOT_TENANTS` (lista controlada por la plataforma: una empresa no puede autorizarse a sí misma). Gobierna alta, compra, renovación, cambios de centralita, llamadas, clave WebRTC y SMS (que además exige `ZADARMA_SMS_ENABLED=1`). Aplicar la centralita dos veces **reutiliza** extensiones/IVR/escenarios; las referencias se guardan tras cada creación y un fallo parcial se retoma sin duplicar; un grupo cambiado queda «pendiente de validación» en vez de duplicar escenario. | `blockers.test.ts` (puerta por empresa en cada operación con efecto, aplicar dos veces, fallo parcial), `pbx.test.ts`, `zadarma.e2e.mysql.test.ts` |
| **D. Avisos reintentables** | Un aviso se da por procesado **solo cuando su efecto está guardado**: huella del evento + efecto en la misma transacción (`processCallEvent`). Si falla el guardado, el proveedor reintenta y se procesa. Duplicados, desordenados, grabación tardía (se añade a la llamada existente) y llamada con varias extensiones (un único registro lógico). | `webhook.test.ts`, `calls.test.ts`, `blockers.test.ts`, `zadarma.e2e.mysql.test.ts` (avisos firmados por HTTP; fallo de persistencia forzado y reintento) |

## 2. Estado por módulo

| Módulo | Ruta | Implementado | Probado en simulación | Verificado con Zadarma real |
|---|---|---|---|---|
| Mis números + alta de cuenta + documentos | `/admin/atencion-comercial/mis-numeros` | Sí | Sí (alta por código/enlace, con y sin documentos, pedido, estados) | No |
| WhatsApp AI (+34 con documentos, pedido pendiente, activación, paso a Meta; ruta de número propio) | `/admin/atencion-comercial/whatsapp` | Sí | Sí | No (la verificación Meta real no se ha ejecutado) |
| Elephant Voice (asignar número, historial, destino humano) | `/admin/atencion-comercial/agente-ia/puesta-en-marcha` | Sí | Sí | No |
| Centralita (2 extensiones, grupo, destino sin respuesta, aplicar repetido, historial) | `/admin/atencion-comercial/centralita` | Sí | Sí | No |
| SMS (redactar, historial, bandeja con/sin numeración compatible) | `/admin/atencion-comercial/sms` | Sí | Sí | No. Zadarma solo informa de «aceptado» y rechazados; **no hay estado de entrega** |

**Voice, lo que falta para una llamada real.** El plan SIP y las respuestas simuladas **no prueban audio ni transferencia con Vapi**. Faltan: (1) un número real asignado a la cuenta Zadarma, (2) el troncal SIP (`sip.zadarma.com:5061`, TLS) dado de alta como *BYO trunk* en Vapi con sus credenciales, (3) una llamada entrante real para comprobar audio bidireccional, (4) el payload de `transferCall` de Vapi hacia la extensión/teléfono humano, que no está validado. Requiere cuenta Zadarma existente + cuenta Vapi (no requiere distribuidor).

## 3. Comprobaciones realizadas (sobre este árbol)
- **Pruebas unitarias de `server/zadarma`:** 9 archivos, 90 pruebas verdes (+ `panelProcedures.test.ts`).
- **MySQL real** (contenedor aislado `mysql:8.0` creado para esta tarea): `zadarma.e2e.mysql.test.ts` **11/11** (aplicación Express real con dos empresas aprovisionadas, migración `0102` sobre ambas, licencias, aislamiento, reintento de pedido, aplicar centralita dos veces, avisos firmados por HTTP, fallo de persistencia + reintento, bajada y resubida de la migración) y `providerAccountIndex.mysql.test.ts` **5/5** (migración `0021` con `migrateRegistry` real, 25 reservas simultáneas → un ganador). Corrida conjunta con `paymentAccountIndex`, `controlPlane` y credenciales: 70 archivos / 714 pruebas verdes. *Nota:* `catalog.mysql.test.ts` falló una vez al compartir la misma base `registro_test` en paralelo con estas pruebas; en solitario pasa 4/4 (interferencia de la ejecución, no del código).
- **Comprobación «procedimientos del panel existen en el servidor»:** `pdf-lib` se resolvió con `pnpm install --frozen-lockfile` en el worktree (el enlace a `node_modules` estaba desfasado). Se añadió `server/zadarma/panelProcedures.test.ts`, que verifica cada `trpc.zadarma.*` del panel contra el router y las rutas; verde. El resto de pruebas de licencia/menú/credenciales seleccionadas: verdes.
- **Migraciones:** `scripts/db/migrate.ts verify --dir db/migrations` → 102 migraciones válidas (`0102_zadarma_numeracion` sigue libre en la base). Registro: `db/registry/0021_zadarma_accounts` (último de la base: 0020), aplicada con la herramienta real en la prueba MySQL. El número definitivo se asigna al fusionar; las migraciones **no** corren al arrancar.
- **`tsc`:** sin errores en archivos de Zadarma/telefonía/plano de control (los ~35 existentes son previos).
- **Navegador:** **no hay capturas** de los cuatro recorridos. Requieren sesión de operador y una empresa aprovisionada; no se montó en esta ventana. Lo equivalente verificado: los recorridos completos por HTTP/tRPC contra la aplicación real y MySQL (arriba) y la comprobación de procedimientos del panel. Falta: revisión visual de las pantallas (incl. asistente de documentos).
- CI del SHA final: enlaces en el PR.

## 4. Despliegue y ficheros sensibles (para quien fusione)
- **Despliegue coordinado:** la migración de registro `0021` y el endpoint `POST /cp/v1/internal/provider-accounts/claim` del plano de control deben estar desplegados **antes** de usar el modo `live` en el Core (el Core falla cerrado si no hay índice). En modo simulado se usa un índice en memoria.
- Variables: `ZADARMA_MODE`, `ZADARMA_REAL_ACTIONS`, `ZADARMA_PILOT_TENANTS`, `ZADARMA_SMS_ENABLED`, `ZADARMA_PARTNER_KEY/SECRET`, `PROVIDER_ACCOUNT_CLAIM_URL`, `SUPPORT_JWT_SECRET` (ya existente).
- Archivos compartidos tocados: `server/_core/credentials/catalog.ts` (proveedor `zadarma`; los campos de Meta se conservan), `server/_core/index.ts` (montaje aislado del aviso), `server/controlPlane/api.ts` y `main.ts` (endpoint y comprobación de tabla), `client/src/pages/admin/commercial/WhatsAppCloud.tsx` (conserva `WhatsAppMetaConnect` y añade el paso de número).
- El evento de **documentos** del aviso **no se procesa** (su firma no está documentada): el estado se consulta con `documents/groups/valid` desde «Comprobar estado».

## 5. Qué queda para el piloto real, y qué acceso necesita
| Prueba | Acceso |
|---|---|
| Alta de empresa y claves por API (`reseller/*`) | **Distribuidor (ticket #907940)** |
| Compra real de +34 con y sin documentos; ver el paso `checking_upload` y la validación real | Cuenta Zadarma con saldo + autorización de compra; empresa en `ZADARMA_PILOT_TENANTS` |
| Firma de avisos (hex vs binaria) y zona horaria de `call_start` | Cuenta Zadarma existente |
| Edición de grupos/colas (cuerpo JSON de escenarios) y estrategia | Cuenta existente |
| Audio SIP + transferencia con Vapi | Cuenta existente + Vapi |
| Entrega de SMS | Cuenta existente (el proveedor no la documenta) |
| Verificación Meta del +34 recién activo | Cuenta Meta Business de la empresa |
| Teléfono web (WebRTC) | Cuenta existente |

Con una cuenta Zadarma ya existente (sin distribuidor) se validan todas las filas salvo la primera.

## 6. Decisiones que se mantienen
Un número por empresa con asignaciones independientes por módulo · pedidos registrados antes de llamar al proveedor · Vapi sigue siendo el motor de Voice · confirmación de correo Zadarma, teléfono de contacto y verificación Meta son pasos distintos · credenciales por empresa en la bóveda, las de distribuidor solo en variables de entorno · lo que solo existe en el panel de Zadarma (horarios, audio del saludo, menús con teclas) se indica sin simular. Matriz del resto del catálogo: `shared/zadarmaMatrix.ts`.

## 7. Tercera misión: recorrido local en simulado y preparación del piloto

Entorno reproducible y datos ficticios: ver [PILOTO.md](PILOTO.md). Estados: todo lo siguiente está **implementado y probado en simulación**; nada **verificado con Zadarma real**.

**Capturas** (`docs/zadarma/capturas/`, 18): WhatsApp AI (`wa-01`…`wa-10`: código de prueba, coste/cuota/requisitos, documento subido, en revisión, pedido recuperado tras recargar, rechazo con motivo, corrección, número activo, paso de Meta, «Usar mi número»), Mis números, Voz (número asignado y destino humano), Centralita (`centralita-00`…`03`: dos extensiones, aplicar dos veces sin duplicar, historial) y SMS (`sms-01` sin numeración compatible, `sms-02` compositor, historial y bandeja).

**Defectos de fricción corregidos**
1. El código de confirmación simulado no se veía → se muestra en modo simulado.
2. Tras pedir el número no había dónde corregir un documento rechazado → subir/corregir con el pedido hecho.
3. El estado del número seguía en «faltan documentos» tras subirlos → se sincroniza al subir y al comprobar (probado en la prueba MySQL sin sincronización explícita).
4. No se podía ver cómo Zadarma aprueba o rechaza → botones solo en modo simulado.
5. El grupo nuevo de la centralita nacía sin miembros → por defecto, todas las extensiones.
6. El aviso al pedir un número desde WhatsApp apuntaba a «Mis números» → ahora explica el seguimiento en el propio paso.
7. Sin vía para una cuenta de Zadarma existente (solo el alta por distribuidor) → «Conectar mi cuenta» con claves propias, con reserva global por hash de la clave.

**Pendientes observados, sin corregir**: texto de «Usar mi número» poco concreto; campos sin nombre accesible; fichas de módulo asignado/no asignado parecidas en «Mis números».
