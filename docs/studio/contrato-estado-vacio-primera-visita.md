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
