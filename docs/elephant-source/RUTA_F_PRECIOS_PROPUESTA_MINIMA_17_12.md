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

## 4. Validación automatizada de la propuesta (17/12, QA local aislada)

Implementación inerte en `server/dataSources/planPriceRoute.ts` y pruebas en `server/dataSources/planPriceRoute.test.ts` (8 pruebas, en memoria, con un servidor Express en puerto efímero local; sin base de datos, sin Stripe, sin Checkout). Ningún archivo de producción la importa: `mountPlanPriceRoute` solo la monta con `enabled: true` y no se invoca desde el arranque. No se registra el descriptor (`SOURCE_DESCRIPTORS` sigue `[]`) y `authGuard` no se toca. Se reutiliza `projectionFromRows` de la QA con navegador, ahora con prueba propia.

| Requisito | Prueba |
|---|---|
| Desactivada por defecto | Sin configuración, con `enabled: false` o con `null` devuelve `false` y la ruta responde 404. |
| Descriptor sin registrar | `SOURCE_DESCRIPTORS` es `[]`. |
| Separación entre empresas | Empresa sin concesión: `unavailable`, incluso con `tenant`/`tenantId` en la consulta; sin empresa resuelta: `unavailable`. |
| Campos públicos | La respuesta solo trae `state`, `amountMinor`, `currency`, `taxIncluded`; no aparecen límites, incluidos, claves, nombres ni motivos. Cabecera `no-store`. |
| Entradas raras | 8 variantes (falta de parámetros, mayúsculas, periodo desconocido, `../`, 80 caracteres, arrays, parámetro repetido): 200 con `unavailable`. |
| Revocación | Tras revocar la concesión, la lectura siguiente es `unavailable`. |
| Caída de fuente | `unavailable` (nunca `retired`) y recuperación al volver. |
| Cambio de precio | Reflejado en la lectura siguiente. |

Reutilizado sin repetir: estados, sonda de versión, concesiones y TTL (`planPublicProjection.test.ts`), 401 anónimo de `planOptions` y renderizado en navegador (rondas anteriores).

Lagunas que quedan: la resolución real del empresa por host y el montaje en el servidor real, que dependen de decidir el cableado; no se han hecho.

### Comparación de Portada y solicitar-demostracion

No se pudo: no hay ninguna sesión de administración de `big-elephant` abierta y autorizada accesible desde este navegador, y no inicio sesión. Queda a la espera de que el operador la abra.

## 5. Composición con el servidor y el resolvedor canónico de empresa (17/12, QA local aislada)

Pruebas en `server/dataSources/planPriceRoute.host.test.ts` (8) y adaptador `server/dataSources/planPriceTenant.ts` (`canonicalTenantOf`). Se compone una aplicación Express igual que `server/_core/index.ts` (`trust proxy` a 1; `resolveTenantMiddleware` primero y sin cambios; después, la ruta con configuración explícita), con registro en memoria y dos empresas ficticias (`qa-a`, `qa-b`) bajo un dominio de plataforma ficticio. Sin producción, sin base de datos, sin descriptor real, sin cambios en `authGuard` ni en ningún archivo compartido.

**Punto de montaje.** El resolvedor canónico ya corre antes de todo en modo multi (`installTenantResolution`, primera línea tras la salud y la medición). Una ruta Express montada después lo recibe sin tocar nada compartido: la empresa se lee con `getResolvedTenant(req)`. El montaje real no exige cambiar protecciones compartidas; solo añadir, cuando se decida, una llamada `mountPlanPriceRoute(app, config)` tras `installTenantResolution(app)` en `_core/index.ts` (cambio en un archivo de arranque, que por las reglas del repositorio va aislado y verificado). Hoy no existe esa llamada.

