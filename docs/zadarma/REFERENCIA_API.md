# Referencia técnica de la API de Zadarma (para cliente TypeScript)

Fecha de lectura: 2026-12-12. Solo lectura de documentación pública; ninguna llamada autenticada, ninguna compra ni envío.

## Claves de fuentes (todas leídas realmente)

| Clave | Fuente |
|---|---|
| [OA] | https://github.com/zadarma/openapi, `spec/v1/openapi.json` (OpenAPI 3.0.3, info.version 1.2.0, CHANGELOG 2026-08-11). Copia local de trabajo: `C:\Users\Usuario\AppData\Local\Temp\claude\s\743337433932\scratchpad\z\openapi.json` |
| [OA-TS] | mismo repo, `spec/v1/openapiteamsale.json` (Teamsale CRM, v1.1.0 2026-05-28) |
| [DOC] | https://zadarma.com/en/support/api/ (HTML renderizado en servidor, legible con curl; la versión /es/ existe pero no la he leído entera, solo la EN) |
| [PART] | https://zadarma.com/es/support/instructions/api/partners/ |
| [NUM] | https://zadarma.com/es/support/instructions/api/numbers/ |
| [CRM] | https://zadarma.com/es/support/instructions/crm-zadarma/ |
| [PBX] | https://zadarma.com/es/support/instructions/pbx/ |
| [BYOC] | https://zadarma.com/en/support/faq/voip/bring-your-own-carrier/ (y la versión /es/, idéntica en datos) |
| [SDK-TS] | https://github.com/zadarma/user-api-typescript (`src/Client.ts`, `src/Webhook.ts`) |
| [SDK-PHP] | https://github.com/zadarma/user-api-v1 (`lib/Client.php`, `lib/Api.php`, `examples/webhook.php`) |
| [SDK-PY] | https://github.com/zadarma/user-api-py-v1 (`zadarma/api.py`) |
| [FAQ-x] | páginas FAQ/servicios de zadarma.com/en leídas: `support/faq/sms/sms-api`, `.../how-to-receive-sms`, `.../senderid`, `.../send-sms-to-usa`, `support/faq/voip/what-is-the-sip-trunk`, `.../p-asserted-identity`, `support/faq/virtual-numbers/connect-number-to-server`, `.../documents-to-connect-number`, `.../when-will-my-documents-be-checked`, `.../what-is-calltracking`, `services/hlr`, `services/calls/sip-trunk` |

Convención: «NO CONFIRMADO» = no lo he visto escrito en ninguna fuente, o es inferencia mía. «INFERIDO DEL SDK» = visto en código de SDK oficial, no en prosa de documentación.

Aviso importante de naturaleza de la fuente: [OA] describe métodos y respuestas pero NO describe los webhooks ni la firma `Signature` (solo menciona `NOTIFY_OUT_END` en Verify). Los webhooks solo están en [DOC] y [CRM].

---

## 1. Autenticación y firma de peticiones

### 1.1 Base, versión, formato
- Base: `https://api.zadarma.com`; versión `v1`; URL de método `https://api.zadarma.com/v1/METHOD/` ([DOC] Introduction; [OA] servers).
- Sandbox: `https://api-sandbox.zadarma.com` aparece SOLO en el código de los SDK ([SDK-TS] `Client.SANDBOX_URL`, [SDK-PHP] `SANDBOX_URL`, [SDK-PY]). La documentación en prosa no lo menciona. Estado/funcionalidad del sandbox: NO CONFIRMADO.
- Respuesta por defecto JSON; XML con parámetro `format=xml` ([DOC] Authorization). Los tres SDK añaden siempre `format=json|xml` a los parámetros y ese parámetro SÍ entra en la firma ([SDK-TS] `params.format = format` antes de `getAuthHeader`; [SDK-PHP] igual) — INFERIDO DEL SDK.
- Content-Type de POST y PUT: `application/x-www-form-urlencoded` o `multipart/form-data` ([DOC] Authorization). Excepción en [OA]: `PUT /v1/pbx/ivr/scenario/edit` usa `application/json` ("Uses JSON body (not form-urlencoded) to support nested extension arrays"). No sé cómo se firma ese cuerpo JSON: NO CONFIRMADO (el SDK-TS filtra los valores objeto/array fuera de la firma).
- Claves: se generan en https://my.zadarma.com/api/ ([OA] securitySchemes; [SDK-TS] README).

### 1.2 Cabecera Authorization (literal)
[DOC]: `Authorization: user_key: signature` → en la práctica `Authorization: <userKey>:<signature>` sin espacio ni prefijo (los SDK construyen `Authorization: ` + key + `:` + signature; [SDK-PHP] `'Authorization: ' . $this->key . ':' . $signature`; [SDK-TS] `{Authorization: \`${key}:${signature}\`}`).

### 1.3 Cálculo de la firma (algoritmo, [DOC] + 3 SDK coinciden)
1. Reunir los parámetros enviados (GET, POST, PUT o DELETE) y ORDENARLOS alfabéticamente por nombre de clave (`ksort`).
2. Construir el string de consulta `a=1&b=2` con `http_build_query` en modo RFC 1738 (`PHP_QUERY_RFC1738`: espacio como `+`) ([DOC]; [SDK-PHP] `http_build_query($params, '', '&', PHP_QUERY_RFC1738)`). [OA] dice también "RFC 1738"; no usar RFC 3986 (`%20`). [SDK-TS] emula con `new URLSearchParams(params).toString().replace(/%20/g,'+')`. Caracteres especiales (`*`, `~`, `'`, `!`, `(`, `)`) pueden codificarse distinto entre PHP y URLSearchParams: NO CONFIRMADO; para un cliente propio, codificar con `encodeURIComponent` y luego sustituir `%20`→`+` y escapar `!'()*~` como hace PHP urlencode (`~`→`%7E`, `*`→`%2A`) — esto último es inferencia mía sobre PHP, no texto de Zadarma.
3. `string = method_path + query_string + md5(query_string)`, donde `method_path` es la ruta tras el dominio, con versión y con barra final tal y como se llama, p. ej. `/v1/sip/` ([DOC]: «the request line after the domain (with indication of API version) till the beginning of the parameters list, for example '/v1/sip/'»). El `md5` es hex en minúsculas de `query_string` ([SDK-TS] `createHash('md5')...digest('hex')`; [SDK-PY] `.hexdigest()`).
4. `hash = HMAC-SHA1(string, secret)`.
5. `signature = base64(hash)`.

Pregunta clave (¿hex antes de base64?): SÍ en las peticiones. El ejemplo literal de [DOC] es `base64_encode(hash_hmac('sha1', $method . $paramsStr . md5($paramsStr), $secret))`; `hash_hmac` de PHP devuelve HEX por defecto, y los tres SDK lo confirman explícitamente:
- [SDK-TS] `encodeSignature`: `createHmac('sha1', secret).update(s).digest('hex')` y luego `Buffer.from(sha1).toString('base64')` (base64 del string hex, 40 caracteres, no de los 20 bytes crudos).
- [SDK-PY] `hmac_h.hexdigest()` → bytes → `base64.b64encode`.
- [SDK-PHP] `base64_encode(hash_hmac('sha1', $signatureString, $this->secret))`.
O sea: `signature = base64( hex_lowercase( HMAC_SHA1(secret, string) ) )`. La redacción de [OA] ("base64(HMAC-SHA1(...))") es ambigua y, leída a la ligera, induce al error de usar el digest crudo.

Pseudocódigo TS equivalente (derivado de [SDK-TS]):
```
const q = build(sortedParams)                       // RFC1738
const s = path + q + md5hex(q)
const sig = Buffer.from(hmacSha1Hex(secret, s)).toString('base64')
header = `${key}:${sig}`
```
Detalles de implementación vistos en los SDK (INFERIDO DEL SDK): los valores objeto (p. ej. ficheros CURLFile) se EXCLUYEN de la firma; en peticiones sin parámetros el `query_string` es vacío y se firma `path + '' + md5('')`; en GET los parámetros van en la URL (`?query`), en POST/PUT/DELETE van en el cuerpo (el SDK-PY manda DELETE con `data=params`; el SDK-TS manda body también en DELETE). Los parámetros array (`number[]` en `/sms/send`) no están cubiertos por la documentación de firma: la prosa de [DOC] dice «several numbers can be specified, separated by comma» mientras [OA] declara `array`; cómo se serializa y firma un array: NO CONFIRMADO (usar lista separada por comas, que es lo que dice la prosa).

