# Checklist Zadarma ↔ Vapi — investigación del 28/12

Fuentes leídas hoy (documentación oficial, versión vigente el 28/12):
- Vapi, guía de Zadarma: `docs.vapi.ai/advanced/sip/zadarma`
- Vapi, troncales SIP propias: `docs.vapi.ai/advanced/sip/sip-trunk`
- Zadarma, «Integration with Vapi AI»: `zadarma.com/en/support/instructions/vapiai/`
- Hilos públicos de soporte de Vapi sobre Zadarma y BYO SIP (solo como indicio, no como documentación).

No se ha hecho ninguna llamada, ninguna llamada a la API de Vapi o Zadarma ni ningún cambio. Ningún valor real (número de destino SIP, usuarios, contraseñas) figura en este documento.
`zadarmaVapiReady()` sigue devolviendo `false` y así debe seguir hasta que cada punto esté confirmado.

## Estado de los ocho puntos

| # | Punto | Qué dice la documentación | Estado tras investigar | Quién lo resuelve |
|---|---|---|---|---|
| 1 | `destination_format` | Zadarma: `+NÚMERO@sip.vapi.ai`. Vapi (guía Zadarma): `NÚMERO@sip.vapi.ai` (US) o `@sip.eu.vapi.ai` (UE). | **Resuelto en lo que depende de Zadarma** (formato admitido por su panel). La parte de Vapi es el punto 2. | — |
| 2 | `vapi_host_format` | La guía de Vapi para Zadarma NO usa credencial en el host; la guía genérica de troncales de Vapi SÍ (`{número}@{credentialId}.sip.vapi.ai`). Contradicción dentro de la propia documentación de Vapi. Hilos de soporte: hay casos que exigen la credencial en el host y otros que no. | **Sin confirmar**; no se puede cerrar leyendo. | **Proveedor Vapi** (mensaje A, punto 1). Se contrasta con la primera llamada real. |
| 3 | `plus_sign` | Zadarma usa «+». Vapi no lo indica. | **Mitigado, no cerrado**: nuestro aprovisionamiento ya crea el número con `numberE164CheckEnabled: false`, que desactiva la comparación estricta E.164. | **Proveedor Vapi** (mensaje A, punto 2). |
| 4 | `inbound_gateway` | Las tres guías muestran `inboundEnabled: false`. Sin explicación. Un hilo de soporte de Vapi dice que solo los gateways con `inboundEnabled: true` pueden enviar INVITE; la guía genérica exige permitir las IP de señalización de Vapi (si faltan, 401). | **Sin confirmar** y con riesgo real: si Vapi filtra por gateway y el nuestro es `false`, la entrada por desvío podría rechazarse. | **Proveedor Vapi** (mensaje A, punto 3). |
| 5 | `gateway_host` | Zadarma: `pbx.zadarma.com`, «para conectar y enviar llamadas salientes». Vapi: `sip.zadarma.com`. | **Aclarado en parte**: ningún texto usa ese host para la ENTRADA; la entrada es un desvío de Zadarma hacia Vapi. Solo importa para la salida de Vapi y para el filtrado por gateway (punto 4). Nuestro código usa `pbx.zadarma.com`, como la guía de Zadarma. | **Proveedor Zadarma** y Vapi (mensajes A y B). |
| 6 | `zadarma_source_ips` | Ninguna guía da las IP de origen de Zadarma; Vapi solo da las suyas (para que Zadarma las permita). | **Sin datos en ninguna fuente.** | **Proveedor Zadarma** (mensaje B, punto 1). |
| 7 | `assistant_assignment` | Panel de Vapi → Phone Numbers → Inbound Settings. La API no figura en las guías leídas. | **Resuelto como procedimiento** (panel), **sin ejecutar** (modifica Vapi). | **Jorge con Dirección** (panel de Vapi), el día de la aceptación. |
| 8 | `caller_and_pbx_call_id` | Ninguna página documenta cabeceras SIP de entrada ni un identificador de la llamada original. | **Confirmado como no disponible**: `pbx_call_id` no llega a Vapi. | Nadie lo «resuelve»: se cubre con la conciliación por evidencia (ver abajo). Solo Vapi podría cambiarlo (mensaje A, punto 4). |

