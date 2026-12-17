# Elephant Phone · asistente de cuenta por referencia (España): auditoría, brechas y PR propuestas

Estado: borrador para revisión. Rama aislada `feat/telefonia-asistente-referencia` sobre `integration/elephant-source`. Todo probado en **simulación**; nada se ha ejecutado contra Zadarma ni Vapi reales. Este documento es público: no contiene enlaces, porcentajes, condiciones ni credenciales.

## 1. Lo que dice el proveedor (respuesta del contacto de Zadarma) y lo que NO se asume

Se adopta literalmente: (1) en España se prioriza el **programa de asociados por referencia** (enlace propio, comprobado en el panel del proveedor); (2) la cuenta y la numeración van a **nombre del cliente**: el cliente confirma el correo, contrata, verifica y **paga directamente a Zadarma**; (3) Big Elephant **factura su software**; (4) se admite **configurar la centralita por API con autorización del titular** y **conectar IA por SIP** (incluida Vapi); (5) el proveedor indica **credenciales de la propia cuenta**; **no hay OAuth confirmado**.

No se asume: permisos de distribuidor/reseller, combinar modalidades, reglas de otros países, atribución retroactiva de cuentas que ya existían, ni que haya API de atribución o liquidación.

## 2. Auditoría de lo existente (qué ya cumple)

| Requisito | Estado | Dónde |
|---|---|---|
| Programa de socios como modelo principal; enlace propio cifrado en el plano de control | Cumple | `docs/zadarma/PROGRAMA_SOCIOS.md`, `partnerLink.ts`, registro 0023 |
| Cuenta nueva por referencia: el cliente se registra, contrata y paga en el proveedor | Cumple | `shared/zadarmaJourney.ts` (pasos 4–6 solo cuenta nueva), `PartnerRegistration`, `ExternalContract` |
| Cuenta existente: se conecta con sus claves, sin atribución | Cumple | `connectExistingAccount`; texto «Una cuenta que ya tenías no se asocia al programa» |
| Distribuidor/reseller aplazado y apagado; no se mezclan modalidades | Cumple | `modalities` por defecto sin `reseller_api`; `registerAccount` exige la modalidad |
| España: sin pedido ni documentación por API | Cumple | prueba «España: ni el pedido ni la documentación pasan llamando directamente» |
| P0 desde interfaz: conectar, estado, elegir número y extensión, revocar, desconectar | Cumple (con lo añadido aquí para SIP) | `TelefoniaAsistente`, `MisNumeros`, `VoiceNumberCard`, `disconnectAccount`, `replaceCredentials` |
| Firma de avisos (webhooks) y aislamiento entre empresas | Cumple | `signing.ts` (HMAC-SHA1 por evento, tiempo constante), `webhook.test.ts`, índice global de cuentas |
| Comisiones de afiliado separadas de consumos y cobros propios | Cumple | comisiones solo en el plano de control (`telephony_*`, conciliación manual); consumo en `zadarma_call_usage`; el cliente paga a Zadarma y Big Elephant factura su software |

## 3. Brechas halladas y qué hace esta rama

