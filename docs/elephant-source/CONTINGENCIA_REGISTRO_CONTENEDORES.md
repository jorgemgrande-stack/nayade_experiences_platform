# Contingencia: indisponibilidad del registro de contenedores en CI

## Qué pasó (16/12/2026)
La descarga de `mysql:8.0` y `mysql:8.4` desde Docker Hub fallaba en los runners de GitHub Actions con
`authentication required - incorrect username or password`, antes de ejecutar ninguna prueba. El workflow no usa credenciales de Docker Hub, así que el fallo no dependía de nuestros secretos.

## Solución aplicada
Los servicios MySQL de `.github/workflows/ci.yml` usan Amazon ECR Public (`public.ecr.aws/docker/library/mysql`), el espejo de las imágenes oficiales de Docker, fijadas por digest:

| Versión | Digest (idéntico en Docker Hub y en ECR Public) |
|---|---|
| 8.0 | `sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b` |
| 8.4 | `sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac` |

Comprobación: `docker buildx imagetools inspect <registro>/mysql:<versión>` en ambos registros y comparar la línea `Digest`.

## Estrategia ante futuras caídas
1. **Diagnosticar** en «Initialize containers» del log: ¿fallo de autenticación, límite de descargas o red?
2. **Relanzar** una vez (`gh run rerun --failed`). Si cae en segundos con el mismo error, no insistir.
3. **Cambiar de registro**, en una PR aislada que solo toque la línea `image:`, por este orden: `public.ecr.aws/docker/library/…`, `mirror.gcr.io/library/…`. Verificar antes que el digest coincide con el oficial.
4. **No** tocar pruebas, controles, permisos, secretos ni requisitos de publicación para sortear el fallo.
5. **Mantener el digest**: al actualizar versión menor, volver a comparar digest en ambos registros y actualizarlo en la misma PR.
6. Si caen todos los registros, esperar; no se publica con la validación bloqueante sin pasar.
7. `suite-completa.yml` usa el mismo espejo y digest (ampliado en #1379 con autorización expresa). Revisión de workflows (16/12/2026): ninguna otra dependencia directa de las imágenes MySQL de Docker Hub.
