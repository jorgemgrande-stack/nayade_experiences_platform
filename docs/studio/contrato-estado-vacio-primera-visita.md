# Contrato mínimo de «estado vacío» en la primera visita (para la sesión Web / D2-D3)

Origen: ST-10/ST-11 (#1422, #1424, #1426). Documento sin datos de clientes; solo el contrato, para la sesión Web (D2/D3).

## Problema medido
Un bloque dinámico (hoy «Productos») pregunta por su catálogo al cargar. Hasta que llega la respuesta no se sabe si habrá elementos, así que el cliente reserva un esqueleto (256 px) y, si la respuesta es «ninguno» y no hay mensaje, la sección entera desaparece: salto de diseño (CLS 0,20–0,46 por encima del pliegue, 0 si el bloque está bajo el pliegue). En visitas repetidas se evita con una pista local (#1426); la primera visita no puede.

## Qué necesita el cliente (mínimo, nada más)
En la respuesta que ya recibe la página (la de `getTenantPage` o el contrato canónico de D2), por bloque dinámico y solo para fuentes que el visitante ya puede ver públicamente:

| Campo | Tipo | Significado |
|---|---|---|
| `blockId` | string | el id del bloque en la página |
| `state` | `"ready" \| "empty" \| "unavailable"` | `ready`: hay al menos un elemento visible para el visitante; `empty`: ninguno; `unavailable`: no se ha podido calcular (el cliente se comporta como hoy: esqueleto acotado y reintento) |
| `count` | entero, opcional | tope público, **recortado al límite del bloque** (nunca el total real del catálogo) |

Con `empty` el cliente no reserva esqueleto ni espacio (o muestra el mensaje que el editor escribió); con `ready`/`count` reserva solo lo que va a pintar; con `unavailable` no cambia nada.

## Qué NO debe exponer
- Ni listados, ni ids, ni nombres, ni precios, ni totales reales de productos, categorías o ubicaciones: solo `ready/empty/unavailable` y un recuento recortado al límite del bloque.
- Nada de elementos que el visitante no pueda ver hoy (borradores, retirados, de otra empresa, de otro idioma/permiso): el cálculo debe usar exactamente el mismo filtro público que la consulta real (misma visibilidad, mismo idioma), o `unavailable`.
- Nada específico de un cliente (P0): el contrato es el mismo para cualquier bloque dinámico y cualquier empresa.
- El recuento de visibilidad nunca cruza empresas (aislamiento por tenant, igual que la consulta real).

## Garantías de coherencia
- Si el cálculo del servidor y la consulta real discrepan (caché), gana la consulta real; el cliente corrige la pista local en la misma visita.
- `state` se calcula con la misma caché/versión de la página publicada, para que una página publicada no cambie de estado sin republicar (o con TTL corto documentado).
- Versión del contrato y campo opcional: un cliente sin el campo se comporta como hoy.

## Pruebas que pediría a Web
1. Catálogo con 0, 1 y N elementos visibles → `empty`, `ready(count=1)`, `ready(count=min(N,límite))`.
2. Elementos solo en borrador o de otro idioma → cuentan como `empty` para el visitante.
3. Dos empresas: el estado de una no depende de la otra.
4. Fallo del cálculo → `unavailable` (nunca `empty` por defecto).
5. El payload no contiene ningún dato del catálogo más allá de los tres campos.

Lo que ya hace el cliente (#1426) sin este contrato: pista local 1/0 por bloque, `aria-busy` y `role=status` «Cargando…» solo para lectores, y el mensaje opcional visible (#1422) cuando el editor lo escribe.

---

## Punto de integración e idioma efectivo (decisión de Studio, 17/12; responde a las notas de Web en #1421 · 0ca457ea)
Estado: **decidido y validado en QA aislada; NO implementado** (no hay cambios en `getTenantPage` ni en el cliente). Lo implementa Studio cuando #1421 esté en la integración.

### 1. Dónde se engancha
- En `public.getTenantPage` (`server/routers.ts`), en los dos `return` que devuelven `blocks` (versión traducida y principal/respaldo), **después** de calcular los bloques que se envían (`renderBlockTokens` + `filterScheduledBlocks`). Un único ayudante `attachBlockStates(page, blocks, { tenantId, lang })` que llama a `computeBlockStates` y `withBlockStates` de `server/dataSources/blockStates.ts` evita duplicar la lógica en los dos retornos.
- Nunca en redirecciones, `notFound` ni `null`; nunca en la vista previa privada del equipo (`cms.pagePreview`): solo visitante.
- Campo aditivo `blockStates?: { blockId, state, count? }[]`: un cliente que no lo lee se comporta como hoy. `tenantId` sale del contexto de empresa de la petición.
- Los bloques sin cargador (todos salvo «products» por ahora) no aparecen.

### 2. Idioma efectivo: el MISMO que usa la consulta pública del bloque
El bloque «Productos» pide `public.getExperiences({ limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true, locale: <prefijo de la URL> })`; el prefijo (`useSiteLocale().prefix`) es `undefined` en el idioma principal y el código del idioma adicional en `/es/…`. Por tanto:
- `ctx.lang` = **el idioma solicitado en la petición de la página** (`input.locale` de `getTenantPage`) cuando la página se resuelve como **traducida** o **respaldo**; en el idioma **principal** (sin `locale`, o resuelta como `principal`) es el código del idioma principal del sitio, y el cargador llama a la consulta **sin `locale`**.
- **Nunca** `i18n.htmlLang`: en el respaldo (`fallback = default`) la página sirve los bloques del principal con `htmlLang` del principal, pero los productos se piden y se muestran en el idioma de la URL.
- Misma resolución de página, visitante y respaldo: si la resolución da `notFound`/`redirect` no hay estados; el visitante es siempre el público (mismo filtro que la consulta pública).

### 3. El cargador de «products» debe ser la consulta del bloque, no una copia aproximada
Extraer la lógica de la consulta (`getPublicExperiences` + `catalogRows` + categoría + `firstSlugs` + límite) a una función compartida que usen el procedimiento tRPC y el cargador. Puntos que Web debe saber (medidos):
- **El idioma no cambia el CONJUNTO de productos**, solo textos y slug traducidos (los productos sin traducción validada salen con el texto principal). Por eso el cargador **no debe rellenar `lang`** en las filas de productos: `blockStateOf` solo filtra por idioma si la fila lo trae. Fuentes futuras cuyo conjunto sí dependa del idioma deben informar `lang`.
- **Visibilidad**: la consulta del bloque usa `includeSoldOut: true` ⇒ salen todos los **publicados** aunque no estén activos/a la venta (se muestran como agotados o bajo petición). `isVisibleTo(…, "public")` exige además `isActive`; con él, un producto publicado e inactivo contaría como «no visible» y el estado sería `empty` con el bloque mostrando una tarjeta. El cargador debe pasar `isActive: true` a las filas que la consulta del bloque devuelve (ya están filtradas por ella) o usar un `isVisibleTo` de bloque equivalente.
- **Categoría y orden**: el bloque filtra por la categoría del bloque y antepone `firstSlugs` en el cliente; el recuento debe replicarlo (misma función) y recortar al límite.
- **Límite «todo»** (`limit: "all"`) y más de 50 productos: sin límite entero ⇒ `unavailable` (el cliente se comporta como hoy).

### 4. Validación en QA aislada (MySQL, dos idiomas; datos ficticios)
Empresa con alemán principal y español validado; productos: 1 con traducción validada al español, 2 sin traducción, 3 en borrador, 4 publicado e inactivo.
| Caso | Resultado |
|---|---|
| Consulta del bloque sin `locale` (principal) | ids 1, 2, 4; textos en alemán |
| Consulta del bloque con `locale=es` (URL `/es/…`) | **ids 1, 2, 4 (mismo conjunto)**; el 1 en español, el resto con texto principal; el borrador (3) no sale; el inactivo publicado (4) **sí sale** |
| Página sin versión española y `fallback = hide` | `getTenantPage(es)` → `null` (sin estados) |
| `fallback = default` | `getTenantPage(es)` → `i18n { locale: "es", htmlLang: "de", fallback: true }` con los bloques del principal; el bloque pide `locale=es`: **el idioma efectivo es `es`, no `htmlLang`** |
| Versión española publicada | `getTenantPage(inicio2-es, es)` → `i18n { locale: "es", htmlLang: "es", fallback: false }`; misma consulta con `locale=es` |

### 5. Ruta y contrato para Web
- Función de Web: `server/dataSources/blockStates.ts` (`computeBlockStates`, `withBlockStates`) y `emptyState.ts` en #1421 (0ca457ea). Contrato de Studio: este documento, rama `docs/contrato-estado-vacio`, PR #1429.
- Respuesta: `blockStates?: Array<{ blockId: string; state: "ready" | "empty" | "unavailable"; count?: number }>` (count recortado al límite del bloque).
- Pruebas a añadir al integrar (Studio): los 5 casos de arriba con MySQL (principal, `/es` traducida, `/es` respaldo, borrador, publicado inactivo) y que el payload no tenga más campos.
- Cliente (Studio): `PageBlocksView` lee `blockStates` por `blockId`; con `empty` sin mensaje no reserva esqueleto (sustituye a la pista local de #1426 cuando el dato llega), con `unavailable` o sin campo se comporta como hoy.
