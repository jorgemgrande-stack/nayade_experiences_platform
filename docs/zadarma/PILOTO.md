# Zadarma en Elephant Connect — preparación del piloto real

PR #1293, en borrador y sin fusionar. Todo lo de este documento está **implementado y probado en simulación**; **nada se ha verificado con Zadarma real**. Los tres estados se mantienen separados: *implementado* (código + pruebas) · *probado en simulación* (recorrido completo contra el simulador) · *verificado con Zadarma real* (ninguno todavía).

> **15/12/2026:** la compra de numeración +34 desde Elephant queda **bloqueada en el servidor** (la contrata la propia empresa en Zadarma). El orden y las pruebas vigentes están en [GUION_CUENTA_REAL.md](GUION_CUENTA_REAL.md); las filas E7, P1 y el paso 3 de la sección 6 de este documento son anteriores.

## 1. Entorno de pruebas local (reproducible, datos ficticios)

| Pieza | Cómo |
|---|---|
| MySQL de pruebas | contenedor propio `mysql:8.0` en el puerto 33610; bases `registro_demo` (registro) y `es_demo` (empresa) |
| Empresa y operador | `scripts/zadarma/demo-provision.ts`: aplica las migraciones del registro, aprovisiona la empresa `demo`, abre las licencias `voice-ai` y `whatsapp-ai` y crea el operador `operador@demo.example` (contraseña por `DEMO_PASSWORD`; por defecto, un valor ficticio inequívoco) |
| Servidor | `TENANT_MODE=multi`, `CAPABILITY_ENFORCEMENT=on`, `ZADARMA_MODE=simulated`, `ZADARMA_SMS_ENABLED=1`; `PORT=3001 pnpm exec tsx server/_core/index.ts` |
| Acceso | `node scripts/zadarma/demo-proxy.cjs 3001` → `http://localhost:3002` (el Core rechaza `*.localhost` a propósito, así que el proxy reescribe `Host`/`Origin` a `demo.elephantsource.es`) |
| Avisos ficticios | `scripts/zadarma/demo-webhook.ts llamadas|sms`: avisos firmados con el secreto simulado |

Lo simulado: todo Zadarma (cuenta, números, documentos, centralita, SMS) vive en memoria del proceso. Al reiniciar hay que vaciar las tablas `zadarma_*` de la empresa y `tenant_provider_accounts` del registro. El código de confirmación de prueba y los botones «Zadarma aprueba/rechaza» solo existen en modo simulado.

## 2. Empresa del piloto

- **En pruebas locales:** la empresa `demo` («Empresa de prueba»).
- **En el piloto real:** la elige Dirección. Se autoriza únicamente con `ZADARMA_PILOT_TENANTS=<id de la empresa>` (variable de la plataforma; la empresa no puede cambiarla). Recomendación: una empresa interna de Big Elephant, con licencias `voice-ai` y `whatsapp-ai`, que ya tenga (o vaya a abrir) una cuenta de Zadarma propia y un +34 de prueba pagado por la propia empresa.

## 3. Orden exacto de activación (entorno aislado)

Comprobado contra la base actual: la última migración de empresa es `0101` (la nuestra, `0102_zadarma_numeracion`, está libre) y la última del registro es `0020` (la nuestra, `0022_zadarma_accounts`, está libre). El número definitivo de ambas se asigna al fusionar, y las migraciones **nunca** corren al arrancar.

