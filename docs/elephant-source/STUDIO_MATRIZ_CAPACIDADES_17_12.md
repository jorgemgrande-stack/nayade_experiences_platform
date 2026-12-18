# Studio — matriz de hallazgos de Portada y demostración, conciliada con las 24 capacidades originales — 17/12/2026

Recuento actual de Portada: **26 bloques en 9 secciones originales**. Todo lo observado se hizo desde la interfaz de Studio, en borrador, sin publicar.

**Los identificadores de esta matriz ya NO son «CAP-xx»**: chocaban con las 24 capacidades originales (`entrega_fidelidad/migracion-web-corporativa/MATRIZ-CAPACIDADES-codigo.md`, CAP-01 a CAP-24). Aquí usan el prefijo **H-xx** (hallazgo). Las capacidades originales mantienen su estado; en particular **CAP-08 original = «Flujo de alta con verificación»: No disponible, XL, prioridad Alta**, y no tiene nada que ver con las tarjetas en móvil (que era mi «CAP-08» anterior).

## Hallazgos
| H | Hallazgo | Estado | Evidencia / acción |
|---|---|---|---|
| H-01 | Bloques básicos para reproducir las 9 secciones | ✅ | 26 bloques, sin desbordes a 1280/768/390 |
| H-02 | Tarifas y condiciones intactas (periodo, IVA, nota) | ✅ | Nota de facturación y periodo en el inspector; 29/279, 79/759, 199/1.899 |
| H-03 | Destino de botón = otra página del sitio | ✅ | `/solicitar-demostracion` en el 2.º botón de Enterprise |
| H-04 | URL libre en el **segundo** botón de un plan | ⚠️ hueco | El primero tiene «Otra dirección»; el segundo solo páginas |
| H-05 | Imagen de la biblioteca en tarjetas | ✅ | Multimedia (`producto_panel-*`) |
| H-06 | Icono por tarjeta | ⚠️ hueco | Sin icono en las tarjetas de la demo |
| H-07 | Formulario: campos, orden, obligatoriedad, opciones, validación servidor | ✅ | Bloque `form` existente |
| H-07b | Consentimiento comercial opcional, separado y trazable | 🟡 #1425 (borrador) | Validación previa y secretos verdes; MySQL formularios 8/8 |
| H-08 | «Tamaño del texto» solo móvil de Tarjetas | ✅ comportamiento existente, **validado por Studio**; ⚠️ carencia de claridad del control | «Pequeño» equivale por diseño a 14 px (el tamaño heredado) y «Grande» cambia a 18 px solo en móvil tras guardar y reabrir. El control no dice a cuántos px equivale cada opción ni que «Pequeño» = el de serie. Los **titulares de tarjeta (h3)** tienen otra limitación (no responden a «Tamaño de los títulos» del bloque): reproducción en la sección H-08 |
| H-09 | Estado vacío de bloques con datos | 🟡 contraste hecho | Ver «Contraste con #1429» |
| H-10 | Contratar con tarifa válida (D2) | 🟡 #1421 (borrador) | Pendiente revisión de Stripe |
| H-11 | Publicar la página de demostración | ⏸ decisión | Privada: el botón daría 404 en público hasta publicarla |
| H-12 | Ajuste móvil de **altura** de tarjetas (presentación, columnas, imagen) | ⚠️ hueco | Valen para los tres tamaños; el selector por dispositivo solo cubre tipografía, alineación y espacio interior |