### 1.4 Límites de ritmo
- Total: 100 peticiones/min; métodos de estadísticas: 3 peticiones/min ([DOC] Restrictions; [OA] info). Al superarlo: HTTP 429 con cuerpo/mensaje «You exceeded the rate limit» ([DOC]; [OA] pbx/redirection 429 `{status:"error",message:"You exceeded the rate limit"}`).
- Cabeceras de respuesta en cada llamada ([DOC]): `X-Zadarma-Method` (método solicitado), `X-RateLimit-Limit` (límite/min), `X-RateLimit-Remaining`, `X-RateLimit-Reset` (hora de reinicio; ejemplo `1434371160`, parece epoch). Ejemplo literal: `X-Zadarma-Method: /v1/`, `X-RateLimit-Reset: 1434371160`, `X-RateLimit-Limit: 100`, `X-RateLimit-Remaining: 99`.
- Qué métodos cuentan como «statistics» (¿`/statistics/pbx/` y `/statistics/incoming-calls/` también?): la prosa dice «for statistics methods»; la lista exacta NO CONFIRMADO (suponer los 4 de la sección Statistics).
- Aviso de [DOC]: no sondear `/statistics/pbx/` cada minuto; usar webhooks.

### 1.5 Formato de respuesta y errores
- Toda respuesta lleva `status` = `success` | `error`; en error se añade `message` ([DOC] Restrictions). Ejemplo: `{"status":"error","message":"Check phone's number"}` (JSON) / `<answer><status>error</status><message>Check phone number</message></answer>` (XML, raíz `<answer>`, listas como `<value>` repetidos).
- Códigos HTTP documentados en [OA] para (casi) todos los métodos: 200, 400 (Bad request, mensaje libre), 401 (Unauthorized; ejemplo literal `message:"Auth error"`), 429. Otros códigos (403, 404, 5xx): NO CONFIRMADO. Mensajes de error ejemplo: `"Check phone's number"` (400), `"Auth error"` (401), `"You exceeded the rate limit"` (429), `"Not enough money on your account"` (eSIM), `"No such request id"`, `"Invalid verification code"`, `"\"to\" param is required"`, `"Can't find active email integration for the \"from\" param's email"` (Verify).
- El SDK-TS lanza excepción si `!response.ok` usando `data.message`. Algunas respuestas de /esim y /verify devuelven `status:error` con HTTP 200 ([OA]: «RESP 200 Successful response or error»): hay que mirar siempre `status`, no solo el código HTTP.
- Los listados de errores por código interno (catálogo de mensajes): NO existe en la documentación leída. NO CONFIRMADO.
- Inconsistencias de tipos que conviene tolerar: `/v1/info/balance` devuelve `balance` number; `/v1/statistics` `from`/`to` aparecen como número en el ejemplo de [DOC] y como string en [OA]; `is_online` es string `"true"|"false"` no boolean; `/direct_numbers` mezcla `"true"`/`"false"` strings.

---

## 2. Webhooks / notificaciones

Fuente principal: [DOC] sección «Call notification system - webhook» (la última del documento) y [CRM]. [OA] no los describe.

### 2.1 Alta, validación de URL (zd_echo) y seguridad
- Zadarma envía PETICIONES POST a una URL abierta tuya. Alta de la URL: panel «Settings → Integrations and API», bloque Notifications, campo «PBX call notifications», botón «Enable» ([DOC]). Por API: `POST /v1/pbx/callinfo/url/` (eventos de llamadas) y `POST /v1/pbx/webhooks/url/` (resto: NUMBER_LOOKUP, CALL_TRACKING, SMS, SPEECH_RECOGNITION) ([DOC]/[OA]; [PART] paso 8). Existen dos URLs independientes (callinfo y webhooks) — INFERIDO de que son dos juegos de endpoints. `DOCUMENT`: qué URL lo recibe NO CONFIRMADO.
- Handshake `zd_echo` ([DOC], [CRM]): al validar la URL (botón «Agregar»), Zadarma envía una petición con `?zd_echo=<cadena arbitraria>` (ejemplo `1234567`); la URL debe devolver EXACTAMENTE esa cadena, sin símbolos adicionales, espacios ni BOM. Código PHP literal: `<?php if (isset($_GET['zd_echo'])) exit($_GET['zd_echo']); ?>`. Se prueba con `curl https://tu.url?zd_echo=1234567`. Método HTTP de la petición de validación: GET según el código de ejemplo (`$_GET`); Content-Type de la respuesta: no especificado (NO CONFIRMADO).
- IP de origen: «allow access to your link only from the following IP: 185.45.152.40/30» ([DOC], [CRM]) (rango /30 = 4 direcciones). Recomendación, no obligación.
- Cabecera `Signature`: «If you have issued the keys for access to the API, each request will receive an additional header "Signature", which can be used to compare data consistency and authenticity» ([DOC]; [CRM] igual). Solo si el usuario tiene claves API emitidas. El secreto usado es el `secret` de API (constante `API_SECRET` en los ejemplos PHP).
- Reintentos, timeout de respuesta, política de errores HTTP, orden de entrega, idempotencia: NO documentados → NO CONFIRMADO. (No se da `event_id` ni identificador de entrega; la idempotencia práctica debería apoyarse en `pbx_call_id` + `event`.)
- Formato de entrega: «POST» con campos de formulario (los ejemplos leen `$_POST[...]`), INFERIDO; para eventos con `result` (NUMBER_LOOKUP, CALL_TRACKING, SMS, SPEECH_RECOGNITION, DOCUMENT) el campo `result` es «array»/«JSON» y la firma usa `$_POST['result']`, es decir, el valor tal cual (string) del campo; si llega como JSON-string o como campos anidados `result[0][...]`: NO CONFIRMADO. Capturar una petición real antes de fijar el parser.

### 2.2 Fórmula de la firma de la cabecera `Signature` (literal de [DOC])
Todos los ejemplos son PHP: `$signatureTest = base64_encode(hash_hmac('sha1', <concatenación>, API_SECRET));`
Concatenación = valores de los campos POST pegados sin separador, en el orden indicado.

| Evento | Concatenación (literal) |
|---|---|
| NOTIFY_START | `caller_id . called_did . call_start` |
| NOTIFY_INTERNAL | `caller_id . called_did . call_start` |
| NOTIFY_ANSWER | `caller_id . destination . call_start` |
| NOTIFY_END | `caller_id . called_did . call_start` |
| NOTIFY_OUT_START | `internal . destination . call_start` |
| NOTIFY_OUT_END | `internal . destination . call_start` |
| NOTIFY_RECORD | `pbx_call_id . call_id_with_rec` |
| NOTIFY_IVR | `caller_id . called_did . call_start` |
| NUMBER_LOOKUP | `result` |
| CALL_TRACKING | `result` |
| SMS | `result` |
| SPEECH_RECOGNITION | no se documenta fórmula → NO CONFIRMADO (probable `result`, sin evidencia) |
| DOCUMENT | no se documenta fórmula → NO CONFIRMADO |

Fuentes cruzadas: [SDK-TS] `Webhook.ts` `getSignatureString` repite exactamente las 8 fórmulas de NOTIFY_*; [SDK-PHP] ídem (clases `Notify*::getSignatureString`).

Codificación (hex o binario antes de base64): CONFLICTO entre fuentes oficiales.
- [DOC] + [SDK-PHP]: `base64_encode(hash_hmac('sha1', s, secret))` → por semántica de PHP `hash_hmac` (sin 4.º argumento) = HEX → base64 del string hex. [SDK-PHP] `getWebhookEvent` compara con `$this->encodeSignature($notify->getSignatureString())`, que es la MISMA función que firma las peticiones (hex→base64) (visto en lib/Api.php y lib/Client.php).
- [SDK-TS] `Webhook.ts`: `createHmac('sha1', secret).update(s).digest('base64')` → base64 del digest BINARIO. No coincide con lo anterior. Además solo rechaza si la cabecera viene y difiere (`if (signature && signature !== expected) return null`), o sea acepta si falta la cabecera.
- Conclusión para implementar: calcular la variante PHP/DOC (hex→base64) como oficial; en la primera captura real, comprobar con cuál coincide la cabecera `Signature` y fijarla (o aceptar ambas, comparando en tiempo constante, hasta confirmar). No he podido verificarlo contra tráfico real (sin llamadas autenticadas).
- Campos faltantes (p. ej. `internal` opcional en NOTIFY_OUT_*): cómo entra en la concatenación (cadena vacía): NO CONFIRMADO.
- Cabecera `Signature`: el nombre exacto con esa capitalización consta en [DOC] y [SDK-PHP] (`$headers['Signature']`); HTTP es case-insensitive.

### 2.3 Eventos de llamada (PBX) — campos
Todos incluyen `event`. Activación por evento: `POST /v1/pbx/callinfo/notifications/` con `notify_start`, `notify_internal`, `notify_end`, `notify_out_start`, `notify_out_end`, `notify_answer` (`"true"`/`"false"`); NOTIFY_RECORD y NOTIFY_IVR NO tienen interruptor propio en la API ([OA]); en [CRM] se pide «tienen que estar activadas todas las notificaciones» en Configuración-API, columna «Eventos para los que desea enviar datos».

**NOTIFY_START** — inicio de llamada ENTRANTE en la PBX ([DOC]). Campos: `event`, `call_start`, `pbx_call_id`, `caller_id`, `called_did`. Admite respuesta dinámica (ver 2.4).

