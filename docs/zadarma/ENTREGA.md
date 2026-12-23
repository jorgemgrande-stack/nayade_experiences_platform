# Zadarma en Elephant Connect — estado a 15/12/2026

PR #1293 **en borrador, sin fusionar**, todo en simulación. Nada verificado con Zadarma real. Sin compras, recargas, SMS, llamadas ni despliegues. Este apartado sustituye a lo que sigue debajo donde difiera (la sección anterior describe la compra del +34, hoy bloqueada).

## Qué hace ahora
- **Servidor:** política de aprovisionamiento (`shared/zadarmaPolicy.ts`). Modo efectivo = el menor entre entorno y configuración central. España bloqueada en código para pedidos y documentación, también llamando directamente a los procedimientos.
- **Empresa:** asistente de 4 pasos reanudable (cuenta, número, servicios, comprobación), panel (conexión, saldo, tarifa, números, consumo, llamadas, SMS, centralita, incidencias, aviso de saldo bajo), número reutilizable en WhatsApp AI y Voice AI.
- **Central:** proveedor, empresas, comisiones y liquidaciones (`/cp/v1/telephony`, pantallas en el CRM, rama `feat/zadarma-central`), métricas de telefonía en Resource Manager.
- **Simulador:** escenarios con `ZADARMA_SIM_SCENARIO`.

## Matriz de capacidades
| Capacidad | Simulación | Zadarma real | Depende de |
|---|---|---|---|
| Conectar cuenta existente | Sí | No probado | claves de la empresa; identificador estable (R2) |
| Alta por API de distribuidor | Sí | No disponible | ticket #907940 |
| Alta por enlace de socio | Parcial: queda «pendiente de confirmación» | No | confirmación de Zadarma y una forma de verificar la titularidad |
| Número +34 contratado por la empresa y sincronizado | Sí | No probado | la empresa lo contrata en Zadarma |
| Pedido desde Elephant (otros países) | Cerrado salvo país habilitado | No | validación por país |
| Panel, saldo, llamadas, consumo | Sí | No probado | campos de tarifa y estadísticas sin verificar |
| Centralita | Sí | No probado | forma real de grupos y colas |
| Telefonía del CRM (teléfono web) | Preparada | No probado | cuenta con extensión |
| SMS | Sí | No probado | numeración compatible y saldo |
| WhatsApp AI con número sincronizado | Sí | No probado | aprobación de Meta |
| Voice AI con número y SIP | Sí | No probado | troncal en Vapi y audio real |
| Comisiones y liquidaciones | Sí, datos ficticios | No probado | condiciones confirmadas y formato del fichero |

## Bloqueantes antes de producción (dependen del proveedor)
1. Modalidad de distribución y permisos efectivos.
2. Identificador estable de cuenta (y con él, impedir que dos empresas conecten la misma cuenta con claves distintas).
3. Firma de los avisos (webhooks).
4. Condiciones de las recargas y formato de las liquidaciones.
5. Contratación y documentación por país.
6. Compatibilidad real con Vapi y Meta.

## Pendiente de decisión de Dirección
- Si Voice AI y Centralita pueden compartir número: el servidor lo admite; las pantallas nuevas lo impiden y lo marcan como incidencia.

## Límites conocidos
El estado del simulador se pierde al reiniciar; los límites de peticiones no se comparten entre réplicas; la modalidad de alta en el listado central es inferida; el listado central consulta cada empresa sin caché ni paginación; el panel central no prueba la comunicación con la API; las pantallas nuevas de la empresa están solo en español.