| Paso | Qué | Cómo | Se comprueba con |
|---|---|---|---|
| 1 | Migración del registro `0022` (tabla `tenant_provider_accounts`) | `scripts/registry-migrate.ts` en plan; después `--execute --confirm-database`. Aditiva; tiene `down` | `registry_meta.schema_version` ≥ `0021` y la tabla existe |
| 2 | Plano de control con el endpoint `POST /cp/v1/internal/provider-accounts/claim` | despliegue normal del plano de control, con el mismo `SUPPORT_JWT_SECRET` que el Core | una reserva de prueba con empresa ficticia devuelve `ok` y una segunda empresa recibe «ya vinculada» |
| 3 | Migración de empresa `0102` | `scripts/db/migrate.ts verify` y después `up --dir db/migrations` sobre la empresa del piloto | las 11 tablas `zadarma_*` existen |
| 4 | Core con `ZADARMA_MODE=live`, `PROVIDER_ACCOUNT_CLAIM_URL`, `SUPPORT_JWT_SECRET` | despliegue del Core. Sin `ZADARMA_REAL_ACTIONS` y sin empresa autorizada todo efecto real queda cerrado | el panel muestra «cerrado: falta la autorización de esta empresa» al intentar comprar |
| 5 | Autorizar a la empresa | `ZADARMA_PILOT_TENANTS=<empresa>` y `ZADARMA_REAL_ACTIONS=1`. `ZADARMA_SMS_ENABLED=1` solo cuando vaya a probarse SMS | «Conectar mi cuenta» deja de estar cerrado para esa empresa |
| 6 | Webhook en Zadarma | `https://<dominio de la empresa>/api/zadarma/webhook` en Ajustes › Integraciones y API (callinfo y webhooks) | prueba E2 |

Retroceso: quitar la empresa de `ZADARMA_PILOT_TENANTS` cierra otra vez todo efecto real sin tocar datos.

## 4. Qué garantiza hoy «Conectar mi cuenta» (y qué no)

- La cuenta conectada con claves propias se reserva en el índice global con una **huella de la clave de API** (nunca la clave ni el secreto). Una misma clave no puede estar en dos empresas (probado con MySQL, 25 reservas simultáneas y 20 empresas simultáneas: gana una). Una empresa solo puede tener una cuenta, sea por distribuidor o por claves.
- La documentación de Zadarma que tenemos (`REFERENCIA_API.md`) **no ofrece un identificador de cuenta estable** para quien se autentica con sus propias claves: `info/balance` devuelve saldo y moneda, y el identificador de usuario solo lo da el acceso de distribuidor (`reseller/users/*`). Por eso **no se da por demostrado que una clave equivalga a una cuenta**: si Zadarma permite varias claves por cuenta, o regenerarlas, dos empresas podrían conectar la misma cuenta con claves distintas. La prueba `LIMITACIÓN CONOCIDA` de `connectAccount.mysql.test.ts` fija ese comportamiento.
- Cambiar las claves: solo se admite la **misma clave de API con otro secreto**. Cualquier otra clave se rechaza («no se puede acreditar que sea la misma cuenta; contacta con soporte») sin tocar lo guardado.
- Entrada única: los campos `userKey` y `userSecret` ya no se muestran en «Configuración › Integraciones» (campos ocultos), para que las claves no puedan pegarse allí saltándose la reserva global. **Pendiente de comprobar:** si el servicio de credenciales permite guardar campos ocultos por llamada directa; si lo permite, hay que rechazarlo en servidor.
- **Comprobación que falta con Zadarma (prueba E1b):** con dos claves de la misma cuenta (regenerar la clave en Ajustes › Integraciones y API), comparar un identificador estable que ambas devuelvan: `pbx_id` (`/v1/pbx/internal/…/info/`) o la lista de SIP (`/v1/sip/`), si la cuenta los tiene. Si existe, la reserva debe pasar a ese identificador. Pregunta para el ticket #907940: «¿qué método devuelve el identificador de usuario de la cuenta autenticada, sin ser distribuidor?».

## 5. Tabla de pruebas del piloto

«Cuenta existente» = una cuenta de Zadarma que ya tiene la empresa, conectada con «Conectar mi cuenta». «#907940» = depende del acceso de distribuidor que se pidió en https://my.zadarma.com/tickets/907940/.