**NOTIFY_INTERNAL** — inicio de llamada entrante a una extensión de la PBX. Campos: `event`, `call_start`, `pbx_call_id`, `caller_id`, `called_did`, `internal` (opcional, extensión), `transfer_from` (opcional, extensión iniciadora de transferencia), `transfer_type` (opcional). ([CRM]: dispara el pop-up de llamada entrante.)

**NOTIFY_ANSWER** — respuesta de llamada interna o externa. Campos: `event`, `caller_id`, `destination`, `call_start`, `pbx_call_id`, `internal` (opcional), `transfer_from` (opcional), `transfer_type` (opcional).

**NOTIFY_END** — fin de llamada entrante a extensión. Campos: `event`, `call_start`, `pbx_call_id`, `caller_id`, `called_did`, `internal` (opcional), `duration` (segundos), `disposition`, `last_internal` (extensión del último participante, tras transferencia o pickup), `status_code` (código Q.931), `is_recorded` (1/0), `call_id_with_rec` (ID de la llamada con grabación; «descargar el fichero 40 segundos después de la notificación»). Valores literales de `disposition`: `answered`, `busy`, `cancel`, `no answer`, `failed`, `no money`, `unallocated number`, `no limit`, `no day limit`, `line limit`, `no money, no limit` (nótese `failed` aquí vs `call failed` en estadísticas).

**NOTIFY_OUT_START** — inicio de llamada SALIENTE desde la PBX. Campos: `event`, `call_start`, `pbx_call_id`, `destination`, `internal` (opcional, extensión).

**NOTIFY_OUT_END** — fin de llamada saliente. Campos: `event`, `call_start`, `pbx_call_id`, `caller_id`, `destination`, `internal` (opcional), `duration`, `disposition` (mismos valores que NOTIFY_END), `status_code` (Q.931), `is_recorded`, `call_id_with_rec` (mismo aviso de 40 s). Además es el canal por el que Verify `call_button` entrega su resultado ([OA] /v1/verify): campos específicos de ese uso en el webhook: NO CONFIRMADO.

**NOTIFY_RECORD** — grabación lista para descargar. Campos: `event`, `call_id_with_rec` (ID único de la llamada con grabación), `pbx_call_id` (ID permanente de la llamada externa a la PBX; no cambia con escenarios/menús). Con `call_id_with_rec` se pide el enlace con `GET /v1/pbx/record/request/` ([CRM]).

**NOTIFY_IVR** — respuesta del llamante a la acción asignada. Campos: `event`, `call_start`, `pbx_call_id`, `caller_id`, `called_did`; más, tras respuestas previas del webhook: `wait_dtmf` {`name`, `digits`, `default_behaviour`="1" si no pulsó nada}, y `ivr_saydigits`="COMPLETE" / `ivr_saynumber`="COMPLETE" tras locución ([DOC] y [SDK-PHP] `NotifyIvr`, `WaitDtmf`). Acepta las mismas respuestas que NOTIFY_START.

Campo extra `zdUserId`: solo en el flujo de integración de marketplace ([CRM] paso 11: «el identificador del usuario se transmitirá en cada notificación en el campo zdUserId», con `Authorization: Bearer ...`). Fuera de ese flujo: NO CONFIRMADO.

### 2.4 Respuestas del webhook que controlan la llamada (solo NOTIFY_START y NOTIFY_IVR, [DOC])
Cuerpo JSON de la respuesta:
1. Redirigir: `{"redirect": ID, "return_timeout": TIMEOUT(opcional)}`. `redirect`: id de escenario `0-1` (menú 0, escenario 1) o `1` (menú 0 implícito), o menú PBX `0-main`, o extensión de 3 dígitos, o `"blacklist"` (rechaza con ocupado). `return_timeout`: 0 = no vuelve al menú; >=3 = segundos en la extensión antes de volver (recomendado 15-20 según [CRM]). Opcional `rewrite_forward_number` (solo con `redirect`): sustituye en caliente el número de desvío configurado en la extensión.
2. Colgar: `{"hangup": 1}`.
3. Nombre del llamante: `{"caller_name": NAME}` (letras latinas, según [CRM]).
4. Esperar DTMF: `{"wait_dtmf":{"timeout","attempts","maxdigits","name","default"}}`; `default` = id de escenario `0-1`, menú `0-main`, extensión de 3 dígitos o `hangup` (requiere haber reproducido antes un fichero con `ivr_play`).
5. Reproducir fichero: `{"ivr_play":"ID"}` (ID de la lista de sonidos).
6. Frase popular: `{"ivr_saypopular": N, "language":"en"}`.
7. Dictar dígitos: `{"ivr_saydigits":"12","language":"en"}`; 8. dictar número: `{"ivr_saynumber":"123","language":"en"}`. `language` ∈ ru, en, es, pl.
Plazo máximo de respuesta del webhook para que se aplique la acción: NO CONFIRMADO.

### 2.5 Otros eventos ([DOC] «Other»)
- **NUMBER_LOOKUP** (resultado HLR masivo): `event`, `success`, `description`, `result`, y por número `number`, `mcc`, `mnc`, `ported`, `roaming`, `error`, `errorDescription`, `mccName`, `mncName`. Firma: `base64(hash_hmac('sha1', $_POST['result'], API_SECRET))`. Cuerpo equivalente en [DOC] POST /info/number_lookup (Response 3): `{"success":true,"description":"Success","result":[{mcc,mnc,ported,roaming,errorDescription,mccName,mncName,number},...]}`. Se envía a la URL de la página «user database check» del panel o, si no hay, por email.
- **CALL_TRACKING**: «se envía cada 8 minutos si hay llamadas nuevas». Campos: `event`, `result` (array de) {`tracker`, `start`, `duration`, `caller_id`, `caller_did`, `country`(op.), `ga_id`(op.), `url`, `utm_source/medium/campaign/term/content`(op.), `first_utm`(op.), `pbx_call_id`(excepto Toll Free)}. Firma: `result`.
- **SMS** (SMS ENTRANTE): `event`, `result` (array) con `caller_id` (remitente), `caller_did` (número receptor), `text`. Firma: `result`. Requisitos para recibir SMS: número móvil (no fijo ni toll-free), conectado al menos 3 meses, pasaporte/ID subido, máx. 10 números con recepción por cuenta, solo 26 países, gratis ([FAQ how-to-receive-sms]); activar con `PUT /v1/direct_numbers/receive_sms/` y habilitar el hook `sms` con `POST /v1/pbx/webhooks/hooks/` ([OA]).
- **SPEECH_RECOGNITION**: `event`, `lang`, `call_id`, `pbx_call_id`, `result` {`words` [{`result`:[{`s`,`e`,`w`}], `channel`}], `phrases` [{`result`, `channel`}]}. Firma: NO CONFIRMADO.
- **DOCUMENT** (verificación de documentos): `event`, `result` en JSON: `{"wrong_document":{"user_id","group_id","document_type","message"}}` (ejemplo: «The documents you have uploaded cannot be accepted because of low image quality.»). Solo se documenta el caso de rechazo; evento de documento aprobado: NO CONFIRMADO.
- Ajustes: `GET /v1/pbx/webhooks/` devuelve `url` y `hooks` {`number_lookup`,`call_tracking`,`sms`,`speech_recognition`} (strings `"true"/"false"`); `POST /v1/pbx/webhooks/hooks/` los cambia. No hay interruptor `document` en esos hooks: NO CONFIRMADO cómo se activa DOCUMENT.

### 2.6 Webhooks de Teamsale
[OA-TS] no define webhooks. NO CONFIRMADO que existan webhooks de Teamsale distintos a los anteriores.

---

## 3. Métodos relevantes (nombres reales tal como aparecen)

Convenciones: ruta con barra final como en [DOC] (la firma usa la ruta tal cual se llama; [OA] las documenta sin barra final, p. ej. `/v1/info/balance`; con/sin barra final ¿equivalentes?: NO CONFIRMADO → usar la forma con barra final de [DOC] y firmar esa misma ruta). `*` = obligatorio. Todas las respuestas llevan `status`. `user_id` = parámetro opcional «solo para distribuidores (resellers) y para usuarios creados por ellos». Fuente por defecto: [OA] (esquema) + [DOC] (prosa); lo marcado [DOC] solo existe ahí.

