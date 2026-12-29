# ES-048 fase 1: comparador visual de referencia (local)

Alcance: comparación 100 % en el navegador. Sin servidor, sin endpoint, sin captura de URL, sin dependencias nuevas, sin migraciones. Las imágenes se leen con `objectURL` + canvas y nunca se suben.

## Uso
Barra superior > «Referencia» > «Comparar con referencia». Se cargan dos imágenes (referencia y captura de Studio; PNG/JPG/WebP, máx. 8 MB) y se elige modo: lado a lado, superposición (opacidad), diferencia por píxel (tolerancia 0–50), deslizador (cortina) y parpadeo (intervalo 200–2000 ms). El informe HTML (un solo archivo, sin scripts, imágenes en data URL, CSP `default-src 'none'`) se descarga desde el mismo diálogo. La superposición ya existente (ES-031) no cambia.

Por qué la «captura de Studio» la aporta el usuario: rasterizar un iframe con fiabilidad sin librerías nuevas no es posible (el navegador no permite dibujar un iframe en un canvas), así que se compara contra una captura de pantalla.

## Metodología (código: `shared/studio/refCompare.ts`, función pura)
1. Normalización: ambas imágenes se reescalan (bilineal) al menor de los dos anchos, con tope de 1600 px y 12 Mpx; nunca se amplía. Aviso si la proporción alto/ancho difiere >2 %.
2. Píxel distinto: algún canal RGBA con |a−b| > tolerancia (0–50, por defecto 8). La zona que solo existe en una imagen (alto distinto) cuenta como distinta.
3. % de coincidencia = (total − distintos) / total, con dos decimales. El total usa el alto mayor.
4. Regiones: rejilla de celdas de 32 px; las celdas con diferencias contiguas (4 vecinos) forman una región cuyo recuadro es el de sus píxeles distintos. Se muestran las 5 mayores.

## Precisión
Objetivo: ≤ 2 px en geometría estática y > 99 % de coincidencia en comparaciones controladas. Las pruebas (`server/studioComparadorRef.test.ts`) verifican con imágenes sintéticas: localización de un rectángulo con error ≤ 2 px tras reescalar a la mitad, > 99 % tras reescalar y coincidencia exacta de píxeles y recuadros sin reescalado.

## Límites
- La precisión real depende de que ambas capturas se hagan al mismo ancho y zoom (100 %). Con anchos distintos, el reescalado introduce bordes suavizados: sube la tolerancia (10–20).
- Tipografías, antialiasing y compresión JPG generan diferencias leves; el PNG es más fiable.
- Imágenes muy altas se reducen (tope 12 Mpx) y pierden detalle fino.
- La región es una agrupación por rejilla: dos diferencias cercanas se funden en una.
- No hay captura automática del lienzo ni de URLs (ver `COMPARADOR_REFERENCIA_FASE2.md`).
- No verificado en navegador real por el autor de esta entrega: la lógica está probada con vitest; la interfaz hay que revisarla a mano.
