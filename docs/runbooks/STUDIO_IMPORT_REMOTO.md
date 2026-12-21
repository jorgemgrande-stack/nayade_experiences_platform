# Importación remota de contenidos de Elephant Studio

Procedimiento genérico (sin datos inéditos) para crear, como BORRADORES NUEVOS, las páginas de la empresa `big-elephant` a partir de
documentos JSON de importación (formato de `docs/studio/importacion.md`). Autorizado por Dirección el 21/12/2026.

## Garantías (fijas en el código, sin opción para cambiarlas)

- Empresa `big-elephant` y operador fijos. Ninguna entrada del flujo ni de la orden permite otra empresa u otro operador.
- Solo borradores nuevos. No existe ruta de publicación ni de sobrescritura; una página que ya existe y no creó la importación bloquea el lote sin tocarla.
- Simulación antes de escribir: cada acción que escribe ejecuta primero su simulación y exige además un ENSAYO previo correcto de la misma huella.
- Piloto Essential antes del resto (1 documento, exactamente 1 página creada, 0 errores, verificada). Lotes de hasta 8 fichas, cada una verificada
  individualmente; reanudación sin duplicados (estado por ficha e idempotencia del motor por slug y hash).
- No se toca lógica comercial, precios, catálogo, permisos de clientes ni funciones de Studio.

## Privacidad (el repositorio y el registro del flujo son PÚBLICOS)

- Documentos, estado e informes detallados viven CIFRADOS (`BACKUP_KEYS`) bajo `studio-import/big-elephant/` del bucket privado de copias de Railway, al que solo
  accede el servicio `restore-drill`. No hay artefactos de Actions, ni ficheros en el runner, ni credenciales en GitHub.
- El registro público muestra solo recuentos (páginas creadas, errores, omitidas, restantes), clases de problema, identificador de lote y huellas.
  Nunca títulos, textos, slugs, nombres de fichero ni URLs.
- Las credenciales (`REGISTRY_*`, `BACKUP_*`, `S3_*`) son variables del servicio en Railway; el servicio `restore-drill` ya hereda las del almacén por referencia
  (`esRailway.ts storage-fix`). El almacén de imágenes es el del Core (`S3_*`); sin él las imágenes se perderían.
- Fuente de los documentos (referencia por defecto de esta importación: rama `studio-import-migracion-21-12`, commit `2c46e9b92587827af3d9ebe9b53f19321d3b2448` (paquete v2), huella de documentos `61263138f935552b34b7a5ed7c7c71663564c297c7b51fe88faf7a107f4eec02`; solo referencia, sin contenido): repositorio PRIVADO `jorgemgrande-stack/bigelephant-web`, carpeta `studio-import-privado/` (ficheros `*.json`, uno por ficha o página;
  exactamente uno con «essential» en el nombre = piloto), leída a un commit concreto. El token (solo lectura de ese repositorio) se guarda como variable
  `STUDIO_IMPORT_GH_TOKEN` del servicio `restore-drill` en Railway, nunca en GitHub. Alternativa sin token: depositar los documentos cifrados en el prefijo privado por un
  mecanismo propio de Railway y omitir `preparar`.
- La huella cubre los BYTES de cada fichero tal cual están en el commit (sin normalizar saltos de línea, sin ruta ni carpeta; solo el nombre) y es la de `sha256sum *.json | LC_ALL=C sort -k2 | sha256sum`; calcúlela sobre el contenido del commit (checkout con LF, sin conversión CRLF de Windows), no sobre una copia de trabajo convertida. Reproducible en local: `cd carpeta && LC_ALL=C sha256sum *.json | LC_ALL=C sort -k2 | sha256sum`.

## Requisito previo

El servicio `restore-drill` debe correr en modo multiempresa (variable de modo de empresas del propio servicio, igual que `core`). La orden NO lo asigna: si el proceso no está en modo multiempresa, toda operación con la base falla cerrada («restore-drill no corre en modo multiempresa») sin escribir nada. Si falla, el Director o Jorge fijan esa variable en Railway (acción protegida) y se repite; `preparar`, `validar` y `estado` no dependen de ello.

## Pasos (workflow «Despliegue Elephant Source», entorno `production`, aprobación del revisor en cada ejecución)

Todas las acciones se lanzan con `confirm=production`. Orden:

