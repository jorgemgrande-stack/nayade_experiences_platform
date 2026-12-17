# D2 — Impacto y revisión necesaria de Stripe antes de integrar (17/12/2026)

Estado: **preparado, sin activar.** Esta rama (#1421, borrador) ya modifica `server/stripe/checkout.ts` y `server/stripe/api.ts`. **No se toca más el servicio de pagos hasta que la ventana de Stripe revise esto.**

## 1. Qué cambia exactamente en el servicio de pagos (diff mínimo)
| Fichero | Cambio | Efecto con el interruptor apagado |
|---|---|---|
| `server/stripe/checkout.ts` | `StripeCheckoutError` admite el código `reconfirm` y un campo opcional `details`; nueva dependencia opcional `revalidateCatalog?: boolean`; `start(orderId, actor, seen?)` recibe lo que vio la persona; antes de calcular las partidas llama a `revalidateQuote` **solo si** `revalidateCatalog && quote`. | Ninguno: sin el interruptor el flujo es idéntico (probado: «desactivado no cambia nada»). |
| `server/stripe/api.ts` | `reconfirm: 409` en el mapa de estados HTTP. | Ninguno (el código no se produce). |
| `server/stripe/catalogRevalidation.ts` (nuevo) | Función pura: compara presupuesto del pedido vs presupuesto actual vs lo visto. | No se importa en caliente salvo desde `checkout.ts`. |
Nada en gateway, store, webhooks, eventos, facturación, Prices ni Customer Portal.

## 2. Qué se añade antes de abrir el pago (con el interruptor encendido)
1. `quote(o.request)` otra vez, en servidor, contra el catálogo publicado persistente (MySQL).
2. `contractable ≠ self_service` o alguna línea `on_request` → `unsupported` (solo solicitud; sin Checkout Session ni cobro).
3. Si cambia versión, importe (sin IVA), moneda, o la configuración deja de ser válida, o lo visto difiere → `reconfirm` con `details.changes/current`. **No se crea nada en Stripe.**
4. Si todo coincide, continúa por el camino de siempre (los controles de Prices reales, importes e IVA exclusivo siguen después).

## 3. Preguntas que Stripe debe contestar antes de integrar
- ¿`reconfirm` debe invalidar también una Checkout Session ya abierta (`openSession`) del mismo pedido? Hoy la revalidación ocurre antes de reutilizarla, así que una sesión abierta con importe antiguo se **reutiliza** solo si la revalidación pasa; si falla, queda abierta hasta caducar (2 h). Propuesta: cerrarla al devolver `reconfirm`.
- ¿La nueva confirmación crea un pedido nuevo (propuesto) o actualiza el presupuesto del pedido `contracted`? La propuesta es pedido nuevo (idempotencia y trazabilidad); falta confirmar con el orquestador.
- ¿`seen` viaja desde el navegador? Es información del cliente: solo sirve para forzar una reconfirmación (nunca para rebajar un importe), el servidor decide siempre.
- Mensajes: `selfService.ts` y `panelConversion.ts` convierten cualquier `StripeCheckoutError` en un 409 genérico («No se ha podido iniciar el pago»). Hay que añadir `reconfirm` (con `details`) a esas dos respuestas para que la pantalla (`client/src/components/checkout/ReconfirmTerms.tsx`) reciba datos. **No hecho** (son servicio de pagos).
- Orden de las comprobaciones en live (política fiscal, elegibilidad, VIES): la revalidación está colocada tras las validaciones de pedido y doble cobro y antes de las partidas; ¿se prefiere antes de VIES para no gastar una consulta?
- Webhooks/eventos: si un pago ya completado llega con un importe anterior, `events.ts` ya lo rechaza (`StripeMismatchError`); esta rama no cambia eso.

## 4. Riesgos y mitigación
- **Falso positivo de reconfirmación**: la versión es la huella del contenido publicado completo (incluye contenido web), no solo del plan. Un cambio de texto en la web publicada cambia `catalogVersion` y pediría reconfirmar aunque el importe sea el mismo. Mitigación pendiente: comparar solo la huella del catálogo comercial (plan + tarifas + IVA) o ignorar `version` cuando importe y condiciones coinciden. **Decidir con Stripe.**
- **Carrera**: entre la revalidación y la creación de la sesión puede publicarse otro cambio; los controles posteriores comparan el Price real de Stripe con el presupuesto, así que no se cobra un importe distinto del aprobado (no se amplía la ventana de riesgo actual).
- **Coste**: una cotización más por apertura de pago (memoria + lectura MySQL ya habitual).
- **Reversión**: `revalidateCatalog` apagado = comportamiento anterior; revertir el commit es seguro.

## 5. Evidencia
- 6 pruebas de Checkout (réplicas simuladas, reinicio, desactivado) y 8 de la función pura; 6 de la autoridad.
- Prueba **MySQL con dos procesos reales** (`planAuthority.twoProcess.mysql.test.ts`): retirar una tarifa anual en la base la invalida en ambos procesos sin reiniciarlos; un proceso reiniciado ve la misma versión; `seen` antiguo → `stale_version`. 4/4.
- Pantalla de reconfirmación con datos simulados: 5 pruebas (`server/reconfirmTerms.ui.test.ts`). Sin cablear, sin cobros.

## 6. Condiciones para integrar
1. Revisión de la ventana de Stripe de §1 y respuestas a §3.
2. Decidir el falso positivo de `version` (§4).
3. Cablear `selfService`/`panelConversion` y la pantalla (PR aparte, tras 1-2).
4. QA con dos réplicas reales y Stripe TEST; solo entonces, interruptor en live por decisión de Dirección.

## 7. Cambios editoriales frente a comerciales (casos simulados, 17/12)
Para resolver el falso positivo de §4 sin tocar pagos: `server/dataSources/catalogChange.ts` (`classifyChange`, `mustReconfirm`) y la huella comercial `commercialFingerprint` de cada plan proyectado (estado, tarifas con moneda/periodo/IVA y condiciones: facturación, límites, cuotas, inclusiones, dependencias, capacidades y costes de terceros; **sin** nombre, eslogan, descripción, presentación ni orden).
- Editorial (no reconfirma): nombre, eslogan, descripción, presentación, orden.
- Comercial (reconfirma al que contrata ese plan y periodo): importe, moneda, periodicidad (tarifa retirada), IVA (tratamiento o tipo), estado comercial, límites, cuotas, inclusiones, costes de terceros, plan retirado.
- Un cambio comercial en otro plan, o en el otro periodo (anual vs mensual), no obliga a reconfirmar.
- Una moneda no admitida invalida la tarifa (se ve como retirada).
20 casos simulados en `catalogChange.test.ts`. **No cableado**: sustituir la comparación de `catalogVersion` en `catalogRevalidation.ts` por `mustReconfirm` es un cambio en el servicio de pagos y queda a la revisión de Stripe.
