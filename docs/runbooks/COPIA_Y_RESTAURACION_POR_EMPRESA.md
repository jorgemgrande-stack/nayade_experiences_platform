# Migrar y volver atrás empresa por empresa

Flujo `deploy-elephant-source.yml`, rama `integration/elephant-source`, `confirm` igual al entorno y `commit` fijado.
En production, `migraciones-aplicar`, `migraciones-copias` y `migraciones-restaurar` pasan por el entorno protegido.

## Aplicar

| Paso | Acción (`only=<empresa>`) | Qué hace |
|---|---|---|
| 1 | `migraciones-simulacion` | Lista lo pendiente. No escribe |
| 2 | `migraciones-aplicar` | Copia cifrada de ESA empresa → la restaura en una base desechable y compara filas, CHECKSUM y triggers → la borra → migra → verifica el esquema desde 0106. Anota `copiaPrevia` |
| 3 | `verificar-migraciones` y `conciliacion-pagos` | Solo lectura |

- Sin `only`, con más de una empresa o con un nombre desconocido no se aplica nada. La empresa elegida es el piloto.
- Si la copia o su comprobación fallan, la empresa no se toca.
- Las publicaciones ordinarias con migraciones **ya no migran en bloque** en production: si queda alguna empresa pendiente, se
  detienen antes de desplegar código; se migran una a una y se repite la publicación. En el entorno de pruebas «live» sí se
  aplica en bloque (`--entorno-de-pruebas`), también con copia por empresa.
- Las copias previas viven en `pre-migration/<empresa>/` del almacenamiento de copias. La retención no las toca (no figuran
  en el inventario) y nada las borra: se retiran a mano cuando Dirección lo decida.

## Qué se comprueba de una copia restaurada

Al copiar se toma la «huella» del origen dentro de la misma lectura que el volcado; al restaurar se vuelve a leer y se
compara (`restoreChecks.ts`). Cualquier diferencia deja la verificación en `ok:false` con el objeto y el motivo.

| Comprobación | Cómo |
|---|---|
| Volcado íntegro | Firma del manifiesto y SHA-256 del objeto y del volcado |
| Tablas, filas | Nombres (faltan o sobran) y recuento |
| Contenido (acentos, eñes, €, binarios) | `CHECKSUM TABLE` y SHA-256 de los bytes de cada fila, sin depender del orden |
| Columnas, tipos, defaults, charset y collation | `information_schema.COLUMNS` y `SHOW CREATE TABLE` normalizado |
| Base y tablas | Charset y collation por defecto, motor, opciones y comentario |
| Índices | Definición; además cada índice se recorre y cubre todas las filas |
| PK, FK, UNIQUE, CHECK | `information_schema` (reglas, texto del CHECK y si se aplica) |
| Integridad referencial | Filas huérfanas por clave foránea, igual que en el origen |
| Autoincrementales | Mismo siguiente valor y por encima del máximo guardado |
| Disparadores | Cuerpo, momento, orden, `sql_mode`, charset y collation |
| Vistas, rutinas, eventos | La copia no los incluye: si el origen los tiene, la verificación falla |
| Compatibilidad con el programa | Lectura de las columnas que declara cada tabla y totales por estado, mismo resultado que en el origen |

La base restaurada de una empresa (`restore-tenant`) se comprueba además aislada (`isolation` en el informe): ninguna
empresa del registro la tiene como activa, sin eventos, rutinas ni vistas, sin claves ni disparadores que salgan de ella,
sin conexiones ni permisos de otros usuarios. La contraseña de su usuario no se guarda.

El informe del flujo da `metrics` (volcado, huella, descarga, restauración y verificación en ms; bytes de la copia, del
volcado y de las bases) y `verification.checks` (solo recuentos). La copia previa deja la misma línea
(`pre_migration_copy_verified`). Las copias anteriores a esta versión no tienen huella: `checks: null`.

## Si algo falla

1. Parar. No seguir con otra empresa y no repetir a ciegas: un fichero con varias sentencias puede haber quedado a medias.
2. Lo primero es **no restaurar**: las migraciones solo añaden y el programa anterior funciona con el esquema nuevo. Se corrige
   hacia delante. Así no se pierde nada.
3. Para consultar datos anteriores: `migraciones-copias` y `migraciones-restaurar` con `copia=<copiaPrevia>`. Crea una base
   **nueva**, no cambia la empresa y dice en `seperderiaAlConmutar` qué filas posteriores a la copia no estarían en ella.

