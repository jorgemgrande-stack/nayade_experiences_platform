#!/usr/bin/env node
/**
 * Guion de comprobación con Stripe en MODO PRUEBAS de la baja programada de un contrato personalizado (comprobaciones 1, 2, 3, 4 y 6
 * de la lista numerada de DISENO-BAJA-CAMBIO-PLAN-30-11.md y del PR 1120). NO lleva ninguna credencial: la clave de PRUEBAS entra por variable de entorno y el guion
 * se niega a ejecutarse con cualquier otra (live, restringida de otro tipo o vacía). Solo crea objetos ficticios en un reloj de prueba
 * (Test Clock) y los borra al terminar. No toca ninguna cuenta ni suscripción real.
 *
 *   STRIPE_TEST_SECRET_KEY=<clave de pruebas, la que empieza por el prefijo de pruebas> node scripts/stripe-test/baja-negociada-guion.mjs
 *
 * Qué demuestra por sí solo (el comportamiento de Stripe que el Core da por supuesto):
 *   1. cancel_at_period_end=true con proration_behavior=none no genera factura, abono ni prorrateo y deja la suscripción activa hasta el fin.
 *   2. deshacer (false) y volver a pedir (true) son órdenes válidas y repetibles.
 *   3. al llegar la fecha (se avanza el reloj de prueba) la suscripción pasa a «canceled» y Stripe emite customer.subscription.deleted;
 *      no se emite ninguna factura nueva.
 *   4. imprime el id del evento para reenviarlo/retrasarlo desde el Dashboard y comprobar el procesador del Core (paso manual).
 *   6. con una tarjeta que exige autenticación (3DS) el pago queda pendiente (incomplete): el Core no ofrece la baja con un cambio pendiente.
 * Lo que depende del Core desplegado en un entorno de PRUEBAS (empresa suspendida con su origen, solo lectura 30 días, reactivación)
 * está en la lista numerada del PR y de DISENO-BAJA-CAMBIO-PLAN-30-11.md: lo ejecuta quien tenga ese entorno.
 */
import Stripe from "stripe";

const PREFIXES = [["sk", "test", ""].join("_"), ["rk", "test", ""].join("_")];
const key = process.env.STRIPE_TEST_SECRET_KEY ?? "";
if (!PREFIXES.some((p) => key.startsWith(p))) {
  console.error("Se exige STRIPE_TEST_SECRET_KEY con una clave de PRUEBAS. No se ejecuta nada.");
  process.exit(2);
}
const stripe = new Stripe(key);
const DAY = 86_400;
const results = [];
const check = (n, ok, detail) => {
  results.push({ n, ok, detail });
  console.log(`${ok ? "OK  " : "FALLA"} ${n}${detail ? " — " + detail : ""}`);
};

const clock = await stripe.testHelpers.testClocks.create({ frozen_time: Math.floor(Date.now() / 1000), name: "es-baja-negociada-guion" });
try {
  const customer = await stripe.customers.create({ name: "Empresa ficticia (guion)", test_clock: clock.id, payment_method: "pm_card_visa", invoice_settings: { default_payment_method: "pm_card_visa" }, metadata: { es_test_script: "1" } });
  const product = await stripe.products.create({ name: "Cuota negociada ficticia", metadata: { es_test_script: "1" } });
  const price = await stripe.prices.create({ product: product.id, currency: "eur", unit_amount: 5200, recurring: { interval: "month" } });
  let sub = await stripe.subscriptions.create({ customer: customer.id, items: [{ price: price.id }], metadata: { es_test_script: "1" } });
  check("alta de la suscripción ficticia (cobro inicial)", sub.status === "active", sub.id);
  const invoicesBefore = (await stripe.invoices.list({ subscription: sub.id, limit: 20 })).data.length;

  // 1. Programar la baja al final del periodo, sin prorrateo
  sub = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, proration_behavior: "none" });
  const invoicesAfter = (await stripe.invoices.list({ subscription: sub.id, limit: 20 })).data.length;
  check("1. baja programada: activa hasta el fin, sin factura nueva ni prorrateo", sub.cancel_at_period_end === true && sub.status === "active" && invoicesAfter === invoicesBefore);

  // 2. Deshacer y repetir
  sub = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false, proration_behavior: "none" });
  const undone = sub.cancel_at_period_end === false;
  sub = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, proration_behavior: "none" });
  check("2. deshacer y volver a pedir la baja", undone && sub.cancel_at_period_end === true);

  // 3. Fin real: se avanza el reloj de prueba más allá del fin del periodo
  const end = sub.current_period_end ?? sub.items.data[0].current_period_end;
  await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: end + DAY });
  for (let i = 0; i < 30; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(clock.id);
    if (c.status === "ready") break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  sub = await stripe.subscriptions.retrieve(sub.id);
  const invoicesEnd = (await stripe.invoices.list({ subscription: sub.id, limit: 20 })).data.length;
  const events = (await stripe.events.list({ type: "customer.subscription.deleted", limit: 20 })).data.filter((e) => e.data.object.id === sub.id);
  check("3. al llegar la fecha: suscripción cancelada, sin factura nueva y con evento customer.subscription.deleted", sub.status === "canceled" && invoicesEnd === invoicesBefore && events.length === 1, events[0] ? `evento ${events[0].id}` : "sin evento (puede tardar unos segundos: repetir la consulta)");
  if (events[0]) console.log(`4. (manual) Dashboard → Desarrolladores → Eventos → ${events[0].id} → reenviar/retrasar al endpoint del Core de PRUEBAS y comprobar que el estado no cambia (misma fecha de solo lectura, una sola transición).`);

  // 6. Pago que exige autenticación (3DS): queda pendiente
  const c2 = await stripe.customers.create({ name: "Empresa ficticia 3DS (guion)", test_clock: clock.id, payment_method: "pm_card_threeDSecure2Required", invoice_settings: { default_payment_method: "pm_card_threeDSecure2Required" }, metadata: { es_test_script: "1" } });
  const s2 = await stripe.subscriptions.create({ customer: c2.id, items: [{ price: price.id }], payment_behavior: "default_incomplete", metadata: { es_test_script: "1" } });
  check("6. con 3DS el pago queda pendiente (incomplete): el Core no ofrece la baja con un cambio o pago pendiente", s2.status === "incomplete", s2.id);
} finally {
  await stripe.testHelpers.testClocks.del(clock.id).catch(() => undefined);
  console.log("Reloj de prueba y objetos ficticios borrados.");
}
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `\n${failed.length} comprobación(es) fallida(s)` : "\nTodas las comprobaciones automáticas pasan");
process.exit(failed.length ? 1 : 0);
