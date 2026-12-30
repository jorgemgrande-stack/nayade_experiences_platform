# ES-047 · puntos de ruptura del sitio: alcance real, límite de Tailwind y ruta de migración

## Qué respetan los cortes del sitio (`site_breakpoints`, `shared/studio/siteBreakpoints.ts`)
Todo CSS y toda lógica de dispositivo que genera o decide Studio: `DEVICE_MEDIA` (tipografía, espaciado, altura, encuadre por dispositivo), `boxModel`, `buttonPrecision`, `parts`, `CHROME_MEDIA` (cabecera/pie avanzados), visibilidad por dispositivo (`style.hideOn` pasa a CSS propio cuando los cortes no son los de siempre), `useDeviceKind`, el runtime de interacciones (`IxRuntime`), efectos (`useEffectsRuntime`), `ProCarousel`, el vídeo de fondo del aspecto, las imágenes de móvil (`<source media>`) y el botón flotante de WhatsApp. Sin ajuste valen 768/1024 y el CSS/HTML son idénticos a los de antes.

## Qué NO se mueve y por qué (causa técnica exacta)
Las clases `md:` (768 px) y `lg:` (1024 px) de Tailwind, usadas en cientos de sitios del renderizador (`PageBlocksView.tsx` y componentes: columnas `md:grid-cols-*`, menús, paddings `md:py-*`, `max-md:hidden` de bloques sin cortes propios). Tailwind las compila en tiempo de construcción a `@media (min-width:768px)` dentro del CSS estático global; un valor por sitio solo conocido en ejecución no puede cambiar una hoja ya compilada, y las páginas de todas las empresas comparten esa hoja. Por eso un sitio con cortes propios sigue cambiando sus columnas y menús de plantilla a 768/1024.

## Ruta de migración (no hecha: reescribe el renderizador)
1. Definir los cortes como variables CSS por sitio (`--bp-tablet`, `--bp-desktop`) y migrar `md:`/`lg:` a contenedores/variantes basadas en ellas (container queries o utilidades generadas con `@custom-media`/propiedades registradas) por familias de componentes, empezando por columnas de sección y cabecera.
2. Sustituir las clases fijas por utilidades `qs-md:`/`qs-lg:` que generen su CSS desde los cortes del sitio en `StyleFrame` (como ya hace `visibilityCss`).
3. Prueba de regresión visual por familia con los cortes por defecto (debe ser idéntica) antes de abrir la opción a las empresas.

## Registro histórico de ES-048
Vive en `localStorage` del navegador (30 entradas, solo cifras). Basta para «registro histórico de comparaciones» de un diseñador, pero no se comparte entre personas ni dispositivos. Compartirlo exigiría una migración (NO creada): tabla `studio_ref_compare_log(id, company/tenant, user_id, created_at, device, title, match_percent, different_px, total_px, tolerance, regions, excluded, findings)`, con índice por `created_at`, borrado a los 180 días y permiso de lectura de edición. Sin imágenes.