## Qué se perdería al conmutar

Cambiar la empresa a la copia pierde todo lo escrito después: cobros registrados, reservas, facturas, avisos pendientes de
enviar y mensajes. No se fusionan solos (mezclar dos bases a mano no es seguro). Los cobros siguen existiendo en Stripe o
Redsys, pero no todos los avisos se reenvían: Redsys puede no repetirlos.

El flujo **no puede conmutar** (`--switch` sigue prohibido en las órdenes permitidas). La orden
`restore-tenant <empresa> --pre-migration <copia> --apply --switch` solo conmuta si además se le indica
`--accept-loss <n>` con el número exacto de filas que se perderían; si no puede calcularlo, `--accept-loss desconocida`.
Antes hay que detener la empresa (web, avisos de pasarelas y tareas): lo escrito entre el cálculo y el cambio no se cuenta.
La base anterior no se borra: lo posterior a la copia se puede extraer de ella.

## Límites

- La copia es de la base de la empresa. No incluye registro, CRM ni ficheros (van en el trabajo programado).
- Se guarda solo en el almacenamiento primario (no se replica al secundario).
- No se ejecutan escrituras en la base restaurada: el comportamiento de los disparadores se acredita por su definición.
- La huella vuelve a leer todas las tablas al copiar: la copia tarda aproximadamente el doble que solo el volcado.
- La verificación del esquema (`verify-tenant-schema`) comprueba tablas, columnas, índices, restricciones y reglas; del tipo, solo la longitud de texto.

## Migraciones retenidas (`-- held:`)

Ningún ejecutor (tampoco `migrate.ts`), ni el control de pendientes ni la verificación del esquema las exigen o aplican. Solo entran con `migrate-tenants --include-held <id> --only <empresa>` (una sola empresa, también en «live»), con la misma copia previa; `verify-tenant-schema --include-held <id>` las exige. Una vez anotada en el historial de una empresa, se verifica como cualquier otra. La lista de órdenes admitidas del workflow no incluye `--include-held`: la 0119 se aplica con su propio flujo (abajo).

## Recuperación de pagos (0119 y `PAYMENT_RECOVERY_TENANTS`)

Workflow «Despliegue Elephant Source», siempre UNA empresa en `only` y `confirm` = nombre del entorno.

| Orden | Acción | Qué hace |
|---|---|---|
| 0 | `recuperacion-copia-ensayo` | Antes de migrar: copia la empresa, la restaura en una base NUEVA (sin conmutar) con la verificación profunda y el aislamiento, e informa de copia, comprobaciones, tiempos y espacio. **La base restaurada (`es_<empresa>_r<fecha>`) y su usuario se conservan para inspección**; se retiran a mano |
| 1 | `recuperacion-migracion-simulacion` | Solo lectura: identidad de la base, dependencias (0106-0118), estado de la 0119 y qué aplicaría |
| 2 | `recuperacion-migracion-aplicar` | Repite las comprobaciones, copia la empresa, la restaura en una base desechable y la compara, aplica solo la 0119 y verifica las dos tablas |
| 3 | `recuperacion-estado` | Solo lectura: interruptor, esquema, avisos y efectos por estado e historial |
| 4 | `recuperacion-activar` | Exige esquema completo, añade la empresa a `PAYMENT_RECOVERY_TENANTS` (core) y redespliega la misma imagen |
| 5 | `recuperacion-desactivar` | La quita de la lista y redespliega. No borra nada: avisos y efectos pendientes esperan a la reactivación |

- **Production:** el ensayo de copia, aplicar y activar solo se admiten para `big-elephant` (piloto autorizado el 28/12). Para cualquier otra empresa se rechazan en el flujo, en la lista de órdenes y en el programa: solo simulación y estado.
- **Parada:** historial y tablas que no cuadran, huella distinta, dependencia sin aplicar, base que no es la de la empresa u otra ejecución en curso. No se corrige solo. Una aplicación cortada (tablas idénticas y vacías, sin historial) sí se completa al repetir.
- **Historial:** `tenant_events` del registro (`payment_recovery.*`).
- **Desactivada:** los avisos nuevos siguen el camino de siempre; las filas pendientes se conservan. Los efectos con fecha límite pueden quedar «fuera de plazo» al reactivar.
- La lista nunca admite `*` desde el flujo; si alguien lo puso a mano, activar y desactivar se niegan.