## Tabla de correspondencias con las 24 capacidades originales
| Hallazgo | Capacidad original | Relación |
|---|---|---|
| H-01 | CAP-01 (temas de sección), CAP-11 (pestañas), CAP-21 (acordeón), CAP-12 (marco de captura) | Bloques usados; los huecos propios de cada CAP siguen en la matriz original |
| H-02 | CAP-04 (conmutador mensual/anual), CAP-22 (chips y caja de precio) | Periodo/nota por bloque (CAP-04 sigue «incompleta»: no es global) |
| H-03, H-04 | — (sin CAP original) · afín a CAP-24 (UTM en enlaces) y CAP-15 (CTA de cabecera) | **Hallazgo nuevo**: selector de destino de botones |
| H-05 | CAP-19 (imágenes responsivas), CAP-12 | Sirve la imagen; `srcset`/formatos siguen sin cubrir |
| H-06 | CAP-22 (insignias/caja de precio) | Hallazgo nuevo de presentación |
| H-07, H-07b | **CAP-07** (formulario con destino y antispam) | CAP-07 original pedía «opt-in comercial separado»: cubierto por #1425; sigue pendiente destino configurable y pantalla de resultado |
| H-08 | CAP-10 (carrusel accesible), CAP-19 (imágenes responsivas) | **Hallazgo nuevo** (claridad del control por dispositivo) |
| H-12 | CAP-10, CAP-19 | **Hallazgo nuevo**: ajustes por dispositivo de presentación, columnas e imagen |
| H-09 | CAP-02 (datos enlazados), CAP-06 (listado: «estado vacío») | Contrato de Studio #1429 |
| H-10 | CAP-02, CAP-04, CAP-09 (configurador/cotizador) | D2 es el soporte de datos de CAP-02 para planes; CAP-09 sigue «No disponible» |
| H-11 | CAP-07 (`/solicitar-demostracion` figura como página dependiente) | Decisión de publicación |
| — | **CAP-08** (alta con verificación) | **Sin avance**: No disponible, XL, Alta; bloquea la prueba gratuita. Ningún hallazgo de esta matriz lo toca |
| — | CAP-03, 05, 13, 14, 15, 16, 17, 18, 20, 23, 24 | Sin hallazgo en esta pasada |

## H-08 (corregido tras el contraste de Studio, 17/12)
Mi conclusión anterior («no surte efecto») era errónea: medí con «Pequeño», que por diseño es 14 px, justo el tamaño que ya tenía el texto heredado. Studio comprobó que **«Grande» cambia a 18 px solo en móvil tras guardar y reabrir**. Queda como comportamiento existente validado.
- **Carencia real (claridad):** el selector «Tamaño del texto» no indica a qué tamaño equivale cada opción ni que «Pequeño» coincide con el valor de serie; quien lo prueba cree que no hace nada. Propuesta: mostrar el valor efectivo en px y marcar «Pequeño = el de serie» (o añadir un nivel realmente menor).
- **Limitación aparte (titulares h3 de tarjeta):** en la medición de 390 px, el titular de tarjeta (h3) se mantiene en 18 px con «Pequeño» y no tengo evidencia de que «Tamaño de los títulos» lo alcance; Studio indica que tiene su propia limitación. No probado por mí con «Grande».
- Lo que medí (para el registro): antes y después de «Pequeño», párrafo 14 px y titular 18 px; altura de la sección 2.527 px (390) y 1.136 px (1280). Restablecido y guardado.

