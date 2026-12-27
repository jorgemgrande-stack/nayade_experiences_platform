# Propuesta de esquema y datos que faltan (Mejoras sugeridas)

Sin migraciones en este PR: lo siguiente es una propuesta para revisar antes de implementarla.

## Datos que hoy NO existen o no se conservan

| Dato | Situación hoy | Necesario para |
|---|---|---|
| Pregunta original del cliente | `whatsapp_ai_log` no la guarda; está en `whatsapp_messages`, enlazada por `message_id`. | Agrupar preguntas. El lector real debe hacer el enlace y minimizar. |
| Motivo del handoff | Solo el `outcome` (`handoff_ai`, `handoff_asked`, `handoff_limit`). No hay causa fina (sin respuesta / tema sensible / queja). | Distinguir «falta conocimiento» de «el cliente quería una persona». |
| Texto corregido por empleados | Se descarta o se envía otro texto; no se guarda la diferencia ni la respuesta final humana. | Proponer también la respuesta (hoy las propuestas no traen respuesta). |
| Valoración (útil / no útil) | No existe. | Priorizar y detectar respuestas incorrectas. |
| Consultas `insufficient` | El simulador/recuperación las calcula pero no las persiste. | Segunda fuente de huecos. |
| Interlocutor pseudónimo | El log identifica por conversación/teléfono. | `actorKey` = hash con sal por empresa, irreversible. |

## Tablas propuestas

`knowledge_suggestions`: `fingerprint` (PK, varchar 16), `question` (varchar 200, ya redactada), `occurrences` int, `distinct_actors` int,
`by_outcome` json, `first_seen` / `last_seen` bigint, `lang` varchar 8, `origin` = 'ai_proposed', `state` enum(pending_review, approved,
dismissed, muted), `decided_by` int null, `decided_at` bigint null, `entry_id` int null, índices por `state`.

`knowledge_suggestion_mutes`: `fingerprint` (PK), `muted_by` int null, `muted_at` bigint.

Principios: no se guarda texto bruto de clientes, solo la pregunta genérica redactada y recuentos; retención corta de señales;
las propuestas no tienen respuesta; la entrada creada al aprobar nace en `draft` con `origin = 'ai_proposed'`, `source = 'learning'`.