1. `studio-import-preparar` con `fuente=<commit del repositorio privado>` y `expected_plan_hash=<huella de documentos autorizada>`: si la huella recalculada no coincide, falla sin copiar nada; si coincide, copia los documentos al prefijo privado y muestra recuento y huella de documentos.
2. `studio-import-validar`: validación conjunta (sin red ni BD).
3. `studio-import-ensayo`: ensayo general (descarga y compara, no escribe). Imprime `huellaEnsayo`: es la huella a autorizar.
4. `studio-import-piloto` con `expected_plan_hash=<huellaEnsayo>`: simulación + aplicación del piloto Essential.
5. Revisión humana del piloto en Studio; `studio-import-verificar` (misma huella).
6. `studio-import-lote` con `lote=1`, `2`, … (máx. 8 fichas por lote, mismo `expected_plan_hash`). Un error detiene el lote; repetir la misma acción reanuda sin duplicar.
7. `studio-import-estado` en cualquier momento (solo recuentos) y `studio-import-verificar` al final.

La huella cubre documentos + commit del código + empresa: si cambian los documentos o se publica otro commit, hay que repetir `preparar` y `ensayo`.

## Reversión

`studio-import-revertir` con `lote=piloto|todo|<n>` y `expected_plan_hash`: simula y retira SOLO las páginas creadas por el lote, que sigan en borrador y sin editar
a mano. Una página publicada, editada o ajena se deja y se cuenta como bloqueada (la acción falla). Los medios subidos permanecen (inocuos; sin referencia).
Tras revertir, la ficha puede volver a importarse.

## Diagnóstico

El informe detallado (por ficha, con causas) de cada ejecución queda cifrado en `studio-import/big-elephant/informes/`; solo es legible desde Railway.
Para depurar un documento sin salir del canal privado: validar en local con `pnpm exec tsx scripts/studio/import.ts batch validate <carpeta> --tenant big-elephant`.

## Dos ejecuciones protegidas (recomendado)

- A `studio-import-piloto-completo` (`fuente=bandeja` o commit del repositorio privado, `expected_plan_hash=<huella de documentos>`): preparar, validar, ensayo, piloto (simulación y aplicación) y verificación, en una sola orden. La huella del plan se calcula dentro con documentos + commit + empresa y se imprime como `huellaEnsayo`. Deja marcado el piloto como verificado con esa huella.
- Revisión humana del piloto en Studio (no es una acción).
- B `studio-import-lotes` (`expected_plan_hash=<huellaEnsayo de A>`): solo disponible si A dejó el piloto verificado con esa misma huella. Verifica el piloto, y por cada lote (hasta 8 fichas) simula, aplica y verifica cada ficha; se detiene ante el primer error y repetirla reanuda sin duplicar. Cierra con una verificación final.
- Las acciones sueltas (preparar, validar, ensayo, piloto, lote, verificar, revertir, estado) siguen disponibles.

## Canal alternativo sin token: bandeja privada

En vez de leer el repositorio privado (`STUDIO_IMPORT_GH_TOKEN`), los documentos pueden depositarse en el bucket privado de copias, en `<prefijo de copias>/studio-import/big-elephant/bandeja/` (la ruta exacta la imprime `studio-import-estado` mientras no hay paquete), con `fuente=bandeja`. `preparar` los lee, comprueba la huella, guarda la copia cifrada y borra los originales en claro de la bandeja. Quien deposita lo hace desde su sesión autenticada del panel de Railway (sin credenciales en ningún equipo).

## Segunda carpeta de la fuente privada (`--set=adicionales`)

Las acciones `studio-import-adicionales-{preparar,validar,ensayo,lotes,verificar,estado,revertir}` aplican el mismo procedimiento a una SEGUNDA carpeta del repositorio privado (`studio-import-privado-adicionales/`, solo `*.json` planos), sin tocar el piloto ni los lotes de la primera:

- Prefijo privado, paquete, huella de documentos, huella de plan (incluye el conjunto), estado, ensayos e informes PROPIOS (`studio-import/big-elephant/adicionales/…`); nada se comparte con la primera carpeta.
- Sin piloto: no hay documento Essential ni `piloto`/`piloto-completo`. El orden es `preparar` (fuente = commit, `expected_plan_hash` = huella de documentos), `validar`, `ensayo` (imprime `huellaEnsayo`), `lotes` (`expected_plan_hash` = `huellaEnsayo`), `verificar`, `estado`.
- `lotes` exige el ensayo correcto de esa huella, aplica los lotes en orden (hasta 8 fichas cada uno; simulación, aplicación y verificación por ficha), para ante el primer error y repetirla reanuda sin duplicar.
- `revertir` con `lote=todo` o el número de lote, y `expected_plan_hash`; solo retira borradores creados por esa carpeta y sin editar.
- Referencia de la importación vigente (solo parámetros, sin contenido): commit `2c46e9b92587827af3d9ebe9b53f19321d3b2448`, huella de documentos de esta carpeta `e858acaaabdcc5db1fea1e5dc73c934aced1a8911403a34e3f398b5d07b88c1e`.
- Mismas garantías: empresa y operador fijos, solo borradores nuevos (sin publicar ni sobrescribir), aprobación protegida en production, salida con recuentos y huellas únicamente.