| # | Brecha | Resolución |
|---|---|---|
| G1 | El enlace de referencia se entregaba sin constancia de que alguien lo hubiera **comprobado en el panel** | **Hecho.** Campo cifrado `referralVerifiedOn`: sin fecha de comprobación el enlace no se entrega; cambiar el enlace la borra; no se puede anotar sin enlace. Sin migración (va en el documento cifrado existente). Pruebas en `telephonyPartnerVerified.test.ts`, `partnerProgram.test.ts`, `telephonyApi.test.ts` |
| G2 | El plan de Vapi **no coincidía con la guía oficial**: usaba `sip.zadarma.com:5061`, el SIP de la cuenta y `set_sip_id` | **Hecho.** Ahora: `pbx.zadarma.com`, `outboundLeadingPlusEnabled`, usuario `<centralita>-<extensión>` y contraseña de la **extensión**; entrante = desvío de la extensión a `<E.164>@sip.vapi.ai` **en el panel de Zadarma** (paso que exige salir al proveedor). Quedan «pendientes de validar» solo códecs, canales, IP y audio |
| G3 | **No había dónde guardar credenciales SIP** (el plan citaba una «bóveda» inexistente) | **Hecho.** Proveedor propio `zadarma_sip` en la bóveda de la empresa, separado de `zadarma` (API). Procedimientos `sipStatus`, `saveSipCredentials`, `clearSipCredentials` (administración + licencia Voice). La respuesta solo lleva estado y usuario, nunca la contraseña |
| G4 | Desconectar la cuenta no retiraba secretos SIP | **Hecho.** `disconnectAccount` limpia también `zadarma_sip` |
| G5 | Guardado genérico de integraciones podría escribir `zadarma_sip` | **Hecho.** Campos ocultos (no editables desde Integraciones) y borrado genérico rechazado |
| G6 | **Autorización del titular** para configurar la centralita por API: no había constancia explícita | **Hecho (revocable).** Registro dentro de la configuración de la centralita (`zadarma_pbx_config`, sin migración): titular, quién y cuándo, más historial acotado (20 hechos). Procedimientos `pbxAuthorization`, `authorizePbx` (exige casilla de confirmación y nombre), `revokePbxAuthorization`, **solo administración con licencia del módulo** (los mismos que ya gestionan la centralita: no se amplía ningún acceso). El cliente no puede escribirla ni sobrescribirla al guardar la centralita. **En modo real, `applyPbx` se niega sin autorización vigente**; en simulación solo se anota. Tarjeta en Centralita (alta, revocación, historial) en español y alemán. Sin credenciales |
| G7 | La **interfaz del CRM** no tiene el campo de «enlace comprobado» | **Contrato documentado (§7 bis); sin tocar el CRM.** Mientras el CRM no envíe el campo, **un enlace guardado desde el CRM actual no se podrá entregar** (queda «sin comprobar»): es el comportamiento seguro buscado, pero hay que coordinar la PR del CRM antes de usar el enlace |
| G8 | Firma de avisos: la página describe la cabecera `Signature` pero no su cálculo; se aceptan dos variantes (hex+base64 y binario+base64) | **Abierta**: confirmar con un aviso real del piloto y dejar una |
| G9 | `set_sip_id` y el alta por distribuidor siguen en el cliente de la API aunque no se usan en este modelo | Se mantienen desactivados; retirar tras el piloto |
| G10 | Texto del catálogo de credenciales de `zadarma` aún menciona «al dar de alta la cuenta (distribuidor)» | **Corregido** (solo redacción del comentario del catálogo; sin cambio de comportamiento) |

## 4. Contraste operación por operación con la documentación del proveedor

Fuentes leídas el 17/12/2026: `zadarma.com/es/support/api/` (el tramo central —SIP, PBX, reseller, SMS, estadísticas— se leyó solo como resumen y el tramo final de CRM no se leyó; los **nombres** de método proceden del índice literal) y `zadarma.com/es/support/instructions/vapiai/` (completa). «Sale al proveedor» = lo hace la persona en su panel o en su cuenta de Zadarma/Vapi.

