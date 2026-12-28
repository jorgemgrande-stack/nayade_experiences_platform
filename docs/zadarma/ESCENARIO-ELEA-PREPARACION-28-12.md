# Escenario telefónico 100+101 → 103 (Elea): preparación y contingencias

Estado: **preparado y probado con avisos simulados; desactivado**. Ninguna llamada real, ningún cambio en Zadarma ni Vapi, la 103 y el escenario 11 intactos.

## El escenario

1. Entra una llamada al número de la empresa.
2. Suenan a la vez la 100 (ordenador de Jorge) y la 101 (iPhone). Primera fase: 20 s.
3. Si nadie contesta, la centralita pasa la llamada a la 103 (Elea, Reception AI). Segunda fase: hasta 60 s.
4. El historial guarda UNA llamada de empresa (`pbx_call_id` común), con las extensiones que sonaron y quién contestó.
5. La identificación dice quién atendió: persona y extensión, Elea, o por qué nadie atendió.
6. Seguimiento comercial: perdida → pendiente de devolución (se cierra sola si luego consta una respuesta); atendida por Elea con petición de devolución en un análisis vinculado de forma firme → pendiente con motivo «ai».

La configuración de la centralita (20 s y 60 s, 103) la prepara `server/zadarma/routing.ts` y se revisa con «Centralita → reparto»; aplicarla en Zadarma sigue siendo una acción con efecto real, bloqueada hasta la aceptación conjunta.

## Qué se ha probado (sin llamadas reales)

`server/zadarma/escenarioElea.test.ts`, `phoneAttendance.test.ts` (shared), `phoneAttendanceDesk.test.ts`, `callsAcceptance.test.ts`:

| Situación | Resultado comprobado |
|---|---|
| 100/101 sin respuesta y contesta la 103 | Un registro; atendida por Elea (`extension_only` hasta vincular la conversación); sin pendiente; consumo una vez y solo los segundos contestados |
| Igual, con conversación de Reception AI vinculada de forma firme | Atendida por Elea «confirmada» |
| Contesta una persona dentro de los 20 s | Persona y extensión; nunca IA, aunque haya vínculos de IA en otras llamadas |
| Vapi no disponible / destino SIP sin respuesta (`failed`) | Desvío fallido, una perdida con pendiente, sin atribuir nada a la IA |
| Rechazo de autenticación en el destino (401, `failed`) | Igual que el anterior |
| La 103 no contesta (`no answer`) o comunica (`busy`) | Desvío fallido con el motivo de la propia 103 |
| El cliente cuelga antes de que conteste nadie (`cancel`) | Cancelada; sigue en revisión |
| Avisos duplicados y desordenados | Un solo registro, «contestada» prevalece |
| Perdida que luego consta contestada | El pendiente automático se cierra solo |
| Llamada a un número que no es de la empresa | No entra en el historial |

Pendiente de real: que Zadarma devuelva efectivamente `failed`/`busy`/`no answer` en cada fallo del destino (hoy se asume por su documentación; el código trata cualquier resultado distinto de «answered» como desvío fallido si la 103 sonó).

## Contingencias reales que ofrecen los proveedores

- **Zadarma, desvío SIP a servidor externo**: confirmado por Zadarma que es gratuito y que **no admite ruta alternativa** si el destino falla. No hay «segundo intento» hacia otra extensión desde ese desvío. No se asume otra cosa.
- **Mitigación de diseño (ya aplicada)**: las personas (100/101) suenan PRIMERO y la 103 es el último eslabón. Si Elea falla, la llamada ya tuvo 20 s de oportunidad humana y, además, queda una pérdida con pendiente de devolución y el motivo visible.
- **Vapi**: sus guías muestran la herramienta de transferencia de llamada y la asignación de asistente por número; ninguna de las páginas leídas documenta un «respaldo» automático cuando el propio Vapi cae. Cualquier respaldo en Vapi es una configuración externa que no se activa sin la aceptación conjunta.
- **Vigilancia**: el estado de Elea (`voiceChecks`, `sipStatus`, estado de la checklist) avisa de configuración incompleta o desincronizada antes de enviar tráfico real. Mientras la checklist de Vapi tenga puntos sin confirmar, la integración no se presenta como lista.
- **Pregunta abierta para el proveedor** (preparada, sin enviar): si el desvío puede indicar a Zadarma el motivo de rechazo exacto. Ver `docs/zadarma/VAPI-CHECKLIST-INVESTIGACION-28-12.md`.

## Reversión del escenario
Antes de la prueba real, la aceptación conjunta guarda la configuración efectiva de la centralita (solo lectura). Volver atrás = reponer esa configuración (quitar la 103 del escenario). No hay cambio de datos ni migraciones asociadas a este escenario.
