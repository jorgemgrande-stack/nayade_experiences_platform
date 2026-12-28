# Informe final — Elephant Voice / Zadarma / Reception AI / Vapi / Elea (28/12)

Para el Director General. Estado: todo el trabajo autónomo posible está hecho y entregado en PR en verde; falta que Coordinador fusione y publique, y la aceptación real con Jorge.

## 1. Desarrollo completado

| Área | Qué hay ahora | Dónde |
|---|---|---|
| Identificación humano/IA | Cada llamada dice quién atendió: persona + extensión (con el nombre de la extensión), IA (Elea), perdida, cancelada, rechazada, desvío fallido, fallo técnico de la cuenta, o «sin identificar» cuando la evidencia no basta. Se ve en la columna «Atendió» del historial y en el detalle, con la evidencia | `shared/phoneAttendance.ts`, `phoneDesk.ts`, `PhoneDesk.tsx` |
| Regla de no inventar | «Atendida por Elea» solo consta como **confirmada** si la conversación de Reception AI está vinculada de forma firme (identificador o confirmación manual). Si solo contestó la extensión 103, se dice «contestó la extensión de Elea; aún sin conversación de IA vinculada». Nunca por número ni hora | `voiceCallLinkDb.ts` (`linkedPbxCallIds`) |
| Conciliación | Una conversación de la asistente nunca puede corresponder a una llamada que contestó una persona: se descarta como candidata | `voiceCallLinkDb.ts` |
| Seguimiento comercial | Llamada de la asistente con vínculo firme y petición de devolución → pendiente en Phone (motivo «ai»), una sola vez. Perdidas, canceladas y desvíos fallidos siguen abriendo su pendiente | `voiceCallLinkDb.ts` (`syncAiFollowup`), `vapiWebhookRouter.ts` |
| Configuración de Reception AI | Recorrido guiado (asistente, conocimiento, canal chat/llamadas, activación, primera prueba), rescatado de #1312 sin traer Ads/SEO/Voice | `ReceptionSetup.tsx` y cabecera de módulo |
| Escenario 100+101 → 103 | Preparado y probado con avisos simulados; **desactivado** | `docs/zadarma/ESCENARIO-ELEA-PREPARACION-28-12.md` |
| Checklist de Vapi | Investigada con documentación oficial y mensajes a proveedores redactados | `docs/zadarma/VAPI-CHECKLIST-INVESTIGACION-28-12.md` |

## 2. PR y publicaciones

- **#1925** `feat/voice-atendedor-humano-ia` — borrador, CI en verde (último código 464a5733; después solo se añadieron pruebas, 03b72480). Sin migraciones.
- **#1926** `feat/reception-setup-recorrido` — borrador, CI en verde (b88d7dcf), incluye MySQL completo 1–3. Sin migraciones.
- Publicadas antes en esta jornada: #1870 (37bd4415) y #1875 (7517d017).
- Coordinador es quien fusiona y publica. Tras publicar: verificar `version.txt` y la pantalla en LIVE.
- **#1312** se queda cerrada: lo vigente de Reception está en #1926; Ads y SEO fuera de alcance; Voice ya superado por #1786/#1825/#1839.

## 3. Pruebas realizadas (todas sin llamadas reales)

