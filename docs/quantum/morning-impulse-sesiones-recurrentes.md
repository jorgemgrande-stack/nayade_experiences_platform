# MORNING IMPULSE · sesiones recurrentes de compra permanente

Oferta permanente de compra directa: **todos los lunes 07:30, 30 min, en directo por Zoom, 49 € por paquete de 4 sesiones**
(PVP con IVA incluido; el IVA provisional del 21 % lo calcula el flujo de pedido existente: 49 € → base 40,50 € + cuota 8,50 €).
Incorporación semanal en cualquier momento, sin convocatorias ni plazos cerrados. **Los cobros reales siguen desactivados:**
esta función solo prepara el circuito; no toca Stripe ni cambia ningún modo de venta.

## Cómo funciona
1. **Oferta** (Administración › Catálogo y comercio › Sesiones recurrentes › Ofertas; entrada opt-in que aparece cuando existe alguna):
   producto (y variante opcional; 0 = todas), día ISO, hora local, **zona horaria explícita**, duración, nº de sesiones, antelación mínima
   y enlace de Zoom **opcional**. Nace **inactiva**. Valores de fábrica de Morning Impulse: `shared/recurringSessions.ts` (`MORNING_IMPULSE_DEFAULTS`).
2. **Compra pagada** → `finalizePaidShopOrder` llama a `grantRecurringFromOrder` (idempotente, nunca lanza): una fila por línea de pedido
   (`recurring_session_entitlements`, única por `reservation_id`) con las **próximas N sesiones calculadas al pagar** (`upcomingSessions`):
   la hora local se conserva al cruzar el cambio de hora y una compra con menos de la antelación mínima empieza la semana siguiente.
3. **Aviso al comprador** (categoría «operational», clave de idempotencia `recurring:<id>:notice`, de/es/en/fr):
   - con enlace de Zoom real configurado: fechas + botón de Zoom;
   - **sin enlace: no se inventa ninguno**; el aviso dice que los datos de acceso llegarán después y la participación queda como **«Zoom pendiente»**, visible en la pantalla de administración.
4. **Zoom después**: al configurar el enlace, «Enviar Zoom» (una participación) o «Enviar Zoom a las pendientes» (clave `recurring:<id>:zoom`; solo participaciones vigentes).
5. **Telegram**: sin enlaces ni invitaciones automáticas (la titular invita a mano).

## Fechas según el calendario publicado (decisión de Dirección, 02/12/2026)
El bono (49 € en total, 4 sesiones de 30 min por participante) asigna **las 4 próximas convocatorias ABIERTAS del producto**
(`product_editions`, estado `open`, inicio ≥ ahora + antelación mínima), no «los 4 próximos lunes del calendario civil». Así la
pausa anual del 23/12 al 07/01 (sin convocatoria publicada) se salta sola y una compra hecha tras empezar la sesión del día
pasa a la siguiente fecha. Si el producto no tiene convocatorias abiertas, se aplica la regla semanal de siempre; si el calendario
se queda corto, se completa con la regla semanal tras la última fecha publicada. Un único cálculo (`planSessions`, `shared/recurringSessions.ts`)
sirve a la ficha, el carrito y el checkout (`recurringSessions.preview`, público y de solo lectura), a la concesión al pagar
(`sessions_json`) y al aviso posterior: lo mostrado antes de pagar es lo confirmado después.

## Margen del checkout (caso de Dirección, 02/12/2026)
La sesión de pago de Stripe caduca a los 31 minutos. Para que lo visto al abrir el pago sea exactamente lo concedido
aunque entre medias se cruce el límite de antelación (60 min) de la primera sesión:
- `planForCheckout` enseña las fechas como si se pagara al final del margen: si la primera sesión quedaría a menos de 31 min
  del límite de antelación, se parte ya de la siguiente fecha. La ficha, el carrito y el checkout usan este cálculo.
- Al abrir el pago (`cartCheckout`), `snapshotRecurringPlans` fija esas fechas en cada línea (`reservations.changes_log`,
  entrada `recurring_plan`, sin migración). Al confirmarse el pago, `grantRecurringFromOrder` concede las fechas fijadas
  mientras su primera sesión no haya empezado; si ya empezó (pago muy tardío) o no hay entrada, calcula al pagar.
- El checkout envía la primera fecha que el cliente vio (`recurringSeen`); si ya no coincide con la fijada, el servidor
  rechaza el pago con `coRecurringChanged`, el checkout vuelve a pedir las fechas y enseña la nueva selección para confirmarla.

## Garantías
- Reintentos del cobro / avisos repetidos / pasadas simultáneas: un derecho y un correo (clave única en BD + reserva `pending → sending` + clave de idempotencia del correo).
- Un aviso caído (`sending` más de 10 min) se puede retomar; un correo fallido queda `failed` con el motivo y se reintenta a mano sin duplicar.
- Aislamiento por tenant (tablas en la base de la empresa); migración **0097** aditiva, reversible sin perder datos (RENAME).
- Sin variante elegida (la ficha no obliga a marcarla cuando el producto tiene una sola): si el producto tiene **una sola** oferta, esa oferta vale tanto para enseñar «Tus 4 fechas» como para conceder las sesiones al pagar; con varias ofertas de variante no se adivina ninguna (03/12/2026).
- Ficha a la venta con calendario informativo (las convocatorias abiertas de los lunes): con `serviceDateMode = none` la ficha NO exige elegir convocatoria, no enseña el selector ni «Elige una fecha antes de añadir al carrito», muestra «Tus 4 fechas» y el botón «Añadir al carrito»; la línea va al carrito sin `editionId` ni fecha, igual que exige el servidor (`prepareEditionLine`, que rechaza una convocatoria en ese modo). Regla compartida `requiresEditionChoice` en shared/storefront.ts (03/12/2026).
- Reembolsos: este circuito **no** retira una participación ya concedida (un enlace de Zoom enviado no se puede revocar); un reembolso lo gestiona la titular.

## Decisiones pendientes de Indira (no se automatizan hasta tenerlas)
1. **Zona horaria** de las 07:30 (por defecto Europe/Madrid, «sin confirmar» en la pantalla).
2. **Enlace de Zoom**: ¿uno fijo para todas las sesiones? (hoy no hay ninguno configurado).
3. **Cómo se cuentan las 4 sesiones**: se implementa «las 4 próximas desde la compra»; confirmar que es lo que ella entiende por paquete.
4. **Antelación mínima** (60 min por defecto): ¿hasta cuándo se puede entrar el mismo lunes?
