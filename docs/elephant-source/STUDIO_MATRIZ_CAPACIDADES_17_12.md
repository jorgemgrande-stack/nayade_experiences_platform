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
| H-08 | Tamaño de letra «solo móvil» de las tarjetas | ❌ **no surte efecto** | Ver reproducción abajo |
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
| H-08, H-12 | CAP-10 (carrusel accesible), CAP-19 (imágenes responsivas) | **Hallazgo nuevo** (ajuste por dispositivo); H-08 es un defecto, H-12 una ampliación |
| H-09 | CAP-02 (datos enlazados), CAP-06 (listado: «estado vacío») | Contrato de Studio #1429 |
| H-10 | CAP-02, CAP-04, CAP-09 (configurador/cotizador) | D2 es el soporte de datos de CAP-02 para planes; CAP-09 sigue «No disponible» |
| H-11 | CAP-07 (`/solicitar-demostracion` figura como página dependiente) | Decisión de publicación |
| — | **CAP-08** (alta con verificación) | **Sin avance**: No disponible, XL, Alta; bloquea la prueba gratuita. Ningún hallazgo de esta matriz lo toca |
| — | CAP-03, 05, 13, 14, 15, 16, 17, 18, 20, 23, 24 | Sin hallazgo en esta pasada |

## H-08: el ajuste «solo móvil» del tamaño del texto no cambia el tamaño efectivo (reproducción para Studio)
Entorno: tenant `big-elephant` (borrador privado, sin publicar), página `portada`, bloque «Tarjetas» 5 de 26 (5 tarjetas), 17/12/2026.
1. Abrir `/admin/studio/portada`, cambiar a vista móvil (icono de móvil), seleccionar el bloque en Estructura.
2. Pestaña **Diseño → «Por dispositivo · Solo móvil» → Tamaño del texto = «Pequeño»** (el inspector marca «Personalizado»). Guardar (aparece «Borrador guardado»).
3. Recargar el editor: el valor persiste («Pequeño», «Personalizado»). Abrir `/admin/cms/paginas/vista-previa/portada`.
4. Medir con un iframe a 390 px (y a 1280 px) los estilos calculados de la sección:
   - Antes: párrafo de tarjeta **14 px**, titular **18 px**; altura de la sección **2.527 px** (390) / 1.136 px (1280).
   - Después de guardar y reabrir: párrafo **14 px**, titular **18 px**, mismas alturas. **Sin cambio.**
5. Esperado: el texto del cuerpo (y/o de las tarjetas) más pequeño a 390 px. Hipótesis para Studio: el valor se guarda en el estilo del bloque pero el texto interno de cada tarjeta (con tamaño propio) no lo hereda, o la regla móvil no llega al render del bloque `cards`. Comprobar también «Tamaño de los títulos», «Interlineado» y espacio interior, no probados porque no cambian la altura.
Restablecido y guardado después de cada prueba (Portada sin ajustes residuales).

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
