#!/usr/bin/env bash
# MySQL efímero para las pruebas del CI, en el mismo runner que las ejecuta, con varios proveedores de la MISMA imagen.
# Uso: mysql-efimero.sh <8.0|8.4> <base de datos>   (usuario root / ci_only en 127.0.0.1:3306)
#
# Sustituye a `services:`: allí la descarga falla antes del primer paso y no hay forma de cambiar de proveedor.
# Solo se cambia de proveedor ante fallos de DESCARGA reconocidos (cuota, red, tiempo, autenticación o sin la imagen).
# Un fallo de integridad, de configuración, de arranque o NO RECONOCIDO termina el trabajo: no se disfraza de incidencia
# del registro.
#
# Peor caso: 420 s de descargas (todas las alternativas) + 60 s de creación + 180 s de arranque + comprobaciones: unos
# 12 minutos, y falla.
set -euo pipefail

VERSION="${1:?falta la versión (8.0|8.4)}"
BASE="${2:?falta el nombre de la base de datos}"
case "${VERSION}" in
  8.0) DIGEST=sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b ;;
  8.4) DIGEST=sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac ;;
  *) echo "::error::Versión de MySQL sin digest fijado: ${VERSION}"; exit 2 ;;
esac
# El orden es el de docs/elephant-source/CONTINGENCIA_REGISTRO_CONTENEDORES.md
REGISTROS="${MYSQL_REGISTROS:-mirror.gcr.io/library docker.io/library public.ecr.aws/docker/library}"
INTENTOS="${MYSQL_INTENTOS:-2}"
ESPERA="${MYSQL_ESPERA_SEGUNDOS:-10}"
TIEMPO_PULL="${MYSQL_TIEMPO_PULL:-180}"
TIEMPO_DESCARGAS="${MYSQL_TIEMPO_DESCARGAS:-420}" # tope de TODAS las descargas, con sus reintentos
TIEMPO_SALUD="${MYSQL_TIEMPO_SALUD:-180}"
NOMBRE="${MYSQL_CONTENEDOR:-ci-mysql}"

resumen() { echo "$1"; [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "$1" >> "${GITHUB_STEP_SUMMARY}"; }

# integridad | configuracion | desconocido -> se aborta; cuota | ausente | autenticacion -> siguiente proveedor;
# red -> un reintento. Lo que no se reconoce NO se supone que sea la red.
clasificar() {
  if grep -qiE 'digest verification|verification failed|does not match|mismatch' "$1"; then echo integridad
  elif grep -qiE 'invalid reference format|cannot connect to the docker daemon|permission denied|no space left|no matching manifest' "$1"; then echo configuracion
  elif grep -qiE 'toomanyrequests|too many requests|(status|code)[^0-9]{0,12}429|data limit exceeded|rate limit|rate exceeded' "$1"; then echo cuota
  elif grep -qiE 'manifest unknown|manifest for .* not found|name unknown|: not found|repository does not exist' "$1"; then echo ausente
  elif grep -qiE 'unauthorized|authentication required|access denied|requested access to the resource is denied' "$1"; then echo autenticacion
  elif grep -qiE 'timeout|timed out|deadline exceeded|connection (refused|reset)|no such host|temporary failure|network is unreachable|unexpected EOF|[: ]EOF$|(status|code)[^0-9]{0,12}50[0234]|50[0234] (internal|bad gateway|service unavailable|gateway)|service unavailable|internal server error|bad gateway' "$1"; then echo red
  else echo desconocido
  fi
}

ERR="$(mktemp)"
ARRANCADO=""
LISTO=""
# Si algo falla después de crear el contenedor, no se deja atrás
limpiar() {
  rm -f "${ERR}"
  [ -z "${ARRANCADO}" ] || [ -n "${LISTO}" ] || docker rm -fv "${NOMBRE}" >/dev/null 2>&1 || true
}
trap limpiar EXIT
IMAGEN=""
PROVEEDOR=""
FALLOS=""
T0=$(date +%s)
for REGISTRO in ${REGISTROS}; do
  CANDIDATA="${REGISTRO}/mysql@${DIGEST}"
  for INTENTO in $(seq 1 "${INTENTOS}"); do
    QUEDA=$((T0 + TIEMPO_DESCARGAS - $(date +%s)))
    [ "${QUEDA}" -gt 0 ] || { echo "::error title=MySQL no disponible::Agotados los ${TIEMPO_DESCARGAS}s de descarga:${FALLOS}"; exit 1; }
    PLAZO=$((QUEDA < TIEMPO_PULL ? QUEDA : TIEMPO_PULL))
    echo "Descargando ${CANDIDATA} (intento ${INTENTO}/${INTENTOS}, máximo ${PLAZO}s)"
    RC=0
    timeout "${PLAZO}" docker pull --quiet "${CANDIDATA}" 2>"${ERR}" || RC=$?
    if [ "${RC}" -eq 0 ]; then IMAGEN="${CANDIDATA}"; PROVEEDOR="${REGISTRO}"; break 2; fi
    cat "${ERR}"
    if [ "${RC}" -eq 124 ]; then CAUSA=tiempo; else CAUSA="$(clasificar "${ERR}")"; fi
    echo "::warning title=MySQL: fallo de descarga::${REGISTRO}: ${CAUSA} (código ${RC})"
    FALLOS="${FALLOS} ${REGISTRO}=${CAUSA}"
    case "${CAUSA}" in
      integridad | configuracion | desconocido) echo "::error::Fallo de tipo ${CAUSA}: no se prueba otro proveedor"; exit 1 ;;
      red | tiempo) [ "${INTENTO}" -lt "${INTENTOS}" ] && sleep $((ESPERA * INTENTO)) ;;
      *) break ;;
    esac
  done
