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
| G6 | **Autorización del titular** para configurar la centralita por API: no hay constancia explícita | **Abierta (PR propuesta 3)**: registro de autorización (quién, cuándo, alcance) previa a `applyPbx` |
| G7 | La **interfaz del CRM** no tiene el campo de «enlace comprobado» | **Abierta (PR propuesta 4, repo del CRM)** |
| G8 | Firma de avisos: la página describe la cabecera `Signature` pero no su cálculo; se aceptan dos variantes (hex+base64 y binario+base64) | **Abierta**: confirmar con un aviso real del piloto y dejar una |
| G9 | `set_sip_id` y el alta por distribuidor siguen en el cliente de la API aunque no se usan en este modelo | Se mantienen desactivados; retirar tras el piloto |
| G10 | Texto del catálogo de credenciales de `zadarma` aún menciona «al dar de alta la cuenta (distribuidor)» | Corregir al fusionar la PR 1 (cambio de redacción) |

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

En las partes de `zadarma.com/es/support/api/` leídas **literalmente** no aparece ninguna sección de afiliados, referidos, comisiones ni liquidaciones; el índice tampoco. La atribución solo figura en el aviso `CALL_TRACKING` (etiquetas UTM) y en los campos `utms` de Teamsale, que son de otro asunto. El programa de asociados tiene su propia página (`/es/solutions/partners/`) y una guía «White Label» que **no se han leído**. Conclusión provisional: **no consta API de atribución ni de liquidaciones**; la atribución y la conciliación siguen siendo manuales (panel del proveedor ↔ plano de control). **Pregunta para Sergio**: ¿existe exportación, informe o API de referidos, comisiones y pagos? Mientras tanto, no se promete atribución retroactiva.

## 8. Pruebas

- Unitarias: `sipCredentials.test.ts` (6: validación, separación de secretos, revocación, desconexión, aislamiento entre dos empresas, plan sin contraseña), `voiceBridge.test.ts` (5), `telephonyPartnerVerified.test.ts` (3) y ajustes de `partnerProgram`/`telephonyApi`. Conjunto `server/zadarma`, `controlPlane/telephony`, `credentials`, `routers`, `shared`: 269 pasan, 38 omitidas (e2e MySQL opt-in).
- Navegador (`scripts/mibe/qa-telefonia-sip.mjs`, 1440 px, Zadarma simulado, dos empresas): sin problemas. Requiere el arnés de QA de #1417 (`DEMO_QA_TELEFONIA=1`).
- Ya cubiertas por pruebas existentes: firmas de webhooks, aislamiento de cuentas, revocación y desconexión (`webhook.test.ts`, `blockers.test.ts`, `zadarma.e2e.mysql.test.ts`).
- **No ejecutado**: nada contra Zadarma ni Vapi reales; permisos por rol de las rutas SIP (dependen de `adminFor`, probadas en general, no de forma específica para SIP); 768 y 390 px del QA SIP.

## 9. PR propuestas (orden)

1. **Core · esta rama** (`feat/telefonia-asistente-referencia`): G1–G5 y esta auditoría. Sin migraciones ni variables. Reversión: revertir la PR; los secretos SIP guardados quedan en la bóveda y se borran con `clearSipCredentials` o al desconectar la cuenta.
2. **Piloto real con una cuenta propia** (autorización expresa): confirmar firma de avisos (G8) y la ruta Vapi de extremo a extremo.
3. **Core · autorización del titular** (G6): registro (quién, cuándo, alcance) obligatorio antes de `applyPbx`; con pantalla de consentimiento y retirada.
4. **CRM** (repo privado): campo «enlace comprobado el día…» en la configuración del programa de socios (G7) y aviso de enlace sin comprobar.
5. **Documentación pública**: retirar los restos de distribuidor tras el piloto (G9, G10).

## 10. Bloqueos y límites

Sin credenciales reales, registros, llamadas, cambios de cuenta, cobros, comunicaciones, compras, activaciones, fusiones ni despliegues. Pendiente de Dirección: confirmar con Sergio la existencia de API de atribución/liquidación y la guía White Label.
