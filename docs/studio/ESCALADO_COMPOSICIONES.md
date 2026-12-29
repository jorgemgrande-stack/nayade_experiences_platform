# Escalado proporcional de composiciones responsive (BE-09)

Documentación técnica genérica de Elephant Studio. Sirve para cualquier composición de cualquier empresa; no contiene datos de clientes.

## Qué hace

Una sección (bloque contenedor) puede llevar la propiedad opcional `fit` (registro `shared/studio/blockExt.ts`). Con ella activa, el contenido (columnas, bloques con posición absoluta, imágenes, iconos, textos y la capa vectorial con sus conectores) se maqueta SIEMPRE a un ancho de diseño y se escala con `transform: scale()` por un único factor. Todo comparte el mismo sistema de coordenadas, así que ni nodos ni conectores se separan y se conserva la relación de aspecto. Sin `fit` el renderizado es idéntico al de siempre.

## Cálculo (`shared/studio/fit.ts`, función pura compartida por editor, vista previa y web)

`s = clamp(anchoRealDelContenedor / anchoDeDiseño, suelo, máx)`

- El ancho es el del propio componente (ResizeObserver en `client/src/components/site/FitFrame.tsx`), no el de la ventana: funciona dentro de columnas estrechas. Los puntos de cambio también se miden sobre ese ancho.
- Suelo = máx(escala mínima, texto mínimo / texto de diseño). Máximo por defecto 100 %.
- Disposición alternativa (usa el reparto apilado de tableta/móvil que ya existe): `alt = natural` (si la escala proporcional baja del suelo), `stack` (por debajo de un ancho) o un punto de cambio en modo «Disposición natural».
- Puntos de cambio (`pts`, hasta 6): «hasta N px» → ajustar, escala fija o disposición natural.
- `keep: false` escala solo el ancho.

## Persistencia

Clave `fit` en `BLOCK_EXT_KEYS`; saneado con `normalizeFit` en `server/_core/pageBlocks.ts`; fila publicada `_fit`. Solo se guarda activada (`on: true`).

## Editor

`VectorLayer` y `ComposeLayer` (arrastrar/redimensionar/flechas) dividen las medidas de pantalla por el factor (`data-fit-kx/ky` del marco), de modo que se edita cada elemento individualmente con la composición escalada.

## Agentes (ES-049)

`fit` es una propiedad de nivel de bloque: se lee en `propiedadesExtendidas` y se escribe con `modificar` → `cambios.propiedades.fit` (o se quita con `cambios.quitar: ["fit"]`), con el mismo saneado y permisos que el resto.

## Inspector

Pestaña Diseño, bloque Sección seleccionado, panel «Composición entre elementos», grupo «Escalado responsive» (en alemán «Responsive Skalierung»).

## Límites

- `transform` crea un bloque contenedor para descendientes `position: fixed`/sticky dentro de la composición (solo con escala distinta de 1).
- Las posiciones por dispositivo (`pos`) siguen el dispositivo de la ventana; el escalado actúa sobre lo que ese dispositivo define.
- Con el mínimo por encima de lo que cabe, el contenido puede desbordar en horizontal; use la disposición natural.
