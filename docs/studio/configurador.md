# Bloque «Configurador» de Studio

Incorpora el configurador comercial de la web original (`/configurador`) a cualquier página gestionada desde el CMS.
Estado: **laboratorio / borrador**. El configurador original sigue operativo e intacto.

## Diseño

- **Un solo cálculo.** El bloque reutiliza el componente y el motor del Cotizador (CAP-09): `client/src/components/site/QuoteCalculator.tsx`
  con `shared/studio/quoteEngine.ts`, alimentado por la proyección pública del catálogo publicado
  (`GET /api/public/quote-catalog`, `server/dataSources/quoteCatalogProjection.ts`). No hay importes, IVA ni reglas comerciales en el bloque.
- **Contrato de la dirección de la web original** (`shared/studio/configuratorUrl.ts`): `plan`, `periodo=mensual|anual`,
  `items=clave*cantidad,…`, `usuarios`, `sedes`, `almacenamiento`. También acepta los nombres del Cotizador (`interval`, `users`, `sites`,
  `storageGb`, `clave:cantidad`). Solo ofrece las familias del original (módulos Net, paquetes Net, Connect, paquetes Connect, extras y
  servicios) y admite hasta 60 ítems. Lo que no se entiende se descarta.
- **Recorrido.** Tres salidas, con la configuración completa y la procedencia comercial (`utm_*`, `ref`, `gclid`…): prueba gratuita
  (`/prueba-gratuita?plan=…`), solicitud de presupuesto (`/contratacion?…&solicitud=presupuesto`) y contratación (`/contratacion?…`).
  Las rutas y los textos de los botones se editan en el inspector (P0). Los enlaces los decide el motor: sin contratación directa
  posible, no hay botón «Contratar».
- **Edición desde Studio.** Título, introducción, plan inicial, productos visibles, mensaje, textos de los tres botones y las tres rutas.
  Las rutas solo pueden ser del propio sitio o https.
- **Móvil y escritorio.** Mismo componente (rejilla de una columna en móvil, resumen fijo en escritorio, objetivos táctiles de 44 px).

## `PLAN_PRICE_ROUTE`

El bloque **no depende** de `PLAN_PRICE_ROUTE` ni de la ruta de precios por referencia: usa `QUOTE_CATALOG_ROUTE` (apagada por defecto).
Sin esa ruta, o sin concesión del catálogo para la empresa, el bloque muestra «Consultar precio» sin importes y sin botones de contratar.
Para que Big Elephant lo use en su propia web hace falta (decisión de Dirección/Infraestructura, no se hace aquí) activar
`QUOTE_CATALOG_ROUTE=on` y la concesión de `catalogo-cotizador` a la empresa.

## Equivalencia con la lógica original

`server/studioConfigurador.test.ts` compara, para 90 combinaciones (3 planes × mensual/anual × 15 configuraciones: módulos con
dependencias, paquetes, componentes duplicados, sedes, integraciones, estados «próximamente», cuotas…), el motor del bloque con
`server/catalog/quote.ts` (la lógica que compila la web original) y con `commercialQuote` (política vigente): totales, IVA,
errores, estado de contratación, líneas, sugerencias y ahorros. `e2e/studio-configurador.spec.ts` (laboratorio) comprueba en navegador
dirección, totales, enlaces y móvil.

## Qué no cubre

- El catálogo de prueba es sintético; falta la comparación con el catálogo real publicado (requiere la ruta y la concesión).
- El original refuerza el cálculo local con `POST /cp/v1/public/site/quote` (política comercial); el bloque no llama al plano de control.
- Las páginas de destino (`/prueba-gratuita`, `/contratacion`) y su lectura de estos parámetros son de las otras piezas de la migración.