## Variables
`ZADARMA_MODE`, `ZADARMA_REAL_ACTIONS`, `ZADARMA_PILOT_TENANTS`, `ZADARMA_SMS_ENABLED`, `ZADARMA_ORDER_COUNTRIES`, `ZADARMA_MODALITIES`, `ZADARMA_SIM_SCENARIO` (solo simulación), `ZADARMA_RATE_PER_MINUTE` y `ZADARMA_STATS_PER_MINUTE` (límites de la cuenta; 100 y 10), `ZADARMA_PARTNER_KEY/SECRET` (acceso del socio; nunca se usan como credenciales de una empresa), `ZADARMA_PARTNER_TENANT` (empresa operadora; valor previsto `big-elephant`), `ZADARMA_PARTNER_REGISTRATION` (interruptor del registro real de clientes; `0` = cerrado, solo `1` lo abre), `PROVIDER_ACCOUNT_CLAIM_URL`. El plano de control necesita las mismas `ZADARMA_*`. Registro central de solicitudes de Connect (registro 0026): el Core usa `CONNECT_REQUEST_URL` (opcional; por defecto la red privada del plano de control) con el secreto compartido `SUPPORT_JWT_SECRET`, y el plano de control envía los avisos al cliente solo con `CP_CONNECT_NOTICES=1` (apagado por defecto: sin él quedan como «pendientes» en el historial de la solicitud).

---

# Histórico (12/12/2026)

## Entrega del 12/12/2026

PR #1293 **en borrador, sin fusionar**. Rama `feat/zadarma-connect`, base `integration/elephant-source` (última fusión: `f4d90f58`, incluye #1284 «Conectar con Meta»). SHA final y enlaces de CI: ver el último comentario del PR (se actualizan en cada push). Todo está **apagado** salvo que se defina `ZADARMA_MODE=simulated|live`. No se ha comprado numeración, recargado saldo, enviado SMS ni hecho llamadas; no se tocó el cobro, los interruptores de compra ni el Price de Stripe Live.

**Convención de estados** (aparecen siempre por separado): **Implementado** = el código existe y está cubierto por pruebas · **Probado en simulación** = recorrido completo contra el simulador de Zadarma (no prueba el comportamiento real del proveedor) · **Verificado con Zadarma real** = ninguno todavía.

## 1. Los cuatro bloqueantes

| | Cómo queda | Prueba que lo demuestra |
|---|---|---|
| **A. Aislamiento y permisos** | Encontrar una cuenta por correo ya no prueba titularidad. Antes de adoptarla o guardar claves se reserva en un **índice global del plano de control** (registro, migración `db/registry/0022`, canal firmado Core → plano de control como el de cuentas de cobro): clave única por (proveedor, usuario) y un solo usuario por empresa; el correo se guarda como huella. El alta usa un `beginRegistration` atómico (dos peticiones simultáneas → una sola alta; timeout → estado «alta en curso», nunca se repite a ciegas). Si la cuenta no es de esta empresa → `rejected` y **sin claves**. Estado de confirmación (código/enlace) se conserva hasta tener evidencia. `assign`, `unassign`, `suggestions` y `orderNumber` exigen la licencia del **módulo nombrado**, no solo acceso general. | `blockers.test.ts` (dos empresas, alta concurrente, timeout), `accountIndex.test.ts` (canal firmado: token ajeno/caducado/repetido, 404, 501, falla cerrado), `providerAccountIndex.mysql.test.ts` (MySQL real: 25 reservas simultáneas → un ganador), `zadarma.e2e.mysql.test.ts` (dos empresas aprovisionadas, licencia por módulo) |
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

