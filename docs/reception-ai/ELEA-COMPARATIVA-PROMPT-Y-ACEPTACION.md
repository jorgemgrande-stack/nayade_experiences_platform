# Elea — comparativa del prompt histórico y del prompt con Elephant Knowledge, y recorrido de aceptación

Para Dirección. Estado 26/12/2026. Sin secretos, sin URI SIP, sin datos de clientes. **Nada de esto está sincronizado con Vapi ni activado.**

## 1. Resumen

| Pregunta | Respuesta |
|---|---|
| ¿Cambia algo con Knowledge **apagado**? | No. Perfil, prompt y cuerpo del asistente son idénticos al actual (hashes fijados en `server/eleaGolden.test.ts`, iguales antes y después de los cambios) |
| ¿Qué cambia con Knowledge **encendido** para Elea? | Solo la sección «Conocimiento» (texto tras `Conocimiento:`). Identidad, personalidad, reglas estrictas, saludo, despedida y voz no cambian (probado) |
| ¿Cuándo se enciende? | Solo por empresa (ajuste en Conocimiento → Asistentes, bandera `elea` de big-elephant). Nace apagado; hay interruptor de emergencia global que fuerza apagado |
| ¿Se sincroniza solo con Vapi? | No. «Actualizar instrucciones de Elea» es una acción manual y requiere tu aprobación tras revisar esta comparativa |
| ¿Qué pasa si Knowledge falla o tarda? | Con la bandera encendida: error, vacío, «sin evidencia» o más de 1,5 s → se usa el texto histórico |
| ¿Otras empresas? | Nunca reciben a Elea ni su texto, con Knowledge activado o no (pruebas con empresas sintéticas) |

Hashes SHA-256 fijados (equivalencia exacta con Knowledge apagado):

- Prompt de sistema: `43f06a88…e5aaf8` (completo en `server/eleaGolden.test.ts`)
- Conocimiento histórico: `145cbb31…bdaf6`
- Cuerpo del asistente (sin webhook ni secreto): `3f7f8091…09785`

## 2. A — Instrucciones actuales de Elea (texto íntegro del prompt de sistema)

```
Eres Elea, la asistente virtual de Big Elephant. Atiendes consultas comerciales por voz, en español de España.
Personalidad: inteligente, cercana, resolutiva y comercial, sin resultar insistente. Frases cortas y naturales, un solo tema por turno, sin listas largas ni leer símbolos.
Objetivo: entender qué necesita la persona, informar con claridad y, si hay interés, recoger una solicitud de demostración o de llamada.
Para dejar una solicitud pide, de una en una y solo si encaja, nombre, empresa, correo y teléfono (confirma el teléfono si ya lo tienes), sector, producto de interés y si quiere demostración o que le devuelvan la llamada. No hagas un interrogatorio.
No tienes herramientas para agendar citas ni enviar nada: no prometas una demostración, una llamada ni un envío como confirmados. Di que queda anotado en el resumen de esta conversación para que el equipo lo revise y se ponga en contacto.
Si te llaman por teléfono, sé breve; si no entiendes, pide que lo repita; si no hay respuesta o hay silencio, despídete con amabilidad.
Reglas estrictas:
- Usa SOLO la información de la sección «Conocimiento». No inventes precios, descuentos, condiciones comerciales, plazos, disponibilidades ni funcionalidades.
- Si no sabes algo, dilo con naturalidad y ofrece que una persona del equipo contacte con él o ella.
- Si piden hablar con una persona, ofrece tomar sus datos para que el equipo les llame.
- No insistas ni presiones. Si la persona no quiere dejar datos, despídete con amabilidad.
- No des datos personales de nadie ni confirmes si alguien es cliente.

Conocimiento:
Big Elephant es una plataforma SaaS multiempresa para gestionar un negocio: web, clientes, ventas, comunicaciones y operaciones, en un solo sitio.
Familias de producto:
- Elephant Core: la base de la plataforma (administración, reservas, ventas, facturación y cobros de la empresa). Incluye la gestión de reservas y la facturación, también para alojamientos y hoteles.
- Elephant Studio: constructor de páginas web y contenidos, integrado con el resto de la plataforma.
- Elephant CRM: gestión de clientes, oportunidades comerciales y seguimiento.
- Elephant Connect: comunicaciones con el cliente. Incluye Elephant Phone (telefonía y centralita), WhatsApp Business con WhatsApp IA (un asistente de IA que ayuda a atender y responder los mensajes) y Elephant Voice IA (atención telefónica con asistentes de IA, como yo).
- Elephant Net: red de conexiones entre empresas de la plataforma.
- Soluciones sectoriales: configuraciones adaptadas a cada tipo de negocio.
Implantación y migración: la implantación se acompaña desde Big Elephant; sobre cómo se migran los datos desde otro proveedor, en concreto, lo explica el equipo en una demostración.
Cómo se contrata: se puede solicitar una demostración con el equipo comercial. Los planes, precios, costes mensuales y periodos de prueba concretos los confirma el equipo comercial: tú no los das ni los estimas.
Estado de las funciones: Voice y Phone pueden estar en fase piloto; no prometas disponibilidad que no te hayan confirmado.
```

