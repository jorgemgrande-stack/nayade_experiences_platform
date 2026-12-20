-- Opiniones generales del sitio (QS-06 / QS-05): una opinión ya no tiene que colgar de un producto.
-- 100 % aditiva: tres columnas nuevas que admiten NULL o tienen valor por defecto. No se toca el enumerado entityType.
--   locale          idioma en que se escribió la opinión (de | es | en); la web solo muestra las de su idioma.
--   source          origen: 'form' (formulario público) | 'historic' (importada de la web antigua); NULL en las de producto.
--   consentPublish  la persona marcó que acepta que su opinión se publique con su nombre (las importadas no lo traen: 0).
-- Una opinión del sitio se guarda como entityType = 'experience', entityId = 0 y source NO nulo. Ningún producto real tiene id 0,
-- y las consultas de reseñas de producto excluyen las filas con source: nunca las ven.
-- Las filas existentes no cambian. Las opiniones nuevas nacen en pending: nada se ve en la web hasta que alguien las aprueba.
ALTER TABLE reviews ADD COLUMN locale VARCHAR(8) NULL;
ALTER TABLE reviews ADD COLUMN source VARCHAR(24) NULL;
ALTER TABLE reviews ADD COLUMN consentPublish BOOLEAN NOT NULL DEFAULT 0;