## Contraste con el contrato de estado vacío (Core #1429, `docs/studio/contrato-estado-vacio-primera-visita.md`)
| Punto | Web (mi diseño anterior de D2) | #1429 | Resolución |
|---|---|---|---|
| Fuente caída / error | Tratada como vacío en público (ocultar) | `unavailable`: **nunca** `empty` por defecto; el cliente se comporta como hoy | **Gana #1429.** Corregido en `emptyState.ts` (`safeBlockState`) |
| Qué se devuelve | Sin definir el payload | Solo `blockId`, `state` y `count` recortado al límite del bloque | Adoptado; el payload no contiene nada más (prueba) |
| Filtro de visibilidad | `isVisibleTo` (publicado y activo) | Mismo filtro público que la consulta real, **y mismo idioma y misma empresa** | Añadidos idioma y empresa al cálculo; `isVisibleTo` por sí solo no cubría idioma |
| Vista privada del propietario | Muestra borradores con aviso | No contemplada (solo visitante) | **Se mantiene fuera del contrato**: la vista privada no usa este estado |
| `emptyText` | «Solo existe en Próximas fechas» | Menciona mensaje opcional visible en Productos (#1422) | Corregido: Studio ya lo tiene en Productos; extender al resto de bloques dinámicos sigue siendo trabajo de Studio |
| Coherencia con la versión publicada | La autoridad de D2 relee de la base en cada contratación | El estado usa la misma caché/versión de la página publicada (o TTL corto) | Compatible: lectura de listados con TTL, contratación siempre fresca |
| Pruebas pedidas a Web (5) | — | 0/1/N · borrador y otro idioma · dos empresas · fallo→`unavailable` · payload mínimo | Las 5 implementadas en `server/dataSources/emptyState.test.ts` (6 pruebas) |
Pendiente de integración: nadie llama aún a `blockStateOf` desde `getTenantPage`; el contrato de Studio lo pide en esa respuesta.

## Las 24 capacidades originales — fila a fila (completada 17/12)
Estado original = el de `MATRIZ-CAPACIDADES-codigo.md`. «Observado» = lo medido en la vista previa del borrador de Portada (26 bloques, 1280 px) o dicho expresamente cuando no se ha podido observar. Nada de esto cambia el estado original salvo donde se indica.
| CAP | Estado original | Observado en el borrador / acción |
|---|---|---|
| 01 Temas de sección | Disponible y validada | Tipografías del tema Montserrat (titulares) e Inter (cuerpo) en uso. Sin novedad |
| 02 Datos enlazados al catálogo | No disponible | Los importes del borrador (29/79/199 €…) son **texto de bloque**, no enlazados. D2 (#1421, borrador) es el soporte de datos para planes; sin cablear |
| 03 Páginas desde colección | No disponible | No probado (no hay colecciones). Sin novedad |
| 04 Conmutador mensual/anual | Incompleta | La tabla de precios del borrador **no tiene conmutador** (0 `radiogroup`); muestra mensual y anual a la vez («29 € /mes · 279 €/año»). Condiciones y periodos persisten |
| 05 Comparador avanzado | Incompleta | La Portada no usa el bloque; sin observación |
| 06 Lista filtrable | No disponible | Sin observación. Su «estado vacío» se coordina con #1429 (H-09) |
| 07 Formulario con destino y antispam | Incompleta | Formulario de la demo con 8 campos persistidos y en orden; consentimiento de privacidad presente (1 casilla); casilla comercial separada = #1425 (no desplegada) |
| 08 Alta con verificación | No disponible (XL, alta) | **Sin avance ni observación.** No confundir con H-08 |
| 09 Configurador / cotizador | No disponible | Sin observación |
| 10 Carrusel accesible | Incompleta | El borrador **no tiene carrusel** (0 elementos); el «carrusel de 4 pantallas» del original no está reproducido (tarjetas). Pendiente |
| 11 Pestañas con enlace profundo | Incompleta | 1 bloque de pestañas (`tablist`) en la Portada. Enlace profundo (#hash) no probado |
| 12 Marco de captura | Incompleta | 25 imágenes sin marco de navegador (captura plana). Sin novedad |
| 13 Cookies y medición | Incompleta | La vista previa del panel **no muestra banner** (0 elementos): no se puede evaluar fuera de la web pública; sin observación válida |
| 14 Elemento flotante global | Disponible y validada | La biblioteca ofrece «Botón flotante de WhatsApp»; **no añadido** al borrador (0 en la vista previa) |
| 15 Cabecera, pie y migas | Incompleta | Cabecera con marca + enlace «Contacto» (repetido en el menú), **sin «saltar al contenido»** (0), **sin migas** (0), pie con 1 bloque de navegación. Coincide con la brecha original |
| 16 SEO técnico | Incompleta | `canonical` presente (1) y `og:image` presente (1); **JSON-LD: 0**; `robots` por página: 0. Un `h1` por página; `lang="es"`. Coincide con la brecha original (JSON-LD inexistente) |
| 17 Documentos legales | No disponible | Sin observación |
| 18 Animación de entrada | Disponible y validada | No hay animaciones aplicadas en el borrador (0 marcas); no probado |
| 19 Imágenes responsivas | Incompleta | 25 imágenes: 24 con `loading=lazy`, **0 con `srcset`**, **0 sin `alt`**. Coincide con la brecha original (sin `srcset`) |
| 20 Bloques globales | No disponible | Sin observación |
| 21 Acordeón con ancla | Incompleta | 12 elementos de acordeón en el borrador; apertura por #ancla no probada |
| 22 Chips de estado y caja de precio | Incompleta | Etiquetas en tarjetas («Incluido en Elephant Core»); nota «IVA no incluido» ×4; sin vínculo a datos (CAP-02) |
| 23 Tipografías del tema | Disponible y validada | Confirmado en el borrador (Montserrat + Inter) |
| 24 UTM a enlaces | Incompleta | **0 enlaces con `utm_`** en el contenido; las UTM solo se capturan en formularios |

## Recorrido de persistencia de los dos borradores (verificado 17/12 desde la vista previa, tras guardar y reabrir)
**Portada (`portada`)**: 26 bloques de primer nivel; tarifas **29 €/mes · 279 €/año, 79 €/mes · 759 €/año, desde 199 €/mes · desde 1.899 €/año**; 4 notas «IVA no incluido»; 3 botones «Solicitar demostración» → `/solicitar-demostracion`; ajuste «solo móvil» de tarjetas restablecido (heredado). No publicada; sin cambio de dominio.
**Demostración (`solicitar-demostracion`)**: 4 bloques (texto, tarjetas con 3 imágenes, texto «Qué puedes esperar», formulario «Pide tu demostración»); campos en orden: Nombre y apellidos*, Correo electrónico*, Empresa*, Teléfono, Sector*, ¿Cuándo te viene mejor?*, ¿Qué te gustaría ver?, Web de tu empresa (más el campo antispam oculto); 1 casilla de consentimiento (privacidad); sin casilla comercial hasta #1425. No está en el menú; no publicada.

## Coordinación con Studio sobre #1429 (para enviar o comentar; no publicado en GitHub)
1. **`unavailable` ≠ `empty`**: Web adopta la regla de Studio. Un fallo del cargador o un límite inválido da `unavailable`; solo «cero elementos visibles» da `empty`. Un cliente sin el campo se comporta como `unavailable`.
2. **Filtro**: `empty`/`ready` se calculan con visibilidad pública (publicado y activo) **más idioma y empresa**. Pregunta a Studio: ¿el idioma del bloque es el de la página o el del visitante? (**actualizado:** ya no se compara `lang` de la fila; se usa el idioma efectivo de la consulta, con su mismo fallback).
3. **Dónde enganchar**: `server/dataSources/blockStates.ts` (`computeBlockStates`, `withBlockStates`) es independiente de `getTenantPage` y de los componentes; Studio decide el punto de integración y el cargador de filas por tipo de bloque (hoy solo «products»).
4. **Qué no hace Web**: no toca componentes de cliente (#1426, #1422) ni `getTenantPage`.
5. **Pruebas del consumo**: `server/dataSources/blockStates.consumer.test.ts` (8) con un consumidor simulado de la tabla del contrato; Studio puede reutilizar las expectativas para su cliente.

## Idioma efectivo del estado del bloque (17/12 noche)

- El estado (`ready|empty|unavailable`, `count`) se calcula con el **idioma efectivo de la consulta que renderiza el bloque** (`resolveBlockLocale`): el del visitante si está validado para la empresa; si no, el principal (mismo fallback que `publicExtraLocale`).
- Un producto sin traducción **no deja el bloque vacío**: se muestra con el contenido principal (como `localizeProducts`). Excepción: bloques con regla `translated_only`, donde solo cuentan las filas traducidas al idioma efectivo.
- Pruebas: página y visitante en idiomas distintos, idioma no validado (cae al principal), `translated_only`, dos empresas y fallo→`unavailable` (`blockStates.consumer.test.ts`, `emptyState.test.ts`).
- Punto de integración de `computeBlockStates` sigue pendiente de lo que concrete Studio en #1429; no se tocan sus componentes.

## Pruebas MySQL en entorno aislado (17/12 noche)

12/12 superadas en contenedor propio, en serie: D0 (2), D1 e2e (6) y D2 dos procesos con reinicio y réplicas (4). Formularios #1425: 8/8 (antes). Contenedor eliminado.

## Precios de Portada: ¿dinámicos o estáticos?

`PricingPlan.price/period` son cadenas libres, **sin campo de enlace al catálogo**. Ningún precio de Portada es dinámico: todos son texto estático (29/279, 79/759, desde 199/1.899, «IVA no incluido»). Hoy coinciden con el catálogo central de semilla, pero no están enlazados: **siguen pendientes del catálogo (CAP-02/D2)**. No se han copiado tarifas a mano ni se ha leído el catálogo de producción.

## CAP-10, 13, 14 y 18 por interfaz en web QA propia (local, comportamiento público)

Web QA aislada (empresa ficticia, `*.localhost`), sin tocar `big-elephant`; los borradores de Portada y demo siguen privados.

| CAP | Resultado |
|---|---|
| 13 Cookies/consentimiento | Aviso con «Entendido»; pie con «Cookies» y «Configurar cookies». Se guarda `{accepted, necessary, analytics:false, marketing:false, preferences:false, timestamp}` **sin campo de versión** (brecha original confirmada); sin captura de UTM; sin cookies propias escritas. «Configurar cookies» reabre el mismo aviso, sin conmutadores por categoría |
| 14 Botón de WhatsApp | Bloque de biblioteca con destino número/enlace, mensaje inicial, modelo, color y posición. Valida móviles: rechaza `+34 900…` («un fijo no sirve»), acepta móvil. Tras publicar: un enlace con `aria-label` «Contactar por WhatsApp», `rel="noopener noreferrer"`, visible abajo a la derecha en todo el sitio. El diálogo de publicación avisa de que afecta a todo el sitio |
| 10 Carrusel/diapositivas | «Carrusel de imágenes» exige imágenes (0 en la QA: no verificable). «Presentación de diapositivas» pública: `aria-roledescription` «presentación», botones anterior/siguiente, indicadores, 1 región `aria-live`; **sin botón de pausa** (hay avance automático 4–10 s que se pausa por hover/táctil según el editor) |
| 18 Animaciones | Entrada «Fundido/Subir/Acercar/Ninguna» en Comportamiento del bloque; el texto del editor indica que no se anima con «menos movimiento». Aplicada «Fundido» y publicada |

El diálogo de publicación avisa (5) de fotos y textos de ejemplo sin cambiar: advertencia útil, publicable igualmente.

## No validado (constancia)

- Carrusel de imágenes con imágenes reales; pausa por hover/táctil y `prefers-reduced-motion` de la presentación y de la animación (solo texto del editor, no emulado).
- Entrega real de WhatsApp (sin envío; el número era ficticio) y su solape con el aviso de cookies en móvil.
- Versionado del consentimiento y bloqueo de scripts de terceros (no hay analítica que bloquear).
- Precios del catálogo de producción y cualquier enlace real Portada↔catálogo.
- Cableado de D2 en pagos (`revalidateCatalog`, 409 con detalle, `mustReconfirm`): pendiente de la revisión de Stripe; sin ventas ni cobros.
- CI de `ba4135b0` y posteriores.

## Integración del estado de bloques en `public.getTenantPage` (17/12, noche 7)

Implementada en la rama de D2 (#1421), sin tocar componentes de Studio ni pagos:

- **Dónde:** `server/routers.ts` → `getTenantPage`, en los dos `return` que devuelven bloques (traducida y principal/respaldo), **después** de `renderBlockTokens` + `filterScheduledBlocks`, mediante `attachPageBlockStates` (`server/dataSources/attachPageBlockStates.ts` → `attachBlockStates.ts`). Nunca en `redirect`, `notFound`, `null` ni en `cms.pagePreview` (comprobado). Campo aditivo `blockStates`; solo `blockId`, `state`, `count`. Sin bloques dinámicos, la respuesta no lleva el campo. Un fallo del cálculo nunca rompe la página (se devuelve sin estados).
- **Idioma:** el de la petición (`input.locale`; `undefined` si la página se resuelve como principal), **nunca `htmlLang`**. La consulta recibe ese mismo valor y aplica su propio fallback (`publicExtraLocale`); `resolveBlockLocale` lo resuelve para `translated_only`.
- **Misma lógica que la consulta real:** el listado sale de `publicProductListing` (nuevo, en `server/publicCatalog.ts`), que ahora usa también `public.getExperiences`; mismos argumentos fijos que el cliente (`PRODUCTS_BLOCK_QUERY`: 50, `includeSoldOut`, precio «desde»). Los publicados e inactivos cuentan (se pintan como agotados); los borradores no. Categoría y `firstSlugs` replican la selección del cliente (`selectProductsForBlock`). Bloques dentro de secciones y ventanas también se recogen.
- **`limit: "all"` → `unavailable`** (sin tope entero, como pide #1429); categoría inexistente → `empty`; fallo de la consulta → `unavailable`, nunca `empty`.
- **Duplicación conocida:** la selección existe también en `PageBlocksView` (cliente). Hasta que Studio la comparta desde `shared/`, la paridad se protege con pruebas; no se ha modificado su componente.
- **Pruebas:** 8 unitarias (`productsBlock.test.ts`) y 7 MySQL (`blockStates.tenantPage.mysql.test.ts`: principal, español con respaldo, español traducida y publicada, prefijo del principal (redirección sin estados), `unavailable`, categoría ausente, sin bloques, dos empresas, página inexistente y `pagePreview`). Regresión de `getTenantPage` en MySQL: edición multilingüe, constructor y idioma principal (19 pruebas) en verde.

## Carrusel con imágenes y movimiento reducido (QA propia, 17/12 noche 7)

Web de QA aislada; las tres imágenes de prueba se subieron **desde la interfaz** (Studio › Carrusel de imágenes › Añadir imagen); publicado solo en la web de QA.
- Público: 3 imágenes cargadas (`loading="lazy"`), cada una con botón «Ampliar imagen»; contenedor `role="region"` con desplazamiento por fijación (`snap-x mandatory`), sin avance automático. En 390 px: 3 indicadores (`role="tab"`), flechas ocultas por diseño por debajo de `sm`, y la flecha derecha del teclado avanza una página (indicador 2 seleccionado).
- **Movimiento reducido:** el componente aplica `motion-reduce:scroll-auto` y la hoja compilada trae la regla dentro de `@media (prefers-reduced-motion: reduce)` (`scroll-behavior: auto`). Verificado **por análisis del código y de la hoja compilada, no emulado** (la herramienta del navegador no permite activar la preferencia).
- Hallazgo menor: sin descripción escrita, las imágenes salen con `alt=""` y el diálogo de publicación no lo avisa como en la presentación de diapositivas (carencia de claridad, no de función).
- Carencia de la propia pila de QA, no del producto: el arnés `elephantStack.testkit` no monta las rutas de subida ni de ficheros; para esta prueba se añadieron temporalmente (sin commit) y se revirtieron.

## Qué falta para mostrar precios dinámicos desde el inspector

Hoy `PricingPlan` (`shared/pageBlocks.ts`) guarda `price`, `period`, `note` y sus variantes anuales como **texto libre**; no hay vínculo con el catálogo. Para que una persona los enlace desde el inspector, sin tocar código (principio P0), falta:

1. **Modelo:** un campo opcional de enlace en cada plan, p. ej. `source?: { kind: "catalog_plan"; planKey: string }`, con el texto actual como **valor de respaldo**. Sin enlace, todo igual que hoy (compatibilidad total con páginas guardadas).
2. **Fuente única y pública:** exponer en `getTenantPage` (o una consulta pública) solo la proyección publicada de D2 (`projectPlans` / `PlanCatalogAuthority`): `key`, importe, moneda, periodicidad, impuestos («IVA no incluido»), estado y tipo de venta (`self_service` vs `on_request`). Nada de tarifas copiadas a mano.
3. **Resolución en servidor:** sustituir precio, periodo y nota en la respuesta de página (como `renderBlockTokens`), con formato por idioma, y con las mismas reglas de estado: sin catálogo o plan retirado → `unavailable` (se mantiene el texto de respaldo o se oculta el precio, a decidir con Studio); `on_request` → «Consultar», sin importe ni botón de contratación directa.
4. **Inspector:** selector de plan (de la proyección, no escrito), selector de periodicidad (mensual/anual, que ya existe como par `price`/`priceAnnual`), vista previa del importe resuelto, aviso si el plan no existe, está retirado o es solo a petición, y botón «Desvincular».
5. **Coherencia con Checkout:** el botón de contratar debe llevar versión y tarifa vistas; Checkout ya prepara la revalidación (`revalidateCatalog`, apagada) y la reconfirmación (`mustReconfirm`): **requiere la revisión de Stripe** antes de cablearse.
6. **Invalidación:** al publicar el catálogo central, la autoridad invalida su caché (`invalidate()`); las páginas con precios enlazados deben recalcularse (sin caché larga en el lado público).
7. **Pruebas:** el plan cambia de importe (editorial vs comercial, `catalogChange`), plan retirado, `on_request`, otro idioma, dos empresas, y páginas antiguas sin enlace idénticas a hoy.

Estado: **no implementado** (depende de D2/CAP-02, de la decisión de Studio sobre el campo del bloque y de la revisión de Stripe). Los precios de la Portada de `big-elephant` siguen siendo estáticos.

## No validado (actualización de noche 7)

- Reducción de movimiento emulada en el navegador (solo análisis de código y de la hoja compilada).
- `alt` real de imágenes y vídeos del carrusel; arrastre táctil físico y visor ampliado.
- Rendimiento del cálculo de estados con catálogos de más de 50 productos (el contrato los trata como `unavailable` con «todo»).
- CI de `f59ae45b` y posteriores; el cliente de Studio leyendo `blockStates` (no se tocó).

## Noche 8 — CI de #1421, proyección pública D2 y catálogo grande

- **CI exacta de #1421 `e8602a39`:** validación previa, secretos y baseline en verde (sin relanzamientos). Esta tanda va en una rama aparte para no mover ese SHA.
- **H-13 (hallazgo, cliente):** con más de 50 productos, un bloque «Productos» de categoría cuyos productos quedan tras el puesto 50 se oculta (el cliente pide 50 y filtra en el navegador). El estado del servidor coincide (`empty`); la causa y el arreglo son del cliente (filtrar por categoría en servidor o paginar). Probado en MySQL con 60 productos y dos idiomas.
- **Catálogo grande e idiomas:** el recuento se recorta al límite del bloque; el conjunto es el mismo en alemán y español; «Todo» → `unavailable`.
- **Referencias de precio y proyección pública:** diseño, contrato de `priceRef`, estados (`available`, `on_request`, `coming_soon`, `in_preparation`, `retired`, `unavailable`), invalidación, concesiones y criterios de aceptación en `docs/elephant-source/D2_PROYECCION_PUBLICA_CATALOGO.md`. Decisiones pendientes A–G allí; nada se implementa de lo que dependa de ellas.

### Texto para Studio (integración del cliente y contrato de referencias; para trasladar, no publicado en GitHub)

1. **Cliente de `blockStates`:** `PageBlocksView` lee `blockStates` por `blockId` (contrato #1429); `empty` sin mensaje no reserva esqueleto; `unavailable` o ausente = como hoy. Ya está en la respuesta de `getTenantPage` (#1421 `e8602a39`).
2. **`priceRef` en el plan del bloque de precios:** `{ v: 1, plan: <key del catálogo>, tariff: "monthly" | "yearly" }`, opcional. Sin él, nada cambia. Con él, el bloque **no puede mostrar** `price/period/note/priceAnnual…` manuales ni contratar si el estado no es `available`.
3. **Estados que consumirá el cliente:** `available` (importe/periodo/IVA del catálogo), `on_request`, `coming_soon`, `in_preparation`, `retired`, `unavailable`. Textos de `on_request`/«próximamente» por decidir con Studio.
4. **Inspector:** selector de plan/tarifa tomado de la fuente (no escrito), vista previa del importe resuelto, aviso si está retirada o es solo a petición, «Desvincular».
5. **H-13:** filtrar la categoría del bloque «Productos» en servidor (`categorySlug`) o paginar.

## Cuadro cuantitativo (17/12, noche 9)

Criterio: **Validada por interfaz** = comprobada en el navegador y sin carencia conocida para lo que se pidió; **Parcial** = existe y se ha visto, pero con una carencia concreta medida; **Pendiente** = no disponible, o sin observación. Entornos: **QA** = pila local aislada (comportamiento público, empresa ficticia); **Producción** = solo los dos borradores privados del tenant `big-elephant` vistos desde la vista previa del panel (la web pública y el dominio no se han tocado). Nada de esto se ha comprobado en la web pública de producción.

### 24 capacidades: 4 validadas (17 %) · 12 parciales (50 %) · 8 pendientes (33 %)

| Estado | Nº | Capacidades (entorno donde se comprobó) |
|---|---|---|
| **Validada por interfaz** | 4 | 01 temas (producción, vista previa) · 14 elemento flotante (QA público) · 18 animación de entrada (QA público; movimiento reducido solo por análisis de código) · 23 tipografías (producción, vista previa) |
| **Parcial** | 12 | 04 sin conmutador (prod.) · 07 formulario persistido, sin destino configurable (prod.) · 10 presentación sin botón de pausa, carrusel correcto con imágenes (QA) · 11 pestañas, enlace profundo no probado (prod.) · 12 sin marco de captura (prod.) · 13 aviso sin versión de consentimiento (QA) · 15 sin «saltar al contenido» ni migas (prod.) · 16 JSON-LD = 0 (prod.) · 19 `srcset` = 0, `alt` vacío sin aviso en el carrusel (prod. y QA) · 21 acordeón, ancla no probada (prod.) · 22 etiquetas sin vínculo a datos (prod.) · 24 UTM = 0 en enlaces (prod.) |
| **Pendiente** | 8 | 02 (los importes son texto estático; D2 en borrador) · 05 (sin observación) · 03, 06, 08, 09, 17, 20 (no disponibles: nada que comprobar) |

Por dónde se comprobó (24): **QA aislada 4** (10, 13, 14, 18) · **producción, borradores privados 13** (01, 02, 04, 07, 11, 12, 15, 16, 19, 21, 22, 23, 24) · **sin comprobar 7** (03, 05, 06, 08, 09, 17, 20). Hay ausencias observadas en producción para 10, 14 y 18 (el borrador no los usa), por eso se validaron en QA.

### 60 páginas de la web actual (inventario 16/12): estado de la migración a Studio

| Tipo (nº) | Construida en Studio | Publicada en Studio | Dependencia de capacidades «no disponibles» |
|---|---|---|---|
| Portada (1) | 1 borrador (26 bloques, 9 secciones) | 0 | CAP-10 incompleta |
| Hubs de familia (4) | 0 | 0 | precios vivos → CAP-02 (construibles con precio manual) |
| Herramientas comerciales (6) | 0 | 0 | 4 bloqueadas (precios, configurador, implantación, módulos: CAP-02/06/09); comparador y paquetes con carencias |
| Formularios (5) | 1 borrador (`/solicitar-demostracion`) | 0 | 2 bloqueados (prueba gratuita: CAP-08; contratación: CAP-09); 3 con CAP-07 incompleta |
| Institucionales (4) | 0 | 0 | seguridad y soporte → CAP-17; nosotros y preguntas frecuentes construibles |
| Fichas Core / Net / Connect (32) | 0 | 0 | bloqueadas: CAP-03 (páginas desde colección) y CAP-02 |
| Legales (7) | 0 | 0 | bloqueadas: CAP-17 |
| 404 (1) | 0 | 0 | — |
| **Total 60** | **2 (3 %)** | **0 (0 %)** | **47 bloqueadas (78 %)** · **13 construibles con carencias (22 %)** |

- **Producción:** las 60 URLs de la web actual siguen sirviéndose sin cambios (inventario por lectura pasiva el 16/12; no se ha vuelto a comprobar hoy).
- **QA:** ninguna de las 60 páginas se ha montado en QA aislada; la QA solo cubrió capacidades sueltas.
- **No comprobado:** paridad visual y de contenido de las 2 páginas construidas frente a la web actual (no certificada), las 58 restantes (sin construir), enlaces internos y SEO de las páginas migradas, y el comportamiento público de los borradores (no publicados).
- La clasificación «bloqueadas / construibles» es una **estimación por tipo** a partir de la columna «páginas que dependen» de la matriz original, no una comprobación página a página.

## Comparativa por interfaz de los dos borradores frente a la web actual (17/12, solo lectura)

**Estado: mitad medida.** La referencia (web actual) está medida a 1280, 768 y 390 px. Los borradores no se han podido medir: la sesión de administración estaba cerrada (pantalla de inicio de sesión) y la vista previa de un borrador privado exige esa sesión. No se ha iniciado sesión ni publicado nada. Fidelidad visual: **no certificada**.

Método: HTML de la web actual (`www.bigelephant.es`) cargado en un iframe del mismo origen con el ancho indicado (el cambio de tamaño de ventana no altera el ancho útil), sin interacción con formularios.

| Medida (web actual) | 1280 | 768 | 390 |
|---|---|---|---|
| Portada: altura total | 9.407 px | 14.131 px | 15.325 px |
| Portada: tamaño del h1 | 46 px | 38 px | 27 px |
| Portada: desbordamiento horizontal | no | no | no |
| Demostración: altura total | 2.327 px | 3.645 px | 4.409 px |
| Demostración: tamaño del h1 | 63 px | 47 px | 37 px |
| Demostración: desbordamiento horizontal | no | no | no |

Estructura de referencia, igual en los tres anchos: Portada con 17 secciones, 13 h2, 32 h3, 33 imágenes y 1 formulario (3 campos); Demostración con 4 secciones, 7 h2, 4 imágenes y 11 campos.

Frente a esa referencia, lo ya sabido del borrador por la construcción (no por medición visual): Portada tiene 26 bloques de primer nivel en 9 secciones, y 47 de las 60 páginas dependen de capacidades que faltan. Demostración tiene 4 bloques, con las 8 entradas del formulario en el orden original; la casilla comercial depende de #1425 sin desplegar, y la nota y las garantías se reproducen como texto.

**Por hacer cuando haya sesión:** medir en cada borrador, a los tres anchos, altura total, tamaño de h1, desbordamiento horizontal, número de imágenes y de h2/h3, y comparar con la tabla. Los umbrales de lectura serán la altura (±10 %), el tamaño de h1 y la ausencia de desbordamiento.
