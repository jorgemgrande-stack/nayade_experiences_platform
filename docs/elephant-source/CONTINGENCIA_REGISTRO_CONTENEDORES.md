# Contingencia: indisponibilidad del registro de contenedores en CI

## Qué pasó (16/12/2026)
La descarga de `mysql:8.0` y `mysql:8.4` desde Docker Hub fallaba en los runners de GitHub Actions con
`authentication required - incorrect username or password`, antes de ejecutar ninguna prueba. El workflow no usa credenciales de Docker Hub, así que el fallo no dependía de nuestros secretos.

## Segunda incidencia y proveedor vigente (26/12/2026)
Amazon ECR Public respondió `toomanyrequests: Data limit exceeded` en «Initialize containers». AWS limita las descargas sin autenticar a 500 GB al mes **por IP de origen** (no ampliable) y los runners de GitHub usan IPs de salida compartidas: la cuota agotada no es de nuestra cuenta.

Los servicios MySQL de `ci.yml` y `suite-completa.yml` usan ahora **`mirror.gcr.io/library/mysql`**, con los mismos digest. Verificado desde runners de GitHub (run 51989778338): descarga, digest, `linux/amd64`, arranque y consulta de 8.0.46 y 8.4.13 en mirror.gcr.io y Docker Hub; en la misma ejecución ECR Public falló al descargar 8.0.

mirror.gcr.io es una caché de Docker Hub sin garantía de permanencia: si deja de tener un digest, se pasa a `docker.io/library/mysql` (mismo digest).

## Contingencia automática (desde 26/12/2026)
Los trabajos con base de datos ya no usan `services:` (la descarga ocurría antes del primer paso, sin alternativa posible). Ejecutan `scripts/ci/mysql-efimero.sh <8.0|8.4> <base>` en el mismo runner que las pruebas:

- Proveedores, por orden: `mirror.gcr.io/library`, `docker.io/library`, `public.ecr.aws/docker/library`. Siempre por digest.
- Cuota, imagen ausente o autenticación: pasa al siguiente. Red o tiempo agotado: un reintento y pasa al siguiente.
- Integridad, configuración de Docker, plataforma, versión o arranque: falla sin probar otro proveedor.
- El resumen del trabajo dice qué proveedor sirvió y qué falló antes. Si ninguno entrega la imagen, el trabajo falla.
- Forzar otro orden (contingencia manual): variable `MYSQL_REGISTROS` en el paso.
- Pruebas: `server/ops.ciMysqlEfimero.test.ts`. Verificado en runners reales con indisponibilidad forzada (run 51991588369).
- Reversión: revertir la fusión; vuelven los `services:` con mirror.gcr.io.

Los pasos 2 y 3 de «Estrategia ante futuras caídas» quedan como recurso si fallan los tres.

## Solución aplicada el 16/12 (sustituida el 26/12)
Los servicios MySQL de `.github/workflows/ci.yml` usan Amazon ECR Public (`public.ecr.aws/docker/library/mysql`), el espejo de las imágenes oficiales de Docker, fijadas por digest:

| Versión | Digest (idéntico en Docker Hub y en ECR Public) |
|---|---|
| 8.0 | `sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b` |
| 8.4 | `sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac` |

Comprobación: `docker buildx imagetools inspect <registro>/mysql:<versión>` en ambos registros y comparar la línea `Digest`.

## Estrategia ante futuras caídas
1. **Diagnosticar** en «Initialize containers» del log: ¿fallo de autenticación, límite de descargas o red?
2. **Relanzar** una vez (`gh run rerun --failed`). Si cae en segundos con el mismo error, no insistir.
3. **Cambiar de registro**, en una PR aislada que solo toque la línea `image:`, por este orden: `mirror.gcr.io/library/…`, `docker.io/library/…`, `public.ecr.aws/docker/library/…`. Verificar antes que el digest coincide con el oficial.
4. **No** tocar pruebas, controles, permisos, secretos ni requisitos de publicación para sortear el fallo.
5. **Mantener el digest**: al actualizar versión menor, volver a comparar digest en ambos registros y actualizarlo en la misma PR.
6. Si caen todos los registros, esperar; no se publica con la validación bloqueante sin pasar.
7. `suite-completa.yml` usa el mismo proveedor y digest (ampliado en #1379 con autorización expresa). Revisión de workflows (16/12/2026): ninguna otra dependencia directa de las imágenes MySQL de Docker Hub.
