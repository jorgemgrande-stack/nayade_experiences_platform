# D2 — Contrato canónico del catálogo para Studio (BORRADOR para revisión)

Apilado sobre D1. **No registra ninguna fuente, no crea concesiones y no habilita acceso:** `SOURCE_DESCRIPTORS` sigue vacía.
Código: `server/dataSources/catalogContract.ts` (clasificación explícita de columnas) y su test.

## Clasificación (`experiences`)
- **Pública** (se sirve si hay concesión; sin lista de campos, solo estas): `slug`, `title`, `shortDescription`, `description`,
  `coverImageUrl`, `gallery`, `image1–4`, `metaTitle`, `metaDescription`, `currency`, `duration`, `durationDays`, `minPersons`, `maxPersons`, `difficulty`, `includes`, `excludes`,
  `requirements`, `requestCtaLabel`.
- **Reservada** (solo si la concesión la nombra y se confirma el aviso): `basePrice`, `discountPercent`, `discountExpiresAt` (precio solo si se publica expresamente como precio comercial; nunca coste ni tarifa privada), `isFeatured`, `sortOrder`, `offerMode`,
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

## Decisiones de Dirección adoptadas en QA (17/12)
- Categorías y ubicaciones por **nombre/slug** (`CATALOG_RESOLVED_FIELDS`), nunca por id.
- Público: solo publicado y activo. Borradores: solo vista privada autorizada del propietario, con aviso (`isVisibleTo`).
- Precios dinámicos siempre desde la fuente. `basePrice` reservado; `taxRate` y `productType` reservados; internos y columnas nuevas, cerrados.

## Contraste con el catálogo central real (pendiente de decidir la fuente)
`experiences` es el catálogo de **experiencias turísticas** de la plataforma heredada, **no** el catálogo de planes y productos de Elephant Source.
El catálogo central de planes vive en `server/catalog/` (semilla `elephantSourceV1.ts`, especificaciones `commercial/specs.ts`; en producción la verdad es la BD editable desde el CRM): `SeedProduct{ key, family, draft(ProductDraft), prices[{kind monthly|yearly, amountCents, unit}] }`, importes en céntimos **sin IVA (21 % aparte)**, estado comercial (`coming_soon|in_preparation|on_request|available`) y CTA (`demo|contact|waitlist`).
Para la Portada de big-elephant (planes y tarifas) la fuente correcta sería ese catálogo, no `experiences`. **Falta:** (1) contrato de columnas/campos equivalente para `ProductDraft` y precios (públicos: nombre, descripción, `includes`, precio y periodo; reservados: notas internas, composición propuesta; internos: `internal.notes`); (2) decidir si se expone la BD del catálogo o su instantánea publicada; (3) IVA y periodo como campos explícitos de la fuente, no texto manual; (4) estado comercial visible al visitante. Sin descriptor registrado ni concesión.

## Proyección publicada del catálogo de planes (borrador de diseño, 17/12)

Código: `server/dataSources/planCatalogProjection.ts` (+ test). Función pura sobre el `SiteDocument` ya publicado; no registra fuentes ni concesiones.

| Aspecto | Regla |
|---|---|
| Origen | Solo documento publicado (`preview:false`); una vista previa se rechaza entera. Nunca el seed ni importes copiados a mano. |
| Moneda | Explícita por tarifa; solo `EUR` admitida (ampliar exige decisión de Dirección). Ausente o distinta → tarifa rechazada. |
| Periodo | `monthly`→`month`, `yearly`→`year` (la tarifa anual es una tarifa propia, no se deriva). Dos tarifas del mismo periodo = ambiguo → plan rechazado. |
| IVA | `tax:{treatment: excluded|included, rateBp}` obligatorio (hoy: excluido, 2100 pb). Sin tratamiento explícito → rechazada. |
| Vigencia | `validFrom` = generación de la versión de catálogo; `validUntil:null` mientras sea la versión vigente; cada tarifa lleva `catalogVersion`. |
| Retirada | `ProjectionHolder.apply(nueva)` devuelve lo retirado (plan o tarifa) y lo marca; deja de poder contratarse hasta que se vuelva a publicar. |
| Contratar | `contractableTariff(holder, plan, periodo, {seenVersion?, contractable?})` no recibe importes: devuelve la tarifa vigente o lanza `TariffError` (sin proyección, desconocido/retirado, versión caducada, estado no contratable —solo `available` por defecto—, sin tarifa para ese periodo). |

Pendiente (no hecho, requiere decisión): dónde se guarda la proyección vigente en producción (hoy solo en memoria), cómo el Checkout de Stripe compara `seenVersion` con la versión vigente, y si `on_request` puede contratarse tras aprobación comercial.

## Autoridad persistente y revalidación en Checkout (decisiones de Jorge, 17/12) — integración en QA, sin producción

**Autoridad:** la versión PUBLICADA PERSISTENTE del catálogo central, la que ya guarda `MysqlWebStore` y sirve `WebService.site("published")` (compartida por todas las réplicas; hoy ya la releen de la base el cotizador, la licencia y el pedido). No se crea almacenamiento nuevo. La memoria es solo caché invalidable: `server/dataSources/planCatalogAuthority.ts`.
- `read()` puede servir caché (TTL) para listados; `fresh()` y `tariffForContract()` releen SIEMPRE de la base. Reiniciar o añadir una réplica no requiere estado previo.
- La versión es la huella del contenido publicado (`site().version`): si cambia, la caché se sustituye y se anota lo retirado.

**Checkout (`server/stripe/catalogRevalidation.ts` + gancho en `StripeCheckoutService.start`):** con `revalidateCatalog: true` (apagado por defecto), antes de abrir el pago el servidor recotiza con el catálogo vigente y compara con el presupuesto del pedido y con lo que vio la persona (`seen`: versión, importe, moneda). Si cambia versión, importe, moneda o la configuración deja de ser válida → `StripeCheckoutError("reconfirm", …, {changes, current})` (HTTP 409 en la API de Stripe) y no se crea nada en Stripe; la persona debe revisar y confirmar de nuevo (nuevo pedido con las condiciones vigentes). `on_request` o `contractable ≠ self_service` → `unsupported`: solo solicitud, ni cobro ni contratación directa. Los controles anteriores (Price real de Stripe, importes, IVA exclusivo) siguen igual.

**Pendiente de decidir/hacer antes de activar:** (1) cablear `revalidateCatalog` y el parámetro `seen` en `selfService.ts`/`panelConversion.ts` (hoy esas capas devuelven un 409 genérico: hay que mostrar `details`); (2) pantalla de «nueva confirmación» con importe anterior/vigente; (3) activar el interruptor solo tras QA con réplicas reales; (4) prueba MySQL con dos procesos (las de aquí simulan réplicas con una «base» compartida en memoria).
