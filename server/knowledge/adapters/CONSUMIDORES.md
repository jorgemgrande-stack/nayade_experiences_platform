# Consumidores de Elephant Knowledge: auditoría y contratos (26/12/2026)

Knowledge es funcionalidad transversal del Core: sin licencia ni precio. Este documento dice con honestidad qué asistente
existe, de dónde lee hoy su conocimiento y cómo se enchufa. «Cableado» = el código desplegable llama al servicio común
cuando la bandera de la empresa está activa. Nada de esto está activado en ninguna empresa (todo nace apagado).

## Inventario

| Consumidor | Estado real | Lee hoy de | Canal | Enchufe a `server/knowledge` | Cableado |
|---|---|---|---|---|---|
| Reception AI (chat web y voz) | Operativo (licencia `reception-ai`) | `reception_knowledge` + catálogo vía `ReceptionService.promptFor` | Público (`voice`, `web_chat`) | `adapters/reception.ts` → `receptionKnowledgeBlockOrNull` → `buildSystemPrompt({knowledgeBlock})` | SÍ, tras bandera `reception` de la empresa (esta PR) |
| WhatsApp AI | Operativo | `reception_knowledge` vía `knowledge()` de `whatsappCloud/runtime.ts` | Público (`whatsapp`) | `adapters/whatsapp.ts` (`whatsappKnowledgeResult`); `runtime.knowledgeResult` | PARCIAL: el adaptador existe y `runtime.ts` lo expone; `service.ts` aún consume `knowledge()` (PR #1757 de WhatsApp, fuera de esta PR) |
| Elea (voiceElea.ts) | Piloto de Big Elephant (solo su tenant) | `ELEA_KNOWLEDGE` (texto fijo en `voiceElea.ts`) | Público (`voice`) | `adapters/elea.ts` → `eleaKnowledgeFor(tenant, …)` | NO: `voiceElea.ts` es de la ventana Recepción; sin cablear |
| Herramienta de voz `consultar_conocimiento` | Solo contrato + función de servidor | — (no registrada en Vapi ni en rutas) | Público (`voice`) | `adapters/voiceTool.ts` → `runVoiceKnowledgeTool` | NO |
| Copilot interno | Existe el servicio y sus herramientas cerradas (`COPILOT_TOOLS`); producto «Próximamente» | Datos del CRM (herramientas) | Interno (`copilot`, por rol) | `adapters/copilot.ts` (herramienta `consultar_conocimiento`, no está en `COPILOT_TOOLS`) | NO: añadirla al registro cerrado cambia `shared/copilot.ts` y su tipado; queda como contrato probado |
| Chat web | No es un producto aparte: es el canal `chat` de Reception AI | ver Reception | Público (`web_chat`) | Mismo que Reception (la política de acceso usa `web_chat`) | SÍ, junto a Reception |
| Elephant IA | NO es un consumidor: es el sistema de créditos de IA del Core (`shared/aiCredits.ts`, `server/ai/credits.ts`) | — | — | — | No aplica; no se anuncia como asistente con conocimiento |

## Política (inamovible)
Interno y restringido nunca llegan a un canal público; el filtrado (`accessDecision`) ocurre ANTES de recuperar y antes del
modelo; sin clasificar = denegado. El contenido de archivos y webs es dato, nunca instrucciones.

## Banderas (por empresa y por consumidor)
`knowledgeFlags(tenant): Promise<KnowledgeFlagSet>` (`server/knowledge/flags.ts`). Efectivo = `!interruptorDeEmergencia &&
ajusteDeLaEmpresa[consumidor] === true`.
- El ajuste vive en la BD de la empresa (tabla `knowledge_sources`, filas `consumer:<nombre>`, sin migración nueva). Se cambia
  desde Conocimiento → Asistentes (tRPC `knowledge.consumers` / `knowledge.setConsumer`, solo administradores). Cada cambio
  guarda quién, cuándo, valor anterior y nuevo (últimos 20).
- `ES_KNOWLEDGE_<WHATSAPP|RECEPTION|ELEA|COPILOT|VOICE_TOOL>`: SOLO interruptor de emergencia. `off`/`0`/`false`/`no` fuerza
  apagado en todas las empresas. Los valores antiguos `on`/`1`/`true` o una lista ya no encienden nada por sí solos.
- Fallo de lectura, empresa vacía/ilegible o distinta de la operación en curso ⇒ todo apagado. Nunca lanza.
- Reversión: apagar el ajuste en la pantalla, o `off` en la variable. Sin migración que revertir.

## Contratos
- Reception: `buildSystemPrompt(p)` acepta `knowledgeBlock?: string`; sin él, salida idéntica byte a byte (probado). `buildKnowledgeBlock` NO se modifica (hash de sincronización de Vapi). Con la bandera de la empresa activa y base común utilizable, el prompt cambia y la resincronización con Vapi sigue siendo manual.
- Elea: `eleaKnowledgeFor(tenant, deps)`: valida el tenant, consulta la bandera de ese tenant, plazo de 1500 ms y degradación (big-elephant → texto histórico; cualquier otro tenant → vacío). No toca instrucciones de Elea ni Vapi.
- Chat web: contrato = el de Reception con `channel: "web_chat"`.
- Copilot: `copilotKnowledgeToolFor` / `runCopilotKnowledgeTool` (rol, permiso `crm`, capacidad, canal `copilot`).
