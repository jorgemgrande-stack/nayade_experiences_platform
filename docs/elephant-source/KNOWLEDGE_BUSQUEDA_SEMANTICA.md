# Elephant Knowledge: búsqueda por significado (diseño, costes y decisión pendiente)

Estado a 01/01/2027: **implementada y desactivada**. No hay proveedor conectado ni credencial nueva; no se ha hecho ninguna llamada real.

## Cómo funciona

Complementa la recuperación por palabras: una entrada puede aparecer porque se parece a la pregunta aunque no comparta ninguna palabra. Código: `server/knowledge/semantic/`.

Para que actúe hacen falta las tres cosas:

1. Interruptor de plataforma `ES_KNOWLEDGE_SEMANTIC=on`.
2. Un proveedor aprobado y conectado en `semantic/runtime.ts` (hoy devuelve `null`).
3. El ajuste de la empresa (`knowledge.setSemantic`, solo administrador; apagado de serie; exige la licencia activa; se rechaza encender mientras falten 1 o 2; se anota quién y cuándo, los 20 últimos cambios). **No tiene todavía pantalla**: se añadirá al activar.

Apagada, no lee la base de datos, no llama a nadie y el resultado es el de siempre.

- **Permisos antes de todo:** solo se envían al proveedor entradas publicadas, de uso «información», no restringidas y que ese consumidor puede recibir. Entrenamiento, confidencial, restringido, borradores y caducadas no salen nunca.
- **Datos personales:** la consulta y el texto de las entradas pasan por el redactor (`learning/redactor.ts`) antes de enviarse. Es una defensa parcial, no una garantía.
- **Fallo o demora** (500 ms por consulta): recuperación por palabras, como hoy.
- **Indexación:** en segundo plano; la consulta que la provoca no la espera. Los vectores se guardan en memoria, separados por empresa y modelo (máximo 5.000 por empresa y 20.000 entre todas; al llenarse cede la que más ocupa). El texto se redacta y prepara también en segundo plano, cediendo el hilo, y solo cuando cambia la versión de la entrada. Las entradas que no quepan siguen encontrándose por palabras.
- **No afecta** a lo que vuelca el bloque de Reception AI (no hace recuperación por consulta).

## Costes

Variables: `P` precio por millón de tokens; `N` entradas publicadas aptas; `T` tokens por entrada; `Tq` tokens por consulta; `Q` consultas al mes; `R` reindexaciones completas al mes.

- Indexar una vez: `N × T × P / 1.000.000`
- Consultar: `Q × Tq × P / 1.000.000`
- Al mes: `(R × N × T + Q × Tq) × P / 1.000.000` más las entradas editadas (`editadas × T`).

Precio de referencia (consultado el 01/01/2027 en https://developers.openai.com/api/docs/pricing, tarifa «Standard», por millón de tokens): `text-embedding-3-small` 0,02 USD; `text-embedding-3-large` 0,13 USD. No implica que ese sea el proveedor.

Ejemplo con `P` = 0,02 USD y los **supuestos no medidos** `T` = 300 (unos 1.200 caracteres; el tope de 8.000 caracteres son unos 2.000 tokens), `Tq` = 30, 4 caracteres por token:

| Empresa | N | Tokens por indexación | USD por indexación | Q al mes | USD de consultas al mes |
|---|---|---|---|---|---|
| Pequeña | 50 | 15.000 | 0,0003 | 1.000 | 0,0006 |
| Mediana | 500 | 150.000 | 0,003 | 10.000 | 0,006 |
| Extensa | 5.000 | 1.500.000 | 0,03 | 50.000 | 0,03 |

Lo que más pesa es `R`: al vivir los vectores en memoria, cada reinicio o publicación obliga a reindexar (en cada instancia, y solo las empresas que reciban consultas). Con 100 reinicios al mes, la empresa extensa consumiría 150 millones de tokens (unos 3 USD). Cada canal o consumidor distinto indexa lo que le falte, sin repetir lo ya indexado.

## Decisiones del propietario

1. **Proveedor y modelo.** Opciones: (a) servicio central actual (`ES_AI_API_URL`), **sin verificar** que ofrezca `/embeddings`; (b) OpenAI directamente, con una credencial nueva de plataforma; (c) no activar. Decidir también si las empresas con clave propia usan la suya.
2. **Protección de datos.** El texto del conocimiento y las preguntas de clientes saldrían hacia el proveedor: confirmar encargo de tratamiento, región y conservación.
3. **Quién paga.** La regla actual de créditos cobra como mínimo 1 crédito por llamada (`shared/aiCredits.ts`): aplicada tal cual, cada consulta gastaría 1 de los 500 créditos incluidos. Opciones: incluido en la plataforma sin créditos (recomendado a la vista del precio de referencia) o créditos proporcionales sin mínimo. El código exige un medidor (`SemanticMeter`) para conectar cualquier proveedor.
4. **Persistencia.** Antes de activar a gran escala conviene guardar los vectores (requiere una migración, no incluida).

## Pendiente antes de activar

- Escribir el adaptador del proveedor aprobado y su medidor.
- Calibrar el parecido mínimo (`0,35`, provisional) y el peso frente a las palabras con preguntas reales en español y alemán. Un umbral bajo haría que un asistente diera por respuesta algo poco relacionado.
- Medir la latencia real dentro del presupuesto de voz (1,5 s).
- Pantalla para el ajuste de la empresa.

## Actualización 02/01/2027: preparada para activar (sigue apagada)

- **Adaptador** (`semantic/provider.ts`): cualquier servicio con `/embeddings` compatible con OpenAI. Sin las variables no existe y no hay llamadas.
- **Contador por empresa** (`semantic/meter.ts`): tope mensual de tokens guardado en la base de la empresa, sin migración. Al llegar al tope, o si no se puede leer, se busca solo por palabras.
- **Corte ante fallos:** tres fallos seguidos de consulta dejan de llamar y de esperar durante 60 s.
- **Híbrida:** puntuación por palabras más `10 × parecido`. En una consulta genérica (sin ninguna palabra propia) el parecido no se aplica, para no recomendar un sector cualquiera.
- **CPU:** vectores normalizados y cálculo troceado cediendo el hilo. El índice por palabras se guarda en memoria por contenido (medido con fichas sintéticas: 60 ms por consulta con 5.000 fichas; antes 287 ms).
- **Pantalla:** Conocimiento → Asistentes → «Búsqueda por significado» (estado, interruptor, consumo y registro de cambios).

### Activación (solo el propietario)

1. Aprobar proveedor y encargo de tratamiento.
2. En el servicio de Core: `ES_KNOWLEDGE_SEMANTIC_URL`, `ES_KNOWLEDGE_SEMANTIC_KEY`, `ES_KNOWLEDGE_SEMANTIC_MODEL` y, si se quiere otro tope, `ES_KNOWLEDGE_SEMANTIC_MONTHLY_TOKENS` (de serie 2.000.000 por empresa y mes; con `text-embedding-3-small` son 0,04 USD).
3. `ES_KNOWLEDGE_SEMANTIC=on`.
4. Calibrar el parecido mínimo con preguntas reales antes de encender una empresa (0,35 es provisional).
5. Encender la empresa desde la pantalla.

Para apagar: el interruptor de la empresa o quitar `ES_KNOWLEDGE_SEMANTIC`.

Pendiente: guardar los vectores en la base (migración), porque hoy cada reinicio vuelve a indexar.