## Lo que no se puede cerrar sin llamada real

Los puntos 2, 3 y 4 son las tres incógnitas que deciden si el desvío funciona. Ninguna se puede probar con datos simulados. La aceptación conjunta las trata como primera comprobación del bloque 9 (Reception AI) (ver `docs/zadarma/RECORRIDO-ACEPTACION-REAL-28-12.md`): se hace UNA llamada de prueba a la 103, se mira el resultado en Vapi y, según el error, se aplica la variante documentada:
- Variante A (la actual): `+NÚMERO@sip.vapi.ai`.
- Variante B (si Vapi exige credencial): `NÚMERO@{credentialId}.sip.vapi.ai`.
Mientras tanto la integración NO se presenta como lista.

## Conciliación de la conversación de IA con la llamada comercial (punto 8)

Como `pbx_call_id` no llega a Vapi, el vínculo firme es solo por confirmación de una persona. Lo que sí se hace automáticamente es reducir candidatas con evidencia real de Zadarma: una conversación de IA solo puede corresponder a una llamada comercial que **contestó la extensión de la asistente** (una llamada que atendió una persona nunca es candidata). Nunca se vincula sola por número y hora.

## Mensajes preparados (NO enviados)

Se entregan a Dirección para que decida si se envían y por qué canal.

### Mensaje A — soporte de Vapi

> Hello. We forward inbound calls from Zadarma (SIP forward to an external server) to Vapi using a `byo-sip-trunk` credential and a `byo-phone-number` (`numberE164CheckEnabled: false`) bound to an assistant. Your Zadarma guide and your generic SIP-trunk guide disagree, and we want to avoid trial and error. Could you confirm, for an INBOUND-only call that Zadarma forwards to you:
> 1. Which destination do you accept: `+NUMBER@sip.vapi.ai` (no credential in the host, as in the Zadarma guide) or `NUMBER@<credentialId>.sip.vapi.ai`? Does it depend on the region (US/EU)?
> 2. Does the leading «+» matter when `numberE164CheckEnabled` is false?
> 3. Your guides create the gateway with `inboundEnabled: false`. For an inbound-only forward, must the gateway (or the Zadarma source IPs) be `inboundEnabled: true` / allow-listed to avoid a 401 or a silent reject? Is there any other source-based filtering?
> 4. Can the original SIP headers (e.g. a custom `X-` header) or any caller-side call identifier reach the call object or the webhook, so we can correlate the call with our PBX record? If not, which fields are guaranteed (caller number, start time)?
> Please do not reply with a live test; we will test on our side once the format is confirmed. Thank you.

### Mensaje B — soporte de Zadarma

> Hello. We forward a virtual number to an external SIP server (Vapi) with the «External server (SIP URI)» option. Please confirm:
> 1. What are the source IP addresses (signalling) from which Zadarma sends these forwarded INVITEs, so that the destination can allow-list them? Are they stable?
> 2. Is `pbx.zadarma.com` or `sip.zadarma.com` the correct host when the third party must identify Zadarma as a gateway? Does it apply to the forward, or only to outgoing calls?
> 3. Can a forward to an external SIP URI carry the PBX call identifier (`pbx_call_id`) as a SIP header? (Last time you confirmed there are no custom parameters; we only want to confirm that it also applies to this forward.)
> Thank you.

## Qué no se ha tocado
Ni Zadarma ni Vapi (solo lectura de documentación pública), ni el escenario 11, ni las extensiones 100/101/103, ni el SIP de destino (secreto), ni la comprobación `zadarmaVapiReady()`.
