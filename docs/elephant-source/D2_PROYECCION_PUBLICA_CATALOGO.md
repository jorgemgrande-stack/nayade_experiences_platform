# D2 · Proyección pública del catálogo publicado (diseño y borrador, 17/12)

Estado: **borrador de diseño con código de solo lectura y QA simulada**. No cablea nada: sin rutas, sin cambios en `getTenantPage`, sin Stripe/Checkout, sin contactos ni cambios de clientes, sin publicar Portada ni tocar dominios. `SOURCE_DESCRIPTORS` sigue vacía: ninguna concesión es posible hasta que Dirección autorice el descriptor.

## 1. Qué se entrega

| Pieza | Archivo | Qué hace |
|---|---|---|
| Referencia estable | `server/dataSources/planPriceRef.ts` | `PriceRef { v:1, plan, tariff: monthly\|yearly }`, `parsePriceRef`, `tariffKey` (`plan:periodicidad`) y `resolvePriceRef` |
| Vista de precio | `server/dataSources/priceView.ts` | `priceView(manual, ref, estado, idioma)`: qué se pinta y si se puede contratar |
| Fuente con concesiones | `server/dataSources/planCatalogSource.ts` | `catalogo-planes` (`granted`, sin borradores): colecciones `planes` y `tarifas`, campos públicos y reservados |
| Pruebas | `planPublicProjection.test.ts` (15) y `blockStates.catalogGrande.mysql.test.ts` (4, MySQL) | referencias, estados, concesiones, aislamiento, invalidación, réplicas, reinicio, catálogo >50, idiomas |

## 2. Contrato de referencias (para Studio)

- Identificadores **estables y no editables a mano**: `plan` = `key` del plan en el catálogo; `tariff` = `monthly` | `yearly`. El importe, la moneda, el periodo y el IVA **nunca** se guardan en el bloque: salen de la proyección publicada.
- Campo opcional en cada plan del bloque de precios (nombre propuesto: `priceRef`). **Sin `priceRef` el bloque funciona exactamente como hoy** (texto manual y botón). El selector del inspector lista planes y tarifas de la fuente (no se escriben a mano) y permite «Desvincular».
- Un `priceRef` ilegible no se trata como «sin referencia»: se trata como **enlazado e indisponible** (nunca vuelve el texto manual por un fallo de edición).

## 3. Estados y regla «enlazado nunca muestra texto manual»

| Estado | Cuándo | Texto de precio | Contratar |
|---|---|---|---|
| `available` | plan `available` y tarifa vigente | importe/periodo/IVA **del catálogo** | permitido (la contratación real **siempre** revalida en servidor) |
| `on_request` | plan «a petición» | ninguno («Consultar» a decidir con Studio) | no |
| `coming_soon` / `in_preparation` | plan no vendible aún | ninguno | no |
| `retired` | el catálogo responde bien y plan/tarifa ya no se ofrece | ninguno | no |
| `unavailable` | fallo técnico al leer, o datos publicados no válidos para esa tarifa, o referencia ilegible | ninguno | no |

- **Retirada ≠ fallo técnico:** `retired` es definitiva y comprobable (catálogo sano); `unavailable` es transitoria: no se cachea como verdad, se reintenta y debe avisar a operación. De cara a la persona ambos ocultan precio y contratación; difieren en caché, aviso y reintento.
- Sin estado resuelto todavía (carga) → oculto y sin contratar, nunca el manual.

## 4. Invalidación

- La autoridad es la versión **publicada persistente** (MySQL compartido); la memoria es una caché invalidable (`PlanCatalogAuthority`). Los listados/pintado usan `read()` (TTL); contratar usa `fresh()`/`tariffForContract` (relee siempre).
- Al publicar/retirar en el catálogo central: `invalidate()` en la réplica que publica; las demás convergen por TTL (probado: dos réplicas y reinicio dan la misma verdad; contratar rechaza lo retirado aunque la caché aún sirva el precio).
- Las páginas con precios enlazados **no deben cachearse más tiempo que el TTL de la autoridad** (pendiente de decisión, ver §6-D).

## 5. Concesiones, autorización y aislamiento (probado en simulación)

