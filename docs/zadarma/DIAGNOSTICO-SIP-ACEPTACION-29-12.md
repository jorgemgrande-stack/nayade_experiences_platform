# Diagnóstico SIP durante la aceptación · Zadarma → Vapi (29/12)

Procedimiento para decidir **en directo** qué arquitectura SIP vale, sin crear ni modificar recursos reales fuera de lo que Jorge haga en la sesión. Ninguna de las modalidades está validada hasta superar este procedimiento. Los destinos SIP reales son secretos: no se pegan en chats ni documentos (aquí solo marcadores).

## 0. Antes de empezar (solo lectura / copia)
Anotar (fuera del repositorio): escenario 11 actual, desvío actual de la 103, recurso de Vapi (nombre, proveedor, asistente asignado, servidor). Ese estado es el punto de restauración.

## 1. Orden de las pruebas (de menos a más invasiva)

| Paso | Qué se prueba | Cómo | Lectura del resultado |
|---|---|---|---|
| 1 | ¿Zadarma acepta la dirección personalizada en el desvío de la 103? | Ext. 103 → «Servidor externo (SIP URI)» → `<ID-secreto>@sip.vapi.ai` → Guardar | **Guarda sin error:** la opción 1 es viable en Zadarma (aún falta ver Vapi). **Error de formato/«solo número»:** pasar a la opción 2. |
| 2 | ¿Vapi atiende ese destino? | Con el asistente ASIGNADO al recurso: una llamada a la 103 desde un móvil (o escenario). Mirar Calls en Vapi y el historial de Big Elephant | Ver tabla de respuestas más abajo |
| 3 | Si 1 falla por Zadarma: opción 2 (número virtual) | Solo con credencial BYO + número BYO en Vapi (crear en la sesión, Jorge presente) y destino `+<NÚMERO>@sip.vapi.ai` | Mismo criterio |
| 4 | Si 3 falla con «no encuentra el número»: opción 3 | Host con identificador de credencial `<NÚMERO>@<ID-CREDENCIAL>.sip.vapi.ai` | Mismo criterio |

## 2. Tabla de síntomas (qué responde cada proveedor y qué significa)

| Síntoma | Origen probable | Acción |
|---|---|---|
| Zadarma no deja guardar el destino | Validación del desvío de Zadarma | Opción 2. Anotar el texto del error (sin el destino). |
| La llamada suena y se corta de inmediato; Vapi no registra llamada | Zadarma no consigue entregar (host/DNS, destino mal escrito) | Revisar el destino carácter a carácter; comprobar «sip:» ausente y sin «+» en la opción 1. |
| Vapi registra la llamada y termina con error de asistente/«no assistant» | Recurso sin asistente asignado (apagado) | Asignar el asistente (paso S del plan) o confirmar que es lo esperado. |
| SIP **401/403** | Autenticación o lista de IP de origen en Vapi | Con SIP nativo no debería haber autenticación; si aparece, comprobar si el recurso es nativo o BYO y la restricción de IP. Pedir a Zadarma las IP de origen (pregunta del ticket). |
| SIP **404 / «número no encontrado»** | Vapi no reconoce el usuario/número | Opción 1: comprobar el ID. Opción 2: probar la 3 (credencial en el host). |
| SIP **480/486/503 o timeout** | Vapi no disponible o saturado / región | Reintentar una vez; comprobar región (recurso en `sip.vapi.ai` = US; la UE requiere otro host y plan). |
| Llamada contestada pero **silencio / un solo sentido** | RTP/NAT, códecs, restricción de red | Anotar; probar otra llamada; consultar a Vapi por IP de medios (US: ver su página de redes SIP). |
| Elea contesta pero el **número del llamante** sale vacío o el de la centralita | Zadarma no conserva el llamante en el desvío | Es la 3.ª pregunta del ticket; el historial seguirá correlando por evidencia (vínculo inferido) y se verá «sin identificar» si hay duda. |
| La conversación se **corta a los ~60 s** | Los 60 s del escenario limitan la llamada | Subir el tiempo de la etapa 2 o reordenar; anotar. |
| **Dos registros** de la misma llamada | Duplicado de eventos | Debe estar cubierto (idempotencia); si aparece, es un fallo a corregir, no a ignorar. |

## 3. Qué se registra en cada intento (sin secretos)
Opción probada, hora, resultado de guardado en Zadarma, resultado en Vapi (código si lo hay), si hubo audio, quién atendió según el historial. Una fila por intento.

## 4. Restricción por IP de origen
Ni Zadarma ni Vapi publican las IP de origen de Zadarma. Si Vapi exige lista de IP para este recurso, la señal es un 401/403 persistente con destino correcto: pedir las IP a Zadarma (ticket) y añadirlas en Vapi (acción de Jorge). No se asume.

## 5. Recuperación
Tras cualquier intento fallido: desactivar el desvío de la 103 en Zadarma (vuelve a solo humanos), dejar el escenario 11 como en la copia inicial y quitar el asistente del recurso de Vapi. Los recursos creados durante la sesión (credencial/número BYO) se conservan para el siguiente intento; no se borra nada.
