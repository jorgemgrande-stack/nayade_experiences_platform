#!/bin/sh
# Referencia anterior VERIFICADA para un lanzamiento manual (sin github.event.before): el antecesor más cercano de HEAD
# (línea principal) cuya suite completa se EJECUTÓ entera y en verde. No basta el estado del commit: se comprueba la
# ejecución que lo anotó, con las tres partes de MySQL y las unitarias en «success» (una omitida no cuenta).
# Imprime su SHA; ante cualquier duda no imprime nada y la selección valida todo.
# Si desde esa referencia cambiaron flujos, guiones, dependencias o esquema, la selección también valida todo.
# Uso: base-verificada.sh <sha de HEAD>   (necesita git con historial, GH_TOKEN y GITHUB_REF)
set -u
HEAD_SHA="$1"
[ "${GITHUB_REF:-}" = "refs/heads/integration/elephant-source" ] || exit 0
for S in $(git rev-list --first-parent --max-count=31 "${HEAD_SHA}" | tail -n +2); do
  ESTADO=$(gh api "repos/${GITHUB_REPOSITORY}/commits/${S}/status" --jq '[.statuses[] | select(.context == "elephant-source/suite-completa") | .state + " " + (.target_url // "")] | first // ""') || exit 0
  case "${ESTADO}" in
    "") continue ;;
    pending*) continue ;;
    "success "*) ;;
    # Un fallo (o algo inesperado) más reciente que el último verde: no se acota
    *) exit 0 ;;
  esac
  RUN=$(printf '%s' "${ESTADO}" | sed -n 's#^success .*/actions/runs/\([0-9][0-9]*\)$#\1#p')
  [ -n "${RUN}" ] || exit 0
  FLUJO=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN}" --jq '.path + " " + (.conclusion // "")') || exit 0
  case "${FLUJO}" in ".github/workflows/suite-completa.yml"*" success") ;; *) exit 0 ;; esac
  PARTES=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN}/jobs?filter=latest&per_page=100" --jq '[.jobs[] | select(.conclusion == "success" and ((.name | startswith("MySQL real (parte ")) or .name == "Pruebas sin base de datos"))] | length') || exit 0
  [ "${PARTES}" = "4" ] && echo "${S}"
  exit 0
done
