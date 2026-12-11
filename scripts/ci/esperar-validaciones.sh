#!/bin/sh
# Espera a que terminen las validaciones del commit que exige la puerta de production. No decide nada: la puerta
# (deploy-elephant-source.yml) las evalúa después con sus reglas de siempre. Por eso termina siempre bien: si se agota
# el plazo o GitHub no responde, decide la puerta, y si rechaza, avisa.
# Uso: esperar-validaciones.sh <sha>. Escribe superado=true si, mientras esperaba, entró un commit posterior en la rama:
# lo publica su propia publicación y publicar este podría devolver el CRM o la web a una versión anterior.
set -u
SHA="$1"
LIMITE="${ESPERA_MAX_SEGUNDOS:-4200}"
PAUSA="${ESPERA_PAUSA_SEGUNDOS:-60}"
NOMBRES='^(Validación previa|Suites del Core multiempresa|Secretos y ficheros sensibles) \(bloqueante\)$'
ESPERADO=0

while :; do
  if SIN_TERMINAR=$(gh api --paginate "repos/${GITHUB_REPOSITORY}/commits/${SHA}/check-runs?per_page=100&filter=latest" --jq '.check_runs[] | select(.status != "completed") | .name'); then
    PENDIENTES=$(printf '%s\n' "${SIN_TERMINAR}" | grep -E "${NOMBRES}" || true)
    if [ -z "${PENDIENTES}" ]; then break; fi
    echo "Validaciones en curso para ${SHA} (${ESPERADO} s): $(printf '%s' "${PENDIENTES}" | tr '\n' ' ')"
  else
    echo "No se pudo consultar GitHub (${ESPERADO} s); se reintenta"
  fi
  if [ "${ESPERADO}" -ge "${LIMITE}" ]; then
    echo "::warning title=Validación sin terminar::agotada la espera de ${LIMITE} s; decide la puerta de production"
    exit 0
  fi
  sleep "${PAUSA}"
  ESPERADO=$((ESPERADO + PAUSA))
done

if [ "${ESPERADO}" -gt 0 ]; then
  HEAD=$(gh api "repos/${GITHUB_REPOSITORY}/branches/integration/elephant-source" --jq .commit.sha) || HEAD=""
  if [ -n "${HEAD}" ] && [ "${HEAD}" != "${SHA}" ]; then
    echo "::notice title=Publicación superada::${SHA} ya no es el último de la rama (${HEAD}): lo publica su propia publicación"
    echo "superado=true" >> "${GITHUB_OUTPUT:-/dev/null}"
    exit 0
  fi
  echo "Validaciones terminadas tras ${ESPERADO} s"
fi
exit 0