| Comprobación | Resultado |
|---|---|
| Empresa por host | A con concesión ve su precio; B sin concesión, `unavailable`. |
| Hosts desconocidos, vacíos, con IP, con `@`, con espacios o terminados en otro dominio | 404 del resolvedor; la ruta no se alcanza ni se filtra ningún importe. |
| `X-Forwarded-Host`, `X-Tenant-Id`, `Forwarded`, `X-Original-Host` y parámetros `tenant`/`host`, con `trust proxy` a 1 | Se ignoran: el resolvedor solo lee `Host`. Un `X-Forwarded-Host` desconocido tampoco quita su resolución a la empresa legítima. |
| Mayúsculas, puerto y punto final en el `Host` | Misma empresa. |
| Sin configuración explícita | No se monta; 404 de la aplicación; `SOURCE_DESCRIPTORS` sigue `[]`. |
| Revocación | Solo afecta a la empresa revocada. |
| Empresa suspendida | El resolvedor deja pasar `/api/` (rutas de panel), por lo que el adaptador exige además `publicWeb`: sin él la ruta serviría precios de una web cerrada. Con el adaptador, `unavailable`. **Condición del montaje:** usar `canonicalTenantOf`, no leer el tenant directamente. |
| Dominio desactivado | 404 del resolvedor. |

No cubierto aquí: la protección de lecturas sin sesión de empresas suspendidas (`suspendedPublicReadGuard`, del paso de enlazado con base de datos) ni el límite de tasa por tenant (`erm.guard`); ambos corren después en el servidor real y solo añaden restricciones. La ruta quedará, además, bajo el límite general de peticiones por IP: para una web pública con muchas visitas conviene decidir la caché (CDN o `max-age` corto) antes de cablearla; hoy responde `no-store`.

## 6. Montaje en el Core (PR independiente, desactivado por defecto)

`server/dataSources/installPlanPriceRoute.ts`, llamado una vez desde `server/_core/index.ts` justo después de `installTenantResolution(app)` (3 líneas, único cambio en un archivo de arranque). No altera ninguna protección compartida (`authGuard`, resolvedor, limitadores, cabeceras, prueba del binario de Náyade).

Se monta solo si se cumplen **todas**: `PLAN_PRICE_ROUTE=on` (cualquier otro valor no monta ni escribe en el registro), `TENANT_MODE=multi` y un proveedor de conexiones registrado con `registerPlanPriceConnections`. **Hoy nadie lo registra, así que, aunque se active la variable, no monta nada** y deja `missing_connections_provider` en el registro (sin valores). Comportamiento ya probado: empresa por `canonicalTenantOf`, concesión leída en cada solicitud, solo `PublicProjection`, fallo cerrado, `no-store`, sin descriptor.

### Punto exacto en el que me detengo (decisión de diseño pendiente)

El catálogo publicado de planes se ensambla en `WebAdminService.site("published")` (`server/web/`), y `server/web/` está excluido del binario de Náyade: `server/nayadeBundle.test.ts` falla si `server/_core/index.ts` importa, incluso de forma dinámica, cualquier archivo de `server/web/`, `controlPlane/`, etc. (lo comprobé: un primer intento con la conexión real dio `server/web/store.ts` y otras dos rutas). Conectar la fuente real exige una de estas opciones, que cambian protecciones o infraestructura compartidas y por eso no las he aplicado:
1. **Proveedor fuera del grafo de Náyade**: un archivo bajo `server/web/` (p. ej. `server/web/planPriceConnections.ts`) que llame a `registerPlanPriceConnections`, cargado por el arranque del Core multiempresa y no por el de Náyade. Exige decidir el punto de carga (otro entrypoint o carga condicionada) y revisar los filtros de despliegue.
2. **Servicio a servicio**: el Core pide la proyección pública al plano de control por HTTP con token de servicio (endpoint nuevo en el plano de control + variable nueva). Más trabajo, sin tocar los filtros.
3. **Mover el ensamblado del catálogo público** a un módulo común: riesgo alto (toca precios), descartado.

Recomendación: 1, porque reutiliza `site("published")` sin duplicar lógica de precios. Necesita además una variable de solo lectura nueva para la base del catálogo (`PLAN_PRICE_CATALOG_DB_URL`, aún no definida) y conceder `catalogo-planes` a cada empresa por el flujo habitual. Ninguna de esas acciones está hecha.

## 7. Proveedor de conexiones (opción 1 aprobada, PR separado)

