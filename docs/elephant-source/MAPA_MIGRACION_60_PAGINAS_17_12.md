# Mapa de migración de las 60 páginas de la web actual a Studio (17/12)

Base: inventario de la web actual (16/12, lectura pasiva), matriz de 24 capacidades y evidencias de esta documentación. Nada aquí publica, cambia el dominio ni toca otro tenant. Las cifras de «páginas afectadas» son una **estimación por tipo** a partir del inventario, no una comprobación página a página.

**Límite de la evidencia.** Los dos borradores (`portada`, `solicitar-demostracion`) viven solo en el tenant `big-elephant` de producción, sin exportación local, y el navegador autenticado no está disponible. Por tanto **no hay medición local aislada de los borradores**; lo medido de ellos viene de la vista previa autenticada del 17/12 (bloques, campos, imágenes) y la comparación visual a 1280/768/390 sigue pendiente. La referencia de la web actual a esos anchos ya está medida (sección «Comparativa por interfaz» de la matriz).

## 1. Brechas de las 24 capacidades, con la evidencia obtenida

| CAP | Brecha concreta | Evidencia | Familias que bloquea | Acción |
|---|---|---|---|---|
| 01 Temas | Ninguna para lo pedido | Montserrat/Inter y fondos vistos en borrador | — | — |
| 02 Datos del catálogo | Importes y estados son texto de bloque; la web actual los reescribe en cada visita desde el catálogo (62 productos) | Precios de Portada estáticos; proyección D2 (#1435): `priceRef`, estados y texto traducible, 118 pruebas; descriptor sin registrar | Portada, hubs, planes, Net, Connect, herramientas (~44) | Decisión A–F; cablear `priceRef` en Studio (#1438/#1439 de Studio) |
| 03 Páginas desde colección | No existe plantilla vinculada a colección | Lectura de código; sin colecciones en el tenant | 32 fichas | Crear (grande); depende de 02 |
| 04 Mensual/anual | Sin conmutador global: borrador muestra ambos a la vez; no reescribe enlaces de contratación | 0 `radiogroup` en borrador | Portada, precios, Core, configurador | Ampliar el bloque |
| 05 Comparador | Tres planes fijos; sin «solo diferencias» | Sin observación en UI | comparador, planes | Ampliar |
| 06 Lista filtrable | No existe (búsqueda sin tildes, contadores, estado vacío, URL con consulta) | Sin observación; contrato de estado vacío #1429 ya definido | módulos, precios, implantación | Crear; depende de 02/03 |
| 07 Formulario | Sin destino configurable; la web actual **precarga campos desde la URL** (`tipo`, `ext`, `modulo`, `motivo`, `plan`, `items`…, 150+ enlaces) y Studio no | 8 campos del borrador en orden y persistidos; consentimiento de privacidad; casilla comercial en #1425 sin desplegar | 5 formularios + todos los CTA | #1425; **brecha nueva: precarga por URL** |
| 08 Alta con verificación | No existe (multipaso, reenvío con espera, país→prefijo) | Sin avance | prueba gratuita | Crear (XL) |
| 09 Configurador | No existe | Sin avance | configurador, contratación | Crear (XL); depende de 02/04 |
| 10 Carrusel | Sin botón de pausa visible; el borrador no lo usa | QA propia: puntos, teclado y 3 imágenes bien; movimiento reducido solo por código | Portada | Ampliar |
| 11 Pestañas | Enlace profundo no probado | 1 `tablist` en borrador | Portada, Studio | Probar |
| 12 Marco de captura | Sin marco de navegador | 25 imágenes planas | Portada, hubs | Ampliar imagen |
| 13 Cookies | Sin versión de consentimiento; no evaluable en vista previa | QA propia | todas | Ampliar |
| 14 Flotante | Ninguna para WhatsApp | QA propia validada; no añadido al borrador | todas | Añadir al publicar |
| 15 Cabecera/pie/migas | Sin «saltar al contenido», sin migas, un solo CTA | 0 migas y 0 «saltar» en borrador | todas | Ampliar |
| 16 SEO técnico | **JSON-LD = 0** (la web actual tiene Organization, BreadcrumbList, Product y FAQPage); robots y OG por página | `canonical` y `og:image` presentes; sin JSON-LD | todas, sobre todo planes y FAQ | Crear JSON-LD |
| 17 Documentos legales | Sin índice lateral, versión/fecha ni control de versión aceptada | Sin observación | 7 legales, seguridad, soporte | Crear |
| 18 Animación | Ninguna | QA propia validada | — | — |
| 19 Imágenes responsivas | `srcset` = 0 | 25 imágenes, 24 lazy, 0 sin `alt` | todas | Ampliar |
| 20 Bloques globales | Solo copias («Mis diseños») | Lectura de código | cierre de ~20 páginas, FAQ | Crear |
| 21 Acordeón | Apertura por `#ancla` y abrir/cerrar todo | 12 elementos en borrador | precios, implantación, FAQ | Ampliar |
| 22 Chips y caja de precio | Sin vínculo a datos | «IVA no incluido» ×4 | planes, fichas | Crear; depende de 02 |
| 23 Tipografías | Ninguna | Confirmado | — | — |
| 24 UTM | Solo en formularios; la web actual las añade a los enlaces de prueba gratuita | 0 enlaces con `utm_` | prueba gratuita | Ampliar |

Otros huecos del inventario que no están en las 24: `/elephant-studio` falta en el sitemap de la web actual; `/404` responde 200 con `noindex` (soft 404) mientras que las URL inexistentes dan 404 real; el canonical de la portada va sin barra final; `/precios/` e `/index.html` sirven duplicados. Hay que decidir si se conservan.

## 2. Fuentes dinámicas

| Fuente | Qué alimenta hoy | Equivalente en Studio | Estado |
|---|---|---|---|
| Catálogo público (`/cp/v1/public/site`, 62 productos, versión de catálogo) | Importes, estados y límites, reescritos en cada visita; oculta retirados | Fuente `catalogo-planes` (D2): `priceRef` + estados `available / on_request / coming_soon / in_preparation / retired / unavailable`, revalidación por sonda | Borrador sin registrar; sin cablear |
| Estado comercial («Consultar precio», «Próximamente») | Texto por producto | `priceView` con textos por idioma | Hecho en borrador |
| Envío de formularios (`/cp/v1/public/requests`, `form-ticket`, `trial`) | CRM central con ticket antibot, idempotencia, versiones de privacidad | Formulario Studio → lead del tenant (antispam propio) | Destino a decidir; sin equivalente de verificación de alta |
| Parámetros de URL | Precarga de formularios y del configurador | No existe | Brecha (CAP-07/09) |
| Versiones legales (privacidad 2026-12-11, términos 2026-10-21) | Se envían con cada solicitud | CAP-13/17 | Brecha |
| Tienda del propio tenant (bloque «Productos») | No se usa en la web actual | Con #1440, categoría filtrada en servidor | Ajeno a esta migración: no es el catálogo de planes |

## 3. Criterios de equivalencia (una página está «equivalente» cuando cumple todos)

1. **URL:** mismo `slug` sin barra final; las 59 de contenido se conservan; sin redirecciones nuevas.
2. **SEO:** mismo `title` y `description`; canonical correcto; un solo `h1`; mismo tipo de JSON-LD (Organization, BreadcrumbList; Product en planes; FAQPage en preguntas); aparece en el sitemap.
3. **Contenido:** mismos textos, imágenes con `alt` y orden de secciones; número de `h2`/`h3` igual (±1 por maquetación).
4. **Datos vivos:** el importe y el estado salen de la fuente del catálogo, no de texto manual, y coinciden con la web actual el día de la comparación; un retirado desaparece y un fallo de la fuente no muestra un importe viejo.
5. **Formularios:** mismos campos, orden y obligatoriedad; consentimiento de privacidad y comercial separados; antispam; precarga por URL; mensajes de error y de éxito.
6. **Interacción:** conmutador mensual/anual, pestañas, acordeones con ancla, filtros y cálculos donde existan.
7. **Respuesta visual:** a 1280, 768 y 390 px, altura total dentro de ±10 %, tamaño del `h1` dentro de ±2 px, sin desbordamiento horizontal, sin elementos cortados.
8. **Accesibilidad y rendimiento:** foco visible, «saltar al contenido», migas, imágenes con `srcset` y `lazy`, movimiento reducido respetado.
9. **Enlaces:** 0 internos rotos y las anclas del inventario resueltas.

## 4. Mapa por familias

| Familia | Páginas (nº) | Capacidades | Fuentes dinámicas | Construcción hoy | Equivalencia por comprobar |
|---|---|---|---|---|---|
| Portada | `/` (1) | 02, 04, 10, 11, 12, 14, 15, 16, 19, 21, 22, 24 | Catálogo (3 planes) | Borrador de 26 bloques | Criterios 1–9; sin medir en navegador |
| Hubs | `/elephant-core`, `/elephant-net`, `/elephant-connect`, `/elephant-studio` (4) | 02, 11, 12, 15, 16, 22 | Catálogo (Connect: 34 importes, 22 productos) | Ninguna | 2, 4, 7; Studio fuera del sitemap |
| Planes Core | essential, business, enterprise (3) | 02, 04, 05, 16, 21, 22 | Catálogo; JSON-LD Product | Ninguna | 2, 4 |
| Fichas Net | 7 sectores y plan personal | 02, 03, 16, 20, 21 | Catálogo (7 importes por página) | Bloqueadas por 03 | 2, 4 |
| Fichas Connect | 18 extensiones y 4 paquetes (22) | 02, 03, 16, 20, 21, 22 | Catálogo | Bloqueadas por 03 | 2, 4 |
| Herramientas | precios, comparador, configurador, implantación, módulos, paquetes (6) | 02, 04, 05, 06, 09, 21, 22 | Catálogo; consulta de URL | 4 bloqueadas (02, 06, 09); comparador y paquetes con carencias | 4, 6 |
| Formularios | prueba gratuita, demostración, contratación, contacto, onboarding (5) | 07, 08, 09, 13, 24 | Backend de solicitudes; consulta de URL; versiones legales | Demostración en borrador; 2 bloqueadas (08, 09) | 5 |
| Institucionales | seguridad, soporte, nosotros, preguntas frecuentes (4) | 16, 17, 21 | JSON-LD FAQPage | Nosotros y preguntas construibles; seguridad y soporte por 17 | 2, 3 |
| Legales | 7 | 17, 16 | Versiones legales | Bloqueadas por 17 | 2, 3 |
| 404 | `/404` (1) | — | — | Decidir 404 real o soft | 2 |

Suma: 1 + 4 + 3 + 7 + 22 + 6 + 5 + 4 + 7 + 1 = 60.

## 5. Orden propuesto por dependencias (contrastar con las oleadas de PLAN-MIGRACION)

1. **Cimientos transversales:** 16 (JSON-LD), 15 (migas y «saltar»), 19 (`srcset`), 13, y la decisión sobre la fuente de catálogo (02). Sin esto ninguna página cumple los criterios 2, 4 y 8.
2. **Páginas sin datos vivos:** nosotros, preguntas frecuentes (con 21), contacto y demostración (con 07 y #1425), 404.
3. **Hubs y planes Core**, cuando 02 esté cableado y 04, 22 existan.
4. **Fichas Net y Connect** (32), solo con 03 y 20 resueltas.
5. **Herramientas, legales, contratación y prueba gratuita**, que dependen de 06, 09, 08 y 17 (las mayores).

## 6. No validado

Paridad visual de los dos borradores a 1280/768/390; comportamiento público de las páginas (ninguna publicada); las 58 páginas sin construir; enlaces y SEO tras migrar; el estado real de las 60 URL hoy (último recuento 16/12). El parche del cargador de productos sigue aparte hasta que entre #1440.
