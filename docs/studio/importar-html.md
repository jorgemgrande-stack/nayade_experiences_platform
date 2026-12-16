# Elephant Studio: importar HTML como bloques editables

«Importar HTML» (al crear una página) e «Importar sección HTML» (en un borrador, pestaña Añadir) convierten HTML en bloques
nativos de Studio. Se pueden pegar o subir un `.html`. Antes de guardar nada se muestra una revisión.

**Garantías**

- El HTML se **lee como texto**: no se ejecutan scripts, no se cargan imágenes, hojas de estilo ni recursos externos y no se sigue ningún enlace.
- El análisis y la validación ocurren en el servidor (`importHtmlPreview`): cada bloque resultante pasa por `normalizeBlocks`, las mismas reglas que el guardado. Un bloque inválido no se importa y se avisa.
- Descartar la importación no cambia nada. Si falla el guardado, el borrador anterior queda intacto y se puede **reintentar sin duplicar** (en una página nueva solo se reintenta el guardado del borrador; en una sección se guarda primero en el servidor y solo después se actualiza el editor).
- La publicación sigue el flujo habitual de Studio y sus permisos (`adminProcedure`).

## Tabla de conversión

| HTML | Bloque de Studio | Nivel en la revisión |
|---|---|---|
| `h1`–`h3` (+ `p.lead/.subtitle` justo después) | Título (nivel, alineación, subtítulo) | Convertido |
| `h4`–`h6`, `p`, `ul`, `ol`, `blockquote`, `dl`, texto suelto, `strong/em/u/sup/sub/small`, `a` | Texto enriquecido (jerarquía, orden y formato básico) | Convertido |
| `img`, `picture`, `figure` + `figcaption` | Imagen (alt y pie) | Convertido; **revisión** si es externa, relativa sin URL base o sin alt; **sustitución** si es `data:` o sin dirección |
| `a.btn`, `a.button`, `a.cta`, `role="button"` | Botón (texto, destino, variante) | Convertido; revisión si el destino es relativo o inválido |
| Contenedor con 2–4 hijos y clase `row/columns/grid/flex/col-*` (o `display:flex/grid`) | Contenedor con columnas (reparto por `col-*` si es claro) | Convertido; revisión si el reparto se supuso |
| Rejilla ambigua (5+ hijos o reparto no soportado) | Contenido en orden, sin columnas | **Revisión**: composición pendiente |
| `table` | **Código HTML** (alternativa explícita: Studio no tiene bloque de tabla) | **Revisión**: se edita en el bloque (panel «Contenido»); no con el inspector visual |
| `form` | Formulario a medida (campos, etiquetas, obligatorios, opciones, texto del botón) | **Sustitución**: el bloque queda **oculto en todos los dispositivos** y el servidor rechaza envíos hasta que se configure y se muestre (pestaña Comportamiento) y se verifique un envío de prueba; el `action` no se importa |
| `iframe` YouTube / Vimeo | Vídeo | Convertido |
| `iframe` Google Maps | Mapa (incrustación propia) | Revisión |
| Otros `iframe`, `video`, `audio`, `svg`, `canvas`, `object`, `embed`, carruseles (`swiper`, `slick`, `owl`…) | — (no se importa) | **Sustitución**: aviso «antes del bloque N» con el bloque a añadir a mano |
| `hr` | Separador | Convertido |
| `id` del elemento | Ancla del bloque (compatible: minúsculas, números y guiones, ≤ 40) | Convertido; revisión si hubo que renombrarla (revisar los enlaces `#…`) |
| `<style>`, `style=""`, clases | — | Revisión: colores, fondos, tipografías y espacios se ajustan desde el inspector |
| `<script>` | — (se ignora) | Revisión: el comportamiento hay que rehacerlo con bloques |
| Documento completo | Contenido de `<main>` / `[role=main]` o `<body>` sin `header/nav/footer/aside` | Se indica qué parte se convierte y qué se descarta (la cabecera y el pie los gestiona Studio) |

Enlaces e imágenes relativos: con **URL base** se completan; sin ella se conservan y quedan marcados. Se admiten `<base href>`.
Límite: 500 000 caracteres de HTML y 60 bloques por página (si hay más, se avisa y se importa el resto como otra sección).

## Ejemplo antes / después

Fuente de prueba con datos ficticios: `server/fixtures/importar-html-servicios.html` (portada de servicios con titular, texto,
dos columnas, imagen, botón, tabla, formulario, vídeo, un iframe desconocido, un carrusel y una imagen `data:`).

| Antes (HTML) | Después (bloques) | Revisión |
|---|---|---|
| `<header>`, `<nav>`, `<footer>` | — | Descartados (los gestiona Studio) |
| `<section id="Servicios_Home"><h1>…</h1><p class="lead">…</p>…` | 1 Título con subtítulo, ancla `servicios-home` | Ancla renombrada |
| párrafos, lista, enlaces | 2 Texto enriquecido | Enlace relativo (según URL base) |
| `div.row > div.col-md-6 ×2` | 3 Contenedor con 2 columnas (Título, Texto, Imagen, Botón) | Imagen externa |
| `<table>` | 4 Código HTML | Revisión: alternativa explícita |
| `<form>` | 5 Formulario a medida (3 campos) | **Sustitución**: no operativo |
| `iframe` YouTube | 6 Vídeo | Convertido |
| iframe desconocido, carrusel, imagen `data:` | 7 Imagen vacía | **Sustitución** (antes del bloque 7) |

## Qué se pudo editar visualmente tras importar (QA)

Color del titular (inspector de partes), enlace del botón, mover un bloque y selección de cualquier bloque por el lienzo; se
guardan, se reabren y se publican con el ancla y sin desbordamiento a 1280, 768 y 390 px. Pendiente de verificar con una
subida real: sustituir la imagen. En el servidor de pruebas local la ruta REST de subida (`/api/upload/image`) devuelve 401 **también con un bloque Imagen creado a mano**, así que no es un fallo de la importación sino de ese entorno de QA; se comprueba en LIVE · PRUEBAS con sesión real.

## Fuera de esta entrega (entregas independientes)

CSS limitado al bloque «Código HTML» (siguiente PR), incrustaciones externas, «Ver código» y «Página HTML».
