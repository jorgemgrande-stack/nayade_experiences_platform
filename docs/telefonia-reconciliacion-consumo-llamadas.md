# Reconciliación del consumo de llamadas (Zadarma) — borrador técnico

Alcance: SOLO consumo de llamadas (cantidad de llamadas y segundos contestados). Sin facturación, sin alta comercial, sin acciones reales del proveedor, sin llamadas.

## Problema
El consumo de llamadas se medía en un contador en memoria (`meter()`), sin clave de idempotencia y fuera de la transacción que confirma el aviso. Si el proceso moría entre la confirmación y el registro, la cantidad se perdía (y el reintento del proveedor se descartaba como duplicado). Además, una segunda cifra distinta de la misma llamada se resolvía «tomando la mayor», es decir, inventando cuál era la buena.

## Diseño
- `zadarma_call_usage`: una cifra VIGENTE por llamada. `zadarma_call_usage_log`: historial solo de añadir (cada observación y lo que se decidió, también duplicados y versiones antiguas).
- La cifra se escribe en la MISMA transacción que la huella del aviso y el estado de la llamada (`processCallEvent`). Si algo falla, no queda nada y el reintento del proveedor se aplica una sola vez.
- Regla de decisión pura y comprobable (`shared/zadarmaCallUsage.ts`):

| Situación | Resultado | Consumo |
|---|---|---|
| Primera observación | `first` | cuenta la llamada y sus segundos |
| Misma cifra (con o sin versión) | `same` | sin cambio |
| Versión posterior fiable, cifra mayor / menor | `raised` / `lowered` | cambia, con delta (+/-) en el historial |
| Versión anterior a la vigente | `stale` | sin cambio |
| Misma versión, otra cifra | `conflict` | sin cambio; se guarda la candidata |
| Falta la versión en algún lado y la cifra difiere | `conflict` | sin cambio; no se inventa |
| Conflicto abierto + versión posterior a todas las vistas | `resolved` | cambia |
| Revisión humana (`review`) | `resolved` | queda con quién decidió |

- «Versión fiable» = número creciente que asigna el propio proveedor. Zadarma NO documenta ninguno en los avisos de llamada, así que hoy `version` es `null`: dos cifras distintas de la misma llamada dejan un CONFLICTO ABIERTO para revisión (se conserva la primera cifra aceptada y la candidata). La función admite la versión (`handleDetailed(body, { providerVersion })`) para cuando exista una fuente fiable (p. ej. la API de estadísticas), sin cambiar nada más.
- `CallUsageService.reconcile`: rellena las llamadas terminadas anteriores a esta función, comprueba que cada cifra vigente es la suma de su historial, lista conflictos y, si se aporta el contador en memoria, informa de la deriva SIN corregir nada. Idempotente.
- Interbloqueo: dos avisos DISTINTOS de una llamada nueva a la vez provocaban un interbloqueo de MySQL (500 y reintento del proveedor). `processCallEvent` repite la transacción hasta 5 veces ante `ER_LOCK_DEADLOCK`; es seguro porque es atómica.
- El contador en memoria sigue existiendo como vista informativa y solo recibe incrementos positivos; las correcciones a la baja y los conflictos se ven en el registro.

## Migración
`db/migrations/0103_zadarma_call_usage` (carril de la aplicación, aditiva). El número es PROVISIONAL: se asigna al fusionar (cola serie). Soporte (registro 0024) y Studio (registro 0025) están en OTRO carril (`db/registry`) y no colisionan; a fecha de esta rama no hay otra PR abierta con migración de aplicación posterior a 0102. Revertible (`.down.sql`).

## Criterios de aceptación y pruebas
| Criterio | Prueba |
|---|---|
| Caída entre la llamada y su consumo no pierde ni duplica | `callUsage.test.ts` (memoria) y e2e MySQL (tabla de consumo renombrada: 500, nada queda, reintento aplicado una vez) |
| Duplicados exactos y seis avisos simultáneos: una llamada, un apunte | ambas |
| Corrección al alza y a la baja con versión fiable; versión antigua ignorada | ambas |
| Versiones 1..6 simultáneas y desordenadas: gana la 6 sin conflicto | e2e MySQL |
| Eventos desordenados (fin antes que inicio) no cambian el consumo | `callUsage.test.ts` |
| Sin versión y cifra distinta: conflicto abierto, consumo no inventado, candidata guardada | ambas |
| Revisión humana y versión posterior cierran el conflicto con rastro | ambas |
| Aislamiento: misma clave en dos empresas = dos consumos | ambas |
| Reconciliación idempotente, rellena histórico, detecta cifra manipulada, deriva solo informada | ambas |
| Migración 0103 se revierte y se reaplica | e2e MySQL |
| Nada de importes ni facturación | el módulo solo maneja cantidades |

## Pendiente (no incluido)
Conectar la reconciliación a una tarea periódica y a la vista de «Mis recursos»; fuente fiable de versión del proveedor (API de estadísticas de Zadarma) tras su certificación real; vista de revisión de conflictos en el panel; el consumo de Elephant IA y el coste operativo interno.