### 3.1 Info, saldo, precios, tarifas
| Método | Parámetros | Respuesta (200) | Notas/acceso |
|---|---|---|---|
| GET `/v1/info/balance/` | — | `{status, balance:number, currency:"USD"}` | |
| GET `/v1/info/price/` | `number`*, `caller_id` | `{status, info:{prefix, description, price:"0.009" (string, por minuto), currency}}` | precio según tarifa del usuario |
| GET `/v1/info/timezone/` | — | `{status, unixtime, datetime:"YYYY-MM-DD HH:MM:SS", timezone:"UTC+0"}` | |
| GET `/v1/tariff/` | — | `{status, info:{tariff_id, tariff_name, is_active, cost, currency, used_seconds, used_seconds_mobile, used_seconds_fix, used_seconds_speech_recognition, tariff_id_for_next_period, tariff_for_next_period}}` | |
| POST `/v1/tariff/change/` [DOC; NO está en OA] | `tariff_id`*, `period` (`month` default \| `year`, solo planes de paquete), `user_id` | `{status, tariff_id, message}` | se paga del saldo del usuario; desde Standart/Payfree se activa y cobra al instante, resto desde el próximo periodo; planes con verificación crean solicitud; error por saldo insuficiente o plan no disponible (`message`) |
| GET `/v1/info/lists/currencies/` | — | `{status, currencies:[ISO4217]}` | |
| GET `/v1/info/lists/languages/` | — | `{status, languages:["en","es","de","pl","ru","ua","fr"]}` | idiomas de la cuenta |
| GET `/v1/info/lists/tariffs/` | `currency`* | `{status, currency, tariffs:[{tariff_id, name, cost, days}], package_tariffs:[{id, name, tariffs:[{tariff_id, name, cost, cost_annual}]}]}` | IDs usados en reseller registration `tariff` |
| POST `/v1/info/number_lookup/` | `numbers`* (lista) | 1 número: `{status, info:{mcc, mnc, mccName, mncName, ported, roaming, errorDescription}}`; varios: solo `{status}` y resultado por webhook/email | HLR; «hay que configurar la página de HLR en el panel antes de usar el método». Coste [FAQ hlr]: 0,006 EUR por número online (0,004 con descuento por volumen) |

### 3.2 Llamadas
| Método | Parámetros | Respuesta | Notas |
|---|---|---|---|
| GET `/v1/request/callback/` | `from`* (teléfono/SIP/extensión PBX/escenario al que se llama primero), `to`* , `sip` (SIP o extensión usada: su CallerID, estadísticas, grabación y prefijo), `predicted` (llama primero a `to`; solo conecta si responde) | `{status, from, to, time}` | click-to-call. [CRM]: `from` = extensión de 3 dígitos |
| GET `/v1/request/checknumber/` | `caller_id`*, `to`*, `code`* (dígitos, máx. 20), `lang` (en,es,de,pl,ru,ua,fr) | `{status, from, to, lang, time}` | llamada que locuta el código; el CallerID solo con números conectados a Zadarma |
| GET `/v1/statistics/` | `start`, `end` (YYYY-MM-DD HH:MM:SS; [OA] las marca como required pero la descripción dice que por defecto son inicio de mes y ahora → tratarlas como opcionales), `sip`, `cost_only`, `type` (`overall`\|`toll-free`), `skip`, `limit` (máx. 1000) | `{status, start, end, stats:[{id, sip, callstart, from, to, description, disposition, billseconds, cost, billcost, currency}]}`; con `cost_only`: `stats:[{cost, currency, seconds}]` | periodo máx. 1 mes (si se excede se acorta a 30 días); 3 req/min |
| GET `/v1/statistics/pbx/` | `start`, `end`, `version`* (1\|2; 2 recomendada), `call_type` (`in`\|`out`), `skip`, `limit` | `{status, start, end, version, stats:[{call_id, sip, callstart, clid, destination, disposition, seconds, is_recorded, pbx_call_id}]}` | los campos son los de version=2 según [OA]; el formato de version=1: NO CONFIRMADO; 3 req/min |
| GET `/v1/statistics/callback_widget/` | `start`, `end`, `widget_id` | `{status, start, end, stats:[{id, widget_id, sip, ip, actions:[{kind (come\|show\|call\|call_request\|rate\|fail\|close), date, referrer_url, url, rate, number, request_call_date, redial (y\|n)}]}]}` | |
| GET `/v1/statistics/incoming-calls/` | `start`, `end`, `sip`, `skip`, `limit` | `{status, start, end, stats:[{id, sip, callstart, from, to, billseconds, disposition, description}]}` | |
| GET `/v1/pbx/record/request/` | `call_id` (único de la grabación) o `pbx_call_id` (uno de los dos), `lifetime` (180..5184000 s, default 1800) | con `call_id`: `{status, link, lifetime_till}`; con `pbx_call_id`: `{status, links:[...], lifetime_till}` | enlace tipo `https://api.zadarma.com/v1/pbx/record/download/<token>/<call_id>.mp3`; grabación disponible ~40 s tras NOTIFY_END |
| DELETE `/v1/pbx/record/request/` | `call_id` o `pbx_call_id` | `{status, file_name}` o `{status, deleted_files:[...]}` | |
| GET `/v1/speech_recognition/` | `call_id`*, `lang` (p. ej. `en-EN`), `return` (`phrases` default \| `words`), `alternatives` (0/1) | `{status, lang, recognitionStatus, otherLangs, words|phrases}` | `recognitionStatus` ∈ `in progress`, `error`, `recognized`, `ready for recognize`, `not available for recognize` |
| PUT `/v1/speech_recognition/` | `call_id`*, `lang` | `{status}` | requiere reconocimiento manual activado en la extensión; luego sondear el GET. Coste/minutos: `used_seconds_speech_recognition` en `/tariff/` |
Transcripción automática: opción `speech_recognition` (`all`\|`optional`\|`off`) en `PUT /v1/pbx/internal/recording/`; resultado por GET o por webhook SPEECH_RECOGNITION. Resumen/analítica con IA ("AI speech analytics"): existe como servicio de la web pero NO tiene método propio en la API leída (NO CONFIRMADO).

### 3.3 SIP
| Método | Parámetros | Respuesta |
|---|---|---|
| GET `/v1/sip/` | — | `{status, sips:[{id:"00001", display_name, lines}], left}` (`left` = cuántos SIP más se pueden crear) |
| GET `/v1/sip/<SIP>/status/` | path SIP 5 dígitos | `{status, sip, is_online:"true"\|"false"}` |
| PUT `/v1/sip/callerid/` | `id`*, `number`* (de números confirmados/comprados) | `{status, sip, new_caller_id}` |
| GET `/v1/sip/redirection/` | `id` | `{status, info:[{sip_id, status:on\|off, condition:always\|unavailable, destination:phone\|pbx, destination_value}]}` |
| PUT `/v1/sip/redirection/` (A) | `id`*, `status`* (on\|off) | `{status, sip, current_status}` |
| PUT `/v1/sip/redirection/` (B) | `id`*, `type`*(solo `phone`), `number`*, `condition` (always default \| unavailable) | `{status, sip, destination}` |
| POST `/v1/sip/create/` | `name`*, `password`*, `callerid`*, `redirect_to_phone`, `user_id` | `{status, sip}` (en [OA] el ejemplo es `"123456"`, no 5 dígitos) |
| PUT `/v1/sip/<SIP>/password/` | `value`*, `user_id` | `{status, sip}` |