- Clasificador de atención: 14. Historial con avisos simulados: 6. Escenario completo y fallos: 14. Vínculo y seguimiento: 6 + 12 existentes.
- Cubren: persona/IA/perdida/cancelada/rechazada/desvío fallido/técnico/sin identificar; Vapi caído y rechazo 401 (`failed`); 103 sin respuesta u ocupada; avisos duplicados, desordenados y simultáneos (un registro, un consumo); aislamiento (número ajeno no entra); pendiente «ai» idempotente; el historial no expone credenciales ni el destino de Vapi.
- Suite `server/zadarma` completa y `webhooksIdempotentes`: en verde en CI.
- Ya existentes: licencias del modelo vigente (#1875), concurrencia de seguimientos (#1870), titularidad, escenarios A/D/E/M/N, grabaciones y consumo.
- **No hecho:** verificación visual en navegador/laboratorio. Requiere el código publicado y una sesión con Voice y con Reception pendiente de activar; queda para justo después de publicar.

## 4. Los ocho puntos de Vapi

| # | Punto | Estado | Quién |
|---|---|---|---|
| 1 | Formato de destino `+NÚMERO@sip.vapi.ai` | Resuelto por la guía de Zadarma | — |
| 2 | ¿Credencial en el host? (guía Vapi/Zadarma sin ella; guía genérica de troncales con ella) | Sin confirmar: contradicción en la documentación de Vapi | Vapi, o la primera llamada real |
| 3 | Signo «+» | Mitigado (`numberE164CheckEnabled:false`), sin cerrar | Vapi |
| 4 | `inboundEnabled:false` frente a entrada por desvío | Sin confirmar; riesgo de rechazo | Vapi |
| 5 | Host `pbx.zadarma.com` / `sip.zadarma.com` | Aclarado: no afecta a la entrada; solo a salida y filtrado | Zadarma y Vapi |
| 6 | IP de origen de Zadarma | Sin dato en ninguna fuente | Zadarma |
| 7 | Asignación del asistente | Procedimiento por panel de Vapi; sin ejecutar | Jorge con Dirección |
| 8 | `pbx_call_id` hacia Vapi | Confirmado que no llega; cubierto con conciliación por evidencia + confirmación manual | Solo Vapi podría cambiarlo |

`zadarmaVapiReady()` sigue en `false`, sin tocar.

## 5. Identificación humano/IA implementada
Ver §1. Límite honesto: hasta ver una llamada real en la que Vapi devuelva algo correlacionable, la confirmación fuerte solo se obtiene por confirmación manual de una persona en Reception AI («conciliar»).

## 6. Configuración pendiente (sin ejecutar, por orden)
Aplicar el reparto en Zadarma (20 s + 103 a 60 s), crear la credencial `byo-sip-trunk` y el `byo-phone-number` en Vapi, asignar el asistente, activar la 103 y el desvío SIP de la línea. Todo con Jorge y Dirección presentes.

## 7. Consultas que necesitan respuesta de proveedores (redactadas, sin enviar)
Mensaje A a Vapi (host con o sin credencial, «+», `inboundEnabled`, cabeceras/identificador de llamada) y mensaje B a Zadarma (IP de origen, host, `pbx_call_id` en el desvío): texto en `docs/zadarma/VAPI-CHECKLIST-INVESTIGACION-28-12.md`.

## 8. Actuaciones que exigen la presencia de Jorge
Todo el recorrido real (internas, entrante, saliente, perdida, varias pestañas, audio, aviso corporativo) y, al final, Reception AI con Dirección: ver `docs/zadarma/RECORRIDO-ACEPTACION-REAL-28-12.md` (bloque 9 actualizado con la primera comprobación y la variante B del destino). También la revisión visual en LIVE del menú de Elephant Voice (#1806).

## 9. Recorrido definitivo de aceptación real
`docs/zadarma/RECORRIDO-ACEPTACION-REAL-28-12.md`: 1 configuración, 2 interna, 3 interna cancelada, 4 entrante contestada (ordenador/iPhone), 5 varias pestañas, 6 perdida, 7 devolución, 8 saliente a móvil, 9 Reception AI al final con Dirección, 10 revisión de consumo. Antes de empezar, nadie más con la extensión 100 abierta.

## 10. Reversión
- Código: `git revert` de la fusión de #1925 y/o #1926 (aditivas, sin migraciones ni datos nuevos; no hay nada que deshacer en base de datos).
- Pendientes «ai» creados por error: se resuelven desde Pendientes como cualquier otro; no se borran registros telefónicos.
- Escenario real: reponer la configuración de la centralita guardada antes de la prueba (quitar la 103 del escenario) y restaurar el desvío de la línea.
- Vapi: desactivar o borrar el `byo-phone-number` y la credencial creados para la prueba.