| Id | Prueba | Entorno | Acceso necesario | +34 real | Evidencia esperada |
|---|---|---|---|---|---|
| E1 | Conectar una cuenta existente, consultar saldo e inventario («Actualizar desde Zadarma») | empresa del piloto, modo `live` | cuenta existente (clave y secreto) + empresa autorizada | no | estado «activa», saldo real, números de la cuenta listados; segunda empresa con la misma clave rechazada |
| E1b | Identificador estable de la cuenta (ver sección 4) | cuenta existente con dos claves | cuenta existente | no | dos claves → mismo `pbx_id`/SIP, o constancia de que no existe |
| E2 | Firma de avisos: hexadecimal frente a binaria, `NOTIFY_START/INTERNAL/END`, zona horaria de `call_start`, DOCUMENT no llega por aviso | empresa del piloto + webhook configurado | cuenta existente | un +34 para recibir una llamada | registro de llamada creado una vez, firma válida con el secreto real, aviso con firma ajena rechazado |
| E3 | Centralita: extensiones y grupo; forma del JSON de escenarios/colas; aplicar dos veces | empresa del piloto | cuenta existente | no | extensiones y grupo creados en Zadarma una sola vez; la segunda aplicación «sin cambios»; estrategia de cola reflejada o anotada como no soportada |
| E4 | Teléfono web (WebRTC): clave de teléfono web, registro y llamada desde el navegador | empresa del piloto, navegador con micrófono | cuenta existente + extensión | sí, para el destino | llamada con audio en ambos sentidos; historial con la extensión |
| E5 | SIP con Vapi: troncal propio `sip.zadarma.com:5061` TLS, llamada entrante con audio y transferencia a una persona (`transferCall`) | empresa del piloto + cuenta de Vapi | cuenta existente + cuenta de Vapi | sí | audio bidireccional con el asistente; transferencia a extensión o teléfono; formato real del `transferCall` anotado |
| E6 | SMS: remitente, envío, «aceptado» frente a «entregado», SMS entrante | empresa con `ZADARMA_SMS_ENABLED=1` | cuenta existente con saldo + autorización expresa | sí, móvil con recepción | el estado pasa a «aceptado»; «entregado» solo si Zadarma lo informa; el entrante aparece en la bandeja |
| E7 | Compra de un +34 (con y sin documentación del titular) | empresa del piloto | cuenta existente **con saldo real** + autorización expresa de compra | **sí, es la compra** | pedido registrado antes de llamar; una sola compra al repetir; documentación enviada y estado `checking_upload` → activo; coste igual al mostrado |
| E8 | Verificación de Meta del +34 y paso de WhatsApp AI | empresa del piloto + app de Meta configurada | cuenta Meta Business de la empresa; app de Meta aprobada (el registro embebido #1284 depende de ello) | sí | Meta acepta el número y el módulo de WhatsApp AI pasa a «conectado»; sin app aprobada, los pasos manuales de «Conectar tu número de WhatsApp Business» |
| P1 | Alta de la cuenta de **otra** empresa por el distribuidor (`reseller/users/registration/new/`) y confirmación por código o enlace | empresa del piloto | **#907940** (acceso de distribuidor) | no | `user_id` devuelto, claves del usuario (`userApiKeys`) guardadas en la bóveda; mismo correo en otra empresa rechazado |
| P2 | Localizar por correo una cuenta creada antes de un timeout y comprobar titularidad | empresa del piloto | **#907940** | no | la cuenta no se duplica; solo se adopta si el correo lo reservó antes esa empresa |

Orden recomendado: E1 → E1b → E2 → E3 → E4 → E5 (sin coste de números) → E7 → E8 → E6. Las filas P1 y P2 esperan al ticket.

## 6. Primer paso ejecutable cuando haya acceso

1. Dirección elige la empresa y confirma que tiene una cuenta de Zadarma propia.
2. Ejecutar los pasos 1–5 de la sección 3 (el 5 solo para esa empresa).
3. En el panel de esa empresa: **Telefonía › «¿Ya tienes cuenta de Zadarma?» › Conectar mi cuenta** con la clave y el secreto de Zadarma › Ajustes › Integraciones y API. Es una consulta de saldo: no compra ni llama.
4. Guardar como evidencia de E1 la captura de la cuenta activa, el saldo y el inventario.

## 7. Casos ya preparados con datos ficticios

- **Webhook:** `scripts/zadarma/demo-webhook.ts` reproduce llamada con varias extensiones atendida, llamada perdida y SMS entrante; para E2 se sustituye el secreto simulado por el de la cuenta real y se comparan ambas codificaciones de firma.
- **WebRTC:** tras E1, pedir la clave de teléfono web desde Centralita › Teléfono web y llamar a un móvil propio.
- **SIP con Vapi:** crear la extensión SIP, registrar el troncal en Vapi y marcar; anotar el formato real de la transferencia.
- **Meta:** con el +34 activo, seguir los pasos de «Conectar con Meta» o, mientras la app no esté aprobada, los manuales de «Conectar tu número de WhatsApp Business».

## 8. Empresa piloto simulada (recorrido del cliente tras conectar)

Datos **ficticios y solo de simulación** (`ZADARMA_MODE=simulated`): no se contrata ningún número, no se recarga saldo, no hay llamadas ni SMS reales. Los números `+3491000001x`, `+3493000002x` y `+3460000003x` son de mentira y la ficha lo indica con «Número de prueba».

### Cómo levantarla
1. Entorno demo (registro + empresa `demo`, `TENANT_MODE=multi`, `ZADARMA_MODE=simulated`, `ZADARMA_SMS_ENABLED=1`) y `scripts/zadarma/demo-provision.ts` (da de alta las capacidades `admin-panel`, `voice-ai` y `whatsapp-ai`; sin `admin-panel` el panel no abre).
2. Servidor en el puerto 3001 y `node scripts/zadarma/demo-proxy.cjs 3001` (puerto 3002, reescribe Host/Origin al dominio demo).
3. `pnpm exec tsx scripts/zadarma/demo-pilot-seed.ts [--sms]`: conecta con claves ficticias, reserva `+34910000011`, aplica la centralita (extensiones 101 «Recepción» y 102 «Reservas», grupo «Atención al cliente», buzón de voz de respaldo). Con `--sms` añade un móvil `+34600000031` y dos SMS (uno aceptado, uno rechazado). Es idempotente.
4. `scripts/zadarma/demo-webhook.ts` (`todo` para llamadas, `DEMO_DID=34600000031 … sms` para un SMS entrante).
El estado de Zadarma simulado vive en memoria: al reiniciar el servidor hay que vaciar las tablas `zadarma_*` de la empresa y `tenant_provider_accounts` del registro, y repetir el paso 3.

### Qué se ha verificado (en simulación)
- **Mis números**: fichas con el módulo que usa cada número, enlaces «Abrir Elephant X», qué se gestiona desde la ficha (repartir entre módulos y renovación; la baja y la recarga no están en el panel).
- **Desconexión y reconexión**: confirmación, estado «desconectada» tras recargar con números y asignaciones en solo lectura, reconexión con la misma clave y asignaciones intactas (Voice, Centralita).
- **Elephant Voice**: elegir número, asignarlo al agente, destino humano (extensión 101) y lista «Qué queda para recibir llamadas».
- **WhatsApp AI**: de «Contratar un número» a elegirlo; «Número asignado» ≠ «WhatsApp conectado»; la activación en Meta tiene su propio estado.
- **Centralita**: número entrante, dos extensiones, grupo y vista «A dónde irá una llamada».
- **SMS**: envío, historial con leyenda de estados (Aceptado / Entregado / Rechazado / En cola), aviso de que un número fijo no envía SMS.
- Pruebas: `tsc` sin errores en lo tocado; `server/zadarma` 127/127 con MySQL.

### Capturas (`docs/zadarma/capturas/`)
Escritorio: `piloto-wa-00…01`, `piloto-numeros-01`, `piloto-voice-01`, `piloto-centralita-01…02`, `piloto-sms-01`, `piloto-conexion-01…03`. Móvil (390 px): `piloto-movil-01…04` (Mis números, Voice, Centralita, SMS). La captura móvil de WhatsApp no se pudo obtener (el servidor de desarrollo falló al cargar el módulo dentro del marco); queda pendiente.

### Qué repetir con Zadarma real cuando habiliten la cuenta
Nada de lo anterior está verificado con Zadarma real. Repetir: conectar con claves reales; contratar un número +34 (con y sin documentación); alta de móvil y entrega real de SMS; «aplicar» la centralita y comprobar que se crean extensiones y grupo; aviso entrante firmado; audio SIP con Vapi y transferencia a persona (Voice); activación en Meta (WhatsApp); desconexión/reconexión con cuenta real.

## 9. Marketplace del panel y web pública (12/12/2026)

**Panel · «Amplía tu empresa»** (`/admin/ampliar`). Elephant WhatsApp AI sigue primero en las herramientas de Elephant Connect; su estado y botón («Gestionar», contratar, «Solicitar información»…) salen del catálogo y de las licencias de la empresa, como antes. Nuevo: la sección «Con tu número de teléfono · en piloto» con **Elephant Centralita** y **Elephant SMS** (`client/src/components/connect/CommsPilot.tsx`, lógica en `shared/connectPilot.ts` con pruebas en `server/connectPilot.test.ts`). No son productos del catálogo: sin precio ni compra. El botón depende de la empresa: con Elephant Voice y la telefonía activada abre su vista simulada; con Voice pero sin telefonía lleva a la ficha de Voice; sin Voice, a la ficha de Voice («primero hay que contratarlo»). Las fichas de WhatsApp AI y Voice llevan el bloque «El número…» con «Contratar un número» y «Usar mi número» y, si la empresa ya tiene el módulo, «Número asignado» y «WhatsApp conectado» por separado.

**Web pública · Elephant Connect.** Está en otro repositorio (`bigelephant-web`), así que va en su propio PR (rama `feat/web-connect-comunicaciones`, base `feat/elephant-web-portfolio`). Se agrupan en el área «Comunicaciones» de `/elephant-connect`: WhatsApp AI primero y Voice con su ficha, precio y disponibilidad del catálogo vigente (sin tocar), y debajo, «Con tu número de teléfono · en piloto», dos tarjetas de Centralita y SMS con lo que puede hacer el cliente, sin precio ni compra y con la demostración como única acción. Se eligió esta ubicación (en la página de Connect, no una página aparte) porque el área de comunicaciones ya existía y así no se duplican fichas. Cuando el catálogo publique Centralita y SMS, esas tarjetas se sustituyen por sus fichas.

### Capturas del marketplace y la web (escritorio y móvil)
- Empresa con el módulo: `mkt-01` (WhatsApp AI primero, «Contratado» y «Gestionar») y `mkt-03` (ficha con «Número asignado» y «WhatsApp conectado» por separado).
- Empresa piloto (Voice y telefonía activos): `mkt-02` (Centralita y SMS «En piloto» con «Abrir vista simulada») y `mkt-04` (móvil, 390 px).
- Empresa que puede contratarlo (sin licencias de Voice ni WhatsApp): `mkt-05` (WhatsApp AI con el recorrido de contratación asistida del catálogo) y `mkt-06` (Centralita y SMS llevan a la ficha de Voice y dicen que primero hay que contratarlo).
- Web pública: `web-01`, `web-02` (escritorio) y `web-03` (móvil).
- WhatsApp a 390 px: `piloto-movil-05`. El fallo de la vez anterior («Failed to fetch dynamically imported module») no era un defecto del panel: ocurría en la primera carga con el servidor de desarrollo frío (Vite compila bajo demanda y el marco se recargaba antes de terminar). Con la caché caliente la página carga sin error ni desbordamiento horizontal (ancho 379/379).
- Para ver el marketplace en local hace falta un plano de control simulado de solo catálogo: `scripts/zadarma/demo-cp-mock.ts` (puerto 4290) y las variables `CP_COMMERCE_URL` y `CP_COMMERCE_TOKEN` (ficticia) del servidor demo. En esta demo las compras están cerradas, así que la empresa que puede contratar ve el recorrido asistido; con `DEMO_PURCHASES=1` y un plan de autoservicio vería «Contratar» (no probado aquí).
- Las licencias de Voice y WhatsApp se quitaron y se repusieron en la base local para la captura `mkt-05/06`; la caché de licencias del servidor tarda ~1 minuto en reflejarlo.

### Índice de capturas y guion con cuenta real
- Capturas agrupadas por pantalla (marketplace, Telefonía, Voice, WhatsApp AI, Centralita, SMS, web): `docs/zadarma/capturas/INDICE.md`.
- Orden de ejecución, puntos de parada y retroceso para repetirlo con la cuenta real: `docs/zadarma/GUION_CUENTA_REAL.md`.
- Comprobación del 12/12 en el entorno de pruebas (`mkt-07`): en una empresa con plan de cortesía, «Contratar ahora» aparece y abre el diálogo, pero el servidor responde «La empresa no tiene una suscripción activa» y la prueba se detiene antes de Stripe. La corrección es el PR #1301.