## 3. Comprobaciones realizadas (sobre la revisión entregada)
- **Unitarias de `server/zadarma`** y **MySQL real** (contenedor aislado `mysql:8.0`, migraciones con las herramientas del repositorio), corrida conjunta con credenciales y plano de control: **72 archivos / 750 pruebas verdes**. De ellas, con MySQL:
  - `zadarma.e2e.mysql.test.ts` **14/14**: aplicación Express real con empresas aprovisionadas, migración `0102` (aplicar, revertir, reaplicar), licencias, aislamiento, pedido repetido, centralita aplicada dos veces, avisos firmados, fallo de persistencia + reintento, SMS, y tres pruebas nuevas de **«Conectar mi cuenta»** por los routers reales: conectar y recuperar el estado al recargar (sin claves en la base), **carrera entre dos empresas por la misma cuenta** (una gana; la otra queda sin cuenta ni claves) y la misma regla entre alta por distribuidor y cuenta por claves en ambos sentidos.
  - `connectAccount.mysql.test.ts` **7/7** con el **índice global real** (registro `0022`): carrera de 2 y de 20 empresas, fallo entre la reserva y el guardado de claves (recuperable al repetir, una sola reserva), fallo al marcar activa, claves rechazadas que no reservan nada, cambio de claves y la **limitación conocida** (dos claves de la misma cuenta se ven como dos cuentas).
  - `providerAccountIndex.mysql.test.ts` **5/5** (25 reservas simultáneas → un ganador).
- **Procedimientos del panel:** `panelProcedures.test.ts` verifica que cada `trpc.zadarma.*` que usa el panel existe en el router. Verde.
- **Migraciones:** `0102_zadarma_numeracion` (empresa) y `0022_zadarma_accounts` (registro) siguen libres frente a la base actual (últimas: `0101` y `0020`). El número definitivo se asigna al fusionar; las migraciones **no** corren al arrancar.
- **`tsc`:** sin errores en archivos de Zadarma, telefonía y credenciales.
- **Navegador (simulado, empresa ficticia, servidor real y MySQL):** 27 capturas en `docs/zadarma/capturas/` (listado en la sección 7). Con teclado: «Conectar mi cuenta» se completa con Tab/Intro y el botón muestra foco; en móvil (390 px) se revisó el asistente de compra del +34. Los campos de «Conectar mi cuenta» y del cambio de claves tienen nombre accesible (comprobado con el árbol de accesibilidad).
- **Gitleaks:** ver el comentario del PR (hallazgos y resolución). Se verifica en GitHub Actions sobre el SHA final.
- CI del SHA final: enlaces en el PR.

## 4. Despliegue y ficheros sensibles (para quien fusione)
- **Despliegue coordinado:** la migración de registro `0022` y el endpoint `POST /cp/v1/internal/provider-accounts/claim` del plano de control deben estar desplegados **antes** de usar el modo `live` en el Core (el Core falla cerrado si no hay índice). En modo simulado se usa un índice en memoria.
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

Con una cuenta Zadarma ya existente (sin distribuidor) se validan todas las filas salvo la primera, conectándola desde «Conectar mi cuenta». La tabla completa (entorno, acceso, evidencia esperada, +34 real) y el orden exacto de activación están en [PILOTO.md](PILOTO.md).

## 6. Decisiones que se mantienen
Un número por empresa con asignaciones independientes por módulo · pedidos registrados antes de llamar al proveedor · Vapi sigue siendo el motor de Voice · confirmación de correo Zadarma, teléfono de contacto y verificación Meta son pasos distintos · credenciales por empresa en la bóveda, las de distribuidor solo en variables de entorno · lo que solo existe en el panel de Zadarma (horarios, audio del saludo, menús con teclas) se indica sin simular. Matriz del resto del catálogo: `shared/zadarmaMatrix.ts`.

## 7. Tercera misión y noche de cierre: recorrido local, «Conectar mi cuenta» y preparación del piloto

Entorno reproducible y datos ficticios: ver [PILOTO.md](PILOTO.md). Estados: lo siguiente está **implementado y probado en simulación**; nada está **verificado con Zadarma real**.

