#!/usr/bin/env bash
# MySQL efímero para las pruebas del CI, en el mismo runner que las ejecuta, con varios proveedores de la MISMA imagen.
# Uso: mysql-efimero.sh <8.0|8.4> <base de datos>   (usuario root / ci_only en 127.0.0.1:3306)
#
# Sustituye a `services:`: allí la descarga falla antes del primer paso y no hay forma de cambiar de proveedor.
# Solo se cambia de proveedor ante fallos de DESCARGA (cuota, red, registro caído o sin la imagen). Un fallo de
# integridad, de configuración o de arranque termina el trabajo: no se disfraza de incidencia del registro.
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
TIEMPO_SALUD="${MYSQL_TIEMPO_SALUD:-180}"
NOMBRE="${MYSQL_CONTENEDOR:-ci-mysql}"

resumen() { echo "$1"; [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "$1" >> "${GITHUB_STEP_SUMMARY}"; }

# integridad | configuracion -> se aborta; cuota | ausente | autenticacion -> siguiente proveedor; red -> reintento
clasificar() {
  if grep -qiE 'digest verification|verification failed|does not match|mismatch' "$1"; then echo integridad
  elif grep -qiE 'invalid reference format|cannot connect to the docker daemon|permission denied|no space left' "$1"; then echo configuracion
  elif grep -qiE 'toomanyrequests|data limit exceeded|rate limit|rate exceeded' "$1"; then echo cuota
  elif grep -qiE 'manifest unknown|not found|name unknown' "$1"; then echo ausente
  elif grep -qiE 'unauthorized|authentication required|denied' "$1"; then echo autenticacion
  else echo red
  fi
}

ERR="$(mktemp)"
trap 'rm -f "${ERR}"' EXIT
IMAGEN=""
PROVEEDOR=""
FALLOS=""
T0=$(date +%s)
for REGISTRO in ${REGISTROS}; do
  CANDIDATA="${REGISTRO}/mysql@${DIGEST}"
  for INTENTO in $(seq 1 "${INTENTOS}"); do
    echo "Descargando ${CANDIDATA} (intento ${INTENTO}/${INTENTOS})"
    RC=0
    timeout "${TIEMPO_PULL}" docker pull --quiet "${CANDIDATA}" 2>"${ERR}" || RC=$?
    if [ "${RC}" -eq 0 ]; then IMAGEN="${CANDIDATA}"; PROVEEDOR="${REGISTRO}"; break 2; fi
    cat "${ERR}"
    if [ "${RC}" -eq 124 ]; then CAUSA=tiempo; else CAUSA="$(clasificar "${ERR}")"; fi
    echo "::warning title=MySQL: fallo de descarga::${REGISTRO}: ${CAUSA} (código ${RC})"
    FALLOS="${FALLOS} ${REGISTRO}=${CAUSA}"
    case "${CAUSA}" in
      integridad | configuracion) echo "::error::Fallo de ${CAUSA}: no se prueba otro proveedor"; exit 1 ;;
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
docker run -d --name "${NOMBRE}" -p 3306:3306 -e MYSQL_ROOT_PASSWORD=ci_only -e MYSQL_DATABASE="${BASE}" "${IMAGEN}" >/dev/null

# Salud por TCP: el servidor temporal de inicialización no escucha en red
FIN=$(($(date +%s) + TIEMPO_SALUD))
until docker exec "${NOMBRE}" mysqladmin ping -h127.0.0.1 -uroot -pci_only >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "${FIN}" ]; then
    docker logs --tail 50 "${NOMBRE}" || true
    docker rm -fv "${NOMBRE}" >/dev/null 2>&1 || true
    echo "::error title=MySQL no arrancó::La imagen se descargó de ${PROVEEDOR} pero no respondió en ${TIEMPO_SALUD}s"
    exit 1
  fi
  sleep 3
done
SERVIDOR="$(docker exec "${NOMBRE}" mysql -h127.0.0.1 -uroot -pci_only -N -e 'select version()' 2>/dev/null | tr -d '\r')"
case "${SERVIDOR}" in
  "${VERSION}".*) ;;
  *) echo "::error::Versión inesperada: ${SERVIDOR} (se pedía ${VERSION})"; docker rm -fv "${NOMBRE}" >/dev/null 2>&1 || true; exit 1 ;;
esac
resumen "MySQL ${SERVIDOR} desde ${PROVEEDOR} (${DIGEST:0:19}…) en $(($(date +%s) - T0))s.${FALLOS:+ Fallos previos:${FALLOS}}"
