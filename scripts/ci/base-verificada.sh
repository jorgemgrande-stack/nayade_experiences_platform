#!/bin/sh
# Referencia anterior VERIFICADA para un lanzamiento manual (sin github.event.before): el antecesor más cercano de HEAD
# (línea principal) con la suite completa en verde. Imprime su SHA; si no hay ninguno o la API falla, no imprime nada y
# la selección valida todo.
# Uso: base-verificada.sh <sha de HEAD>   (necesita git con historial y GH_TOKEN)
set -u
HEAD_SHA="$1"
for S in $(git rev-list --first-parent --max-count=31 "${HEAD_SHA}" | tail -n +2); do
  ESTADO=$(gh api "repos/${GITHUB_REPOSITORY}/commits/${S}/status" --jq '[.statuses[] | select(.context == "elephant-source/suite-completa") | .state] | first // ""') || exit 0
  case "${ESTADO}" in
    success) echo "${S}"; exit 0 ;;
    # Un fallo más reciente que el último verde: no se acota, se valida todo
    failure | error) exit 0 ;;
  esac
done