| Operación en Elephant | Método documentado | ¿Sale al proveedor? | Notas |
|---|---|---|---|
| Conectar cuenta existente / comprobar estado | `GET /v1/info/balance/` (con las claves de la propia cuenta) | La persona **obtiene sus claves** en su panel (my.zadarma.com/api) | Sin OAuth confirmado: clave + secreto firman las peticiones (HMAC-SHA1) |
| Cuenta nueva por referencia | — (no hay API) | **Sí**: registro, confirmación de correo, contratación, verificación y pago los hace el cliente en Zadarma | Es el modelo prioritario en España |
| Catálogo / tarifas | `GET /v1/tariff/`, `/v1/info/lists/tariffs/`, `/v1/direct_numbers/countries/`, etc. | No | Solo lectura; cuenta de consulta opcional |
| Elegir número (España) | `/v1/direct_numbers/` (lectura) | **Sí el alta**: pedido, documentación y verificación en el panel (regla de España ya aplicada) | No se compra por API |
| Sincronizar números | `GET /v1/direct_numbers/` | No | |
| Asignar a servicio / extensión | Interno de Elephant; `PUT /v1/direct_numbers/set_sip_id/` queda sin uso en Voice | No | |
| Configurar centralita (extensiones, grupo, desvío) | `/v1/pbx/internal/*`, `/v1/pbx/ivr/*`, `/v1/pbx/redirection/` | Parcial: nombre de extensión, saludo y horarios, **panel** | Con **autorización del titular** (G6). Escritura real bloqueada fuera del piloto |
| Conectar IA por SIP (Vapi) | Guía de Vapi + `POST api.vapi.ai/credential` y `/phone-number` | **Sí**: contraseña de la extensión (panel Zadarma), clave privada de Vapi y desvío de la extensión (panel Zadarma) | Elephant solo prepara el plan; no ejecuta nada |
| Avisos de llamadas y SMS | `/v1/pbx/webhooks/` y panel «Notificaciones» | **Sí**: activar la URL en el panel (responde `zd_echo`) | Firma por evento; IP origen `185.45.152.40/30` recomendable |
| Revocar credenciales SIP | — | Cambiar la contraseña de la extensión en el panel si se quiere invalidar también allí | Elephant las borra de su bóveda |
| Desconectar cuenta | — | Revocar claves de API en el panel del proveedor (recomendado) | Elephant borra claves API y SIP; no toca la cuenta ni los números |
| Llamadas (`request/callback`), SMS (`sms/send`), compra (`direct_numbers/order`), recarga | Documentados | — | **Cerrados**: solo con orden expresa y autorización de la empresa piloto |
| Distribuidor (`/v1/reseller/*`) | Documentados bajo «Socio» | — | **No se usan** (aplazado). La página no confirma qué cuenta puede usarlos |

## 5. Secretos: separación y garantías

- Dos proveedores de bóveda por empresa: `zadarma` (clave y secreto de la API) y `zadarma_sip` (centralita, extensión y contraseña SIP). Cifrados en servidor con el llavero de la bóveda; los campos secretos nunca se devuelven por el catálogo ni por `sipStatus`.
- La contraseña viaja una vez, se cifra y desaparece de la interfaz; el plan de Vapi lleva solo un marcador. Pruebas: ninguna respuesta del servidor ni el DOM contienen la contraseña (QA de navegador) y el estado no la incluye (unitarias).
- Aislamiento entre dos empresas probado (unitarias y QA); desconectar la cuenta retira ambos secretos.
- Registro: solo nombres de campo y actor, nunca valores (patrón existente de la bóveda).
- Pendiente de verificar en el piloto real: el cifrado en reposo de `zadarma_sip` usa la misma bóveda que el resto (probada por sus propias pruebas); aquí solo se ejerció el almacén simulado y el contrato.

## 6. Comisiones de afiliado frente a consumos y cobros propios

Tres circuitos que **no se mezclan**: (a) **comisión de afiliado**: la paga Zadarma a Big Elephant; vive solo en el plano de control, requiere atribución confirmada por una persona y no se calcula sobre cuentas anteriores sin confirmación; (b) **consumo del cliente**: lo paga el cliente a Zadarma directamente; Elephant solo mide cantidades (llamadas y segundos) para informar; (c) **software de Big Elephant**: se factura con sus propios productos y cobros. Ninguna pantalla del cliente muestra comisiones.

## 7. ¿Hay API de atribución y liquidaciones para asociados?

**Contraste del 17/12 con las páginas oficiales** (`zadarma.com/es/solutions/partners/` y la guía de API para socios/White Label; lectura solo de páginas públicas):

| Asunto | Lo que dicen las páginas |
|---|---|
| Programa de enlace de referencia | Automático, sin coste inicial; el enlace está en el área personal («Programa de socios»); comisión **mínima del 10 %** de los pagos y recargas de los clientes (puede ser mayor «según condiciones individuales»); se cuentan los clics salvo publicidad contextual; el cliente recarga directamente en la web de Zadarma |
| Liquidación | Dos veces al mes (días 1 y 15), mínimo **100 €/$** acumulados, por el sistema de pago electrónico que se pida en el área personal |
| Cuenta de distribuidor (reseller) | Se solicita a `manage@zadarma.com`; registra clientes propios, recibe sus pagos y recarga sus cuentas; el margen es «la diferencia» (la página escribe «(10 %)» de forma ambigua) |
| White Label por API | «Telefonía bajo tu marca»; exige acceso al área de socios (si no, solicitud al departamento financiero) |
| API que listan esas páginas | Cuenta, teléfono, claves, saldo, centralita, IVR, avisos. **Ningún método para consultar referidos, atribuciones, comisiones, liquidaciones o historial de pagos**, ni informe de panel descrito |
| **No figura** | Código de referencia, duración de la cookie/ventana de atribución, si aplica a cuentas ya existentes, escalones, retención, restricciones por país (España) |