`server/web/planPriceConnections.ts` (excluido del binario de Náyade; `_core/index.ts` no lo importa). Reutiliza `WebAdminService.site("published")` y `MysqlDataGrantStore` sobre pools **de solo lectura**: `readOnlyPool` solo deja pasar una sentencia `SELECT` (rechaza escrituras, DDL, varias sentencias, `FOR UPDATE`, `INTO OUTFILE` y `getConnection`/transacciones). A la ruta solo llega la proyección pública (campos de `planes` y `tarifas` según `projectionFromRows`) y la concesión se comprueba en cada solicitud. Los pools se crean solo al montar la ruta (con `PLAN_PRICE_ROUTE=on`); registrar el proveedor no abre ninguna conexión.

Configuración de ejemplo (comentada) en `env.example.txt`; ningún secreto real, ningún alta, ninguna concesión.

### Qué falta (punto exacto, no aplicado por requerir cambio de infraestructura o de filtros)

Alguien debe llamar a `registerPlanPriceConnectionsFromEnv()` solo en el Core multiempresa. `dist/index.js` es un único binario para todos (`pnpm build`: un solo `esbuild server/_core/index.ts`), así que cargarlo desde `index.ts` lo metería también en Náyade y rompería `nayadeBundle.test.ts` y su filtro de despliegue. Las dos salidas, ambas fuera de este PR:
- **A (recomendada):** segundo punto de entrada en `pnpm build` (`dist/planPrice.js`) cargado en tiempo de ejecución por `index.ts` con una ruta calculada solo si `PLAN_PRICE_ROUTE=on` y `TENANT_MODE=multi` (cambio en `package.json`, a verificar aislado) y ajustar `OUTSIDE_NAYADE_BUNDLE`/filtro de despliegue si procede.
- **B:** servicio a servicio desde el plano de control (endpoint y token nuevos).
Mientras tanto, el estado es: sin proveedor cargado, ruta no montada, comportamiento idéntico al actual.

### Reversión
Todo es aditivo: revertir el PR elimina `planPriceConnections.*` y las líneas de `env.example.txt`; revertir #1448 elimina las 3 líneas de `_core/index.ts`. No hay migraciones ni datos que deshacer.

## 8. Opción 2: segundo artefacto solo en la imagen del Core multiempresa

- **Artefacto:** `server/web/planPriceEntry.ts` → `dist/planPrice.js`, construido por un `RUN npx esbuild …` en `deploy/railway/core.Dockerfile` (la imagen del servicio `core` de Elephant Source). `package.json`, el `Dockerfile` raíz y `railway.toml` (Náyade) no cambian; una prueba lo comprueba, igual que que el primer `esbuild` y `start` siguen idénticos.
- **Carga:** `server/dataSources/planPriceArtifact.ts` (sin importar nada de `server/web/`) devuelve un cargador solo si `PLAN_PRICE_ROUTE=on`, el modo multiempresa está activo y existe `planPrice.js` junto al binario; si no, `null` y no hay ruta. La ruta se monta en su sitio del orden de middleware, pero el artefacto se carga y las conexiones se crean en la primera solicitud (si falla: `unavailable` y se reintenta).
- **Medido:** el `index.js` construido no contiene `planPriceConnections`, `MysqlWebStore` ni `readOnlyPool`; `planPrice.js` sí. `nayadeBundle.test.ts` verde; `OUTSIDE_NAYADE_BUNDLE` sin cambios.
- **Aislamiento del arranque:** el cambio de `server/_core/index.ts` (#1448) va en la rama de integración de Elephant Source, que se publica a su proyecto; es inerte sin la variable de activación.
- **Antes de integrar (no hecho):** (1) comprobación en Railway, solo lectura, de que el servicio de Náyade no sigue la rama de integración; (2) autorización protegida del propietario: `deploy/` y `Dockerfile*` son rutas protegidas del despliegue ordinario de production; (3) definir las variables y conceder `catalogo-planes` por empresa (extraordinario).
- **Reversión:** quitar la línea `RUN npx esbuild …` de `core.Dockerfile` deja la ruta sin montar; no hay migraciones ni datos.