**Capturas** (`docs/zadarma/capturas/`): WhatsApp AI `wa-01`…`wa-09` (código de prueba, coste/cuota/requisitos, documento subido, en revisión, pedido recuperado tras recargar, rechazo con motivo, corrección, número activo, paso de Meta) y `wa-11` («Usar mi número» con pasos claros); **Conectar mi cuenta** `conectar-01`…`04` (claves ficticias, cuenta activa tras recargar, cambio de claves a otra cuenta rechazado, teclado con foco); **Mis números** `mis-numeros-02`…`04` (disponible/en uso/no compatible/pendiente, asignado a dos módulos, quitar WhatsApp sin afectar a Voice); Voz (`voice-01`); Centralita `centralita-00`…`04` (la 04 muestra «Qué cubre esta pantalla» y la segunda aplicación sin duplicar); SMS `sms-01`, `sms-02`; móvil `movil-01`, `movil-02`. Sustituidas por obsoletas: `wa-10` y `mis-numeros-01`. Voz y SMS no han cambiado de pantalla: sus capturas siguen vigentes.

**Defectos de fricción corregidos**
1. El código de confirmación simulado no se veía → se muestra en modo simulado.
2. Tras pedir el número no había dónde corregir un documento rechazado → subir/corregir con el pedido hecho.
3. El estado del número seguía en «faltan documentos» tras subir documentos → se sincroniza (probado en MySQL sin sincronización explícita).
4. No se podía ver cómo Zadarma aprueba o rechaza → botones solo en modo simulado.
5. El grupo nuevo de la centralita nacía sin miembros → por defecto, todas las extensiones.
6. El aviso al pedir un número desde WhatsApp apuntaba a «Mis números» → se explica el seguimiento en el propio paso.
7. Sin vía para una cuenta de Zadarma existente → «Conectar mi cuenta» con claves propias y reserva global por huella de la clave.
8. «Usar mi número» no decía qué hacer después → tres pasos concretos.
9. «Mis números» no distinguía asignado/disponible/no compatible/pendiente → texto «Usado en: …», marcas «+», «✓», «—», motivo visible (no solo al pasar el ratón) y nombres accesibles con estado.
10. La Centralita no separaba lo aplicado, lo que solo está en Zadarma y lo pendiente de Vapi/WebRTC → bloque «Qué cubre esta pantalla»; el texto del modo de prueba ya no dice que «aplicar» no hace nada.
11. El botón de pedir un +34 con documentación quedaba desactivado sin explicación → mensaje visible.
12. Campos sin nombre accesible (plantilla de SMS) y selector de archivo sin foco visible → corregidos.
13. Las claves de Zadarma se podían pegar en «Integraciones» saltándose la reserva global → campos ocultos (el guardado directo ya se rechaza en servidor) y la integración deja de listarse allí; se conectan desde Telefonía.

**Qué garantiza y qué no «Conectar mi cuenta»:** ver [PILOTO.md](PILOTO.md), sección 4. Resumen: una misma **clave** no puede estar en dos empresas y una empresa solo puede tener una cuenta; **no se da por demostrado** que una clave equivalga a una cuenta (la documentación no ofrece un identificador de cuenta estable sin acceso de distribuidor). Cambiar claves solo admite la misma clave de API con otro secreto.

**Desconexión (cerrada):** el borrado genérico de Integraciones ya no admite Zadarma (`integrations.clear` responde 400 y remite a Telefonía). Telefonía › «Desconectar la cuenta» (`zadarma.disconnectAccount`) marca la cuenta «desconectada» y después borra las claves de la bóveda (si el borrado falla, nunca queda «activa» y repetirlo lo completa). Conserva números, asignaciones y la reserva de titularidad; reconectar exige la misma clave de API. Probado en simulación: `blockers.test.ts`, `connectAccount.mysql.test.ts` (desconexión/reconexión y fallo del borrado) y `zadarma.e2e.mysql.test.ts`. Sin probar con la bóveda de una empresa real. **Pendiente observado:** una cuenta dada de alta por el distribuidor (no por claves) no se puede reconectar con claves, porque su referencia no deriva de la clave: pasa por soporte. Identificador estable de la cuenta: prueba E1b con Zadarma real.
