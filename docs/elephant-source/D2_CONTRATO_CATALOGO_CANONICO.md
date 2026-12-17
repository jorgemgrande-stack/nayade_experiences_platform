# D2 — Contrato canónico del catálogo para Studio (BORRADOR para revisión)

Apilado sobre D1. **No registra ninguna fuente, no crea concesiones y no habilita acceso:** `SOURCE_DESCRIPTORS` sigue vacía.
Código: `server/dataSources/catalogContract.ts` (clasificación explícita de columnas) y su test.

## Clasificación (`experiences`)
- **Pública** (se sirve si hay concesión; sin lista de campos, solo estas): `slug`, `title`, `shortDescription`, `description`,
  `coverImageUrl`, `gallery`, `image1–4`, `metaTitle`, `metaDescription`, `basePrice`, `currency`, `discountPercent`,
  `discountExpiresAt`, `duration`, `durationDays`, `minPersons`, `maxPersons`, `difficulty`, `includes`, `excludes`,
  `requirements`, `requestCtaLabel`.
- **Reservada** (solo si la concesión la nombra y se confirma el aviso): `isFeatured`, `sortOrder`, `offerMode`,
  `requestDatesFrom/Until`, `taxRate`, `pricingType`, `unitCapacity`, `maxUnits`, `hasTimeSlots`, `serviceDateMode`, `productType`, `updatedAt`.
- **Interna** (jamás exponible, ni con aviso): `id`, `categoryId`, `locationId`, `isActive`, `isPublished`, `isPresentialSale`,
  `fiscalRegime`, `providerPercent`, `agencyMarginPercent`, `supplierId`, `supplierCommissionPercent`, `supplierCostType`,
  `settlementFrequency`, `isSettlable`, `createdAt`.
- **Cerrado por defecto:** toda columna nueva sin clasificar es interna y hace fallar el test hasta que se clasifique.

## Decisiones que necesita Dirección antes de implementar la fuente real (D2)
1. Revisar la lista (en especial `taxRate` y `productType` como reservadas, y `basePrice` como pública).
2. Categorías y lugares se exponen resueltos (nombre), nunca por id interno: ¿colecciones propias (`categories`, `locations`)?
3. Solo se sirve lo **publicado y activo**; los borradores solo en vista previa privada del propietario. Sin disponibilidad inventada.
4. Precios en web dinámica: siempre de la fuente, nunca manuales definitivos (regla de Portada).

## Estados de bloque (coordinación con Studio ST-10/11)
La fuente real devolverá cuatro estados distinguibles: **cargando**, **vacío** (no se muestra nada al visitante), **error** (con
reintento acotado) y **datos**; con altura de esqueleto reservada. La presentación es de Studio (rama de estados de bloques
dinámicos, otra sesión); D2 no toca `PageBlocksView`, `Editions` ni `siteUiText`, ni las consultas `public.*`.

## Fuera de alcance
Registrar la fuente, concesiones reales, cambios de esquema o de permisos, y la presentación de Studio.