## Esquema final de la migración 0103 (única)

La migración 0103 es inédita (no está en `main` ni en ninguna rama de integración, ningún entorno la ha aplicado) y esta rama es la única dueña de su contenido. Incluye ya las columnas que usa la revisión humana de discrepancias (PR apilado): `revision` en `zadarma_call_usage` (se incrementa con cada cambio de la fila) y `actor_name` y `reason` en `zadarma_call_usage_log`. Las ramas apiladas no deben volver a editarla: si hiciera falta otro cambio de esquema, irá en una migración nueva. El número definitivo se asigna al fusionar.

## Revisión humana y diferencia con el contador del Resource Manager

- **Consumo informado en la pantalla «Consumo de llamadas»**: sale del registro persistido (`zadarma_call_usage`, suma por empresa). Tras resolver una discrepancia y tras reiniciar el servicio (almacén y servicio nuevos, sin memoria) coincide con ese registro: lo comprueban la prueba MySQL y la prueba de interfaz a 1440, 768 y 390 px.
- **Diferencia corregida (la de +65 s)**: el registro persistido es la fuente de verdad por empresa y periodo. Los minutos medidos (`telephony.minutes.in/out`) ahora lo siguen: cada cambio del registro emite su diferencia **con signo** (aviso con versión fiable que sube o baja la cifra, o resolución humana de un conflicto), una sola vez por cambio (los avisos repetidos y las resoluciones dobles no emiten nada). Antes las bajadas se descartaban y las resoluciones no emitían. Las llamadas (`telephony.calls.*`) no cambian al corregir una duración.
- **Único cambio fuera de Telefonía**: el agregador del Resource Manager aceptaba solo cantidades no negativas; ahora admite negativas únicamente para `telephony.minutes.in` y `telephony.minutes.out` (lista `SIGNED_TELEPHONY_METRICS`). El resto de métricas sigue rechazándolas. El almacén por horas ya sumaba con signo (columna DOUBLE). No se recalcula nada histórico: solo los cambios nuevos emiten ajuste.
- **Límite**: lo medido y no volcado (hasta 15 s) se pierde si el proceso cae antes del volcado, como ya ocurría con toda la medición; `reconcile()` sigue informando de la deriva sin corregir.
- **Periodo**: la pantalla muestra el consumo registrado de este mes (UTC), de los últimos 30 días o de todo el registro, por sentido, calculado desde el registro de la empresa. Las pruebas comparan cada cifra con la medida: dos empresas en memoria (mismos identificadores de llamada), MySQL real y la interfaz a 1440, 768 y 390 px.
- La demostración local (`demo-stack.mts`) aprovisiona una empresa nueva en cada arranque, por lo que el «reinicio» no se puede probar con datos de interfaz entre arranques; se cubre con el almacén nuevo contra MySQL real.

## QA local con dos empresas y reinicio

`scripts/mibe/demo-stack.mts` con `DEMO_QA_EMPRESAS=1` levanta dos empresas ficticias (`qauno`, `qados`) con telefonía licenciada, acceso de prueba y el agregador de medición real volcando cada segundo. `scripts/mibe/qa-consumo-dos-empresas.mjs` (FASE=A y FASE=B) comprueba por navegador: aislamiento con identificadores de llamada coincidentes, cifras de «este mes», «últimos 30 días» y «todo el registro» frente al registro, ajustes de minutos (positivo y negativo) volcados por empresa, y persistencia tras reiniciar. El «almacenamiento reutilizable» es un volcado SQL del registro de cada empresa y de su medición, restaurado en la pila reiniciada (el arnés reconstruye plano de control y empresas en cada arranque).

### Reinicio solo de la aplicación (sin restaurar)

La demo local no permite reiniciar únicamente el proceso de aplicación conservando el mismo MySQL: el arnés (`server/elephantStack.testkit.ts`) reconstruye en cada arranque el registro, las claves, los operadores en memoria y las empresas, de modo que una empresa nueva siempre parte vacía. Por eso la persistencia automática se cubre con una prueba de integración sobre el mismo MySQL (`zadarma.e2e.mysql.test.ts`, «reinicio SOLO de la aplicación…»): se siembran y resuelven, por los routers reales y con el mismo identificador de llamada en dos empresas, una resolución al alza (+65 s) y otra a la baja (−100 s); se vuelca la medición; se cierran servidor, resolutor de empresas y pools y se arrancan otros nuevos (puerto distinto) **sin restaurar, resembrar ni reinyectar** nada; y se comprueba que las cifras de los tres periodos, el rastro (motivo, quién, efecto), la medición volcada y el aislamiento son idénticos y que repetir la resolución sigue rechazado. Límite: es una prueba de integración por HTTP/tRPC, no de navegador; la comprobación por navegador de la persistencia sigue siendo la de la restauración de volcado descrita arriba.