**Conclusión:** con la documentación disponible **no hay API de atribución ni de liquidaciones**; la conciliación sigue siendo manual (panel del proveedor ↔ plano de control: atribuciones manuales y liquidaciones) y no se promete atribución retroactiva. No se leyeron las reglas del programa (`/es/solutions/partners/rules/`) ni las condiciones de uso: **se piden a Sergio** (abajo).

### 7 bis. Contrato Core ↔ CRM del programa de socios (G7)

La pila CRM (rama `feat/zadarma-central`, `src/telephony.ts` y `PartnerTab.tsx`, **leída sin modificar**) consume `GET/PUT /cp/v1/telephony/partner-program`. Cambios de esta rama, todos **compatibles hacia atrás**:

- **Lectura:** `program.referralVerifiedOn` (`AAAA-MM-DD` | `null`) y un elemento nuevo en `readiness`: `referral_verified` («Enlace comprobado en el panel del proveedor»). `program.referralConfigured` y `referralMasked` no cambian. El enlace nunca sale completo.
- **Escritura (PUT):** campo opcional `referralVerifiedOn`: fecha `AAAA-MM-DD`, `null` para borrarla, **ausente = conservar**. No se puede fijar sin enlace; **cambiar o quitar el enlace la borra automáticamente**.
- **Efecto sin cambio en el CRM:** el CRM actual no envía el campo, de modo que guardar un enlace nuevo deja la comprobación en `null` y `issuePartnerLink` cierra («sin comprobar»). Tampoco puede fijarla, así que **el enlace no se entregará hasta publicar la PR del CRM**; no hay ruptura de lo existente (hoy no hay enlace entregado).
- **PR propuesta para el CRM (no abierta, no es mi rama):** en `PartnerForm` añadir `referralVerifiedOn` (selector de fecha), enviarlo en `partnerPayload` solo si el usuario lo toca; mostrar el elemento `referral_verified` de `readiness` y un aviso «enlace sin comprobar: no se entregará a las empresas»; pruebas de formulario y de que quitar el enlace limpia la fecha.

### 7 ter. Consultas pendientes para Sergio (Zadarma) — **no se le ha contactado**

1. ¿Existe **exportación, informe o API** de referidos, comisiones y pagos del programa de enlace? Si no, ¿cómo concilian los socios?
2. ¿La atribución por enlace alcanza a **cuentas ya existentes** del cliente? ¿Cuál es la **ventana de atribución** (duración de la cookie) y qué ocurre si el cliente se registra sin pasar por el enlace?
3. ¿Hay **escalones o condiciones individuales** por encima del 10 % mínimo? ¿Es por tiempo de vida del cliente o limitada? ¿Qué significa «(10 %)» en la cuenta de distribuidor?
4. ¿Hay **restricciones o requisitos específicos para España** en las reglas del programa (`/es/solutions/partners/rules/`)?
5. ¿La **configuración de la centralita por API** sobre la cuenta de un cliente exige una autorización escrita del titular? ¿De qué forma?
6. ¿Cómo se calcula exactamente la cabecera **`Signature`** de los avisos (G8)? ¿Hay IP fijas de emisión además de 185.45.152.40/30?
7. ¿Los métodos `/v1/reseller/*` requieren cuenta de distribuidor o también sirven con el programa de enlace?
8. Para Vapi: ¿**códecs, canales simultáneos** y lista de IP admitidas en `pbx.zadarma.com` para troncales SIP de terceros?

## 8. Pruebas

