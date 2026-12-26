# Línea base de GitHub Actions (19/12/2026 a 26/12/2026)

Medida antes de la contingencia automática, con `node scripts/ci/metricas-ci.mjs 2026-12-19 2026-12-26`.

| Medida | Línea base |
|---|---|
| Ejecuciones (con algún trabajo) | 6.343 (2.474) |
| Minutos de runner | 22.398 |
| Validación completa: espera mediana / máxima; minutos de runner (mediana) | 50,6 min / 106 min; 50 min (n=164) |
| Validación acotada: espera mediana / máxima; minutos de runner (mediana) | 6,7 min / 43 min; 7 min (n=359) |
| Preparación de MySQL: mediana / máximo | 27 s / 129 s (n=2.180) |
| Trabajos que se quedaron sin MySQL | 71 |
| Recuperaciones automáticas por proveedor | no existían |
| Commits con la CI repetida | 36 |
| CI lanzadas a mano | 21 |
| PR fusionadas: mediana de apertura a fusión | 100 min (n=287) |
| Fusión a live en verde: mediana | 9 min (n=102; solo los commits que superan live con su propio SHA) |

Coste: el repositorio es público y usa runners estándar de GitHub, que no facturan minutos.

## Seguimiento
La espera y el consumo se miden por ejecución: con la validación completa en tres máquinas, la espera es la de la última y los minutos, la suma de todas. Primera medida repartida (run 52008637821): 20 min de espera y unos 45 min de runner.

Repetir el 02/01/2027 con `node scripts/ci/metricas-ci.mjs 2026-12-27 2027-01-02` y comparar. `avisosDeProveedor` cuenta los fallos de descarga por proveedor que se resolvieron o no con otro.
Las incidencias de coordinación con Railway no salen de la API de forma fiable: se anotan aquí a mano.

- 26/12: db354cc8 — la CI falló por cuota de ECR, Railway marcó live como fallido y hubo que lanzar la CI a mano (validación completa).
