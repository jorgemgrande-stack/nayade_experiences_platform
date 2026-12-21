# Contrato del inspector para precios dinámicos (Studio ↔ Web D2)

Estado: **contrato alineado con Web (#1435, D2); inspector implementado en #1442, ya integrado en `integration/elephant-source`** (`Inspector.tsx`, `PageBlocksView.tsx`; revisado 21/12). No toca checkout ni pagos. Esta rama es solo documentación.

## Objetivo
Que un plan de la «Tabla de precios» pueda **mostrar el precio publicado del catálogo** en lugar de un texto escrito a mano, sin romper los bloques existentes y sin que un precio retirado siga a la vista ni se pueda contratar.

## Datos (campo opcional por plan; los bloques antiguos no lo tienen)
Se adopta el de Web tal cual:
```ts
// PricingPlan.priceRef?: PriceRef
type PriceRef = { v: 1; plan: string /* key estable del plan en el catálogo */; tariff: "monthly" | "yearly" };
```
- Sin `priceRef` → **byte a byte como hoy** (precio, periodo, notas y botón manuales). Ningún bloque existente se migra.
- Importe, moneda, periodo e IVA **nunca** se guardan en el bloque: salen de la proyección publicada de Web.
- Los campos manuales **se conservan en los datos pero no se pintan** mientras haya `priceRef`; «Desvincular» los devuelve (reversible).
- Un `priceRef` ilegible o de versión desconocida **no cuenta como «sin referencia»**: es «enlazado e indisponible» (`unavailable`). Nunca vuelve el texto manual por un fallo.
- Selector mensual/anual del bloque (`billing`): **comportamiento actual (corregido 21/12): el selector NO cambia la tarifa de un plan enlazado.** En `PricingPlanCard` (`PageBlocksView.tsx`), `const useAnnual = !linked && toggle && annual && !!p.priceAnnual;` solo actúa sobre planes sin enlace; cada plan enlazado usa siempre su `priceRefTariff`. Para mostrar ambos periodos hay que poner **dos planes** (uno `monthly` y otro `yearly`). Si el plan no tiene la tarifa pedida, esa vista es `unavailable`/`retired` según el catálogo, nunca el manual.
  - **Decisión pendiente de Dirección:** ¿corregir el código para que el selector cambie la tarifa de los planes enlazados, o dejar el contrato como está (dos planes)? Hasta entonces rige lo descrito aquí.

## Almacenamiento en el bloque (implementado en #1442)
El plan guarda campos planos y dispersos (solo si no están vacíos): `priceRefPlan` (key estable), `priceRefTariff` (`monthly`/`yearly`) y `priceRefV` (versión, 1). Es la forma plana del `PriceRef {v, plan, tariff}`; el saneador del servidor conserva una referencia ilegible o de versión desconocida (no la descarta) para que se pinte como `unavailable`. «Desvincular» vacía los tres y devuelve el precio manual, que seguía guardado.

## Estados que devuelve la proyección de Web
`available`, `on_request`, `coming_soon`, `in_preparation`, `retired`, `unavailable` (retirado = el catálogo responde y ya no se ofrece; no disponible = fallo técnico, datos no válidos o referencia ilegible).

## Reglas de pintado (Studio)
| Estado | Precio | Botón / contratar |
|---|---|---|
| Sin `priceRef` | el manual | el escrito en el bloque |
| `available` | el del catálogo (importe, periodo, IVA) | permitido; la contratación real siempre revalida en servidor |
| `on_request` | ninguno; texto traducido «Consultar precio» / «Preis auf Anfrage» / «Price on request» | **ninguno por ahora**: sin destino de contratación (tampoco un contacto del bloque) hasta que Web defina el destino |
| `coming_soon` / `in_preparation` | ninguno; «Próximamente» / «En preparación» | no |
| `retired` / `unavailable` / carga sin resolver / error | ninguno; «No disponible» | **no se pinta ningún destino de contratación** |
El cliente nunca pinta un precio manual obsoleto con un bloque enlazado, ni siquiera mientras carga. Los textos van con paridad ES/DE (`tx`).

## Inspector (P0: todo desde la interfaz, sin JSON)
- Por plan: «Origen del precio» → «Escrito a mano» (por defecto) / «Del catálogo».
- «Del catálogo»: selector de los planes y tarifas de la fuente (no se escribe a mano la clave), con teclado y lector; vista previa del precio resuelto y su estado (chip); «Desvincular».
- Plan retirado o no disponible: aviso en el lienzo y en la validación previa a publicar, con salida: elegir otro o pasar a «Escrito a mano». **Hoy es solo un aviso, no bloquea** (ver «Estado de implementación»).
- Mismos permisos que editar el bloque; el selector exige poder leer la fuente `catalogo-planes` (concesión de Web, solo desde el CRM central). Sin concesión el selector explica por qué no hay planes y el bloque sigue con texto manual.

## Estado de implementación (#1442)
- Inspector: «Origen del precio» (Escrito a mano / Del catálogo), selector de plan, selector de periodo, chip de estado y «Desvincular»; oculta los precios manuales mientras haya enlace. Textos con paridad ES/DE.
- Pintado público: precio del catálogo o texto de estado por idioma; botones solo si el estado es `available`; un enlace nunca pinta el precio manual, ni cargando.
- Fuente: **la ruta del servidor existe** (`GET /api/public/plan-price`, `server/dataSources/planPriceRoute.ts`, montada desde `server/_core/index.ts`; inerte salvo `PLAN_PRICE_ROUTE=on` y sin concesiones concedidas). **El cliente aún no la consume**: `client/src/lib/priceCatalog.ts` usa «sin fuente» por defecto (todo enlazado sale `unavailable`) y no hay ninguna llamada a `/api/public/plan-price` en `client/`. Una fuente simulada solo existe en compilaciones con `VITE_PRICE_SIM=1` para QA.
- Validación previa a publicar: **implementada como aviso, no bloqueante** (`usePublishPriceReview` en `priceCatalog.ts`, usado en `StudioPage.tsx`; reglas en `shared/studio/prePublish.ts`: referencia ilegible, plan retirado, no disponible o catálogo sin conectar; ninguna de esas incidencias lleva `blocking`, y el aviso dice «Puedes guardar y publicar igualmente»). Hacerla bloqueante sería una decisión pendiente.

## Compatibilidad y seguridad
- Campo aditivo: un cliente o servidor antiguo lo ignora y muestra el manual (que sigue guardado).
- El cliente no calcula precios ni cachea más que el TTL de la autoridad (decisión §6-D de Web).
- Sin escritura: este contrato no crea pedidos, no toca Stripe ni el carrito.

## Pruebas previstas (Studio)
Bloque sin `priceRef` idéntico al actual; cada estado; `priceRef` ilegible → indisponible; `tariff` ausente en el plan; selector mensual/anual con un plan sin una de las tarifas; conserva y recupera los manuales; inspector por teclado; paridad DE; validación previa (hoy solo aviso; bloqueante si se decide); empresas ficticias distintas (sin concesión no hay selector).

## Pendiente con Web
1. Destino de contratación para `on_request` (hoy ninguno) y si el texto «Consultar precio» es el definitivo.
2. Cuándo se conecta la ruta real (decisión A–F de Web); el inspector la consumirá sin cambios de contrato.
3. Cómo se entrega el destino de contratación de `available` (siempre servidor, nunca el bloque).
4. Proyección servidor de `blockStates` y de productos por categoría (#1440): ver requisitos de integración enviados a Web.
