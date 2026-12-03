#!/bin/sh
# Reúne el resultado de la suite completa de los últimos commits de la rama y pasa el control de pausa.
# Uso: suite-estado.sh <sha que se quiere publicar>. Si la API falla, falla (no se publica a ciegas).
set -eu
R="${GITHUB_REPOSITORY}"
ACTUAL="$1"
COMMITS=$(gh api "repos/${R}/commits?sha=integration/elephant-source&per_page=15" --jq '.[] | .sha')
{
  printf '{"actual":'
  gh api "repos/${R}/commits/${ACTUAL}" --jq '{sha: .sha, message: .commit.message}'
  printf ',"commits":['
  SEP=""
  for S in ${COMMITS}; do
    [ "${S}" = "${ACTUAL}" ] && continue
    SUITE=$(gh api "repos/${R}/commits/${S}/status" --jq '[.statuses[] | select(.context == "elephant-source/suite-completa") | .state] | first // ""')
    MSG=$(gh api "repos/${R}/commits/${S}" --jq '.commit.message | @json')
    printf '%s{"sha":"%s","suite":"%s","message":%s}' "${SEP}" "${S}" "${SUITE}" "${MSG}"
    SEP=","
  done
  printf ']}'
} > "${RUNNER_TEMP:-/tmp}/suite-estado.json"
node scripts/ci/suite-gate.mjs < "${RUNNER_TEMP:-/tmp}/suite-estado.json"
