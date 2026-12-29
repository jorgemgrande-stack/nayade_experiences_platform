> **ACTUALIZACIÓN 29/12:** el recurso de Elea en Vapi es un destino SIP NATIVO (sip.vapi.ai), sin credencial BYO. La conclusión de abajo «el URI aleatorio no es compatible con Zadarma» queda como HIPÓTESIS NO CONFIRMADA: Zadarma confirmó el formato con número virtual pero no dijo que rechace otro usuario SIP. Arquitectura recomendada: opción 1 SIP nativo (sin recursos nuevos); alternativas BYO solo si Zadarma o Vapi lo rechazan. Detalle, criterios y pruebas en docs/zadarma/ACEPTACION-DEFINITIVA-29-12.md; código en voiceZadarmaAdapter.ts.

# Zadarma → Vapi: destino del desvío y procedimiento (27/12/2026, revisado tras la 2.ª respuesta de Zadarma)

**Cambio respecto a la versión anterior:** Zadarma confirma que el desvío (`POST /v1/pbx/redirection/`, `type=sip_uri`) NO admite campos ni parámetros adicionales y que «solo debe utilizarse el número virtual». Por tanto el destino SIP aleatorio por empresa **no es compatible con Zadarma**. Se mantiene (contrato genérico, `server/voiceElaPhone.ts`) solo para centralitas que admitan un SIP URI arbitrario. Para Zadarma hay un adaptador separado (`server/voiceZadarmaAdapter.ts`).

No se ha llamado a Zadarma ni a Vapi, ni se ha regenerado, mostrado o eliminado ningún destino existente, ni tocado el asistente de Elea.

## 1. Procedimiento completo (guía oficial de Zadarma «Integración Zadarma y VAPI.ai» contrastada con la documentación de Vapi)
1. **Vapi:** clave privada de la organización de la empresa (cuenta propia, customer_owned; ya existe en la bóveda de la empresa).
2. **Zadarma:** centralita virtual con una extensión y su contraseña SIP (`<centralita>-<extensión>`), y el número virtual de la empresa.
3. **Vapi, credencial** `POST /credential`: `provider: byo-sip-trunk`, `gateways: [{ ip: "pbx.zadarma.com", inboundEnabled: false }]`, `outboundLeadingPlusEnabled: true`, `outboundAuthenticationPlan { authUsername, authPassword }` (la contraseña sale de la bóveda; nunca se muestra ni se registra).
4. **Vapi, número** `POST /phone-number`: `provider: byo-phone-number`, `number: +NÚMERO`, `numberE164CheckEnabled: false`, `credentialId`.
5. **Vapi, asistente** asignado al número (la guía lo hace en el panel; la API de números tiene `assistantId`, no ejecutado).
6. **Zadarma, desvío entrante:** extensión (p. ej. 103) → «Desvío y correo de voz» → condición «Siempre» → «Servidor externo (SIP URI)» → `+NÚMERO@sip.vapi.ai` (con «+», sin «sip:»). Por API: `POST /v1/pbx/redirection/` con `pbx_number`, `status=on`, `type=sip_uri`, `destination`, `condition` y nada más.
7. **Prueba:** una llamada real entrante (reservada a Jorge presente). La guía no describe resultado esperado.

## 2. Qué está confirmado y qué no
| Punto | Estado |
|---|---|
| Formato del destino `+NÚMERO@sip.vapi.ai`, sin `sip:`; solo número virtual; sin parámetros extra; desvío gratuito; sin ruta alternativa | **Confirmado por Zadarma** |
| Un NOTIFY_END por extensión, mismo `pbx_call_id`; `answered` = atendida; `cancel` en las demás | **Confirmado por Zadarma** (lo trata Phone) |
| Vapi acepta `+número@sip.vapi.ai` SIN credencial en el host | **SIN CONFIRMAR POR VAPI**: su documentación indica `{número}@{credentialId}.sip.vapi.ai`; la guía de Zadarma y la de Vapi se contradicen |
| Signo «+» (Vapi muestra `{phoneNumber}` sin «+») | Sin confirmar por Vapi |
| `inboundEnabled:false` en la guía vs entrada por desvío; IPv4 y whitelisting (401 si faltan) | Sin confirmar por Vapi |
| Host del gateway: `pbx.zadarma.com` (guía) vs `sip.zadarma.com` (ejemplo de Vapi) | Sin confirmar |
| IP de origen de Zadarma | **Falta en ambas documentaciones** |
| Asignación del asistente por API (la guía usa el panel) | No ejecutado |
| `pbx_call_id`, llamante original y cabeceras hacia Vapi | Zadarma no permite parámetros propios; Vapi no documenta cabeceras de entrada: **no llega** |
Mientras exista algún punto «sin confirmar» o «falta», la integración NO se presenta como lista para Zadarma (`zadarmaVapiReady() === false`, probado).