### 3.4 PBX
| Método | Parámetros | Respuesta / notas |
|---|---|---|
| POST `/v1/pbx/create/` | `password`* (de la extensión 100), `sip_id`, `user_id` | `{status, stop_datetime}`; crea la PBX con extensión 100 y 1 escenario «sin pulsar» ([PART] punto 6) |
| GET `/v1/pbx/internal/` | — | `{status, pbx_id, numbers:[100,101,...]}` |
| GET `/v1/pbx/internal/<PBXSIP>/status/` | extensión 3 dígitos | `{status, pbx_id, number, is_online:"true"\|"false"}` |
| GET `/v1/pbx/internal/<PBXSIP>/info/` | idem | `{status, pbx_id, number, name, caller_id, caller_id_app_change, caller_id_by_direction, lines, ip_restriction, record_store ("Without recognition"\|"For manual recognition"\|"For automatic speech recognition"\|"false"), record_email, supervisor_status (0\|1)}` |
| PUT `/v1/pbx/internal/recording/` | `id`*, `status`* (`on`,`off`,`on_email`,`off_email`,`on_store`,`off_store`), `email` (hasta 3, separados por coma), `speech_recognition` (`all`\|`optional`\|`off`) | `{status, internal_number, recording, email, speech_recognition}` |
| POST `/v1/pbx/internal/create/` | `start_number`* (100-999 o `any`), `quantity`*, `return_password` (`true`/`false`), `user_id` | `{status, numbers:[...]}` ([OA] no muestra las contraseñas en el esquema aunque exista `return_password`: forma de devolverlas NO CONFIRMADO) |
| GET `/v1/pbx/internal/<SIP>/password/` | `user_id` | `{status, sip, password}` (devuelve la contraseña SIP de la extensión en claro) |
| PUT `/v1/pbx/internal/<SIP>/password/` | `value`*, `user_id` | `{status, pbx_id, number}` |
| PUT `/v1/pbx/internal/<SIP>/edit/` | `supervisor_status`* (0/1), `user_id` | `{status}` |
| PUT `/v1/pbx/internal/<SIP>/callerid/` | `number`*, `user_id` | `{status, pbx_id, number, new_caller_id}`; 400 si no es CallerID de la cuenta, la extensión no es de la PBX o no hay PBX |
| DELETE `/v1/pbx/internal/<SIP>/callerid/` | `user_id` | `{status}`; vuelve a la línea externa por defecto |
| GET `/pbx/ext_lines/` [DOC; ruta sin `/v1/` en el texto, NO en OA] | `user_id` | lista líneas externas: `id, name, connection_type (gateway\|server), is_free, is_active, channels_in, channels_out, dtmf_mode (rfc2833\|info\|inband), line_prefix, prefix_add, prefix_remove, transfer_name, gateway_login, server, port, login, domain, contact, status`; sin contraseñas |
| POST `/pbx/ext_lines/create/` [DOC] | `name`* (≤25), `channels` (`free` default \| `3` \| `10`), `connection_type` (`gateway` default \| `server`), `server`, `port` (default 5060), `login`, `secret`, `domain`, `contact`, `dtmf_mode`, `prefix_add`, `prefix_remove`, `user_id` | devuelve `gateway_password` solo al crear tipo gateway; máx. 20 líneas por PBX, solo una gratuita; las líneas de pago cobran del saldo. En la tabla del menú de [DOC] figura como `/pbx/ext_lines/...`; si la ruta real lleva `/v1/`: NO CONFIRMADO |
| PUT `/pbx/ext_lines/edit/`, DELETE `/pbx/ext_lines/delete/` [DOC] | `id`* + los de create (+ `transfer_name`, `gateway_password` ≥8 con letras y dígitos) / `id`* | |
| GET `/v1/pbx/redirection/` | `pbx_number`* | `{status, current_status, pbx_id, pbx_name, type (phone\|voicemail\|menu\|sip\|sip_uri), destination, condition (always\|noanswer)}` |
| POST `/v1/pbx/redirection/` | on: `pbx_number`*, `status`=on*, `type`*, `destination`*, `condition`*, `voicemail_greeting` (no\|standart\|own), `greeting_file` (mp3/wav ≤5 MB, multipart); off: `pbx_number`*, `status`=off* | mismos campos |
| POST `/v1/pbx/waitmelody/upload`, PUT `/v1/pbx/waitmelody/switch` (`state` on\|off, `melody` none\|mymelody), DELETE `/v1/pbx/waitmelody/delete` | `file`* (MP3/WAV, multipart) | `{status, pbx_id, sound:{id,name}}` / `{status, pbx_id, waitmelody:{id,name}}` / `{status, pbx_id}` |
| GET `/v1/pbx/callinfo/`, POST `/v1/pbx/callinfo/url/` (`url`*), DELETE `/v1/pbx/callinfo/url/`, POST `/v1/pbx/callinfo/notifications/` | `user_id` + `notify_start`, `notify_internal`, `notify_end`, `notify_out_start`, `notify_out_end`, `notify_answer` | `{status, url, notifications:{...}}` |
| GET `/v1/pbx/webhooks/`, POST `/v1/pbx/webhooks/url/`, DELETE `/v1/pbx/webhooks/url/`, POST `/v1/pbx/webhooks/hooks/` | `url`*; `number_lookup`, `call_tracking`, `sms`, `speech_recognition` | `{status, url, hooks:{...}}` |
| GET `/v1/pbx/ivr/sounds/list` · POST `/v1/pbx/ivr/sounds/upload` (`name`*, `file`* MP3/WAV, multipart) · DELETE `/v1/pbx/ivr/sounds/delete` (`id`*) | | `{status, pbx_id, sounds:[{id,name}]}`; el subir no devuelve el id del sonido en [OA] (solo `status`) |
| GET `/v1/pbx/ivr/` | `user_id` | `{status, pbx_id, ivrs:[{menu_id, title, type (file\|readtext), status, waitexten, auto_responder{status, waitexten, working_days[{day, is_active, begin{hour,minute}, end{...}}]}, dinner_status, dinner_time{begin,end}}]}` |
| POST `/v1/pbx/ivr/create/` · DELETE `/v1/pbx/ivr/delete/` (`menu_id`*) | `buy`* (`true`/`false`; «para creación de pago») | `{status, menu_id}` |
| GET `/v1/pbx/ivr/scenario/` | `menu_id`* | `{status, scenarios:[{id, title, push_button (-1 = por defecto), first_sips[], second_sips[], second_sips_delay, third_sips[], third_sips_delay}]}` |
| POST `/v1/pbx/ivr/scenario/create/` | `push_button`* (-1 sin pulsar, 0-9, 10 autoresponder, 11-30 otros), `title`*, `extension`* (3 dígitos separados por espacio, máx. 40, o `fax`), `menu_id`*, `user_id`, `trigger_to_did_numbers`, `trigger_to_did_ext_lines`, `trigger_from_clid_numbers` (listas separadas por espacio) | `{status, menu_id, scenario_id}`; un error de validación en los triggers rechaza todo con 400 |
| PUT `/v1/pbx/ivr/scenario/edit/` (JSON) | `id`*, `title`, `queue_strategy` (`off`,`random`,`roundrobin`,`leastrecent`,`rrmemory`,`fewestcalls`), `queue_announce_position` (0\|1?), `numbers[]` {number, delay, duration} | `{status}`; las «colas» se modelan como escenarios con `queue_strategy`; no existe un recurso `/queues` separado |
| DELETE `/v1/pbx/ivr/scenario/delete/` | `scenario_id`*, `user_id` | `{status}` |

### 3.5 Números virtuales (direct_numbers) y documentos
Secuencia oficial de [NUM]: 1) listar países y destinos; 2) listar números disponibles; 3) crear grupo de documentos si no existe y subir documentos; 4) pedir el número con el grupo; 5) vincular a SIP/SIP URI (`set_sip_id`). «Para la conexión del número se requiere la identificación del usuario final. Los documentos se cargan por API.»
| Método | Parámetros | Respuesta |
|---|---|---|
| GET `/v1/direct_numbers/countries/` | `language` | `{status, info:[{countryCode:"61", countryCodeIso:"AU", name}]}` |
| GET `/v1/direct_numbers/country/` | `country`* (ISO alpha-2), `language`, `direction_id` | `{status, info:[{id, countryCode, areaCode, name, connect_fee, monthly_fee, currency, restrictions:{upload:[texto], specify:[texto]}, receive_sms:"true"\|"false", is_toll, feature, connect_time (días)}]}` |
| GET `/v1/direct_numbers/available/<DIRECTION_ID>/` | `mask` | `{status, numbers:[{id:"1712p0D1643D0t42r198658", direction_id, number}]}` |
| POST `/v1/direct_numbers/order/` | `direction_id`*, `number_id` (de «available»; si no se da, se asigna), `documents_group_id`, `purpose`, `receive_sms` (1), `period` (`month`\|`3month`), `autorenew_period` (`month`\|`year`), `user_id` | `{status, number, is_reserved:"true"\|"false", is_activated:"true"\|"false"}`. Cobra del saldo; si falta saldo queda «reservado» (`reserved_*`). Ojo: [OA] marca `documents_group_id` como required aunque su descripción dice opcional. Comportamiento ante saldo insuficiente (error vs reserva): NO CONFIRMADO |
| POST `/v1/direct_numbers/prolong/` | `number`*, `months`*, `user_id` | `{status, number, stop_date, total_paid:{amount, currency}}` (cobra) |
| GET `/v1/direct_numbers/` | `user_id` | `{status, info:[{number, status, country, description, number_name, sip, sip_name, start_date, stop_date, monthly_fee, currency, channels, minutes, autorenew, is_on_test, type (common\|order)}]}` |
| GET `/v1/direct_numbers/number/` | `number`* | `{status, info:{...igual + receive_sms}}` ([NUM] dice «con parámetros type y number»; [DOC]/[OA] solo `number`) |
| GET/PUT `/v1/direct_numbers/autoprolongation/` | `number`*; PUT `value`* (on\|off) | `{status, number, autoprolongation}` |
| GET `/v1/direct_numbers/checking-wrongs/` | `group_id`* | `{status, info:{wrong_document:{document_type, message}, wrong_address:{message}}}` |
| PUT `/v1/direct_numbers/set_caller_name/` | `number`*, `caller_name`* (latinas+dígitos, ≤30; vacío = borrar) | `{status, number, caller_name}` |
| PUT `/v1/direct_numbers/set_sip_id/` | `number`*, `sip_id`* (SIP o SIP URI externo p. ej. `1234567890@myserver.com`), `test_mode` (on\|off) | `{status, number, sip_id}` |
| PUT `/v1/direct_numbers/receive_sms/` | `number`*, `value`* (on\|off), `documents_group_id`, `user_id` | `{status, number, receive_sms}` |
| GET/PUT `/v1/direct_numbers/incoming_channels/` | GET: `direction_id` o `number`, `currency`, `user_id`; PUT: `number`*, `channels`*, `user_id` | `{status}` solamente en la documentación (coste y detalle: NO CONFIRMADO) |
| GET `/v1/documents/files` | `group_id` (0 = principal), `user_id` | `{status, documents:[{type, is_verified:"true"\|"false", source, name}]}`; `type` ∈ passport, receipt, contract, company_letter, inn_ua, phone_bill, photo_with_doc, photo_with_passport, driver_id_us_ca, driver_id_other |
| GET `/v1/documents/groups/list/`, GET `/v1/documents/groups/get/<ID>/` | `user_id` | `{status, groups[]/group:{id, email, salutation (MR\|MS\|COMPANY), nationality, first_name, middle_name, last_name, organization, organization_description, organization_reg_number, country, region, city, address, zip_code, street, street_code, municipality_code, building_number, building_letter, phone, type_of_id, id_number, issuing_authority, issuing_date, is_readonly}}` |
| GET `/v1/documents/groups/valid/<ID>/` | `direction_id`*, `user_id` | `{status, is_information_match, is_documents_uploaded, is_documents_verified, is_address_match}` (strings `"true"/"false"`) |
| POST `/v1/documents/groups/create/`, PUT `/v1/documents/groups/update/<GROUPID>/` | obligatorios: `email`, `salutation`, `first_name`, `last_name`, `country`, `city`, `address`, `zip_code`, `street`, `building_number`, `phone`; opcionales: `user_id`, `nationality`, `middle_name`, `date_of_birth`, `organization`, `organization_description`, `organization_reg_number`, `region`, `street_code`, `municipality_code` (solo Dinamarca), `building_letter`, `type_of_id` (PASSPORT, DNI, NIE, RESIDENCE_PERMIT, NATIONAL_ID_CARD, BUSINESS_REGISTRATION), `id_number`, `issuing_authority`, `issuing_date`, `direction_id` (comprobación de cumplimiento) | `{status, group:{...}}` |
| POST `/v1/documents/upload/` (multipart) | `group_id`*, `document_type`* (certificate, contract, company_letter, inn_ua, passport, phone_bill, photo_with_doc, photo_with_passport, receipt, driver_id_us_ca, driver_id_other), `file`* (imagen o PDF), `user_id` | `{status, message, doc_name}` |
Plazos de verificación [FAQ when-will-my-documents-be-checked]: normalmente de «unos minutos a un día laborable»; +1 día si piden más documentos. Para SMS entrante hay que prepagar el número 3 meses y verificar identidad ([FAQ documents-to-connect-number]).
Portabilidad (número propio de otro operador): no hay endpoint en la API leída. NO CONFIRMADO.
«/v1/direct_numbers/verification» u otro endpoint específico de «verification»: NO existe con ese nombre; la verificación se consulta con `documents/groups/valid`, `documents/files` (`is_verified`) y `direct_numbers/checking-wrongs`, y el evento DOCUMENT.