done
[ -n "${IMAGEN}" ] || { echo "::error title=MySQL no disponible::Ningún proveedor entregó ${VERSION}@${DIGEST}:${FALLOS}"; exit 1; }

# Integridad y plataforma de lo descargado
docker image inspect "${IMAGEN}" --format '{{join .RepoDigests " "}}' | grep -Fq "@${DIGEST}" || { echo "::error::Integridad: la imagen de ${PROVEEDOR} no tiene el digest fijado"; exit 1; }
PLATAFORMA="$(docker image inspect "${IMAGEN}" --format '{{.Os}}/{{.Architecture}}')"
[ "${PLATAFORMA}" = "linux/amd64" ] || { echo "::error::Plataforma inesperada: ${PLATAFORMA}"; exit 1; }

docker rm -fv "${NOMBRE}" >/dev/null 2>&1 || true
ARRANCADO=1
# Solo en la interfaz local del runner: las pruebas conectan a 127.0.0.1
timeout 60 docker run -d --name "${NOMBRE}" -p 127.0.0.1:3306:3306 -e MYSQL_ROOT_PASSWORD=ci_only -e MYSQL_DATABASE="${BASE}" "${IMAGEN}" >/dev/null

# Salud por TCP: el servidor temporal de inicialización no escucha en red
FIN=$(($(date +%s) + TIEMPO_SALUD))
until timeout 10 docker exec "${NOMBRE}" mysqladmin ping -h127.0.0.1 -uroot -pci_only >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "${FIN}" ]; then
    docker logs --tail 50 "${NOMBRE}" || true
    echo "::error title=MySQL no arrancó::La imagen se descargó de ${PROVEEDOR} pero no respondió en ${TIEMPO_SALUD}s"
    exit 1
  fi
  sleep 3
done
# La conexión a la base de datos pedida, no solo al servidor
SERVIDOR="$(timeout 30 docker exec "${NOMBRE}" mysql -h127.0.0.1 -uroot -pci_only -N -e 'select version()' "${BASE}" 2>/dev/null | tr -d '\r')" ||
  { echo "::error::No se puede conectar a la base de datos ${BASE}"; docker logs --tail 50 "${NOMBRE}" || true; exit 1; }
case "${SERVIDOR}" in
  "${VERSION}".*) ;;
  *) echo "::error::Versión inesperada: ${SERVIDOR} (se pedía ${VERSION})"; exit 1 ;;
esac
LISTO=1
resumen "MySQL ${SERVIDOR} desde ${PROVEEDOR} (${DIGEST:0:19}…) en $(($(date +%s) - T0))s.${FALLOS:+ Fallos previos:${FALLOS}}"