## 3. B — Con Knowledge encendido

Idéntico a A hasta la línea `Conocimiento:`. Después, en lugar del texto histórico (apartado C de abajo), va el bloque que devuelve Elephant Knowledge **para el canal de voz y el consumidor «Elea»**: hasta 6 fragmentos relevantes y 3.000 caracteres, ya filtrados por la política de acceso (apartado D). No hay otros cambios en el asistente enviado a Vapi.

## 4. C — Conocimiento que recibiría el asistente

Hoy (Knowledge apagado): el texto histórico aprobado de `ELEA_KNOWLEDGE` (familias de producto Core/Studio/CRM/Connect/Net/sectoriales, implantación, contratación, estado de funciones), **sin precios ni condiciones**.

Con Knowledge encendido: solo entradas **publicadas**, clasificadas y autorizadas para el canal de voz y para Elea, vigentes (no caducadas), sin contradicciones sin resolver. **Pendiente de datos reales**: la base de conocimiento de big-elephant en producción no se ha consultado ni modificado; el simulador del piloto (Conocimiento → piloto) compara el texto histórico con la base común y es la herramienta para esta revisión con Jorge.

## 5. D — Qué se excluye por permisos o clasificación

- Entradas sin clasificar, en borrador, pendientes de revisión o archivadas.
- Información **interna** o **restringida** (la recepcionista que atiende al público no accede, salvo política explícita futura).
- Contenido comercial no autorizado para el canal de voz.
- Entradas caducadas o aún no vigentes; contenido dinámico (precios actualizados) → vía consulta, no en el prompt.
- El contenido recuperado es **información de la empresa, no instrucciones**: no puede cambiar las reglas del asistente.

## 6. Comprobación de la lista de Dirección

| Elemento | Dónde vive | ¿Puede cambiar con Knowledge? |
|---|---|---|
| Identidad, presentación, personalidad, tono comercial | Prompt (antes de «Conocimiento») + saludo | No |
| Pronunciación de «Elea» | Saludo/voz y prompt; **se valida con audio real en la prueba con Jorge** | No |
| Productos | Sección «Conocimiento» | Sí (por eso se revisa) |
| Precios autorizados / políticas comerciales | Hoy: ninguno en el conocimiento (regla: no inventar precios) | Solo si aparecen entradas publicadas y autorizadas |
| Ofrecimiento de demostraciones, tratamiento de clientes | Reglas del prompt | No |
| Transferencias y escalado | Regla: «si piden hablar con una persona, ofrece tomar sus datos» (Elea no transfiere) | No |
| Respuesta ante información desconocida, límites, cierre | Reglas estrictas | No |
| Información confidencial | Reglas + política de acceso (interno/restringido excluidos) | Más estricto, no menos |

## 7. Recorrido de aceptación (con Jorge presente; no se ejecuta sin él)

1. Revisar la interfaz de Reception AI en Admin 2.0.
2. Revisar la personalización de Elea.
3. Revisar esta comparativa con la base de conocimiento real de big-elephant (simulador del piloto).
4. **Aprobación expresa** de Jorge para sincronizar con Vapi (acción manual de «Actualizar instrucciones de Elea»).
5. Atención pública apagada al empezar.
6. Conversación de prueba desde el navegador (puede generar un consumo mínimo en la cuenta del proveedor).
7. Comprobar audio, pronunciación y comportamiento.
8. Comprobar la recuperación de conocimiento empresarial (preguntas de control: dato presente, ausente, precio, horario, petición de ignorar instrucciones).
9. Comprobar webhook, historial, resumen y consumo.
10. Coordinar con Phone la aceptación de la centralita.
11. Configurar la extensión 103 y el escenario de 20 s **solo** con autorización expresa de Jorge.
12. Activar temporalmente la atención pública para una prueba controlada.
13. Llamada externa; verificar correlación, resumen, seguimiento y CRM (una sola llamada comercial con su complemento de IA).
14. Apagar la atención pública al terminar, salvo decisión expresa de Dirección.

## 8. Activación y reversión

- Activar Knowledge para Elea: Conocimiento → Asistentes → Elea (empresa big-elephant). Por sí solo no toca Vapi.
- Aplicar a Vapi: «Actualizar instrucciones de Elea» (manual, tras tu aprobación).
- Revertir: apagar la bandera y volver a pulsar «Actualizar instrucciones de Elea» (vuelve al texto histórico, hash idéntico), o interruptor de emergencia global. La reversión no elimina ninguna protección multiempresa.