### 3.6 SMS
| Método | Parámetros | Respuesta |
|---|---|---|
| POST `/v1/sms/send/` | `number`* (uno o varios; [DOC]: separados por coma; [FAQ sms-api]: hasta 20), `message`* (se trocea si excede el límite), `sender` (número virtual o texto; valores de `/sms/senderid/`), `language` (idioma de plantillas) | `{status, messages, cost, currency, sms_detalization:[{senderid, number, cost}], denied_numbers:[{number, message}]}`; errores `{status:"error", message}` 400/401/429. En XML la etiqueta es `callerid` en vez de `senderid` ([DOC]). «Puede requerir saldo positivo» |
| GET `/v1/sms/templates/` | `skip` (0), `limit` (25 por defecto, máx. 1000), `language` | `{list:[{cath_id, title, templates:[{id, text}]}]}` — nótese: sin campo `status`; placeholders `{$var}` |
| GET `/v1/sms/senderid/` | `phones`* (nº destinatario) | `{senders:["Teamsale","1234567890"]}` — sin `status` |
Sender ID de texto: solo personas jurídicas, hay que registrarlo (mínimo 20 EUR), no se admiten nombres genéricos (INFO, Alert) ni personales; con número como remitente no hace falta registro ([FAQ senderid]). EE. UU./Canadá: solo con SenderID registrado (número toll-free en EE. UU.) y campaña SMS registrada con plantillas aprobadas, texto libre no posible, hasta 15 días laborables, tasa única ([FAQ send-sms-to-usa]).
Estado de entrega: NO hay endpoint ni webhook de recibo de entrega (DLR) documentado. Solo `denied_numbers` en la respuesta síncrona. [FAQ sms-api] dice que «la API proporciona información sobre el estado de envío, coste y posibles motivos del fallo», refiriéndose a esa respuesta. SMS entrante: webhook `SMS` (ver 2.5).

### 3.7 WebRTC
| Método | Parámetros | Respuesta |
|---|---|---|
| GET `/v1/webrtc/get_key/` | `sip`* (SIP o extensión PBX) | `{status, key}`; validez 72 horas |
| POST `/v1/webrtc/create/` | `domain`*, `user_id` | `{status}` |
| GET `/v1/webrtc/` | `user_id` | `{status, is_exists, domains:[...], settings:{shape, position}}` |
| PUT `/v1/webrtc/` | `shape` (`square`\|`rounded`), `position` (`top_left`,`top_right`,`bottom_right`,`bottom_left`), `user_id` | `{status}` |
| POST/DELETE `/v1/webrtc/domain/` | `domain`*, `user_id` | `{status}` |
| DELETE `/v1/webrtc/` | `user_id` | `{status}` |
Widget (de [CRM], ejemplo literal): se cargan `https://my.zadarma.com/webphoneWebRTCWidget/v8/js/loader-phone-lib.js?v=17` y `.../loader-phone-fn.js?v=17` y se llama `zadarmaWidgetFn('YOUR_KEY','YOUR_SIP','square' /*square|rounded*/,'en' /*ru, en, es, fr, de, pl, ua*/, true, "{right:'10px',bottom:'5px'}")`. Orden y significado del 5.º argumento (`true`): NO CONFIRMADO (no se explica; probablemente «visible»). Hay que registrar el dominio del widget en el panel («Integración del widget WebRTC») y NO colocarlo en un dominio público sin control (cualquiera podría llamar desde la cuenta). Otros parámetros de personalización (colores, textos): NO CONFIRMADO, solo `shape`, `position` e idioma.

