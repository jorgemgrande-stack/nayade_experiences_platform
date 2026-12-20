-- Opiniones generales del sitio (QS-06 / QS-05): una opinión ya no tiene que colgar de un producto.
-- Aditiva: un valor nuevo en el enumerado entityType ('site') y tres columnas que admiten NULL o tienen valor por defecto.
--   locale          idioma en que se escribió la opinión (de | es | en); la web solo muestra las de su idioma.
--   source          origen: 'form' (formulario público) | 'historic' (importada de la web antigua); NULL en las de producto.
--   consentPublish  la persona marcó que acepta que su opinión se publique con su nombre (las importadas no lo traen: 0).
-- Las filas existentes no cambian: entityType conserva sus valores y las columnas nuevas quedan en NULL / 0.
-- Las opiniones nuevas nacen en estado pending: nada se ve en la web hasta que alguien las aprueba.
ALTER TABLE reviews MODIFY COLUMN entityType ENUM('hotel','spa','experience','pack','restaurant','site') NOT NULL;
ALTER TABLE reviews ADD COLUMN locale VARCHAR(8) NULL;
ALTER TABLE reviews ADD COLUMN source VARCHAR(24) NULL;
ALTER TABLE reviews ADD COLUMN consentPublish BOOLEAN NOT NULL DEFAULT 0;
