# Ruta F del catálogo de planes: QA con #1445 y propuesta mínima (17/12)

Estado: propuesta. Nada de esto está cableado en entornos compartidos. El descriptor `catalogo-planes` sigue sin registrarse (`SOURCE_DESCRIPTORS = []`) y el `authGuard` compartido no se toca.

## 1. Resultados de la QA local aislada (#1445 sobre #1442, datos ficticios)

| Comprobación | Resultado |
|---|---|
| Importe redondo frente a importe con céntimos | «29 €» con 2900 céntimos y «29,50 €» con 2950, en la web pública y en el lienzo de Studio. Correcto. |
| Plan retirado del catálogo, en el inspector | Etiqueta «Retirado» con el aviso «Este plan ya no se ofrece o no se puede leer…». El selector de plan queda en «Elige un plan». Correcto. |
| Fuente caída, en el inspector y en el lienzo | Todos los planes enlazados pasan a «No disponible» (estado `unavailable`), también los que tenían precio. Se recupera al restaurar la fuente. Correcto: falla cerrado. |
| Referencia ilegible, aviso previo a publicar | El diálogo «Publicar» avisa: «El plan «Roto» tiene una referencia de precio que no se puede leer…». Se cerró con «Seguir editando»; no se publicó nada. Correcto. |
| Plan retirado, aviso previo a publicar | **No avisa.** Con «Antiguo» retirado el diálogo solo menciona «Roto». |

### Hallazgo para Studio (no corregido aquí)

El aviso previo solo cubre la referencia ilegible. Un plan retirado se verá «No disponible» al publicar y el editor no lo advierte. Corrección propuesta, en la rama de Studio: ampliar la revisión previa para que, con la fuente conectada, avise también de los planes en estado `retired` y `unavailable`.

### Qué datos recibe Studio y dónde se pierde el motivo

La ruta devuelve solo `toPublicProjection(state)`: `{state, amountMinor?, currency?, taxIncluded?}`. Es deliberado: el cliente no debe conocer el motivo interno (`diagnostic.reason`: plan retirado, precio inválido, referencia inválida, error de catálogo). Consecuencia: en el inspector «Retirado» solo aparece si la proyección trae `state: retired`; un error de catálogo llega como `unavailable`. La distinción que se vio en la QA es la del propio estado, no la del motivo. Punto de desconexión del motivo: `toPublicProjection` en `server/dataSources/priceView.ts`. Si Studio quisiera el motivo, habría que añadir un campo cerrado (`reason` con lista corta) solo para sesiones de administración, nunca en la ruta pública.

## 2. Propuesta mínima de ruta F

Objetivo: servir el precio enlazado a la web de un tenant sin tocar el `authGuard` compartido y sin exponer rutas reales.

1. **Montaje fuera de tRPC.** Una ruta Express propia, `GET /api/public/plan-price`, montada por una función `mountPlanPriceRoute(app, deps)` que no se llama desde el arranque real. Al no pasar por `/api/trpc`, no necesita entrada en la lista blanca del `authGuard`. Es pública pero de solo lectura.
2. **Entrada cerrada.** Parámetros `plan`, `tariff` y `locale`; `plan` y `tariff` validados con la expresión `/^[a-z0-9][a-z0-9_-]{0,63}$/`; cualquier otro parámetro se ignora. El tenant sale del host de la petición, nunca de un parámetro.
3. **Autorización por concesión.** Cada lectura pasa por `DataSourceRegistry.read` para `planes` y `tarifas` del tenant. Sin concesión, o revocada, devuelve `{state:"unavailable"}` con 200; la revocación es inmediata porque las concesiones se leen en cada llamada.
4. **Respuesta mínima.** Solo `toPublicProjection`. Nunca ids internos, reglas, costes ni motivos.
5. **Caché.** `PlanCatalogAuthority` con `probe` de versión: sin ventana de precio retirado; sin sonda, TTL de 30 s. Cabecera `Cache-Control: no-store` hasta decidir CDN.
6. **Falla cerrado.** Cualquier error de fuente, de sonda o de concesión devuelve `unavailable`.
7. **Sin interruptor, sin ruta.** La función solo monta si recibe una configuración explícita; por defecto no monta nada.
8. **Sin cambios en el `authGuard`.** En la QA se necesitó una línea de lista blanca porque la ruta iba por tRPC; con la ruta Express propia deja de hacer falta. La rama temporal de QA no se publica.

### Pruebas de acceso exigidas antes de cualquier cableado

- Sin concesión: `unavailable`.
- Concesión revocada entre dos lecturas: `unavailable` en la siguiente.
- Tenant B con concesión de A: `unavailable` (aislamiento).
- Parámetros inválidos o con caracteres raros: `unavailable`, sin error 500.
- La respuesta solo contiene los campos de `PublicProjection`.
- Fuente o sonda caída: `unavailable` y recuperación al volver.
- Precio cambiado en el catálogo: la siguiente lectura lo refleja (con sonda).
- La ruta no está montada si no hay configuración explícita.
- La ruta de administración `planOptions` exige sesión (401 anónimo).

### Límites hallados en la QA que condicionan el diseño

- Un plan sin ninguna línea de precio no aparece en la proyección y se ve retirado.
- Un bloque de precios admite 6 planes como máximo.
- El `authGuard` exige lista blanca para cualquier ruta tRPC pública.

## 3. Qué no se ha hecho

Sin fusión, sin publicación, sin cambios de dominio, sin registrar el descriptor, sin tocar ramas de Studio, sin aplicar el parche del cargador a #1435.
