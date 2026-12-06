# Catálogo multilingüe: campos por idioma y campos compartidos

Funcionalidad común de Big Elephant: cualquier empresa con varios idiomas habilitados edita, previsualiza y publica por idioma
los textos de su catálogo. Cada entidad conserva **un único registro comercial**; el idioma solo añade texto editorial
(`content_translations`).

| Entidad | Se traduce por idioma | Compartido (todos los idiomas) |
|---|---|---|
| Producto | nombre, descripción corta y completa, SEO, duración, requisitos, incluye / no incluye, texto del botón de solicitud, dirección (slug) | identificador, categoría, precio base, impuestos, inventario, plazas, estado de venta, imágenes |
| Opción (variante) | nombre, descripción | producto, importe y tipo (fijo / porcentaje / por persona), cantidades mín./máx., caducidad, obligatoriedad, estado |
| Extra (suplemento, una opción con grupo de suplemento) | nombre, descripción | importe por tramos, cantidades, reglas de selección |
| Convocatoria | nombre, horario, lugar | fechas, precisión de fechas, plazas, estado |
| Categoría | nombre | productos asociados, orden, estado |
| Lugar de servicio | nombre, descripción | dirección, coordenadas, configuración operativa |
| Pack | título, subtítulo, descripciones, etiqueta, texto del precio, público, SEO | productos incluidos, cantidades, precios, descuentos, disponibilidad |

## Estados de una traducción
`Sin traducir` → `Borrador` → `Validada` (publicada) → `Cambios sin publicar` (publicada con un borrador posterior).

- **Guardar** deja un borrador. Si la traducción ya estaba publicada, la web **sigue sirviendo la copia publicada**
  (`published_fields` / `published_slug`, migración 0101) hasta que se vuelva a validar.
- **Validar y publicar** copia el borrador a la copia publicada. **Retirar de la web** la devuelve a borrador (sin borrar texto).
- La tienda, las landings, el carrito, los documentos del pedido y la comprobación de compra leen siempre
  `listContentTranslations(..., onlyValidated = true)`, que ya devuelve la copia publicada.
- La vista previa del editor (`cms.productPreview`) usa el borrador y los importes compartidos del producto; solo la ve la persona administradora.
