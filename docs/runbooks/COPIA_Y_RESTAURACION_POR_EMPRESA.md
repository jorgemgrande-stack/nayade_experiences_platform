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
- La verificación del esquema comprueba tablas, columnas, índices, restricciones y reglas; del tipo, solo la longitud de texto.

## Migraciones retenidas (`-- held:`)

Ningún ejecutor (tampoco `migrate.ts`), ni el control de pendientes ni la verificación del esquema las exigen o aplican. Solo entran con `migrate-tenants --include-held <id> --only <empresa>` (una sola empresa, también en «live»), con la misma copia previa; `verify-tenant-schema --include-held <id>` las exige. Una vez anotada en el historial de una empresa, se verifica como cualquier otra. La lista de órdenes admitidas del workflow no incluye `--include-held`: aplicarla en production requiere añadirlo expresamente.