### 3.8 Distribuidores / socios (reseller) — API completa
Acceso ([PART]): hace falta «acceso al área personal del socio de Zadarma; si aún no lo tienes abre un ticket al Departamento Financiero». Los métodos `/v1/reseller/*` son «solo disponibles para cuentas con estatus de distribuidor activado» ([OA]). Los métodos normales aceptan `user_id` para actuar en nombre de un sub-usuario. Las claves del propio distribuidor se usan; las claves del subusuario se obtienen con `/reseller/users/api_key/`. La web llama «Reseller» al API y [PART] «distribuidores y socios». No existe ningún `/v1/partner/...` en la documentación.
| Método | Parámetros | Respuesta |
|---|---|---|
| GET `/v1/reseller/account/info/` | — | `{status, balance, credit, currency, reseller_fee, user_fee}` |
| POST `/v1/reseller/account/money_transfer/` | `amount`*, `currency`*, `type`* (`to_user`\|`to_reseller`) | `{status, user:{balance, currency}, reseller:{balance, currency}}`. [OA] no incluye `user_id` en este método aunque debe indicarse el destinatario: NO CONFIRMADO cuál es el sub-usuario implicado (usar `/users/topup/` que sí lleva `user_id`) |
| POST `/v1/reseller/users/registration/new/` | `email`*, `first_name`*, `country`* (ISO2); opcionales: `last_name`, `middle_name`, `organization`, `city` ([DOC] la lista como «client city» sin marcar opcional; [OA] opcional), `address`, `phone`, `password` (si falta se genera), `tariff` (ID de `/info/lists/tariffs/`), `tariff_period` (`month`\|`year`), `language`, `currency`, `promocode`, `gmt`, `id_card` | tres resultados posibles: (1) activación inmediata `{status, user_id, message:"You registered a new user in the system."}`; (2) correo con ENLACE de confirmación al usuario, sin `user_id`; (3) correo con CÓDIGO al usuario que el distribuidor debe confirmar por API. Los textos literales del 2 y 3 están en [DOC]. Qué determina cuál ocurre: «según la configuración del sistema» (NO CONFIRMADO el criterio) |
| POST `/v1/reseller/users/registration/confirm/` | `code`*, `email`* | `{status, user_id}` |
| GET `/v1/reseller/users/list/` | `page` (50 por página) | `{status, total, total_pages, page, users:[{id, email, first_name, last_name, organization, phone, created, last_login, balance (string), currency, sips_count, is_active, allow_topup, allow_api_requests}]}` |
| GET `/v1/reseller/users/find/` | `id` \| `email` \| `sip` (al menos uno) | `{status, user:{...}}` |
| POST `/v1/reseller/users/topup/` | `user_id`*, `amount`*, `currency`* | `{status, user_topup:{amount, currency}, reseller_withdraw:{amount, currency}}`; conversión automática de divisa. DISCREPANCIA: [PART] escribe `GET /v1/reseller/users/topup/`, [DOC]/[OA] `POST` → usar POST |
| GET `/v1/reseller/users/phones/` | `user_id`* | `{status, list:[{id (0 = teléfono principal), number, is_proved}]}` |
| POST `/v1/reseller/users/phones/add/` | `user_id`*, `number`* | `{status, id, number, is_proved}` ([DOC] ejemplo con `true`, [OA] dice siempre false al añadir) |
| POST `/v1/reseller/users/phones/update/` | `user_id`*, `id`*, `number`* | `{status, id, number, is_proved:false}` (reinicia la confirmación) |
| POST `/v1/reseller/users/phones/prove_by_sms` | `user_id`*, `number`*, `confirm_number_reuse` (0/1) | `{status, number, message}`; código válido 1 hora |
| POST `/v1/reseller/users/phones/prove_by_callback` | `user_id`*, `number`*, `caller_id`, `language`, `sip_id`, `confirm_number_reuse` | `{status, number, message}`; requiere que el distribuidor tenga al menos un SIP |
| POST `/v1/reseller/users/phones/confirm` | `user_id`*, `number`*, `code`* | `{status, message:"Your number confirmed!", number}` |
| GET `/v1/reseller/users/api_key/` | `user_id`* | `{status, user_id, last_request_datetime, allow_reset, key, secret}`; `key`/`secret` pueden ser `"hidden"` |
| POST `/v1/reseller/users/api_key/` | `user_id`* | `{status, user_id, key, secret}`; invalida las claves anteriores al instante; solo si `allow_reset` es true |
Flujo oficial de [PART] («Secuencia de pasos para conectar la telefonía a tu cliente»): 1) registro `/users/registration/new/` + confirmación `/registration/confirm/`; para poder recargar hay que añadir y confirmar un teléfono de contacto (`phones/add`, `phones/prove_by_sms`, `phones/confirm`); 2) traspaso de saldo con topup; 3) números virtuales con el mismo flujo de [NUM] añadiendo `user_id`; 4) `POST /v1/pbx/create/`; 5) extensiones `POST /v1/pbx/internal/create/` + grabación `PUT /v1/pbx/internal/recording/`; 6) escenarios IVR; 7) sonidos IVR: «hasta 5 MB, MP3 o WAV»; 8) claves API del usuario y URLs de webhook (`/pbx/callinfo/url/` y `/pbx/webhooks/url/` con `user_id`); 9) webhook dinámico (librería PHP); 11) widget WebRTC y parámetros SIP (usuario/contraseña) desde `/v1/pbx/internal/`.
«Pedidos para clientes» (órdenes): no existe un recurso «orders» genérico; se hace llamando a los métodos normales (`direct_numbers/order`, `direct_numbers/prolong`, `tariff/change`, `esim/order/create`, `pbx/create`, etc.) con `user_id` del subusuario, cobrando de SU saldo. NO existe método para listar/ver pedidos de clientes, ni para ver el saldo de un subusuario salvo `users/list` y `users/find` (campo `balance`).
Comisiones/precios de reventa: solo `reseller_fee` y `user_fee` (porcentajes) en `account/info`. Cómo se aplica y si afecta a cada método: NO CONFIRMADO.
White-label: [PART] lo menciona como posibilidad («servicios de telefonía bajo tu propia marca (Whitelabel)»), sin parámetros técnicos de marca en la API.

### 3.9 Otros (de [OA]/[DOC], para completitud de «relevantes»)
- eSIM, Verify, HLR, Teamsale: ver sección 4.
- No existe en la API: generación/envío de facturas, compra de saldo con tarjeta, portabilidad, ni listado de llamadas en vivo (solo webhooks).

---

## 4. Catálogo de otros servicios de la API

| Servicio | Métodos (tal cual) | Requisitos | Utilidad / notas |
|---|---|---|---|
| Verify | POST `/v1/verify/` (`channel`* ∈ `sms`,`call_code`,`email`,`call_button`; `to`*; según canal `code`, `language`, `template_id`, `caller_id`, `from`, `email_subject`, `email_body` con `{#code#}`, `greeting_sound_id`*, `button_1_sound_id`*, `fallback_sound_id`*); POST `/v1/verify/check/` (`code`*, `request_id`*) | sms/call_code/call_button «pueden requerir saldo positivo»; call_code: al menos un número en Zadarma (+`from` si hay más de uno); email: integración de correo activa en Teamsale; call_button: número, PBX activa, webhooks configurados, resultado por NOTIFY_OUT_END (no por `/check/`) | caduca a 10 minutos; respuesta `{status, request_id}` (no hay `request_id` en call_button); errores `No such request id`, `Invalid verification code`; ojo: [DOC] dice código de 6 dígitos, [OA] usa ejemplo de 4 (4729); remitente SMS por defecto «Teamsale» |
| HLR | POST `/v1/info/number_lookup/` | página HLR configurada en el panel | 0,006 EUR/consulta (0,004 volumen) según [FAQ hlr]; un número → síncrono, varios → webhook NUMBER_LOOKUP/email |
| Call tracking | no hay métodos; webhook `CALL_TRACKING` activable con `POST /v1/pbx/webhooks/hooks/` (`call_tracking`) | números conectados al servicio y prepagados ≥3 meses; gratis salvo los números ([FAQ what-is-calltracking]) | atribución de llamadas a campañas (utm, ga_id, url); envío cada 8 min |
| eSIM | GET `/v1/esim/devices/`, GET `/v1/esim/packages/`, GET `/v1/esim/order/`, GET `/v1/esim/order/<iccid>/`, POST `/v1/esim/order/create/` (`package_id`*, `user_id`) | saldo (error `Not enough money on your account`); algunos paquetes requieren KYC (`kyc_verify`) | estados de eSIM `active`, `inactive`, `archived`, `blocked`; `activation_code` SM-DP+ para el QR; `activation_policy` `first-usage`\|`installation`; devuelve 200 con `status:error` en errores |
| Teamsale CRM (API `/v1/zcrm/...`, [OA-TS]) | `customers` (CRUD), `customers/utms`, `customers/labels`, `customers/custom-properties`, `customers/<id>/feed`, `customers/<id>/employees` (solo en [DOC]), `leads` (CRUD), `users`, `users/<id>`, `users/<id>/working-hours`, `users/groups`, `contacts`, `contacts/identify` (`phone`), `deals` (CRUD + `feed`), `events` (tareas, CRUD + `/close`), `calls`, `files/<id>` | CRM Teamsale activado en la cuenta (gratuito según [FAQ]); misma firma | `contacts/identify` sirve para identificar al llamante (cliente/empleado/lead/usuario) por teléfono (útil para NOTIFY_START → `caller_name`/`redirect`); `calls` lista llamadas con filtro `user,type(incoming/outgoing),status(answer/noanswer/cancel/busy/failed),dateFrom,dateTo` |
| Click-to-call / callback widget | `GET /v1/request/callback/`; estadísticas `/v1/statistics/callback_widget/` | | widget de la web: estadísticas con acciones `come/show/call/call_request/rate/fail/close` |
| Tarifas | `/v1/tariff/`, `/v1/tariff/change/`, `/v1/info/lists/tariffs/` | | cambio de tarifa cobra |
| Speech recognition | GET/PUT `/v1/speech_recognition/` | reconocimiento manual/automático activo en la extensión | webhook SPEECH_RECOGNITION |
| AI voice agent (servicio de la web) | sin métodos de API documentados | | NO CONFIRMADO que tenga API |

---

## 5. BYOC / SIP trunk para conectar un motor de voz externo (Vapi, etc.)

[BYOC] (página literal, EN y ES con los mismos datos): «BYOC (Bring Your Own Carrier) es la tecnología que permite conectar un operador de telecomunicaciones a una centralita virtual de terceros, un call center u otra plataforma compatible con BYOC. Zadarma se puede conectar con cualquier otro servicio compatible con BYOC y que permita configurar la conexión SIP.»

Parámetros de conexión del trunk que se crea en la plataforma BYOC (tabla literal):
- Protocol: TLS
- Port: 5061
- Host: `sip.zadarma.com`
- SIP ACL IP addresses (IP de Zadarma desde las que entrarán las llamadas): `185.45.152.216` y `185.45.155.33`
- Inbound Authentication: Disabled
- Username: SIP login del panel de Zadarma (5 dígitos, p. ej. `00001`)
- Password: contraseña de ese SIP

