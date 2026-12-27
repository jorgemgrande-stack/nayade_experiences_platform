#!/usr/bin/env bash
# Lanza UNA acción del workflow «Despliegue Elephant Source» y espera a ESA ejecución, identificada sin ambigüedad.
# Uso: scripts/deploy/es-dispatch.sh <entorno> <acción> <SHA-completo-de-40> [empresa1,empresa2]
# Garantías (varias ventanas lanzan despliegues a la vez; «la última ejecución» NO sirve):
#  - toma el id de la ejecución de la URL que devuelve el propio `gh workflow run` (no de `gh run list --limit 1`);
#  - comprueba que el título de esa ejecución es exactamente «<acción> · <entorno> · <SHA>» (run-name del workflow) y que se lanzó desde integration/elephant-source;
#  - solo devuelve 0 si ESA ejecución termina en success; en cualquier otro caso devuelve distinto de 0 y NO hay que avanzar al paso siguiente.
set -euo pipefail
ENV="${1:?entorno (live|production)}"; ACTION="${2:?acción}"; SHA="${3:?SHA completo}"; ONLY="${4:-}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA incompleto: se exige el SHA completo de 40 caracteres" >&2; exit 2; }
ARGS=(-f "environment=$ENV" -f "action=$ACTION" -f "confirm=$ENV" -f "commit=$SHA")
[ -n "$ONLY" ] && ARGS+=(-f "only=$ONLY")
OUT="$(gh workflow run deploy-elephant-source.yml --ref integration/elephant-source "${ARGS[@]}" 2>&1)"
RUN_ID="$(printf '%s\n' "$OUT" | grep -oE 'actions/runs/[0-9]+' | head -1 | grep -oE '[0-9]+' || true)"
[ -n "$RUN_ID" ] || { echo "No se obtuvo el id de la ejecución lanzada: $OUT" >&2; exit 3; }
WANT="$ACTION · $ENV · $SHA"
for _ in $(seq 1 60); do
  J="$(gh run view "$RUN_ID" --json displayTitle,headBranch,status,conclusion --jq '[.displayTitle,.headBranch,.status,.conclusion]|@tsv')"
  TITLE="$(printf '%s' "$J" | cut -f1)"; BRANCH="$(printf '%s' "$J" | cut -f2)"; STATUS="$(printf '%s' "$J" | cut -f3)"; CONC="$(printf '%s' "$J" | cut -f4)"
  # Mientras la ejecución no ha arrancado, GitHub muestra el nombre del workflow en vez del run-name: se espera.
  [ "$TITLE" = "Despliegue Elephant Source" ] && [ "$STATUS" != "completed" ] && { sleep 10; continue; }
  [ "$TITLE" = "$WANT" ] || { echo "La ejecución $RUN_ID no es la pedida: «$TITLE» ≠ «$WANT»" >&2; exit 4; }
  [ "$BRANCH" = "integration/elephant-source" ] || { echo "Rama inesperada: $BRANCH" >&2; exit 5; }
  if [ "$STATUS" = "completed" ]; then echo "$ACTION $ENV $SHA run=$RUN_ID → $CONC"; [ "$CONC" = "success" ]; exit $?; fi
  sleep 20
done
echo "Tiempo agotado esperando la ejecución $RUN_ID" >&2; exit 6
