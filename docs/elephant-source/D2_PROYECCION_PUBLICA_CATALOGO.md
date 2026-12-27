# D2 · Proyección pública del catálogo publicado (diseño y borrador, 17/12)

Estado: **diseño original (17/12) con código de solo lectura y QA simulada; el estado vigente se resume en la nota siguiente**. Sin Stripe/Checkout, sin contactos ni cambios de clientes, sin publicar Portada ni tocar dominios.

> **Estado vigente en la integración (revisado 21/12).** La decisión A está registrada: `SOURCE_DESCRIPTORS` contiene `planCatalogDescriptor("authorized")` (`server/dataSources/descriptors.ts`), pero **no se ha concedido nada a ninguna empresa**. La ruta real existe: `GET /api/public/plan-price` (`server/dataSources/planPriceRoute.ts`), montada desde `server/_core/index.ts` mediante `installPlanPriceRoute`, que queda **inerte salvo `PLAN_PRICE_ROUTE=on`** y con un proveedor de conexiones (`registerPlanPriceConnectionsFromEnv`, hoy sin llamar desde el arranque). El cliente de Studio todavía no la consume. Las secciones 1 a 9 conservan el texto de diseño; donde difieren del código, prevalece esta nota y las correcciones marcadas en línea.

## 1. Qué se entrega

| Pieza | Archivo | Qué hace |
|---|---|---|
| Referencia estable | `server/dataSources/planPriceRef.ts` | `PriceRef { v:1, plan, tariff: monthly\|yearly }`, `parsePriceRef`, `tariffKey` (`plan:periodicidad`) y `resolvePriceRef` (la lectura y el saneado de la referencia que usa el cliente están en `shared/priceRef.ts`) |
| Vista de precio | `server/dataSources/priceView.ts` | `priceView(manual, ref, estado, idioma, texts)`: qué se pinta y si se puede contratar (`texts` = textos por estado configurados por la empresa; opcional) |
| Fuente con concesiones | `server/dataSources/planCatalogSource.ts` | `catalogo-planes` (`granted`, sin borradores): colecciones `planes` y `tarifas`, campos públicos y reservados |
| Pruebas | `planPublicProjection.test.ts` (36 casos en la punta de integración; el borrador original tenía 15). Nota: `blockStates.catalogGrande.mysql.test.ts` (4, MySQL), citado en el borrador, **no está en la punta de integración** | referencias, estados, concesiones, aislamiento, invalidación, réplicas, reinicio, catálogo >50, idiomas |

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

## 6. Decisión A–F: recomendación concreta (pendiente de aprobación; nada se registra ni se conecta)

| | Decisión | Recomendación | Por qué |
|---|---|---|---|
| **A** | Autorización y mínimo privilegio | **Un PR de decisión aparte** que añade el descriptor `catalogo-planes` (`status: "authorized"`) a `SOURCE_DESCRIPTORS` y cambia el test que hoy exige lista vacía. Concesiones **solo desde el CRM central** (permiso de operador; ya existe el circuito D0/D1): una por empresa y colección (`tarifas`; `planes` solo si se necesita), **nunca `*`**, campos listados explícitamente (los públicos), `maxItems: 50`, **vencimiento obligatorio** (recomendado 12 meses; renovar = acción trazada) y motivo ≥ 5 caracteres. Los campos reservados (límites, «incluye», versión) solo con aviso confirmado y motivo propio. Sin concesión automática por plan comercial. La propia web de la plataforma también la necesita (misma ruta, sin excepciones: P0) | Reutiliza lo ya construido y probado: `DataGrantService` (motivo, vencimiento, `self_grant` prohibido), eventos de concesión (`granted/limited/extended/revoked` con actor y motivo) y auditoría por lectura (empresa, fuente, colección, `grantId`, nº de elementos). Una concesión por empresa evita privilegios implícitos y deja rastro; el vencimiento obliga a revisar |
| **B** | Retirada vs fallo técnico | Mantener los dos estados. `retired` = catálogo sano y esa tarifa ya no se ofrece (definitivo, se puede cachear hasta el TTL). `unavailable` = fallo al leer **o** dato publicado no válido (`invalid_price`): transitorio, **no se cachea**, se registra con contador (`catalog_unavailable`) y se propone alerta si se repite en 5 min; `invalid_price` avisa al responsable del catálogo. **No** persistir motivo/fecha de retirada ahora (tras reinicio ya se comporta igual); si operación lo pide, derivarlo de entradas `unpublished` de `web_entries` en otro PR | La persona ve lo mismo (sin precio ni contratar) pero la operación necesita distinguir «lo retiramos» de «algo falla» para no tratar una caída como retirada (probado) |
| **C** | Invalidación y TTL | **Concesiones: sin caché** → una revocación o vencimiento corta el acceso en la lectura siguiente (probado). **Retirada/cambio de catálogo:** invalidación inmediata en la réplica que publica + **TTL de 30 s** en las demás; ventana máxima de precio obsoleto = 30 s, documentada y probada; pasado el TTL con la base caída → `unavailable`, **nunca** el precio viejo. Contratar relee siempre. Las respuestas con `priceRef` no se cachean en CDN ni caché compartida más de 30 s (la ruta real responde `no-store`). La sonda de versión opcional de §9 es el mecanismo previsto para eliminar la ventana; sin sonda rige el TTL de 30 s. Si 30 s no es aceptable: comprobar la versión publicada (consulta barata) en cada petición, o evento entre réplicas | Cota explícita y verificable de obsolescencia sin acoplar réplicas; la alternativa estricta queda descrita, no implementada |
| **D** | Moneda y extensibilidad | **EUR por defecto**, importes en céntimos enteros. Opción `currencies` (lista explícita, cerrada por defecto) **ya implementada y probada pero sin activar**; el formato sale de `Intl` con la moneda del dato. Añadir una moneda exige decisión de Dirección y revisar IVA por país (y Stripe, fuera de alcance). Moneda no admitida → la tarifa se rechaza (`invalid_price`) | Hoy no cuesta nada dejar el punto de extensión y no abre ninguna moneda sin decisión |
| **E** | Textos configurables | Tres niveles: **valores por defecto** es/de/en en código («Consultar», «Próximamente», «En preparación»); **sobrescritura por empresa e idioma** en ajustes de Studio (`on_request`, `coming_soon`, `in_preparation`, `retired`, `unavailable`), saneados (sin HTML, 80 caracteres); idioma no validado → principal. `retired`/`unavailable` **con texto por defecto** «No disponible» / «Nicht verfügbar» / «Not available» (`priceView.ts`); la empresa puede sustituirlo por el suyo (corregido 21/12: el borrador decía «sin texto por defecto»; el precio sigue oculto). **Nunca** el texto manual del plan. Implementado el parámetro `texts` de `priceView`; falta almacenamiento e interfaz (Studio) | Cumple P0: lo edita una persona sin tocar código, y un texto obsoleto no puede colarse |
| **F** | Cuándo conectar rutas reales | **No conectar hasta** que: (1) A esté aprobada; (2) Studio añada `priceRef` al modelo del plan y su inspector; (3) estén definidos los permisos (quién vincula = edición de Studio; quién ve el importe resuelto; quién concede = operador CRM); (4) Studio resuelva H-13; (5) Stripe revise el botón de contratar (fuera de alcance). Entonces: una ruta propia (**implementado así**; `priceStates` en `getTenantPage` no existe): `GET /api/public/plan-price?plan=&tariff=` con `Cache-Control: no-store`, empresa resuelta por el host (nunca por parámetro), cualquier fallo, falta de concesión o dato raro devuelve `unavailable`, y leyendo **por el registro con la concesión de la empresa**, no por la autoridad directamente. Estado intermedio actual: descriptor registrado (A), ruta montada pero inerte (`PLAN_PRICE_ROUTE` apagada), **sin concesiones** y sin consumo desde el cliente | Evita que una ruta real salga antes que su permiso o su inspector, y mantiene un único camino de lectura auditado |