## 3. Software (puro, sin acciones reales)
- `voiceZadarmaAdapter.ts`: `zadarmaVirtualNumber`, `zadarmaDestinationFor` (null si no es un número internacional con «+»), `zadarmaRedirectionFor` (solo los 4 parámetros admitidos), `isZadarmaCompatibleDestination` (un URI aleatorio devuelve false), `numberBelongsToTenant` (titularidad frente a los números de la cuenta de ESA empresa), `ZADARMA_VAPI_CHECKLIST`.
- `voiceElaPhone.ts`: contrato genérico (`RANDOM_SIP_URI_COMPATIBILITY.zadarma = false`) y `isAssistantRequest`.
- `vapiWebhookRouter.ts`: un `assistant-request` (número sin asistente) se rechaza sin guardar nada ni crear leads.

## 4. Multiempresa y seguridad
Cada empresa: su cuenta de Vapi (customer_owned), su credencial, su número, su asistente, su conocimiento y su historial. Un número no prueba propiedad: solo se usa si figura en la cuenta de telefonía de la empresa (`numberBelongsToTenant`; la lista la aporta Phone en solo lectura: `companyNumbers(deps)` / `numberBelongsToCompany(deps, e164)` en `server/zadarma/numbers.ts`, PR #1833, sincronizados y vigentes de ESA empresa; se conectarán cuando #1833 esté integrada, sin depender de ella ahora); Vapi rechaza duplicados dentro de la plataforma, pero la unicidad global no está documentada. Credenciales y destinos fuera de logs, informes y tarjetas nuevas. Elea solo en big-elephant.

## 5. Correlación e indisponibilidad
- Prioridad: identificador común inequívoco → referencias verificables → propuesta por número/destino/ventana → conciliación manual. Nunca se fusiona por coincidencia horaria sola; un `answered` de la extensión 103 no prueba conversación de IA: se exige evidencia de Vapi (`voiceCallLink`, sin cambios).
- No hay ruta alternativa configurable. El recorrido (#1825) explica el motivo cuando el asistente no puede atender (credenciales, asistente, avisos, número sin vincular, atención automática desactivada) y marca «no comprobable» lo que no se sabe (Vapi caído, saldo, error SIP). Vuelta a solo humanos: volver a desviar la extensión al equipo.

## 6. Recorrido único de aceptación Phone + Reception AI (con Jorge presente; nada se ejecuta antes)
1. Phone: el escenario objetivo de big-elephant (100 y 101 a la vez 20 s → 103; segundo tramo 60 s) está preparado y documentado en Phone (#1817). Esos valores son CONFIGURACIÓN de big-elephant, no fijos: por defecto el segundo tramo es de 30 s mientras la empresa no lo cambie, y la escritura real sigue protegida. No se toca hasta este paso.
2. Reception AI: la empresa tiene cuenta Vapi propia, asistente y perfil guardado; Knowledge solo si la bandera de la empresa está encendida.
3. Vapi: crear credencial `byo-sip-trunk` y número `byo-phone-number` con el número virtual; asignar el asistente (persona con Dirección presente).
4. Zadarma (lo aplica Jorge presente; `setRedirection` de Phone se invoca al aplicar la configuración de la centralita (`server/zadarma/pbx.ts`), detrás de `assertRealActions` y de la protección de escritura (`protection.ts`): con la protección actual no escribe nada real): desvío de la 103 a `+NÚMERO@sip.vapi.ai` (primero sin `sip:`, único formato documentado).
5. Llamada real de prueba: comprobar que suena 100/101, que tras 20 s contesta el asistente y que en Phone consta UNA llamada (`answered`) y en Reception UNA conversación, sin duplicados ni doble consumo; anotar si aparece un 401 o un fallo SIP.
6. Si falla, el desvío de la 103 se apaga (vuelta a solo humanos) y se registra qué punto de §2 resulta ser el problema.

## 7. Criterios de aceptación derivados de las dos respuestas oficiales de Zadarma

Cada criterio se marca solo con evidencia real (llamada de aceptación con Jorge presente); hoy ninguno está probado con audio.

1. **Destino**: el desvío usa solo el número virtual (`+NÚMERO@sip.vapi.ai`); sin campos ni parámetros personalizados. Cubierto por el adaptador y su prueba; falta la llamada real.
2. **Titularidad**: el destino solo se calcula si el número figura entre los sincronizados y vigentes de la cuenta de la empresa (`planZadarmaRoute` + `vapiDestinationForCompany` de Phone (#1833), consulta `voiceSetup.zadarmaRoutePlan`, solo lectura). Sin lista fiable, sin destino.
3. **Sin ruta alternativa**: el desvío a servidor externo es gratuito y no tiene alternativa; si el asistente no está disponible la llamada no se atiende y el panel lo dice (no se promete reparto de respaldo).
4. **NOTIFY_END por extensión**: un evento por extensión con el mismo `pbx_call_id`; `answered` prevalece sobre los `cancel` de las demás. Es parte de Phone: aceptación = una llamada con un solo resultado final.
5. **Que la 103 conteste (`answered`) NO prueba conversación de IA**: la correlación con Vapi solo existe si Vapi devuelve el `pbx_call_id`; hasta verlo en una llamada real, la llamada queda «pendiente de conciliación». No se presupone.
6. **Salientes WebRTC**: llegan con NOTIFY_OUT_START/END; requieren tener esas notificaciones habilitadas en la cuenta. Es de Phone; criterio: una saliente de prueba figura en el historial.
7. **Escritura**: ninguna de estas comprobaciones escribe en Zadarma ni en Vapi; el desvío real lo aplica Jorge presente.
