-- Traducciones de contenido (catálogo multilingüe): copia PUBLICADA aparte del borrador, para que editar una traducción
-- ya publicada no la retire de la tienda. Aditiva: dos columnas nuevas que admiten NULL, BD de cada empresa.
--
-- content_translations.published_fields / published_slug:
--   lo que se sirve en la web cuando status = 'validated'. «Validar y publicar» copia ahí el borrador (fields, slug).
--   Mientras fields difiera de published_fields, la ficha tiene «cambios sin publicar»: la tienda y el carrito siguen
--   mostrando la versión publicada. NULL = no hay copia aparte (se sirve fields, como hasta ahora).
-- Las filas ya validadas se rellenan con su contenido actual: no cambia nada de lo que se ve en la web.
ALTER TABLE content_translations ADD COLUMN published_fields JSON NULL;
ALTER TABLE content_translations ADD COLUMN published_slug VARCHAR(190) NULL;
UPDATE content_translations SET published_fields = fields, published_slug = slug WHERE status = 'validated' AND published_fields IS NULL;
