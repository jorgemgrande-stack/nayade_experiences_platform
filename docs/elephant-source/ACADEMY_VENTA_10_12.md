# Elephant Academy en venta directa (10/12/2026)

Complemento mensual por empresa: **29,00 € + IVA (21 %) al mes**, sin cuota de alta y sin comisión de Big Elephant por matrícula.
Revisión del catálogo: `server/catalog/review20261210academySale.ts` (se ejecuta dentro de `catalog-review`, línea de registro `ACADEMY-VENTA`).

## Cómo se abre la venta (dos fases, una sola revisión idempotente)

1. **Fase 1** (`catalogo-revision-aplicar`): crea y aprueba el precio mensual (2900 céntimos, IVA 2100 pb, sin IVA incluido) y marca la ficha con
   `stripePrepared` (sigue «Próximamente»). El informe lleva `stripePending` con el `lookupKey` exacto (`es:connect-academy:monthly:eur:v<id>`).
2. **Price de Stripe** (una persona, en el modo que toque: TEST en el sandbox, LIVE en la cuenta real): Product «Elephant Academy» y Price
   recurrente mensual 2900 EUR, `tax_behavior: exclusive`, con esa `lookup_key` y `metadata.es_web_price_id`. Las operaciones exactas salen de
   `planCatalogWrites`. Después, `POST /cp/v1/catalog/sync` (solo lee y enlaza).
3. **Fase 2** (`catalogo-revision-aplicar` otra vez): con el Price enlazado y activo en el modo del entorno (`--stripe-mode`), la ficha pasa a
   «Disponible» (contratación inmediata) y los textos dejan de decir «Próximamente». Sin el Price enlazado, la fase 2 no se aplica.

Un precio, un estado o un borrador decididos en el CRM se respetan e informan como conflicto; nada de lo demás se toca.

## Qué ve cada empresa

- **Sin acceso:** tarjeta y ficha con 29,00 € + IVA y «Contratar» (compra de módulo existente: vista previa → compra idempotente → capacidad `learning`).
- **Con acceso previo (plan, condiciones o licencia del equipo, p. ej. Quantum):** «Incluido en tu plan» y «Abrir módulo»; sin precio, sin contratar y sin textos de compra. El servidor tampoco la vende (409 «ya está activo en tu empresa»).
- **Pago fallido o caducado:** no se concede nada; el pedido queda rechazado y el acceso sigue como estaba. Los reintentos usan la misma clave de idempotencia: ni segunda partida ni segundo cobro.
- **Baja:** a fin de periodo, sin abonos; el acceso dura hasta la renovación.

## Cuota de almacenamiento: 10 GB por empresa (aprobada por Dirección el 10/12/2026)

- Se aplica con Elephant Resource Manager: `learning_storage_gb = 10` es un cupo del producto `connect-academy` (semilla del catálogo) y
  `moduleIncluded` (server/quotaPolicyCatalog.ts) lo suma **solo si la capacidad `learning` la sostiene una suscripción** (`subscription:<id>`).
- Una sola vez: el cupo es del producto, no de cada concesión; renovar o repetir la compra no lo suma. Sin Academy vuelve el 0 por defecto.
- Licencia del equipo (`operator`, p. ej. Quantum) y pruebas (`trial:<id>`): no cambia nada; su excepción o ajuste manda (orden: excepción → ajuste → plan/módulo → defecto).
- Panel: «Formación → Materiales» muestra usado y disponible (avisos al 80 % y al 95 %). Al superar el límite se rechazan las subidas nuevas
  («No hay espacio: el fichero ocupa X y quedan Y disponibles»); los archivos existentes se conservan, y los textos y enlaces no ocupan espacio.
- Cada fichero admite hasta 2 GB (PDF, MP4/WebM, MP3/M4A, imágenes). Ampliar más allá de 10 GB: excepción del operador.
- Coste estimado: 10 GB ≈ 0,14 €/mes (Railway Buckets, 0,015 $/GB-mes). Salida: gratis con `STORAGE_PRIVATE_DELIVERY=redirect`; si el Core sirve el vídeo, 0,05 $/GB.