Llamadas entrantes (Zadarma → tu plataforma): se envían por SIP URI. Ejemplo literal: `+15551111111@1qaz2wsx.byoc.domain.com;transport=tls` (dominio de tu sistema + tu número virtual Zadarma). Pasos: Settings → Virtual phone numbers → ⚙ del número → pestaña «External server» → activar «External Server (SIP URI)» → introducir el SIP URI → Save. Por API equivale a `PUT /v1/direct_numbers/set_sip_id/` con `sip_id` = SIP URI externo ([NUM]: `1234567890@myserver.com`); que acepte exactamente el formato con `;transport=tls` por API: NO CONFIRMADO.
Comprobación: probar entrantes y salientes; si falla, revisar TLS, puerto 5061, IP ACL, SIP URI y credenciales ([BYOC]).

Datos complementarios (no son BYOC pero relevantes):
- SIP trunk con autenticación por IP ([FAQ what-is-the-sip-trunk]): requiere IP estática; tras activarlo el login SIP deja de poder registrarse (no recibe llamadas; las entrantes van a otro SIP libre o a SIP URI sin registro); la IP se confirma enrutando una llamada al número `8888` en `sip.zadarma.com`; el CallerID se envía en `From:` en formato E.164 (si es incorrecto se usa el CallerID por defecto); también soporta `P-Asserted-Identity` para elegir CallerID entre los números conectados ([FAQ p-asserted-identity]). Ejemplo literal `INVITE sip:4444@sip.zadarma.com SIP/2.0`.
- Servicio SIP trunk ([services/calls/sip-trunk]): «Forward incoming calls to any SIP address. Ideal for PBXs hosted on external servers and for AI voice tools»; TLS y SRTP disponibles; dos métodos (login+contraseña, válido con IP dinámica o estática; o autenticación IP, IP estática); restricción de IP para llamadas salientes; PAI.
- SIP URI saliente a tu servidor ([FAQ connect-number-to-server]): «permitir en tu servidor las llamadas desde las IP de Zadarma (listadas en la página SIP URI)». La lista completa de IPs de origen para SIP URI no está en las páginas leídas (solo las 2 IP de BYOC y, para líneas externas de la PBX, [PBX]: 185.45.152.167, 185.45.152.184, 185.45.152.185, 195.122.19.26, 195.122.19.16, 37.139.38.70, 37.139.38.71, 185.45.155.13, 185.45.155.27 «desde las que se conecta al número»).
- Códecs, número máximo de canales/llamadas simultáneas del trunk, límite CPS, facturación de los minutos de trunk, requisitos de TLS (versión, certificados), SRTP obligatorio/opcional, cómo configurar `sip.zadarma.com:5060/5061` con registro: NO CONFIRMADO / no documentado en las páginas leídas. El número de canales por SIP aparece como `lines` en `GET /v1/sip/`.
- Qué plataformas concretas (Vapi, etc.) están probadas: NO CONFIRMADO; Zadarma solo afirma compatibilidad genérica con BYOC.

Para integrar un motor de voz (Vapi o similar) con el API: la señalización va por SIP (trunk TLS 5061 + SIP URI a Vapi), y el API REST solo sirve para gestionar números y CallerID; los eventos de llamada (NOTIFY_*) solo se emiten para llamadas que pasan por la PBX de Zadarma (se documentan como «llamadas a la PBX»); si las llamadas al motor de voz van directamente número→SIP URI sin PBX, qué eventos/estadísticas se generan: NO CONFIRMADO.

---

## 6. Estados documentados (literal)

### 6.1 Número virtual (`status` en `/v1/direct_numbers/`)
`on` — número activo; `parking` — desactivado por falta de pago, permanece 7 días y se reactiva al recargar; `checking` — pedido, pagado y con todos los documentos subidos, pendiente de activación; `checking_upload` — pedido y pagado, hay que subir documentos; `reserved_on` — reservado pendiente de pago; `reserved_checking` — reservado pendiente de pago, documentos subidos; `reserved_checking_upload` — reservado pendiente de pago, faltan documentos ([DOC]/[OA]). `GET /v1/direct_numbers/number/` documenta el enum reducido `on`, `parking`, `checking`, `checking_upload` ([OA]). Tipo: `common` (número virtual) / `order` (pedido sin conectar). Otros campos de estado: `is_on_test` (`"true"/"false"`), `autorenew`, `autoprolongation` (`on`/`off`), `receive_sms` (`on`/`off`, o `null` si no soporta). Orden: `is_reserved`, `is_activated` (`"true"/"false"`). Un estado «suspendido/cancelado/pendiente de portabilidad»: NO CONFIRMADO.

### 6.2 Documentos
`is_verified`: `"true"`/`"false"` por documento; grupo: `is_information_match`, `is_documents_uploaded`, `is_documents_verified`, `is_address_match`; motivos de rechazo en `checking-wrongs` (`wrong_document.{document_type,message}`, `wrong_address.message`) y evento DOCUMENT (`wrong_document`). Ejemplos de mensaje: «The passport has expired. It is considered invalid.», «Invalid address», «The documents you have uploaded cannot be accepted because of low image quality.».

### 6.3 SMS
No hay una enumeración de estado de entrega en ninguna fuente leída (no aparece `delivered`, ni `failed`, ni DLR). Lo único documentado: respuesta de envío con `sms_detalization` (enviados) y `denied_numbers[{number,message}]` (rechazados con el motivo en texto libre). Estados de entrega «delivered», «sent», etc.: NO CONFIRMADO / no existen en la documentación.

### 6.4 Llamada (`disposition`)
Estadísticas: `answered`, `busy`, `cancel`, `no answer`, `call failed`, `no money`, `unallocated number`, `no limit`, `no day limit`, `line limit`, `no money, no limit`. Webhooks NOTIFY_END/NOTIFY_OUT_END: los mismos, salvo `failed` en lugar de `call failed`. Además `status_code` (Q.931).

### 6.5 Otros
- SIP/extensión online: `is_online` `"true"`/`"false"`.
- Redirección SIP: `status` `on`/`off`, `condition` `always`/`unavailable`, `destination` `phone`/`pbx`; PBX: `condition` `always`/`noanswer`.
- Reconocimiento de voz: `in progress`, `error`, `recognized`, `ready for recognize`, `not available for recognize`.
- eSIM: `active`, `inactive`, `archived`, `blocked`.
- Cliente (reseller): `is_active`, `allow_topup`, `allow_api_requests` (booleanos).
- Línea externa PBX: `is_active` (false = bloqueada por periodo de pago vencido), `status` (registro en servidor).
- Plan (`/tariff/`): `is_active` true/false.

---

## Lagunas (cosas que NO he podido confirmar)

1. Firma `Signature` de webhooks: conflicto entre [DOC]/[SDK-PHP] (hex→base64) y [SDK-TS] `Webhook.ts` (digest crudo→base64). Sin tráfico real no se puede resolver; plan: capturar un NOTIFY real y comparar ambas.
2. Webhooks: reintentos, timeout, códigos HTTP aceptados, orden/idempotencia, `Content-Type` exacto, forma del campo `result` (string JSON vs campos anidados), firma de SPEECH_RECOGNITION y DOCUMENT, tratamiento de campos opcionales vacíos en la concatenación, plazo máximo para responder a NOTIFY_START, si existen webhooks de Teamsale.
3. Sandbox `api-sandbox.zadarma.com`: solo visto en SDK; sin documentación de comportamiento.
4. Firma de cuerpo JSON (`PUT /pbx/ivr/scenario/edit`) y de parámetros array (SMS `number`), diferencias de codificación PHP vs JS en caracteres especiales; si la ruta firmada puede ir sin barra final.
5. Qué métodos cuentan en el límite de 3 req/min; catálogo de mensajes de error y de otros códigos HTTP; formato `version=1` de `statistics/pbx`.
6. Comportamiento exacto de `direct_numbers/order` con saldo insuficiente (error vs reserva `reserved_*`); coste e incoming_channels; portabilidad; ciclo completo de estados de número tras `checking`.
7. Reseller: criterio que decide cuál de los 3 modos de registro aplica; sub-usuario implicado en `money_transfer`; efecto de `reseller_fee`/`user_fee`; no hay listado de «pedidos»; whitelabel sin parámetros técnicos.
8. Rutas de líneas externas PBX documentadas como `/pbx/ext_lines/...` (sin `/v1/` en el texto de [DOC]) y ausentes de [OA]; `POST /v1/tariff/change/` solo en [DOC]; `customers/<id>/employees` solo en [DOC].
9. BYOC: códecs, canales/CPS máximos, requisitos TLS/SRTP concretos, lista completa de IPs para SIP URI, compatibilidad probada con Vapi u otros, y qué eventos/estadísticas se generan cuando el destino SIP URI no pasa por la PBX.
10. SMS: no hay DLR/estados de entrega; formato multi-número (coma vs array); WebRTC: significado del 5.º argumento de `zadarmaWidgetFn` y personalización más allá de `shape`/`position`/idioma.
11. Versión /es/ de [DOC] no leída íntegra (se usó la EN, que es la equivalente y actual: © 2026); posibles diferencias menores de redacción entre idiomas no verificadas.
12. Transcripción/análisis con IA («AI speech analytics», «AI voice agent» como servicios de la web): sin métodos de API documentados más allá de `speech_recognition`.
