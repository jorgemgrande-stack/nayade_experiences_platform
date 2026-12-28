# Mensajes definitivos a Vapi y Zadarma (28/12) — NO ENVIADOS

Contenido técnico aprobado por Dirección el 28/12 con seis precisiones de arquitectura. Se envían solo con autorización expresa. Sin destino SIP ni credenciales.

## Canales
- **Vapi:** correo a support@vapi.ai (sin plan de pago, sin plazo garantizado). Discord es entre usuarios. Pro/Premier tienen Slack dedicado. Fuente: https://docs.vapi.ai/support
- **Zadarma:** ticket desde el panel my.zadarma.com, abierto por Dirección. Español no verificado como idioma de soporte (hay oficina en Madrid); si responden en inglés, usar la traducción.
- Aviso: la documentación de Vapi da dos listas de IP de la UE (44.233.34.47/.48 frente a 63.182.83.170) y una página sugiere que la región UE puede exigir el plan Premier. Ver https://docs.vapi.ai/security-and-privacy/eu-region

## Mensaje A — Vapi (inglés)

**Subject:** Inbound call flow Zadarma PBX extension → Vapi (SIP URI): format, EU region, failure handling, caller ID

Hello,

We run a Zadarma virtual PBX and want to attach a Vapi assistant as a last-resort receptionist. Our call flow is:
1. A Zadarma virtual number rings extensions 100 and 101 simultaneously (human agents).
2. After 20 seconds without an answer, the call goes to internal extension 103.
3. Extension 103 forwards the call to Vapi through a SIP URI.
4. A Vapi assistant answers; we keep the call history and traceability on our side.

We do NOT want to forward all inbound traffic of the virtual number directly to Vapi. We use a `byo-sip-trunk` credential and a `byo-phone-number` (`numberE164CheckEnabled: false`) bound to an assistant. Please confirm this flow is supported and answer the following.

**Flow and compatibility**
1. Is a forward coming from an internal Zadarma extension (not from the virtual number itself) compatible with the integration you document for Zadarma?
2. Is the original caller's number preserved when the call goes through extensions 100/101 and then 103? Which fields reach the call object and the webhook (caller number, start time, any SIP header)?
3. What happens if Vapi does not answer, rejects the call, or is temporarily unavailable? Which SIP response is returned to Zadarma (busy, 4xx, 5xx, timeout) and after how long?
4. Is there any mechanism to recover the call on another extension, a voicemail or an alternative destination when Vapi fails? Or must that be handled only on the Zadarma side?
5. Which configuration applies to an organization hosted in Europe, and how does it differ from the US? Specifically: SIP host (`sip.eu.vapi.ai`?), API host, signalling IPs to allow-list (your docs list different EU addresses), and whether the EU region needs a specific plan.
6. Can a call answered by a Vapi assistant be transferred later to a human extension of the same Zadarma PBX (100 or 101)? Which destination format and which tool (`transferCall`, SIP URI) do you recommend, and does it keep the caller's number?

**SIP format, gateway and authentication**
7. Which destination do you accept: `+NUMBER@sip.vapi.ai` (no credential in the host, as in your Zadarma guide) or `NUMBER@<credentialId>.sip.vapi.ai` (generic SIP-trunk guide)? Does it depend on the region?
8. Does the leading «+» matter when `numberE164CheckEnabled` is false?
9. Your guides create the gateway with `inboundEnabled: false`. For an inbound-only forward, must the gateway (or the Zadarma source IPs) be `inboundEnabled: true` / allow-listed to avoid a 401 or silent reject? Is there any other source-based filtering?
10. Can the original SIP headers (e.g. a custom `X-` header) or any caller-side call identifier reach the call object or webhook, so we can correlate the call with our PBX record? If not, which fields are guaranteed?

Please do not reply with a live test; we will test on our side once the format is confirmed. Thank you.

## Mensaje B — Zadarma (español)

**Asunto:** Desvío de la extensión interna 103 a un servidor SIP externo (Vapi): compatibilidad, IP de origen, host y número del llamante

Hola:

Tenemos una centralita virtual con un número virtual. Nuestro recorrido es:
1. El número virtual suena a la vez en las extensiones 100 y 101.
2. Si nadie responde en 20 segundos, la llamada pasa a la extensión interna 103.
3. La extensión 103 desvía la llamada a un servidor externo mediante SIP URI (proveedor de asistente de voz Vapi).
4. Mantenemos el historial de la llamada y su trazabilidad.

No queremos desviar directamente todo el tráfico del número virtual al servidor externo. Rogamos confirmen lo siguiente.

**Recorrido y compatibilidad**
1. ¿Puede una extensión interna de la centralita (no el número virtual) desviar a un servidor externo por SIP URI? ¿Con qué opción exacta del panel o de la API?
2. Cuando la llamada pasa por las extensiones 100/101 y después por la 103, ¿se conserva el número original de la persona que llama en el desvío saliente (CallerID)? ¿Se puede forzar?
3. Si el servidor externo no responde, rechaza la llamada o no está disponible, ¿qué hace Zadarma? ¿Existe un destino alternativo (otra extensión, buzón de voz) o la llamada se corta?
4. ¿Pueden aceptar una llamada SIP entrante procedente del servidor externo hacia las extensiones 100 o 101 de la misma centralita (por ejemplo, para una transferencia posterior de IA a persona)? ¿Con qué host y autenticación?

**IP, host e identificación**
5. ¿Desde qué direcciones IP de señalización envía Zadarma estos INVITE desviados, para que el destino pueda autorizarlas? ¿Son estables?
6. ¿Qué host es correcto, `pbx.zadarma.com` o `sip.zadarma.com`, cuando el tercero debe identificar a Zadarma como pasarela? ¿Aplica al desvío o solo a las llamadas salientes?
7. ¿Puede el desvío a SIP URI llevar el identificador de la llamada de la centralita (`pbx_call_id`) como cabecera SIP? La vez anterior nos confirmaron que no hay parámetros personalizados; solo queremos confirmar que también se aplica a este desvío.

Gracias.