- Unitarias: `sipCredentials.test.ts` (6: validación, separación de secretos, revocación, desconexión, aislamiento entre dos empresas, plan sin contraseña), `voiceBridge.test.ts` (5), `telephonyPartnerVerified.test.ts` (3), `pbxAuthorization.test.ts` (6: alta/revocación/historial, nombre válido, el guardado de la centralita y del destino de Voice conserva el registro, el cliente no puede sobrescribirlo, en real `applyPbx` se niega sin autorización) y ajustes de `partnerProgram`/`telephonyApi`.
- **Permisos por rol** (`sipPermissions.test.ts`, 6): administración con licencia guarda/ve/revoca SIP sin que la contraseña vuelva; **operador (`user`) y ventas (`sales`) reciben FORBIDDEN en las tres rutas SIP y en las tres de autorización, y nada cambia por los intentos**; sin sesión, denegado; sin licencia de Voz, denegado ni para administración; **otra empresa** no ve ni borra las credenciales de la primera. Conjunto `server/zadarma`, `controlPlane/telephony`, `credentials`, `routers`, `shared`: 281 pasan, 38 omitidas (e2e MySQL opt-in). `tsc`: 6 = 6 (línea base).
- Navegador (`scripts/mibe/qa-telefonia-sip.mjs`, Zadarma simulado, dos empresas, **1440, 768 y 390 px**): recorrido P0 desde la interfaz — conectar cuenta, guardar SIP (estado sin contraseña, ni en DOM ni en respuestas), aislamiento entre empresas, revocar SIP, registrar y revocar la autorización del titular (con historial), desconectar y que se retire el SIP — y comprobación de que no hay desbordamiento horizontal. Requiere el arnés de QA de #1417 (`DEMO_QA_TELEFONIA=1`). Elegir número y extensión de la centralita se cubre en la QA de la centralita de #1394/#1383, no aquí.
- Ya cubiertas por pruebas existentes: firmas de webhooks, aislamiento de cuentas, revocación y desconexión (`webhook.test.ts`, `blockers.test.ts`, `zadarma.e2e.mysql.test.ts`).
- **No ejecutado**: nada contra Zadarma ni Vapi reales; elegir número principal en el navegador en esta rama.

## 9. PR propuestas (orden)

1. **Core · esta rama** (`feat/telefonia-asistente-referencia`): G1–G5 y esta auditoría. Sin migraciones ni variables. Reversión: revertir la PR; los secretos SIP guardados quedan en la bóveda y se borran con `clearSipCredentials` o al desconectar la cuenta.
2. **Piloto real con una cuenta propia** (autorización expresa): confirmar firma de avisos (G8) y la ruta Vapi de extremo a extremo.
3. **Core · autorización del titular** (G6): **ya incluida en esta rama** (registro revocable; obligatoria en modo real antes de `applyPbx`).
4. **CRM** (repo privado, a cargo de su pila): campo «enlace comprobado el día…» y aviso de enlace sin comprobar, según el contrato de §7 bis (G7). **Debe publicarse antes de entregar ningún enlace de referencia.**
5. **Documentación pública**: retirar los restos de distribuidor tras el piloto (G9, G10).

## 9 bis. Secuencia de integración

Esta rama es **independiente de las dos cadenas** de permisos y de consumo (parte de `integration/elephant-source` 493cdbb7 y no toca la migración 0103). Orden global confirmado: **#1415 → #1417 → #1420 → #1383 → #1394 → #1395**, y **#1430 en cualquier punto posterior a que Soporte libere la ventana**; para su QA de navegador hace falta el arnés `DEMO_QA_TELEFONIA` de #1417. Archivos compartidos con las cadenas: `router.ts`, `pbx.ts` y `Centralita.tsx` de Zadarma (tocados en líneas distintas; si #1383/#1394 los cambian, se resuelve conservando ambos bloques: procedimientos `sip*`/`*PbxAuthorization` y la tarjeta `<PbxAuthorizationCard />` antes de las secciones de la Centralita). Sin migraciones, sin variables nuevas. **Reversión:** revertir la PR; el registro de autorización vive dentro de `zadarma_pbx_config.config` y el código anterior lo ignora; los secretos SIP se borran con `clearSipCredentials` o al desconectar la cuenta.

## 10. Bloqueos y límites

Sin credenciales reales, registros, llamadas, cambios de cuenta, cobros, comunicaciones, compras, activaciones, fusiones ni despliegues. Pendiente de Dirección: autorizar el envío de las consultas de §7 ter (no se ha contactado a nadie), publicar la PR del CRM de G7 y decidir el piloto real (G8).
