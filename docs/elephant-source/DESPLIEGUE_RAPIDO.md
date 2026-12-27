# Despliegue rápido de Elephant Source

## Interruptor
Variable de repositorio de GitHub Actions `ES_VALIDACION` (Settings › Secrets and variables › Actions › Variables).

| Valor | Efecto |
|---|---|
| sin definir | Circuito de siempre: no cambia nada |
| `rapida` | Validación previa antes de publicar y suite completa en segundo plano |

Volver atrás: borrar la variable. Es el único ajuste necesario: no cambia protecciones de rama (hoy no hay) ni permisos de Railway.

## Antes de publicar (`ES_VALIDACION = rapida`)
Railway espera todas las ejecuciones de Actions del commit («Wait for CI»): un fallo omite el despliegue y un trabajo omitido no bloquea.

- **Siempre:** secretos y ficheros sensibles; control de pausa por la suite completa.
- **Código:** migraciones verificadas, tipos sin errores nuevos, compilación, suites unitarias obligatorias (las de hoy), pruebas que importan o leen lo cambiado y, de MySQL, las afectadas.
- **Zonas con comportamiento fijo** (`scripts/ci/seleccion-pruebas.mjs`): la venta online exige el bloqueo de la venta de prueba y el circuito de checkout.
- **Impacto incierto** (migraciones, esquema, dependencias, flujos, scripts, arranque, autenticación, más de 80 ficheros, selección fallida): además, todas las pruebas con MySQL. En ese caso la espera es la de hoy.
- **Solo documentación:** nada que compilar.
- `vitest related` se ejecuta como información: el resto del repositorio tiene fallos previos.

## MySQL de las pruebas y lanzamiento a mano (26/12/2026)
- MySQL se prepara con `scripts/ci/mysql-efimero.sh` (ver CONTINGENCIA_REGISTRO_CONTENEDORES.md) y solo cuando se va a probar algo: no en un árbol ya validado ni en cambios solo de documentación.
- La baseline de esquema (informativa) queda omitida si el cambio no toca `db/`, `drizzle/`, `scripts/`, `.github/` ni las dependencias.
- `gh workflow run ci.yml`: compara con el antecesor más cercano que tenga la suite completa en verde (`scripts/ci/base-verificada.sh`). Sin ese antecesor, o con un fallo posterior a él, valida todo. Para forzarlo: `-f completa=true`.

## Control por commit
- La publicación exige, para el SHA exacto, `elephant-source/live = success` y los trabajos en verde de ESE SHA. Si la suite bloqueante quedó omitida en él, exige «Validación previa (bloqueante)». Pendiente, ausente o de otro commit no valen.
- La validación de un PR solo se reutiliza al fusionar si el árbol es idéntico (`elephant-source/validacion-previa`), también en fusiones comprimidas.
- Hallazgo (03/12): en el circuito actual la reutilización (`arbol-probado`) solo reconoce fusiones con dos padres. Una fusión comprimida repite la suite completa (#1167): con el circuito actual, fusionar siempre sin comprimir.

## Suite completa en segundo plano (`.github/workflows/suite-completa.yml`)
- No se dispara con el push. Arranca cuando Railway confirma el despliegue en live (evento `deployment_status`).
- Pruebas obligatorias unitarias, **todas** las pruebas sin base de datos repartidas en 2 máquinas y todas las de MySQL repartidas en 3. Anota `elephant-source/suite-completa` en el mismo SHA.

## Si falla
- Se abre una incidencia con el commit, la ejecución y la última versión enviada a production.
- Quedan pausadas la validación de las fusiones siguientes (Railway no las despliega) y la publicación en production. El mensaje indica el primer commit que falló, el último verde y los intermedios sin resultado.
- Solo se publica la corrección o reversión que declare `Corrige-suite: <sha>` en su mensaje; su propia suite decide si se reanuda.
- Las publicaciones protegidas conservan su aprobación.

## Pruebas de aceptación en live (pendientes de ejecutar)
1. Fallo provocado en la validación previa: live sigue sirviendo el commit anterior.
2. Commit válido: Railway publica con la suite completa pendiente o en curso.
3. Lanzar la suite a mano mientras Railway despliega, para ver si vuelve a bloquear.
4. Un cambio sencillo y uno equivalente al #1167, con tiempos.
