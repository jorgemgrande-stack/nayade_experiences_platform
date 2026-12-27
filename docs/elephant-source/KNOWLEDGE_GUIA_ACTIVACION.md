# Elephant Knowledge · guía de activación por empresa y canal (27/12/2026)

Conocimiento común por empresa: se escribe una vez en **Administración → Conocimiento de mi empresa** y lo usan los asistentes autorizados. No es una licencia ni un producto; cancelar un asistente nunca borra conocimiento.

## Qué está conectado de verdad y qué no
| Consumidor | Estado | Interruptor por empresa |
|---|---|---|
| WhatsApp AI | CONECTADO (adaptador cableado; lee solo lo autorizado al canal `whatsapp`) | `consumer:whatsapp` |
| Reception AI (llamadas, canal `voice`) | CONECTADO | `consumer:reception` |
| Chat web (canal `web_chat`) | CONECTADO a través de Reception AI: sigue el mismo interruptor `reception` | `consumer:reception` |
| Elea | CONECTADO solo para big-elephant; no activar sin orden de Dirección | `consumer:elea` |
| Copilot avanzado / Elephant IA | NO conectado: solo existe el contrato común de consulta (`knowledge()` con filtrado previo) | `consumer:copilot` (sin efecto) |
| Funciones inteligentes de Voice (`voice_tool`) | NO conectado | sin efecto |
Los interruptores se gestionan desde el propio panel (pestaña Resumen/Asistentes); las variables `ES_KNOWLEDGE_*` del entorno son solo apagado de emergencia.

## Qué ve cada asistente (regla efectiva)
Interseccion de: empresa, estado publicado, vigencia, nivel (público/comercial/interno/restringido) y canales autorizados.
- **Público**: sin configurar llega a todos los canales externos; «elegir canales» limita a los marcados; «ninguno» no llega a ningún asistente.
- **Comercial**: solo a los canales marcados; sin marcar, a ninguno.
- **Interno / restringido**: nunca a un asistente externo, se marque lo que se marque.
- Sin clasificar o pendiente de revisión: no lo ve ningún canal.
- Importes, disponibilidad y plazos variables no se guardan como conocimiento estático: el asistente debe decir que lo verificará o pasar con una persona.

## Alimentar el conocimiento (prueba de mañana, solo con datos propios de la empresa de pruebas)
1. **Preguntas manuales**: pestaña «Preguntas e información» → Nueva → clasificar → publicar.
2. **Studio / catálogo**: pestaña «Fuentes» → Vista previa (no guarda) → activar la fuente → Sincronizar. Lo importado nace pendiente de revisión y sin clasificar. Si la lectura falla (no instalada, permisos, temporal) no se retira nada de lo ya sincronizado.
3. **Documentos**: pestaña de documentos; pasan por antivirus. Sin antivirus disponible el documento queda sin verificar y NO se usa. Documentos en cuarentena o rechazados nunca son conocimiento publicado.
4. **Web externa**: apagada por defecto.
5. **Conocimientos antiguos de Reception**: pestaña «Fuentes» → «Conocimientos antiguos de Reception» → vista previa de solo lectura. No hay botón de aplicar: pasar datos reales requiere autorización expresa de Jorge.
6. **Probar**: pestaña «Probar conocimiento» (simulador por canal): muestra lo que recuperaría cada canal y si el asistente está realmente conectado (`flag_off`, `connected`, `not_available`).

## Activar por empresa y canal (orden recomendado)
1. Comprobar que la empresa tiene las tablas (el panel avisa si no están preparadas).
2. Cargar, revisar, clasificar y publicar contenido; simular por canal.
3. Activar `whatsapp` (solo sugerencias hoy) → después `reception` (llamadas y chat web).
4. No activar `elea`. `copilot` y `voice_tool` no hacen nada todavía.

## Reversión
- Apagar el interruptor del canal en el panel (efecto inmediato, el conocimiento se conserva).
- Retirar una entrada: archivarla; el historial de versiones permite volver a una versión anterior.
- Una sincronización de fuente se revierte desactivando la fuente y archivando lo importado; lo corregido a mano nunca se sobrescribe.
- La transición de Reception, cuando se autorice, es idempotente y reversible (solo archiva lo que ella creó); no modifica ni borra lo antiguo.

## Limitaciones conocidas
- Antivirus: production dispone de clamd; **live no tiene las variables**, allí los documentos quedan sin verificar.
- El aislamiento entre empresas está probado con MySQL en CI (suites `knowledge*.mysql.test.ts`); las pruebas locales usan memoria.
- Sin revisión visual con sesión real (móvil 360 px, claro/oscuro, ES/DE) hasta que Jorge la haga.
- No se ha probado con modelos reales ni con mensajes/llamadas reales.