- `access: "granted"`, sin concesión → `no_grant` (cerrado por defecto, auditado). Una empresa no se concede a sí misma. Revocar corta el acceso.
- Públicos: nombre, estado comercial, tarifas (importe, moneda, periodo, IVA). **Reservados** (solo si la concesión los nombra): límites e «incluye» del plan, versión del catálogo. Nada interno.
- `supportsDraft: false`: ninguna vista previa del catálogo llega a una web. `maxItems` recorta.
- El catálogo es de la plataforma (igual para todas las empresas); el aislamiento es **de acceso**, no de datos.

## 6. Decisiones arquitectónicas PENDIENTES (propuesta, sin implementar)

- **A. Autorizar el descriptor** `catalogo-planes` en `SOURCE_DESCRIPTORS` y quién concede (¿concesión por empresa, o una por defecto para webs de plan Studio?). *Propuesta:* concesión explícita por empresa, con campos públicos por defecto y `maxItems` 50. No se ha añadido a la lista.
- **B. Retirada persistente.** `ProjectionHolder` recuerda lo retirado solo en memoria; tras reinicio, una tarifa retirada es indistinguible de una desconocida. Para el pintado **no hace falta** (ambas son `retired`, probado). Si se quiere motivo/fecha de retirada: derivarla de entradas `unpublished` de `web_entries` (persistente) o de la historia de versiones. *Propuesta:* no implementarlo hasta que haya un caso de uso.
- **C. Dónde se resuelve.** *Propuesta:* en servidor, dentro de `getTenantPage` (como `renderBlockTokens`), añadiendo `priceStates` al payload aditivo, para que el cliente no consulte el catálogo y el HTML/SEO salga con el precio correcto. Alternativa: consulta pública aparte desde el cliente.
- **D. TTL/caché de páginas con precios enlazados** y quién invalida al publicar el catálogo (¿evento, o solo TTL de 30 s?).
- **E. Texto de `on_request`** y de `coming_soon`/`in_preparation` (¿«Consultar», «Próximamente»?): decisión de contenido de Studio/Dirección.
- **F. Monedas e IVA.** Hoy solo EUR (`SUPPORTED_CURRENCIES`); mostrar «IVA incluido/no incluido» sale del catálogo. Otras monedas requieren decisión de Dirección.
- **G. Fuera de alcance** (no se toca): Stripe, Checkout y el 409 de reconfirmación (`revalidateCatalog`, `mustReconfirm`), que esperan su revisión.

## 7. Criterios de aceptación

1. Un bloque sin `priceRef` es idéntico, byte a byte, al de hoy (texto manual y botón).
2. Un bloque con `priceRef` y tarifa vigente muestra importe, periodo e IVA del catálogo, formateados por idioma; cambiar el texto manual no cambia nada.
3. Un bloque con tarifa `retired`, `unavailable`, `on_request`, `coming_soon` o `in_preparation` **no muestra texto de precio manual** y **no ofrece contratar**.
4. Un fallo técnico del catálogo nunca se presenta como retirada ni se cachea como verdad; al volver la base, se recupera solo.
5. Tras publicar un cambio en el catálogo, la página converge en ≤ TTL (o al instante con invalidación) y la contratación revalida siempre en servidor.
6. Una empresa sin concesión vigente no lee la fuente; con concesión solo ve los campos permitidos; revocar corta el acceso; ningún borrador llega a la web.
7. Dos réplicas y un reinicio dan el mismo resultado.
8. Todo precio visible tiene su identificador estable (`plan:periodicidad`) y la versión del catálogo con la que se calculó.
9. El inspector permite vincular, desvincular y ver el importe resuelto sin tocar código ni base de datos (P0).
10. Catálogo >50 productos y varios idiomas no alteran los estados de los bloques de productos (ver hallazgo H-13).

## 8. Hallazgo H-13 (catálogo grande)

El bloque «Productos» del cliente pide solo los 50 primeros productos y filtra la categoría **en el navegador**. Con más de 50 productos, un bloque de categoría cuyos productos quedan después del puesto 50 se ve vacío (se oculta) aunque existan; con «Todo» sí pide la segunda página. El estado del servidor coincide con lo que el bloque pinta (`empty`), pero la causa es del cliente. *Propuesta para Studio:* que la consulta del bloque filtre por categoría en servidor (parámetro `categorySlug` que `getExperiences` ya admite) o pagine hasta completar.
