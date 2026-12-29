# Informe final · Misión Voice + Reception AI + Zadarma + Vapi (29/12)

Informe ejecutivo para Dirección. Distingue siempre lo **desarrollado y probado con datos sintéticos** de lo **verificado con una llamada real** (nada lo está todavía).

## 1. Qué se encontró
- El destino SIP de Elea en Vapi es un recurso **nativo**, no la arquitectura BYO sobre la que se había investigado. La conclusión previa «un URI aleatorio no vale con Zadarma» era una **hipótesis**, no un hecho: Zadarma confirmó el formato con número virtual pero no que rechace otro usuario SIP.
- `pbx_call_id` no llega a Vapi: el vínculo firme humano/IA casi nunca se producía solo.
- Un reintento del informe final de Vapi **duplicaba el consumo**; un aviso tardío podía devolver una llamada terminada a «en curso».
- La herramienta `consultar_conocimiento` existía como contrato y enlace, **sin ruta efectiva** en Reception AI.
- Una transferencia de Elea a un número propio de la centralita provocaría un **bucle**.

## 2. Qué estaba terminado
Clasificación de atención humana/IA (#1930), configurador guiado de Reception AI (#1926), recorrido de aceptación, mensajes a proveedores, laboratorio visual.

## 3. Qué se ha desarrollado y corregido (PR)
- **#1969 (integrada):** arquitectura SIP con SIP nativo como primera opción y alternativas BYO; niveles de preparación sin forzar `zadarmaVapiReady()`; vínculo inferido conservador (`vapi_inferred`); transferencia con plan de respaldo y guarda anti-bucle; plan de aceptación A–T.
- **#1975 (borrador):** `consultar_conocimiento` conectada a la voz tras la bandera `voice_tool` (apagada); informe final idempotente y estado que no retrocede; fase del canal de voz en el configurador (ES/DE, genérica); nivel SIP de solo lectura; diagnóstico SIP.
- **Siguiente PR (tras #1975):** el detalle de llamada marca como «inferida» la conversación de IA asociada por evidencia.

## 4. Arquitectura SIP recomendada
1. **SIP nativo** (recurso existente): `<ID-secreto>@sip.vapi.ai` en el desvío de la 103; no crea nada en Vapi.
2. Si Zadarma lo rechaza: BYO con número virtual (`+<NÚMERO>@sip.vapi.ai`).
3. Si Vapi no encuentra el número: host con credencial.
Ninguna está validada. El procedimiento para decidirlo en directo está en `DIAGNOSTICO-SIP-ACEPTACION-29-12.md`.

## 5. Ocho puntos de la checklist de Vapi
Siguen **sin cerrar con evidencia real**: formato del host, signo «+», `inboundEnabled`, host del gateway, IP de origen, asignación del asistente, cabeceras/`pbx_call_id`, y (nuevo) usuario nativo en el desvío de Zadarma. Los dos últimos desbloquean con la llamada de aceptación o con las respuestas de los proveedores.

## 6. PR, CI y despliegues
#1969 integrada; #1975 en borrador con revisión del Coordinador sin objeciones. Sin migraciones. Ningún cambio llega activado: `voice_tool` apagada, desvío de la 103 y escenario 11 sin tocar.

## 7. Pruebas superadas (sintéticas)
Reception AI 41, vínculo inferido 14 (ambigüedad, simultáneas, consecutivas, número oculto, tardíos), eventos de Vapi 6 (duplicado, concurrente, orden), fase del canal 3, adaptador SIP/niveles 10, i18n 27; `tsc` completo: solo 6 errores preexistentes ajenos. No hay pruebas con MySQL real ni llamadas reales.

## 8. Evidencias visuales
Comparativa HTML navegable de laboratorio (120 capturas: escritorio y móvil, claro/oscuro, ES/DE), guardada **fuera del repositorio público**. Tablet, teclado y LIVE de las novedades quedan pendientes del despliegue. Origen de cada imagen: laboratorio con datos ficticios.

## 9. Limitaciones reales
Sin llamada real no se sabe: si Zadarma guarda el destino nativo; si Vapi atiende sin 401/403/404; si los 60 s cortan la conversación; el llamante que ve Elea; la región. Voice en LIVE sigue «pendiente de configurar» (falta conector Zadarma real). El nivel SIP no puede leer el desvío real de la 103.

## 10. Qué queda exactamente para Jorge
Enviar/seguir las respuestas de Vapi y Zadarma, aplicar en Zadarma el desvío de la 103 y el escenario 20 s + 60 s, asignar el asistente al recurso, las llamadas de `ACEPTACION-DEFINITIVA-29-12.md`, activar `voice_tool` y sincronizar el asistente si quiere conocimiento por voz, y decidir la activación pública de Elea.

## 11. Tiempo y coste (estimaciones, no precios confirmados)
Sesión de 60–90 min y 12–15 llamadas cortas. El desvío SIP externo es gratuito (confirmado por Zadarma). Vapi factura por minuto de conversación: coste exacto **sin confirmar**, del orden de pocos euros para toda la sesión.

## 12. Activación y reversión
Activación: pasos S del plan. Reversión inmediata: desactivar el desvío de la 103, restaurar el escenario 11 de la copia, quitar el asistente del recurso, apagar Reception AI. Con las dos primeras, la centralita queda como antes.

## 13. Riesgos residuales
Un vínculo inferido erróneo (mitigado: solo con pareja única y mutua; se muestra como «inferido» y se corrige a mano); el identificador SIP nativo es un secreto (cualquiera que lo conozca puede llamar al asistente); consumo de Vapi si el recurso queda con asistente asignado.

## 14. La centralita real
Sin modificaciones: no se ha tocado Zadarma, el escenario 11, las extensiones ni el desvío de la 103.

## 15. Cierre posterior a la orden de cierre (29/12, noche)
- **Grabaciones y transcripciones:** ya cubiertas por `server/vapiPrivacy.ts` (por defecto no se guardan; las grabaciones nunca; la transcripción solo con la autorización expresa `VAPI_STORE_TRANSCRIPTS=1`); pruebas en `server/vapiPrivacy.test.ts`. Sin cambios.
- **Registro de incidencias de webhooks:** nuevo `server/vapiIncidents.ts` (clasifica 401/403, 404, 429, 5xx, timeouts, caídas de red y fallos propios; sin datos de llamada). Un fallo al procesar un aviso se anota en `integration_status`/`integration_events` (proveedor «vapi»; solo cambios de estado). El detalle por aviso ya quedaba en el registro de webhooks.
- **Concurrencia e idempotencia:** `server/vapiIncidents.test.ts` — 20 entregas simultáneas del mismo informe final (se mide una vez), llamadas simultáneas distintas, dos consecutivas del mismo número, liberación del reclamo tras un fallo, caída de la base al reclamar y avisos tardíos. La barrera real es `INSERT IGNORE` sobre una clave única de MySQL; estas pruebas la modelan con una base simulada (la comprobación contra MySQL real queda a cargo de la CI de integración).
- **Panel:** la tarjeta del teléfono de Elea muestra la «Conexión telefónica» con el nivel de `zadarmaVapiReadiness` (ES/DE). Hoy nunca pasa de «Configuración del proveedor pendiente» sin evidencia real; no se fuerza.
- **Sigue pendiente solo de Jorge:** llamadas reales, desvío de la 103, escenario 11, credenciales, activación pública.

## 16. Cierre técnico (29/12, noche): orden «Culminación definitiva»
**Estado de la matriz** (`MATRIZ-PHONE.md`, 206 requisitos, uno por fila): 148 completados y verificados, 52 pendientes exclusivos de Dirección (llamada real), 5 bloqueados por proveedor/conector, 1 fuera del alcance original. Ninguno queda «incompleto» ni «pendiente de verificación».

**Entregas:** #1969, #1975, #1988 (en production, 09739b12), #1996 (integrada: incidencias de webhooks, concurrencia MySQL, nivel SIP en el panel) y #1998 (aviso de transferencia de Elea, registro de uso de Knowledge, alemán, teléfono del historial, bloque «Cómo desactivarlo y volver atrás», teclado/tablet y laboratorio).

**Pruebas:** `vapiEvents.mysql.test.ts` (4 pruebas, MySQL real) en verde en la CI de #1998 sobre una versión que contiene #1996 (run 52567179914; no se usa la suite 09739b12, anterior a #1996). `tsc` completo: 6 errores previos y ajenos; hay que ejecutarlo con `--max-old-space-size=8192`.

**F-10:** el encargo decía que la empresa debía poder *conocer* desde su panel cómo recuperar la configuración anterior: se cumple con el bloque del configurador (ES/DE); la reversión de la telefonía real es el apartado T de la guía.

**Knowledge y empresas solo con Reception AI:** la ruta de herramientas exige solo la licencia de Reception AI; en #1960 el derecho a Knowledge se concede por reception-ai y `access.check("voice-ai")` admite reception-ai (Admin 3.1, 2aee8fc5), de modo que no hace falta centralita ni la licencia histórica de voz.

**Hallazgos corregidos en el laboratorio:** las capturas en alemán de Reception AI eran en realidad en español (el laboratorio no aplicaba el idioma a ese escenario); corregido y repetidas. El «tsc 0 errores» dado antes era una ejecución sin memoria suficiente.

**Para Jorge (un solo recorrido):** la guía `ACEPTACION-DEFINITIVA-29-12.md` incluye ahora la tabla «qué fila cierra cada paso»: las 52 filas se cierran con la sesión A–T (12–15 llamadas), sin intervenciones sueltas. Siguen reservados: llamadas reales, credenciales y configuración de Zadarma/Vapi, extensión 103, escenario 11, activación de la herramienta de Knowledge en voz y activación pública de Elea.