**Fuera de alcance (G):** Stripe, Checkout y el 409 de reconfirmación (`revalidateCatalog`, `mustReconfirm`).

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

El bloque «Productos» del cliente pide solo los 50 primeros productos y filtra la categoría **en el navegador**. Con más de 50 productos, un bloque de categoría cuyos productos quedan después del puesto 50 se ve vacío (se oculta) aunque existan; con «Todo» sí pide la segunda página. El estado del servidor coincide con lo que el bloque pinta (`empty`), pero la causa es del cliente. **Matiz comprobado:** `public.getExperiences` y `getPublicExperiences` *declaran* `categorySlug` pero **no lo aplican** a la consulta (se ignora). *Traslado a Studio (no se duplica en el cliente):* que la consulta filtre por categoría en servidor **antes** de limitar y pagine; cuando eso exista, el cargador de estados pasará `categorySlug` a la misma consulta y se retirará la selección por categoría de `selectProductsForBlock` (queda `firstSlugs`).

## 9. QA combinada con Studio #1440 (17/12, solo local, sin tocar ramas de Studio)

- **CI #1435**: el fallo de `4315c024` era un único error de TypeScript (`planPriceRef.ts` TS2322, `Set<string>` frente a `ReadonlySet<CommercialStatus>`); corregido en `1cf5a599`, «Validación previa» en verde (8 min 11 s), Secretos y Baseline en verde.
- **Revalidación de versión**: `PlanCatalogAuthority` admite una sonda de versión que se lee en cada lectura (ventana de precio retirado entre réplicas = 0); sin sonda sigue el TTL de 30 s. Si la sonda o la fuente caen, la lectura falla cerrada (`unavailable`). Propuesta de sonda real, sin implementar: `SELECT COALESCE(MAX(published_at),0), COUNT(*) FROM web_entries WHERE publication='published'`.
- **Concesión simulada de mínimo privilegio** (`catalogGrantPolicy.ts`): una colección, campos públicos por defecto, reservados solo con confirmación y motivo, máximo 50 elementos, caducidad obligatoria. El descriptor sigue sin registrarse.
- **#1440 + consulta**: la prueba MySQL de Studio (8 casos, 65 productos) pasa sobre la combinación; `categorySlug` e `includeSoldOut` se aplican antes de limitar.
- **Paridad del cargador con el cliente**: con el cargador actual de #1435 (categoría filtrada en el cliente) la categoría tras el puesto 50 sigue saliendo `empty`, mientras que tras #1440 el cliente la pinta. Se ha adaptado el cargador (categoría y «poner primero» por el servidor) en una rama local combinada: 12/12 casos de paridad DE/ES (categoría grande, «poner primero» de otra categoría, categoría inexistente, todo) y 10 pruebas unitarias. El caso H-13 de `blockStates.catalogGrande` pasa de `empty` a `ready` (4), como se esperaba. Hallazgo menor: el servidor normaliza el límite guardado del bloque (se envió 5 y quedó 4); el cargador ya lee los datos guardados.
- **Decisión**: el cambio del cargador depende de que #1440 esté integrada; se entrega como parche (fuera del repositorio) para aplicarlo tras su fusión. No se ha subido nada a ramas de Studio.
