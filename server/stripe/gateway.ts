/**
 * Acceso a Stripe detrás de un puerto con SOLO las operaciones que usa Elephant Source. Así:
 *  - las pruebas usan un doble sin red ni claves (`FakeStripeGateway` en `server/stripe/testing.ts`);
 *  - cada objeto devuelto se comprueba con `assertModeObject` (livemode === (modo === "live")) antes de
 *    usarse: un entorno de pruebas nunca acepta un objeto live, ni uno live un objeto de pruebas;
 *  - el catálogo NO se escribe desde aquí: Products y Prices los crea una persona (§16.3 de
 *    docs/elephant-source/STRIPE_FASE_A.md); el servicio solo los lee por `lookup_key`.
 *
 * Adaptador real: SDK oficial `stripe` (instancia propia, nunca la clave global), versión de API fijada,
 * reintentos de red del SDK e `Idempotency-Key` en cada creación.
 */
import Stripe from "stripe";
import type { GwPortalConfig } from "./portal";
import { StripeConfigError, assertModeObject, type StripeConfig, type StripeMode } from "./config";

export interface GwPrice {
  id: string;
  productId: string;
  lookupKey: string | null;
  active: boolean;
  currency: string;
  unitAmount: number | null;
  type: "recurring" | "one_time";
  interval: "day" | "week" | "month" | "year" | null;
  intervalCount: number | null;
  taxBehavior: "exclusive" | "inclusive" | "unspecified" | null;
  metadata: Record<string, string>;
}

export interface GwProduct {
  id: string;
  name: string;
  active: boolean;
  metadata: Record<string, string>;
}

export interface GwCheckoutSession {
  id: string;
  status: "open" | "complete" | "expired" | null;
  paymentStatus: "paid" | "unpaid" | "no_payment_required" | null;
  url: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  clientReferenceId: string | null;
  metadata: Record<string, string>;
  expiresAt: number;
}

export interface GwSubscription {
  id: string;
  customerId: string;
  status: "incomplete" | "incomplete_expired" | "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "paused";
  cancelAt: number | null;
  cancelAtPeriodEnd: boolean;
  /** Máximo de items.data[].current_period_end (desde la API 2025-03-31 el periodo está en los items). */
  currentPeriodEnd: number | null;
  latestInvoiceId: string | null;
  priceIds: string[];
  metadata: Record<string, string>;
  /** Partidas (precio y cantidad de cada una). Un precio aparece como mucho una vez por suscripción. */
  items?: GwSubscriptionItem[];
  /** Cambio pendiente de cobro (`pending_update`): aún NO está aplicado; caduca en `expiresAt` (segundos). */
  pendingUpdate?: { expiresAt: number } | null;
  /** Modo de facturación en Stripe: `classic` (una periodicidad) o `flexible` (mixtas). */
  billingMode?: "classic" | "flexible" | null;
  /** Mínimo de items.data[].current_period_start. */
  currentPeriodStart?: number | null;
  /** Calendario de cambios (Subscription Schedule) que gobierna la suscripción, si lo hay. */
  scheduleId?: string | null;
}

/** Metadato con el que Elephant marca los calendarios de cambios que crea (los ajenos no se tocan). */
export const SCHEDULE_ORIGIN = "elephant-period-end-change";

export interface GwSubscriptionItem {
  id: string;
  priceId: string;
  quantity: number;
  /** Cupones aplicados a la partida (solo si Stripe devuelve sus descuentos expandidos). */
  discounts?: string[];
}

/** Línea de una factura: partida, precio, cantidad, importe sin impuestos, impuesto, periodo y si es prorrateo. */
export interface GwInvoiceLine {
  id: string;
  subscriptionItemId: string | null;
  priceId: string | null;
  quantity: number | null;
  /** Céntimos sin impuestos (negativo en un abono por prorrateo), ANTES de los descuentos de la línea. */
  amount: number;
  /** Descuentos (cupones) aplicados a la línea; 0 o ausente: ninguno. */
  discountCents?: number;
  taxCents: number | null;
  proration: boolean;
  periodStart: number | null;
  periodEnd: number | null;
}

/**
 * Cambio de partidas de una suscripción. Con `paymentBehavior=pending_if_incomplete` y
 * `prorationBehavior=always_invoice`, Stripe factura el prorrateo y SOLO aplica el cambio si se cobra; si no,
 * queda un `pending_update` que caduca (23 h) y no cambia nada.
 */
export interface SubscriptionItemsChange {
  subscriptionId: string;
  /** `discounts`: cupones de la partida (lista vacía: los quita; ausente: no los toca). */
  items: Array<{ id?: string; priceId?: string; quantity?: number; deleted?: true; discounts?: string[] }>;
  prorationBehavior: "always_invoice" | "none";
  /** Instante fijado del prorrateo (segundos): la vista previa aceptada y el cambio cobran lo mismo. */
  prorationDate?: number;
  paymentBehavior: "pending_if_incomplete" | "error_if_incomplete";
  metadata?: Record<string, string>;
}

export interface GwInvoicePreview {
  currency: string;
  /** Total a pagar ahora (con impuestos si Stripe los calcula). */
  amountDue: number;
  subtotal: number;
  /** Descuentos (cupones) y neto después de ellos, sin impuestos. */
  discountCents?: number;
  totalExcludingTax?: number | null;
  total?: number | null;
  taxCents: number | null;
  lines: GwInvoiceLine[];
}

export interface GwInvoice {
  id: string;
  status: "draft" | "open" | "paid" | "uncollectible" | "void" | null;
  /** Desde la API 2025-03-31 la suscripción está en parent.subscription_details.subscription. */
  subscriptionId: string | null;
  customerId: string | null;
  amountPaid: number;
  currency: string;
  /** subscription_create (primera), subscription_cycle (renovación), subscription_update (cambio)… */
  billingReason: string | null;
  periodStart: number | null;
  /** Antes de impuestos, descuentos aplicados en factura y saldo a favor del cliente. */
  subtotal: number | null;
  /** Descuentos de la factura (cupones) y neto después de ellos, sin impuestos (`total_excluding_tax`). */
  discountCents?: number;
  totalExcludingTax?: number | null;
  /** Dirección del cliente fijada en la factura al finalizarla (la que usó Stripe Tax). */
  customerCountry?: string | null;
  customerPostalCode?: string | null;
  /** Identificadores fiscales del cliente que constan en la factura. */
  customerTaxIds?: number;
  /** Impuestos de la factura (céntimos), para la trazabilidad; null si Stripe no los informa. */
  taxCents?: number | null;
  /** Número de la factura en Stripe (al finalizarla) y total con impuestos. */
  number?: string | null;
  total?: number | null;
  /** Página de la factura alojada por Stripe (pagar o autenticar el cobro). */
  hostedInvoiceUrl?: string | null;
  /** PDF oficial de la factura alojado por Stripe. */
  invoicePdf?: string | null;
  /** Líneas de la factura (las primeras que devuelve Stripe con la factura). */
  lines?: GwInvoiceLine[];
  /** ¿Tiene la factura más líneas que las que vienen con ella? (Stripe embebe las 10 primeras). */
  linesTruncated?: boolean;
  /** Cobro: pendiente (céntimos), intentos y próximo reintento automático de Stripe (segundos; null = ninguno). */
  amountRemaining?: number | null;
  attemptCount?: number | null;
  nextPaymentAttempt?: number | null;
  /** Momento real del pago según Stripe (`status_transitions.paid_at`, segundos); null si no lo informa. */
  paidAt?: number | null;
}

/** Motivo del último cobro fallido de una factura (código de Stripe y mensaje del emisor). */
export interface GwPaymentFailure {
  code: string | null;
  declineCode: string | null;
  message: string | null;
}

/**
 * Base sin impuestos de una factura, DESPUÉS de sus descuentos (cupones): lo que se cotejó con el presupuesto y lo
 * que se declara. Sin descuentos es el `subtotal` de siempre (o lo cobrado si Stripe no lo informa).
 */
export function invoiceNetCents(inv: Pick<GwInvoice, "subtotal" | "amountPaid" | "discountCents" | "totalExcludingTax">): number {
  const base = inv.subtotal ?? inv.amountPaid;
  if (!inv.discountCents) return base;
  return inv.totalExcludingTax ?? base - inv.discountCents;
}

/** Evento de Stripe reducido a lo que usamos: el efecto siempre se calcula releyendo el objeto. */
export interface GwEvent {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  apiVersion: string | null;
  objectType: string | null;
  objectId: string | null;
}

/** Cargo releído con lo necesario para reembolsos y disputas (sin datos de la tarjeta). */
export interface GwCharge {
  id: string;
  customerId: string | null;
  amount: number;
  amountRefunded: number;
  refunded: boolean;
  currency: string;
  /** Factura que pagó este cargo (vía InvoicePayments en la API actual). */
  invoiceId: string | null;
  /** Estado de la disputa más reciente del cargo, si la hay. */
  disputeStatus: string | null;
}

/**
 * Partida de una Checkout Session: un Price recurrente enlazado o un importe único (primer mes de una partida
 * mensual en un plan anual) con el Product y el importe aprobados.
 */
export type CheckoutLineItem = { priceId: string; quantity: number } | { oneTime: { productId: string; unitAmount: number; currency: string }; quantity: number };

export interface CheckoutSessionInput {
  customerId: string;
  /** Price del plan. Sin `lineItems`, es la única partida. */
  priceId: string;
  /** Todas las partidas (plan incluido), en lugar de solo `priceId`. */
  lineItems?: CheckoutLineItem[];
  clientReferenceId: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  /** Segundos desde epoch (entre 30 min y 24 h desde ahora, regla de Stripe). */
  expiresAt: number;
  integrationIdentifier: string;
  /** Aviso visible junto al botón de pago (tratamiento fiscal y emisor). */
  notice?: string;
  /** Stripe Tax calcula el impuesto sobre el precio sin IVA (`automatic_tax`). Solo con política fiscal live. */
  automaticTax?: boolean;
  /** Identificador fiscal obligatorio en la página de pago (empresas y profesionales). Sin él, es opcional. */
  taxIdRequired?: boolean;
  /**
   * Dirección FIJADA: el Customer ya tiene el domicilio comprobado por el control de elegibilidad y Checkout no lo
   * deja cambiar (`customer_update.address: never`). El impuesto se calcula sobre esa dirección.
   */
  lockAddress?: boolean;
  /**
   * NIF-IVA FIJADO: el Customer ya tiene el NIF-IVA verificado en VIES y Checkout no deja añadir otro (la inversión
   * del sujeto pasivo se aplica sobre el verificado).
   */
  lockTaxId?: boolean;
  /** Cupones de la sesión (Stripe admite uno por Checkout Session). */
  discounts?: string[];
}

/**
 * Cupón de crédito (por ejemplo, Elephant Core incluido): importe fijo, para siempre, con identificador determinista.
 * En Stripe el importe de un cupón no se edita: otro importe es otro cupón.
 */
export interface CouponSpec {
  id: string;
  name: string;
  amountOffCents: number;
  currency: string;
  /** Products a los que puede aplicarse (defensa adicional; el descuento va por partida). */
  appliesToProducts?: string[];
  metadata: Record<string, string>;
}

/** Datos del Customer al crearlo. Sin domicilio completo, la dirección la pide y confirma Checkout. */
export interface CustomerInput {
  name: string;
  email: string | null;
  metadata: Record<string, string>;
  address?: { country: string; postalCode: string | null; line1?: string | null; line2?: string | null; city?: string | null; state?: string | null };
  /** Identificadores fiscales verificados (p. ej. NIF-IVA comprobado en VIES). */
  taxIds?: Array<{ type: "eu_vat" | "es_cif"; value: string }>;
  /** SOLO PRUEBAS: reloj de prueba de Stripe al que queda ligado el Customer. */
  testClock?: string;
}

export interface StripeGateway {
  pricesByLookupKeys(keys: string[]): Promise<GwPrice[]>;
  product(id: string): Promise<GwProduct | null>;
  createCustomer(input: CustomerInput, idempotencyKey: string): Promise<{ id: string }>;
  customer(id: string): Promise<{ id: string; deleted: boolean } | null>;
  createCheckoutSession(input: CheckoutSessionInput, idempotencyKey: string): Promise<GwCheckoutSession>;
  checkoutSession(id: string): Promise<GwCheckoutSession | null>;
  /** Sesiones recientes de un cliente (para recuperar las que no llegaron a registrarse). */
  sessionsOfCustomer(customerId: string): Promise<GwCheckoutSession[]>;
  expireCheckoutSession(id: string): Promise<GwCheckoutSession>;
  subscription(id: string): Promise<GwSubscription | null>;
  createPortalSession(input: { customerId: string; returnUrl: string; configuration?: string }): Promise<{ url: string }>;
  /** Configuraciones del Customer Portal (solo lectura). */
  portalConfigurations(): Promise<GwPortalConfig[]>;
  invoice(id: string): Promise<GwInvoice | null>;
  /** Motivo del último cobro fallido de la factura (solo lectura); null si no hay ninguno. */
  invoicePaymentFailure?(invoiceId: string): Promise<GwPaymentFailure | null>;
  /** Reintenta el cobro de una factura abierta con el método por defecto (recuperación de impagos). */
  payInvoice?(invoiceId: string, idempotencyKey: string): Promise<GwInvoice>;
  charge(id: string): Promise<GwCharge | null>;
  /** Cargo de un reembolso o de una disputa (para releerlo). */
  chargeIdOf(objectType: "refund" | "dispute", id: string): Promise<string | null>;
  /** Conciliación: eventos desde un momento (segundos), filtrados por tipo, paginados. */
  listEvents(q: { createdGte?: number; types?: string[]; startingAfter?: string; limit?: number }): Promise<{ events: GwEvent[]; hasMore: boolean }>;
  /** Cambia las partidas de una suscripción (con Idempotency-Key). Devuelve la suscripción y su última factura. */
  updateSubscriptionItems(change: SubscriptionItemsChange, idempotencyKey: string): Promise<{ subscription: GwSubscription; invoice: GwInvoice | null }>;
  /** Vista previa de la factura que generaría un cambio de partidas (no cambia nada). */
  previewSubscriptionChange(change: Omit<SubscriptionItemsChange, "paymentBehavior" | "metadata">): Promise<GwInvoicePreview>;
  /** Anula una factura abierta (y con ella el cambio pendiente que la generó). */
  voidInvoice(id: string): Promise<GwInvoice>;
  /** Cupón de crédito con id determinista: lo crea si no existe; si existe con otras condiciones, error. */
  ensureCoupon?(spec: CouponSpec): Promise<string>;
  /** Tipo del método de pago con el que se cobra la suscripción (card, sepa_debit…); null si no hay. */
  paymentMethodTypeOf(subscriptionId: string): Promise<string | null>;
  /**
   * Programa (true) o deshace (false) el fin de la suscripción al final del periodo pagado (`cancel_at_period_end`),
   * con Idempotency-Key. No cobra ni abona nada. Devuelve la suscripción resultante.
   */
  setCancelAtPeriodEnd?(subscriptionId: string, cancel: boolean, idempotencyKey: string, opts?: { /** Envía `proration_behavior=none` (condiciones personalizadas). */ noProration?: boolean }): Promise<GwSubscription>;
  /**
   * Programa las partidas para el FIN del periodo actual con un Subscription Schedule: la fase actual hasta su fin y
   * una fase nueva de un periodo, `end_behavior=release` y sin prorrateo. No cobra ni abona nada ahora; al cambiar de
   * fase, Stripe emite `customer.subscription.updated` y el webhook lo refleja. Un calendario que no sea de Elephant
   * (`SCHEDULE_ORIGIN`) no se toca: `conflict`. Con Idempotency-Key.
   */
  scheduleItemsAtPeriodEnd?(subscriptionId: string, items: Array<{ priceId: string; quantity: number }>, interval: "month" | "year", idempotencyKey: string): Promise<{ scheduleId: string; effectiveAt: number | null }>;
  // ── Servicios de clientes externos (server/external) ──
  /** Checkout en modo `setup`: el cliente registra y autoriza su método de pago SIN ningún cargo. */
  createSetupSession?(input: SetupSessionInput, idempotencyKey: string): Promise<GwSetupSession>;
  setupSession?(id: string): Promise<GwSetupSession | null>;
  /** Método de pago por defecto del Customer para las facturas (el autorizado en el modo setup). */
  setDefaultPaymentMethod?(customerId: string, paymentMethodId: string): Promise<void>;
  /** Product de un servicio externo con id estable (`es_ext_<servicio>`): lo crea si no existe. */
  ensureServiceProduct?(input: { id: string; name: string; metadata: Record<string, string> }): Promise<string>;
  /** Tipo de IVA exclusivo (p. ej. 21 % IVA España): reutiliza uno activo idéntico o lo crea. */
  ensureTaxRate?(input: { percentageBp: number; displayName: string; country: string; description: string }): Promise<string>;
  /** Suscripción recurrente sin cargo hasta `trialEnd` (primer vencimiento), con el método y el IVA indicados. */
  createServiceSubscription?(input: ServiceSubscriptionInput, idempotencyKey: string): Promise<GwSubscription>;
  /** Id del método de pago guardado en la suscripción (o el predeterminado de su cliente); null si no hay. */
  defaultPaymentMethodOf?(subscriptionId: string): Promise<string | null>;
  /** Suscripción de un plan ya pagado hasta `trialEnd`: sin cargo hasta ese día, con Prices del catálogo (./billingMove). */
  createPlanSubscription?(input: PlanSubscriptionInput, idempotencyKey: string): Promise<GwSubscription>;
  // ── Cobro único de un cargo extraordinario o gasto variable (server/invoicing/chargePayments) ──
  /** Checkout en modo `payment`: UN cobro por el importe sin IVA del cargo, con el tipo de IVA fijo indicado. */
  createPaymentSession?(input: PaymentSessionInput, idempotencyKey: string): Promise<GwPaymentSession>;
  paymentSession?(id: string): Promise<GwPaymentSession | null>;
  // ── Condiciones comerciales personalizadas (server/commercialTerms/stripeGateway.ts) ──
  /** Suscripción con el detalle de sus partidas (importe, periodicidad, Product, metadatos e impuestos). Solo lectura. */
  negotiatedSubscription?(id: string): Promise<GwNegotiatedSubscription | null>;
  /**
   * Sustituye partidas por precios EN LÍNEA de esa suscripción (`price_data` sobre un Product existente): nunca crea
   * ni modifica un Price público. Sin prorrateo (`proration_behavior=none`) y con Idempotency-Key.
   */
  replaceNegotiatedItems?(change: NegotiatedItemsChange, idempotencyKey: string): Promise<GwNegotiatedSubscription>;
  /** Vista previa del prorrateo de ese mismo cambio (base sin impuestos; negativa = abono). No cambia nada. */
  previewNegotiatedItems?(change: NegotiatedItemsChange): Promise<{ currency: string; subtotal: number; taxCents: number | null }>;
  /** Facturas de una suscripción, de cualquier estado (también anuladas), las más recientes primero, hasta `max`. Solo lectura. */
  invoicesOfSubscription?(subscriptionId: string, max?: number): Promise<GwInvoice[]>;
  /** Importes (sin impuestos) de TODAS las líneas de una factura, paginado. Solo lectura. */
  invoiceLineAmounts?(invoiceId: string): Promise<number[]>;
  /**
   * Pone (`behavior=void`: Stripe no cobra nada mientras dura; sus facturas se anulan) o quita el cobro en pausa. Con
   * `resumesAt` (segundos), Stripe lo reanuda solo en esa fecha; `null` BORRA una fecha anterior (se envía vacía);
   * sin indicarlo, no se envía. Con Idempotency-Key.
   */
  setPauseCollection?(subscriptionId: string, paused: boolean, idempotencyKey: string, resumesAt?: number | null): Promise<void>;
  /**
   * Programa (`at`, segundos) o deshace (null) el fin de la suscripción en una fecha concreta (`cancel_at`), sin
   * prorrateo: no cobra ni abona nada. Con Idempotency-Key.
   */
  setCancelAt?(subscriptionId: string, at: number | null, idempotencyKey: string): Promise<void>;
  /** Borra un importe único aún PENDIENTE (sin factura): ya no entra en ninguna factura del cliente. */
  deleteInvoiceItem?(id: string): Promise<void>;
  /** Cambia SOLO los metadatos de una partida (su clave): ni precio, ni cantidad, ni prorrateo, ni factura. Con Idempotency-Key. */
  tagSubscriptionItem?(itemId: string, metadata: Record<string, string>, idempotencyKey: string): Promise<void>;
  /** Importe único (con signo) para la próxima factura de la suscripción, sin impuestos incluidos. Con Idempotency-Key. */
  createInvoiceItem?(input: InvoiceItemInput, idempotencyKey: string): Promise<GwInvoiceItem>;
  /** Importes únicos de un cliente (pendientes y ya facturados), los más recientes primero, hasta `max`. Solo lectura. */
  invoiceItemsOfCustomer?(customerId: string, max?: number, opts?: { /** Solo los pendientes (sin factura): `pending=true`. */ pending?: boolean }): Promise<GwInvoiceItem[]>;
  /**
   * Checkout en modo suscripción con partidas negociadas: precios en línea sobre Products existentes (recurrentes y
   * de importe único para la primera factura). El cliente pone su método de pago en la página de Stripe.
   */
  createNegotiatedCheckoutSession?(input: NegotiatedCheckoutInput, idempotencyKey: string): Promise<GwCheckoutSession>;
  /** SOLO PRUEBAS: relojes de prueba de Stripe para simular el paso del tiempo (renovaciones, impagos). */
  createTestClock?(frozenTime: number, name: string): Promise<{ id: string }>;
  advanceTestClock?(id: string, frozenTime: number): Promise<{ id: string; status: string }>;
  testClock?(id: string): Promise<{ id: string; status: string; frozenTime: number } | null>;
}

/** Partida de una suscripción con lo necesario para comparar condiciones negociadas. */
export interface GwNegotiatedItem {
  id: string;
  productId: string;
  /** Importe unitario sin impuestos (céntimos) y cantidad. */
  unitAmount: number;
  quantity: number;
  currency: string;
  interval: "day" | "week" | "month" | "year" | null;
  intervalCount: number | null;
  metadata: Record<string, string>;
  /** Suma de los tipos FIJOS de la partida (o de los de la suscripción), en puntos básicos; null si no lleva ninguno. */
  taxRateBp: number | null;
  /** ¿El importe del precio lleva o no el impuesto dentro? (`exclusive` en todo lo que crea Elephant). */
  taxBehavior?: string | null;
}
export interface GwNegotiatedSubscription {
  id: string;
  customerId: string;
  status: GwSubscription["status"];
  currency: string | null;
  metadata: Record<string, string>;
  /** ¿Calcula Stripe Tax el impuesto de sus facturas (`automatic_tax`)? */
  automaticTax: boolean;
  cancelAt: number | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  scheduleId: string | null;
  items: GwNegotiatedItem[];
  /** Fin del periodo sin cargo (segundos), si lo tiene. */
  trialEnd?: number | null;
  /** Cosas hechas fuera de Elephant (Dashboard) que cambian lo que se cobra: cupón, cobro por factura enviada. */
  anomalies?: string[];
  /** ¿Está el cobro en pausa (`pause_collection`)? */
  paused?: boolean;
  /** Fecha (segundos) en la que Stripe reanuda solo el cobro en pausa (`pause_collection.resumes_at`), si la tiene. */
  pauseResumesAt?: number | null;
  /** Ancla del ciclo (`billing_cycle_anchor`, segundos): con ella se sabe cuándo termina el periodo SIGUIENTE. */
  billingCycleAnchor?: number | null;
  /** Modo de facturación (`billing_mode.type`: `flexible` en las creadas por Checkout con esta versión de API). */
  billingMode?: string | null;
}
export interface NegotiatedItemsChange {
  subscriptionId: string;
  /** Partidas (ids de Stripe) que se retiran. */
  remove: string[];
  /** Partidas nuevas: precio en línea sobre un Product existente, cantidad 1, importe sin impuestos. */
  add: Array<{ productId: string; unitAmount: number; currency: string; interval: "month" | "year"; metadata: Record<string, string> }>;
  metadata: Record<string, string>;
  /**
   * Cambio de plan pedido por la empresa: se factura el prorrateo AHORA (cargo, o abono en el saldo del cliente para la
   * siguiente factura) y, si el cobro falla, no cambia nada. Sin indicarlo, el cambio rige desde la próxima factura.
   */
  prorate?: boolean;
}
export interface InvoiceItemInput {
  customerId: string;
  subscriptionId: string;
  /** Céntimos sin impuestos; negativo = abono. */
  amount: number;
  currency: string;
  description: string;
  metadata: Record<string, string>;
}
export interface GwInvoiceItem {
  id: string;
  amount: number;
  currency: string;
  subscriptionId: string | null;
  /** Factura en la que ya se incluyó; null si sigue pendiente de la próxima. */
  invoiceId: string | null;
  metadata: Record<string, string>;
}
export interface NegotiatedCheckoutInput {
  customerId: string;
  /** `interval` null = importe único de la primera factura. Importes sin impuestos. */
  lines: Array<{ productId: string; unitAmount: number; currency: string; interval: "month" | "year" | null }>;
  clientReferenceId: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  expiresAt: number;
  integrationIdentifier: string;
  notice: string;
  /** Stripe Tax (`automatic_tax`) sobre importes sin IVA: solo con la política fiscal live. */
  automaticTax?: boolean;
  /**
   * Primer cargo en esta fecha (segundos): hasta entonces el cliente solo autoriza su método de pago y no se cobra nada
   * (`subscription_data.trial_end`); ese día empieza el primer periodo, completo. Stripe exige al menos 48 h de margen.
   */
  trialEnd?: number;
}

export interface PaymentSessionInput {
  customerId: string;
  currency: string;
  /** Concepto que ve el cliente en la página de pago y en el recibo. */
  productName: string;
  description: string | null;
  /** Importe SIN IVA (céntimos); el IVA lo añade `taxRateId` (exclusivo). */
  amountCents: number;
  taxRateId: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  /** Segundos desde epoch (entre 30 min y 24 h). */
  expiresAt: number;
  notice: string;
}
export interface GwPaymentSession {
  id: string;
  url: string | null;
  /** open | complete | expired */
  status: string | null;
  /** paid | unpaid | no_payment_required */
  paymentStatus: string | null;
  customerId: string | null;
  currency: string | null;
  amountSubtotal: number | null;
  amountTotal: number | null;
  paymentIntentId: string | null;
  metadata: Record<string, string>;
  expiresAt: number;
}

export interface SetupSessionInput {
  customerId: string;
  currency: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  /** Segundos desde epoch (entre 30 min y 24 h). */
  expiresAt: number;
  /** Texto visible junto al botón: autorización de cobros recurrentes, importe y calendario. */
  notice: string;
}
export interface GwSetupSession {
  id: string;
  url: string | null;
  status: string | null;
  customerId: string | null;
  setupIntentId: string | null;
  /** Método de pago autorizado (solo su id). */
  paymentMethodId: string | null;
  metadata: Record<string, string>;
  expiresAt: number;
}
export interface ServiceSubscriptionInput {
  customerId: string;
  productId: string;
  /** Cuota neta por periodo (céntimos, sin IVA). */
  unitAmount: number;
  currency: string;
  /** Periodicidad: mensual (por defecto), trimestral (month · 3) o anual (year). */
  interval: "month" | "year";
  intervalCount?: number;
  /** Fin de una duración fija (segundos): Stripe da de baja la suscripción en ese instante, sin más cargos. */
  cancelAt?: number;
  taxRateId: string;
  /** Primer cargo (segundos desde epoch). Hasta entonces no se cobra nada; después, cada mes ese día y hora. */
  trialEnd: number;
  defaultPaymentMethod: string;
  metadata: Record<string, string>;
  description: string;
}

export interface PlanSubscriptionInput {
  customerId: string;
  items: Array<{ priceId: string; quantity: number }>;
  /** Primer cargo (segundos desde epoch). */
  trialEnd: number;
  defaultPaymentMethod: string;
  automaticTax: boolean;
  metadata: Record<string, string>;
}

export class StripeGatewayError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "StripeGatewayError";
  }
}

const meta = (m: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (m && typeof m === "object") for (const [k, v] of Object.entries(m as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return out;
};
const idOf = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

export function toPrice(p: Stripe.Price, mode: StripeMode = "test"): GwPrice {
  assertModeObject(p, mode);
  return {
    id: p.id,
    productId: idOf(p.product) ?? "",
    lookupKey: p.lookup_key ?? null,
    active: p.active,
    currency: p.currency.toUpperCase(),
    unitAmount: p.unit_amount ?? null,
    type: p.type as GwPrice["type"],
    interval: (p.recurring?.interval ?? null) as GwPrice["interval"],
    intervalCount: p.recurring?.interval_count ?? null,
    taxBehavior: (p.tax_behavior ?? null) as GwPrice["taxBehavior"],
    metadata: meta(p.metadata),
  };
}

export function toSession(s: Stripe.Checkout.Session, mode: StripeMode = "test"): GwCheckoutSession {
  assertModeObject(s, mode);
  return {
    id: s.id,
    status: (s.status ?? null) as GwCheckoutSession["status"],
    paymentStatus: (s.payment_status ?? null) as GwCheckoutSession["paymentStatus"],
    url: s.url ?? null,
    customerId: idOf(s.customer),
    subscriptionId: idOf(s.subscription),
    clientReferenceId: s.client_reference_id ?? null,
    metadata: meta(s.metadata),
    expiresAt: s.expires_at,
  };
}

export function toSubscription(s: Stripe.Subscription, mode: StripeMode = "test"): GwSubscription {
  assertModeObject(s, mode);
  const items = s.items?.data ?? [];
  const ends = items.map((i) => (i as unknown as { current_period_end?: number }).current_period_end).filter((x): x is number => typeof x === "number");
  const starts = items.map((i) => (i as unknown as { current_period_start?: number }).current_period_start).filter((x): x is number => typeof x === "number");
  const pending = (s as unknown as { pending_update?: { expires_at?: number } | null }).pending_update;
  const billingMode = (s as unknown as { billing_mode?: { type?: string } | null }).billing_mode?.type;
  return {
    id: s.id,
    customerId: idOf(s.customer) ?? "",
    status: s.status as GwSubscription["status"],
    cancelAt: s.cancel_at ?? null,
    cancelAtPeriodEnd: !!s.cancel_at_period_end,
    currentPeriodEnd: ends.length ? Math.max(...ends) : null,
    latestInvoiceId: idOf(s.latest_invoice),
    priceIds: items.map((i) => i.price?.id).filter((x): x is string => !!x),
    metadata: meta(s.metadata),
    items: items.filter((i) => i.price?.id).map((i) => ({ id: i.id, priceId: i.price.id, quantity: i.quantity ?? 1, ...couponsOf(i) })),
    pendingUpdate: pending ? { expiresAt: pending.expires_at ?? 0 } : null,
    billingMode: billingMode === "flexible" ? "flexible" : billingMode === "classic" ? "classic" : null,
    currentPeriodStart: starts.length ? Math.min(...starts) : null,
    scheduleId: idOf((s as unknown as { schedule?: unknown }).schedule),
  };
}

export function toInvoice(i: Stripe.Invoice, mode: StripeMode = "test"): GwInvoice {
  assertModeObject(i, mode);
  const parent = (i as unknown as { parent?: { subscription_details?: { subscription?: unknown } | null } | null }).parent;
  const legacy = (i as unknown as { subscription?: unknown }).subscription;
  return {
    id: i.id ?? "",
    status: (i.status ?? null) as GwInvoice["status"],
    subscriptionId: idOf(parent?.subscription_details?.subscription) ?? idOf(legacy),
    customerId: idOf(i.customer),
    amountPaid: i.amount_paid ?? 0,
    currency: (i.currency ?? "").toUpperCase(),
    billingReason: (i.billing_reason as string | null) ?? null,
    periodStart: typeof i.period_start === "number" ? i.period_start : null,
    subtotal: typeof i.subtotal === "number" ? i.subtotal : null,
    ...discountOf((i as unknown as { total_discount_amounts?: Array<{ amount?: number }> | null }).total_discount_amounts, (i as unknown as { total_excluding_tax?: unknown }).total_excluding_tax),
    customerCountry: i.customer_address?.country ?? null,
    customerPostalCode: i.customer_address?.postal_code ?? null,
    customerTaxIds: Array.isArray(i.customer_tax_ids) ? i.customer_tax_ids.length : 0,
    taxCents: taxOf(i),
    number: i.number ?? null,
    total: typeof i.total === "number" ? i.total : null,
    hostedInvoiceUrl: i.hosted_invoice_url ?? null,
    invoicePdf: i.invoice_pdf ?? null,
    lines: (i.lines?.data ?? []).map(toInvoiceLine),
    linesTruncated: !!(i.lines as { has_more?: boolean } | undefined)?.has_more,
    amountRemaining: typeof i.amount_remaining === "number" ? i.amount_remaining : null,
    attemptCount: typeof i.attempt_count === "number" ? i.attempt_count : null,
    nextPaymentAttempt: typeof i.next_payment_attempt === "number" ? i.next_payment_attempt : null,
    paidAt: typeof i.status_transitions?.paid_at === "number" ? i.status_transitions.paid_at : null,
  };
}

/** Suscripción con el detalle de sus partidas (condiciones negociadas). */
export function toNegotiatedSubscription(s: Stripe.Subscription, mode: StripeMode = "test", allItems?: Stripe.SubscriptionItem[]): GwNegotiatedSubscription {
  assertModeObject(s, mode);
  const bp = (rates: Array<{ percentage?: number }> | null | undefined) => (rates && rates.length ? Math.round(rates.reduce((a, r) => a + (r.percentage ?? 0), 0) * 100) : null);
  const defaults = bp(s.default_tax_rates as Array<{ percentage?: number }> | null | undefined);
  const items = allItems ?? s.items?.data ?? [];
  const ends = items.map((i) => (i as unknown as { current_period_end?: number }).current_period_end).filter((x): x is number => typeof x === "number");
  const x = s as unknown as { discounts?: unknown[] | null; discount?: unknown; pause_collection?: { resumes_at?: number | null } | null; collection_method?: string | null; trial_end?: number | null; billing_cycle_anchor?: number | null; billing_mode?: { type?: string } | null };
  const anomalies = [...((x.discounts && x.discounts.length) || x.discount ? ["cupón"] : []), ...(x.collection_method && x.collection_method !== "charge_automatically" ? ["cobro_no_automático"] : [])];
  return {
    trialEnd: typeof x.trial_end === "number" ? x.trial_end : null,
    anomalies,
    paused: !!x.pause_collection,
    pauseResumesAt: typeof x.pause_collection?.resumes_at === "number" ? x.pause_collection.resumes_at : null,
    billingCycleAnchor: typeof x.billing_cycle_anchor === "number" ? x.billing_cycle_anchor : null,
    billingMode: x.billing_mode?.type ?? null,
    id: s.id,
    customerId: idOf(s.customer) ?? "",
    status: s.status as GwSubscription["status"],
    currency: s.currency ? s.currency.toUpperCase() : null,
    metadata: meta(s.metadata),
    automaticTax: !!s.automatic_tax?.enabled,
    cancelAt: s.cancel_at ?? null,
    cancelAtPeriodEnd: !!s.cancel_at_period_end,
    currentPeriodEnd: ends.length ? Math.max(...ends) : null,
    scheduleId: idOf((s as unknown as { schedule?: unknown }).schedule),
    items: items.map((i) => ({
      id: i.id,
      productId: idOf(i.price?.product) ?? "",
      unitAmount: i.price?.unit_amount ?? 0,
      quantity: i.quantity ?? 1,
      currency: (i.price?.currency ?? "").toUpperCase(),
      interval: (i.price?.recurring?.interval ?? null) as GwNegotiatedItem["interval"],
      intervalCount: i.price?.recurring?.interval_count ?? null,
      metadata: meta(i.metadata),
      taxRateBp: bp(i.tax_rates as Array<{ percentage?: number }> | null | undefined) ?? defaults,
      taxBehavior: (i.price?.tax_behavior as string | null | undefined) ?? null,
    })),
  };
}

export function toInvoiceItem(i: Stripe.InvoiceItem, mode: StripeMode = "test"): GwInvoiceItem {
  assertModeObject(i, mode);
  const x = i as unknown as { parent?: { subscription_details?: { subscription?: unknown } | null } | null; subscription?: unknown };
  return { id: i.id, amount: i.amount, currency: i.currency.toUpperCase(), subscriptionId: idOf(x.parent?.subscription_details?.subscription) ?? idOf(x.subscription), invoiceId: idOf(i.invoice), metadata: meta(i.metadata) };
}

/** Línea de factura (API 2025-03-31+: partida y prorrateo en `parent`, precio en `pricing`). */
export function toInvoiceLine(l: Stripe.InvoiceLineItem): GwInvoiceLine {
  const x = l as unknown as {
    id: string;
    amount?: number;
    quantity?: number | null;
    period?: { start?: number; end?: number } | null;
    taxes?: Array<{ amount?: number }> | null;
    discount_amounts?: Array<{ amount?: number }> | null;
    parent?: { subscription_item_details?: { subscription_item?: string | null; proration?: boolean } | null } | null;
    pricing?: { price_details?: { price?: unknown } | null } | null;
    price?: unknown;
    proration?: boolean;
    subscription_item?: unknown;
  };
  const details = x.parent?.subscription_item_details;
  return {
    id: x.id,
    subscriptionItemId: (details?.subscription_item as string | null | undefined) ?? idOf(x.subscription_item),
    priceId: idOf(x.pricing?.price_details?.price) ?? idOf(x.price),
    quantity: typeof x.quantity === "number" ? x.quantity : null,
    amount: x.amount ?? 0,
    ...discountOf(x.discount_amounts),
    taxCents: Array.isArray(x.taxes) ? x.taxes.reduce((a, t) => a + (t.amount ?? 0), 0) : null,
    proration: !!(details?.proration ?? x.proration),
    periodStart: x.period?.start ?? null,
    periodEnd: x.period?.end ?? null,
  };
}

/** Descuentos (y neto sin impuestos) solo si los hay: sin cupones, el objeto queda exactamente como antes. */
function discountOf(list: Array<{ amount?: number }> | null | undefined, totalExcludingTax?: unknown): { discountCents?: number; totalExcludingTax?: number | null } {
  const cents = Array.isArray(list) ? list.reduce((a, d) => a + (d.amount ?? 0), 0) : 0;
  if (!cents) return {};
  return totalExcludingTax === undefined ? { discountCents: cents } : { discountCents: cents, totalExcludingTax: typeof totalExcludingTax === "number" ? totalExcludingTax : null };
}

/** Cupones de una partida cuando Stripe devuelve sus descuentos expandidos (un id `di_` suelto no dice el cupón). */
function couponsOf(i: unknown): { discounts?: string[] } {
  const list = (i as { discounts?: unknown[] }).discounts;
  if (!Array.isArray(list) || !list.some((d) => d && typeof d === "object")) return {};
  const ids = list.map((d) => {
    const x = d as { coupon?: unknown; source?: { coupon?: unknown } };
    return idOf(x.source?.coupon) ?? idOf(x.coupon);
  });
  return { discounts: ids.filter((x): x is string => !!x) };
}

/** Partidas de un cambio en el formato de la API (con los cupones por partida). */
const itemParams = (items: SubscriptionItemsChange["items"]) =>
  items.map((i) => (i.deleted ? { id: i.id, deleted: true } : { ...(i.id ? { id: i.id } : {}), ...(i.priceId ? { price: i.priceId } : {}), ...(i.quantity !== undefined ? { quantity: i.quantity } : {}), ...(i.discounts ? { discounts: i.discounts.map((coupon) => ({ coupon })) } : {}) }));

/** Impuestos de la factura: desde la API 2025-03-31 en `total_taxes` (lista); antes, en `tax`. */
function taxOf(i: Stripe.Invoice): number | null {
  const x = i as unknown as { total_taxes?: Array<{ amount?: number }> | null; tax?: number | null };
  if (Array.isArray(x.total_taxes)) return x.total_taxes.reduce((s, t) => s + (t.amount ?? 0), 0);
  return typeof x.tax === "number" ? x.tax : null;
}

export function toEvent(e: { id: string; type: string; created: number; livemode: boolean; api_version?: string | null; data?: { object?: unknown } }): GwEvent {
  const obj = (e.data?.object ?? null) as { id?: unknown; object?: unknown } | null;
  return {
    id: e.id,
    type: e.type,
    created: e.created,
    livemode: e.livemode,
    apiVersion: e.api_version ?? null,
    objectType: typeof obj?.object === "string" ? obj.object : null,
    objectId: typeof obj?.id === "string" ? obj.id : null,
  };
}

/** Traduce un error del SDK a uno propio sin datos sensibles (solo tipo, código y estado HTTP). */
function wrapError(e: unknown): never {
  // Un objeto del otro modo no es un fallo de Stripe ni se arregla reintentando: se rechaza tal cual
  if (e instanceof StripeConfigError) throw e;
  const err = e as { type?: string; code?: string; statusCode?: number; name?: string };
  const status = err.statusCode ?? 0;
  const code = err.code || err.type || err.name || "stripe_error";
  const retryable = status === 0 || status === 429 || status >= 500 || err.type === "StripeConnectionError" || err.type === "StripeAPIError";
  throw new StripeGatewayError(String(code).slice(0, 60), `Stripe respondió ${status || "sin conexión"} (${String(code).slice(0, 60)})`, retryable);
}

const notFound = (e: unknown) => (e as { statusCode?: number })?.statusCode === 404;

/** Sesión de Checkout en modo setup: solo ids (método de pago incluido), nunca datos de la tarjeta. */
function setupOf(s: Stripe.Checkout.Session): GwSetupSession {
  const si = s.setup_intent && typeof s.setup_intent === "object" ? s.setup_intent : null;
  return {
    id: s.id,
    url: s.url ?? null,
    status: s.status ?? null,
    customerId: idOf(s.customer),
    setupIntentId: idOf(s.setup_intent),
    paymentMethodId: si ? idOf(si.payment_method) : null,
    metadata: meta(s.metadata),
    expiresAt: s.expires_at,
  };
}

function paymentOf(s: Stripe.Checkout.Session): GwPaymentSession {
  return {
    id: s.id,
    url: s.url ?? null,
    status: s.status ?? null,
    paymentStatus: s.payment_status ?? null,
    customerId: idOf(s.customer),
    currency: s.currency ?? null,
    amountSubtotal: s.amount_subtotal ?? null,
    amountTotal: s.amount_total ?? null,
    paymentIntentId: idOf(s.payment_intent),
    metadata: meta(s.metadata),
    expiresAt: s.expires_at,
  };
}

/** Adaptador con el SDK oficial. Solo se crea con una configuración validada; comprueba cada objeto con su modo. */
export function stripeGateway(
  config: StripeConfig,
  o: {
    timeoutMs?: number;
    maxNetworkRetries?: number;
    /** SOLO PRUEBAS: servidor local que imita la API (nunca se configura desde el entorno). */
    apiBase?: { host: string; port: number; protocol: "http" | "https" };
  } = {},
): StripeGateway {
  // Con la clave real nunca se habla con otro servidor que no sea Stripe
  if (o.apiBase && config.mode === "live") throw new StripeConfigError("apiBase solo se admite en modo pruebas");
  const client = new Stripe(config.apiKey, {
    apiVersion: config.apiVersion as Stripe.LatestApiVersion,
    maxNetworkRetries: o.maxNetworkRetries ?? 2,
    timeout: o.timeoutMs ?? 15_000,
    telemetry: false,
    appInfo: { name: "Elephant Source Controlplane" },
    ...(o.apiBase ?? {}),
  });
  const mode = config.mode;
  return {
    async pricesByLookupKeys(keys) {
      if (!keys.length) return [];
      const out: GwPrice[] = [];
      try {
        // Stripe admite como máximo 10 lookup_keys por petición
        for (let i = 0; i < keys.length; i += 10) {
          const page = await client.prices.list({ lookup_keys: keys.slice(i, i + 10), limit: 100 });
          out.push(...page.data.map((x) => toPrice(x, mode)));
        }
      } catch (e) {
        wrapError(e);
      }
      return out;
    },
    async product(id) {
      try {
        const p = await client.products.retrieve(id);
        assertModeObject(p, mode);
        return { id: p.id, name: p.name, active: p.active, metadata: meta(p.metadata) };
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async createCustomer(input, idempotencyKey) {
      try {
        const c = await client.customers.create(
          {
            name: input.name,
            ...(input.email ? { email: input.email } : {}),
            metadata: input.metadata,
            ...(input.address
              ? {
                  address: {
                    country: input.address.country,
                    ...(input.address.postalCode ? { postal_code: input.address.postalCode } : {}),
                    ...(input.address.line1 ? { line1: input.address.line1 } : {}),
                    ...(input.address.line2 ? { line2: input.address.line2 } : {}),
                    ...(input.address.city ? { city: input.address.city } : {}),
                    ...(input.address.state ? { state: input.address.state } : {}),
                  },
                }
              : {}),
            ...(input.taxIds?.length ? { tax_id_data: input.taxIds.map((t) => ({ type: t.type, value: t.value })) } : {}),
            ...(input.testClock && mode === "test" ? { test_clock: input.testClock } : {}),
          },
          { idempotencyKey },
        );
        assertModeObject(c, mode);
        return { id: c.id };
      } catch (e) {
        wrapError(e);
      }
    },
    async customer(id) {
      try {
        const c = await client.customers.retrieve(id);
        assertModeObject(c as { livemode?: unknown }, mode);
        return { id: c.id, deleted: !!(c as { deleted?: boolean }).deleted };
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async createSetupSession(i, idempotencyKey) {
      try {
        const s = await client.checkout.sessions.create(
          {
            mode: "setup",
            customer: i.customerId,
            currency: i.currency.toLowerCase(),
            metadata: i.metadata,
            setup_intent_data: { metadata: i.metadata },
            success_url: i.successUrl,
            cancel_url: i.cancelUrl,
            expires_at: i.expiresAt,
            locale: "es",
            custom_text: { submit: { message: i.notice.slice(0, 1200) } },
          },
          { idempotencyKey },
        );
        assertModeObject(s, mode);
        return setupOf(s);
      } catch (e) {
        wrapError(e);
      }
    },
    async createPaymentSession(i, idempotencyKey) {
      try {
        const s = await client.checkout.sessions.create(
          {
            mode: "payment",
            customer: i.customerId,
            line_items: [
              {
                quantity: 1,
                price_data: { currency: i.currency.toLowerCase(), unit_amount: i.amountCents, tax_behavior: "exclusive", product_data: { name: i.productName.slice(0, 250), ...(i.description ? { description: i.description.slice(0, 500) } : {}) } },
                tax_rates: [i.taxRateId],
              },
            ],
            metadata: i.metadata,
            payment_intent_data: { metadata: i.metadata, description: i.productName.slice(0, 250) },
            success_url: i.successUrl,
            cancel_url: i.cancelUrl,
            expires_at: i.expiresAt,
            locale: "es",
            custom_text: { submit: { message: i.notice.slice(0, 1200) } },
          },
          { idempotencyKey },
        );
        assertModeObject(s, mode);
        return paymentOf(s);
      } catch (e) {
        wrapError(e);
      }
    },
    async paymentSession(id) {
      try {
        const s = await client.checkout.sessions.retrieve(id);
        assertModeObject(s, mode);
        return paymentOf(s);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async setupSession(id) {
      try {
        const s = await client.checkout.sessions.retrieve(id, { expand: ["setup_intent"] });
        assertModeObject(s, mode);
        return setupOf(s);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async setDefaultPaymentMethod(customerId, paymentMethodId) {
      try {
        const c = await client.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } });
        assertModeObject(c, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async ensureServiceProduct(p) {
      try {
        const cur = await client.products.retrieve(p.id).catch((e) => (notFound(e) ? null : Promise.reject(e)));
        if (cur) {
          assertModeObject(cur, mode);
          return cur.id;
        }
        const created = await client.products.create({ id: p.id, name: p.name, metadata: p.metadata }, { idempotencyKey: `es-product-${p.id}` });
        assertModeObject(created, mode);
        return created.id;
      } catch (e) {
        wrapError(e);
      }
    },
    async ensureTaxRate(t) {
      try {
        const pct = t.percentageBp / 100;
        for await (const r of client.taxRates.list({ active: true, inclusive: false, limit: 100 })) {
          if (r.percentage === pct && r.country === t.country && r.metadata?.es_tax_bp === String(t.percentageBp)) {
            assertModeObject(r, mode);
            return r.id;
          }
        }
        const created = await client.taxRates.create(
          { display_name: t.displayName, percentage: pct, inclusive: false, country: t.country, description: t.description, metadata: { es_tax_bp: String(t.percentageBp) } },
          { idempotencyKey: `es-taxrate-${t.country}-${t.percentageBp}` },
        );
        assertModeObject(created, mode);
        return created.id;
      } catch (e) {
        wrapError(e);
      }
    },
    async createServiceSubscription(i, idempotencyKey) {
      try {
        const s = await client.subscriptions.create(
          {
            customer: i.customerId,
            items: [{ price_data: { currency: i.currency.toLowerCase(), product: i.productId, unit_amount: i.unitAmount, recurring: { interval: i.interval, ...(i.intervalCount && i.intervalCount !== 1 ? { interval_count: i.intervalCount } : {}) }, tax_behavior: "exclusive" }, quantity: 1 }],
            default_tax_rates: [i.taxRateId],
            default_payment_method: i.defaultPaymentMethod,
            // Sin cargo hasta el primer vencimiento; desde ahí Stripe cobra cada mes el mismo día y hora
            trial_end: i.trialEnd,
            ...(i.cancelAt ? { cancel_at: i.cancelAt } : {}),
            proration_behavior: "none",
            collection_method: "charge_automatically",
            off_session: true,
            payment_behavior: "allow_incomplete",
            description: i.description.slice(0, 500),
            metadata: i.metadata,
          },
          { idempotencyKey },
        );
        return toSubscription(s, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async negotiatedSubscription(id) {
      try {
        const s = await client.subscriptions.retrieve(id);
        // La suscripción solo trae embebidas las 10 primeras partidas: si hay más, se listan TODAS (paginado)
        if (!(s.items as { has_more?: boolean } | undefined)?.has_more) return toNegotiatedSubscription(s, mode);
        const all: Stripe.SubscriptionItem[] = [];
        for await (const i of client.subscriptionItems.list({ subscription: id, limit: 100 })) all.push(i);
        return toNegotiatedSubscription(s, mode, all);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async replaceNegotiatedItems(c, idempotencyKey) {
      try {
        const params = {
          items: [
            ...c.remove.map((id) => ({ id, deleted: true })),
            ...c.add.map((a) => ({ price_data: { currency: a.currency.toLowerCase(), product: a.productId, unit_amount: a.unitAmount, recurring: { interval: a.interval }, tax_behavior: "exclusive" as const }, quantity: 1, metadata: a.metadata })),
          ],
          // Sin efectos retroactivos: el cambio rige desde la próxima factura, sin cargos ni abonos por lo ya facturado
          proration_behavior: c.prorate ? ("always_invoice" as const) : ("none" as const),
          ...(c.prorate ? { payment_behavior: "error_if_incomplete" as const } : {}),
          metadata: c.metadata,
        };
        return toNegotiatedSubscription(await client.subscriptions.update(c.subscriptionId, params as Stripe.SubscriptionUpdateParams, { idempotencyKey }), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async previewNegotiatedItems(c) {
      try {
        const items = [
          ...c.remove.map((id) => ({ id, deleted: true })),
          ...c.add.map((a) => ({ price_data: { currency: a.currency.toLowerCase(), product: a.productId, unit_amount: a.unitAmount, recurring: { interval: a.interval }, tax_behavior: "exclusive" as const }, quantity: 1 })),
        ];
        const inv = await client.invoices.createPreview({ subscription: c.subscriptionId, subscription_details: { items, proration_behavior: "always_invoice" } } as Stripe.InvoiceCreatePreviewParams);
        const g = toInvoice(inv as Stripe.Invoice, mode);
        return { currency: g.currency, subtotal: g.subtotal ?? 0, taxCents: g.taxCents ?? null };
      } catch (e) {
        wrapError(e);
      }
    },
    async invoicesOfSubscription(subscriptionId, max = 100) {
      try {
        const out: GwInvoice[] = [];
        for await (const i of client.invoices.list({ subscription: subscriptionId, limit: 100 })) {
          out.push(toInvoice(i, mode));
          if (out.length >= max) break;
        }
        return out;
      } catch (e) {
        wrapError(e);
      }
    },
    async invoiceLineAmounts(invoiceId) {
      try {
        const out: number[] = [];
        for await (const l of client.invoices.listLineItems(invoiceId, { limit: 100 })) out.push((l as { amount?: number }).amount ?? 0);
        return out;
      } catch (e) {
        wrapError(e);
      }
    },
    async setPauseCollection(subscriptionId, paused, idempotencyKey, resumesAt) {
      try {
        const s = await client.subscriptions.update(subscriptionId, { pause_collection: paused ? { behavior: "void", ...(resumesAt ? { resumes_at: resumesAt } : resumesAt === null ? { resumes_at: "" } : {}) } : "" } as Stripe.SubscriptionUpdateParams, { idempotencyKey });
        assertModeObject(s, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async setCancelAt(subscriptionId, at, idempotencyKey) {
      try {
        // Sin prorrateo, también al deshacerlo: el periodo ya cobrado no se abona ni se vuelve a cobrar
        const params = at === null ? { cancel_at: "", proration_behavior: "none" } : { cancel_at: at, proration_behavior: "none" };
        const s = await client.subscriptions.update(subscriptionId, params as Stripe.SubscriptionUpdateParams, { idempotencyKey });
        assertModeObject(s, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async deleteInvoiceItem(id) {
      try {
        const r = await client.invoiceItems.del(id);
        if (!r.deleted) throw new StripeGatewayError("invalid_response", "Stripe no borró el importe único", false);
      } catch (e) {
        if (e instanceof StripeGatewayError) throw e;
        wrapError(e);
      }
    },
    async tagSubscriptionItem(itemId, metadata, idempotencyKey) {
      try {
        // Solo metadatos: el precio y la cantidad no viajan, así que no hay nada que prorratear ni facturar
        const i = await client.subscriptionItems.update(itemId, { metadata, proration_behavior: "none" }, { idempotencyKey });
        if (i.object !== "subscription_item") throw new StripeGatewayError("invalid_response", "Stripe no devolvió la partida", false);
      } catch (e) {
        if (e instanceof StripeGatewayError) throw e;
        wrapError(e);
      }
    },
    async createInvoiceItem(i, idempotencyKey) {
      try {
        const item = await client.invoiceItems.create(
          { customer: i.customerId, subscription: i.subscriptionId, amount: i.amount, currency: i.currency.toLowerCase(), description: i.description.slice(0, 500), metadata: i.metadata, tax_behavior: "exclusive" },
          { idempotencyKey },
        );
        return toInvoiceItem(item, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async invoiceItemsOfCustomer(customerId, max = 500, opts) {
      try {
        const out: GwInvoiceItem[] = [];
        for await (const i of client.invoiceItems.list({ customer: customerId, limit: 100, ...(opts?.pending ? { pending: true } : {}) })) {
          out.push(toInvoiceItem(i, mode));
          if (out.length >= max) break;
        }
        return out;
      } catch (e) {
        wrapError(e);
      }
    },
    async createNegotiatedCheckoutSession(i, idempotencyKey) {
      const params: Stripe.Checkout.SessionCreateParams & { integration_identifier?: string } = {
        mode: "subscription",
        customer: i.customerId,
        line_items: i.lines.map((l) => ({
          price_data: { currency: l.currency.toLowerCase(), product: l.productId, unit_amount: l.unitAmount, tax_behavior: "exclusive" as const, ...(l.interval ? { recurring: { interval: l.interval } } : {}) },
          quantity: 1,
        })),
        client_reference_id: i.clientReferenceId,
        metadata: i.metadata,
        subscription_data: { metadata: i.metadata, ...(i.trialEnd ? { trial_end: i.trialEnd } : {}) },
        // Solo tarjeta: el primer pago se resuelve en la página (no hay cobros asíncronos que fallen días después)
        allowed_payment_method_types: ["card"],
        success_url: i.successUrl,
        cancel_url: i.cancelUrl,
        expires_at: i.expiresAt,
        // Igual que el Checkout de un cliente ya existente: dirección de facturación y NIF se piden y se guardan
        billing_address_collection: "required",
        tax_id_collection: { enabled: true, required: "if_supported" },
        customer_update: { address: "auto", name: "auto" },
        locale: "es",
        custom_text: { submit: { message: i.notice.slice(0, 1200) } },
        ...(i.automaticTax ? { automatic_tax: { enabled: true } } : {}),
        integration_identifier: i.integrationIdentifier,
      };
      try {
        return toSession(await client.checkout.sessions.create(params as Stripe.Checkout.SessionCreateParams, { idempotencyKey }), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async createTestClock(frozenTime, name) {
      if (mode === "live") throw new StripeConfigError("Los relojes de prueba solo existen en modo pruebas");
      try {
        const c = await client.testHelpers.testClocks.create({ frozen_time: frozenTime, name: name.slice(0, 300) });
        return { id: c.id };
      } catch (e) {
        wrapError(e);
      }
    },
    async advanceTestClock(id, frozenTime) {
      if (mode === "live") throw new StripeConfigError("Los relojes de prueba solo existen en modo pruebas");
      try {
        const c = await client.testHelpers.testClocks.advance(id, { frozen_time: frozenTime });
        return { id: c.id, status: c.status };
      } catch (e) {
        wrapError(e);
      }
    },
    async testClock(id) {
      if (mode === "live") return null;
      try {
        const c = await client.testHelpers.testClocks.retrieve(id);
        return { id: c.id, status: c.status, frozenTime: c.frozen_time };
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async createCheckoutSession(i, idempotencyKey) {
      const params: Stripe.Checkout.SessionCreateParams & { integration_identifier?: string } = {
        mode: "subscription",
        customer: i.customerId,
        line_items: i.lineItems
          ? i.lineItems.map((l) => ("priceId" in l ? { price: l.priceId, quantity: l.quantity } : { price_data: { currency: l.oneTime.currency.toLowerCase(), product: l.oneTime.productId, unit_amount: l.oneTime.unitAmount, tax_behavior: "exclusive" as const }, quantity: l.quantity }))
          : [{ price: i.priceId, quantity: 1 }],
        client_reference_id: i.clientReferenceId,
        metadata: i.metadata,
        subscription_data: {
          metadata: i.metadata,
          billing_mode: { type: "flexible" },
        } as Stripe.Checkout.SessionCreateParams.SubscriptionData,
        success_url: i.successUrl,
        cancel_url: i.cancelUrl,
        expires_at: i.expiresAt,
        // Con la dirección fijada, Checkout no la pide ni la cambia: el impuesto sale de la comprobada
        billing_address_collection: i.lockAddress ? "auto" : "required",
        tax_id_collection: i.lockTaxId ? { enabled: false } : i.taxIdRequired ? { enabled: true, required: "if_supported" } : { enabled: true },
        customer_update: { address: i.lockAddress ? "never" : "auto", name: "auto" },
        locale: "es",
        ...(i.notice ? { custom_text: { submit: { message: i.notice.slice(0, 1200) } } } : {}),
        ...(i.automaticTax ? { automatic_tax: { enabled: true } } : {}),
        ...(i.discounts?.length ? { discounts: i.discounts.map((coupon) => ({ coupon })) } : {}),
        integration_identifier: i.integrationIdentifier,
      };
      try {
        return toSession(await client.checkout.sessions.create(params as Stripe.Checkout.SessionCreateParams, { idempotencyKey }), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async checkoutSession(id) {
      try {
        return toSession(await client.checkout.sessions.retrieve(id), mode);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async sessionsOfCustomer(customerId) {
      try {
        return (await client.checkout.sessions.list({ customer: customerId, limit: 100 })).data.map((x) => toSession(x, mode));
      } catch (e) {
        wrapError(e);
      }
    },
    async expireCheckoutSession(id) {
      try {
        return toSession(await client.checkout.sessions.expire(id), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async subscription(id) {
      try {
        return toSubscription(await client.subscriptions.retrieve(id), mode);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async invoice(id) {
      try {
        return toInvoice(await client.invoices.retrieve(id), mode);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async invoicePaymentFailure(invoiceId) {
      try {
        const list = await client.invoicePayments.list({ invoice: invoiceId, limit: 10, expand: ["data.payment.payment_intent"] });
        for (const p of list.data) {
          const pi = p.payment?.payment_intent;
          const err = pi && typeof pi === "object" ? pi.last_payment_error : null;
          if (err) return { code: err.code ?? null, declineCode: err.decline_code ?? null, message: err.message ?? null };
        }
        return null;
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async payInvoice(invoiceId, idempotencyKey) {
      try {
        return toInvoice(await client.invoices.pay(invoiceId, {}, { idempotencyKey }), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async updateSubscriptionItems(c, idempotencyKey) {
      try {
        const params = {
          items: itemParams(c.items),
          proration_behavior: c.prorationBehavior,
          ...(c.prorationDate !== undefined ? { proration_date: c.prorationDate } : {}),
          payment_behavior: c.paymentBehavior,
          ...(c.metadata ? { metadata: c.metadata } : {}),
        };
        const sub = toSubscription(await client.subscriptions.update(c.subscriptionId, params as Stripe.SubscriptionUpdateParams, { idempotencyKey }), mode);
        const invoice = sub.latestInvoiceId ? toInvoice(await client.invoices.retrieve(sub.latestInvoiceId), mode) : null;
        return { subscription: sub, invoice };
      } catch (e) {
        wrapError(e);
      }
    },
    async previewSubscriptionChange(c) {
      try {
        const items = itemParams(c.items);
        const inv = await client.invoices.createPreview({ subscription: c.subscriptionId, subscription_details: { items, proration_behavior: c.prorationBehavior, ...(c.prorationDate !== undefined ? { proration_date: c.prorationDate } : {}) } } as Stripe.InvoiceCreatePreviewParams);
        const g = toInvoice(inv as Stripe.Invoice, mode);
        return { currency: g.currency, amountDue: (inv as { amount_due?: number }).amount_due ?? 0, subtotal: g.subtotal ?? 0, ...(g.discountCents ? { discountCents: g.discountCents, totalExcludingTax: g.totalExcludingTax ?? null } : {}), total: g.total ?? null, taxCents: g.taxCents ?? null, lines: g.lines ?? [] };
      } catch (e) {
        wrapError(e);
      }
    },
    async voidInvoice(id) {
      try {
        return toInvoice(await client.invoices.voidInvoice(id), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async setCancelAtPeriodEnd(id, cancel, idempotencyKey, opts) {
      try {
        return toSubscription(await client.subscriptions.update(id, { cancel_at_period_end: cancel, ...(opts?.noProration ? { proration_behavior: "none" as const } : {}) }, { idempotencyKey }), mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async scheduleItemsAtPeriodEnd(id, items, interval, idempotencyKey) {
      try {
        const sub = await client.subscriptions.retrieve(id);
        assertModeObject(sub, mode);
        const existing = idOf(sub.schedule);
        const created = !existing;
        const sch = existing
          ? await client.subscriptionSchedules.retrieve(existing)
          : await client.subscriptionSchedules.create({ from_subscription: id }, { idempotencyKey: `${idempotencyKey}-crear` });
        if (!created && sch.metadata?.es_origin !== SCHEDULE_ORIGIN) throw new StripeGatewayError("conflict", "La suscripción ya tiene un calendario de cambios en Stripe que no es de Elephant", false);
        const now = Math.floor(Date.now() / 1000);
        const current = sch.phases.find((p) => p.start_date <= now && now < p.end_date) ?? sch.phases[0];
        if (!current) throw new StripeGatewayError("invalid_request_error", "El calendario de la suscripción no tiene fase actual", false);
        const phaseItems = current.items.map((i) => ({ price: idOf(i.price) ?? "", quantity: i.quantity ?? 1 }));
        // Las fases conservan el Stripe Tax de la suscripción: sin indicarlo, la fase nueva tomaría el del calendario
        const automatic_tax = { enabled: !!sub.automatic_tax?.enabled };
        try {
          const updated = await client.subscriptionSchedules.update(
            sch.id,
            {
              end_behavior: "release",
              proration_behavior: "none",
              metadata: { es_origin: SCHEDULE_ORIGIN },
              phases: [
                { items: phaseItems, start_date: current.start_date, end_date: current.end_date, automatic_tax },
                { items: items.map((i) => ({ price: i.priceId, quantity: i.quantity })), duration: { interval, interval_count: 1 }, automatic_tax },
              ],
            } as Stripe.SubscriptionScheduleUpdateParams,
            { idempotencyKey: `${idempotencyKey}-fases` },
          );
          return { scheduleId: updated.id, effectiveAt: current.end_date };
        } catch (e) {
          // Un calendario recién creado que no se pudo programar se libera: la suscripción queda como estaba
          if (created) await client.subscriptionSchedules.release(sch.id).catch(() => undefined);
          throw e;
        }
      } catch (e) {
        if (e instanceof StripeGatewayError) throw e;
        wrapError(e);
      }
    },
    async ensureCoupon(c) {
      const same = (x: Stripe.Coupon) => x.amount_off === c.amountOffCents && (x.currency ?? "").toUpperCase() === c.currency.toUpperCase() && x.duration === "forever" && x.valid !== false;
      try {
        const cur = await client.coupons.retrieve(c.id);
        assertModeObject(cur, mode);
        if (!same(cur)) throw new StripeGatewayError("coupon_mismatch", `El cupón ${c.id} ya existe con otras condiciones: no se reutiliza`, false);
        return cur.id;
      } catch (e) {
        if (e instanceof StripeGatewayError) throw e;
        if (!notFound(e)) wrapError(e);
      }
      try {
        const created = await client.coupons.create(
          { id: c.id, name: c.name.slice(0, 40), amount_off: c.amountOffCents, currency: c.currency.toLowerCase(), duration: "forever", metadata: c.metadata, ...(c.appliesToProducts?.length ? { applies_to: { products: c.appliesToProducts } } : {}) },
          { idempotencyKey: `es-coupon-${c.id}` },
        );
        assertModeObject(created, mode);
        return created.id;
      } catch (e) {
        wrapError(e);
      }
    },
    async paymentMethodTypeOf(subscriptionId) {
      try {
        const s = await client.subscriptions.retrieve(subscriptionId, { expand: ["default_payment_method", "customer.invoice_settings.default_payment_method"] });
        assertModeObject(s, mode);
        const own = s.default_payment_method as { type?: string } | string | null;
        const cust = (s.customer as unknown as { invoice_settings?: { default_payment_method?: { type?: string } | string | null } } | null)?.invoice_settings?.default_payment_method;
        const pm = (own && typeof own === "object" ? own : null) ?? (cust && typeof cust === "object" ? cust : null);
        return pm?.type ?? null;
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async defaultPaymentMethodOf(subscriptionId) {
      try {
        const s = await client.subscriptions.retrieve(subscriptionId, { expand: ["customer"] });
        assertModeObject(s, mode);
        const idOfPm = (x: unknown) => (typeof x === "string" ? x : ((x as { id?: string } | null)?.id ?? null));
        return idOfPm(s.default_payment_method) ?? idOfPm((s.customer as unknown as { invoice_settings?: { default_payment_method?: unknown } } | null)?.invoice_settings?.default_payment_method);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async createPlanSubscription(i, idempotencyKey) {
      try {
        const s = await client.subscriptions.create(
          {
            customer: i.customerId,
            items: i.items.map((x) => ({ price: x.priceId, quantity: x.quantity })),
            default_payment_method: i.defaultPaymentMethod,
            trial_end: i.trialEnd,
            proration_behavior: "none",
            collection_method: "charge_automatically",
            off_session: true,
            payment_behavior: "allow_incomplete",
            billing_mode: { type: "flexible" },
            ...(i.automaticTax ? { automatic_tax: { enabled: true } } : {}),
            metadata: i.metadata,
          } as Stripe.SubscriptionCreateParams,
          { idempotencyKey },
        );
        return toSubscription(s, mode);
      } catch (e) {
        wrapError(e);
      }
    },
    async charge(id) {
      try {
        const c = await client.charges.retrieve(id);
        assertModeObject(c, mode);
        const pi = idOf(c.payment_intent);
        let invoiceId = idOf((c as unknown as { invoice?: unknown }).invoice);
        if (!invoiceId && pi) {
          const ip = await client.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: pi }, limit: 1 });
          invoiceId = idOf(ip.data[0]?.invoice);
        }
        let disputeStatus: string | null = null;
        if (c.disputed) {
          const ds = await client.disputes.list({ charge: c.id, limit: 10 });
          const last = ds.data.slice().sort((a, b) => b.created - a.created)[0];
          disputeStatus = last ? String(last.status) : null;
        }
        return { id: c.id, customerId: idOf(c.customer), amount: c.amount, amountRefunded: c.amount_refunded ?? 0, refunded: !!c.refunded, currency: c.currency.toUpperCase(), invoiceId, disputeStatus };
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async chargeIdOf(objectType, id) {
      try {
        const o = objectType === "refund" ? await client.refunds.retrieve(id) : await client.disputes.retrieve(id);
        assertModeObject(o as { livemode?: unknown }, mode);
        return idOf((o as { charge?: unknown }).charge);
      } catch (e) {
        if (notFound(e)) return null;
        wrapError(e);
      }
    },
    async listEvents(q) {
      try {
        const page = await client.events.list({ limit: q.limit ?? 100, ...(q.createdGte ? { created: { gte: q.createdGte } } : {}), ...(q.types?.length ? { types: q.types } : {}), ...(q.startingAfter ? { starting_after: q.startingAfter } : {}) });
        return { events: page.data.map(toEvent), hasMore: page.has_more };
      } catch (e) {
        wrapError(e);
      }
    },
    async portalConfigurations() {
      try {
        const list = await client.billingPortal.configurations.list({ limit: 20 });
        return list.data.map((c) => {
          assertModeObject(c as { livemode?: unknown }, mode);
          const f = c.features;
          const su = f.subscription_update as unknown as { enabled: boolean; default_allowed_updates?: string[]; products?: Array<{ product: string; prices: string[] }> | null; proration_behavior?: string | null; schedule_at_period_end?: { conditions?: Array<{ type: string }> } | null };
          return {
            id: c.id,
            isDefault: c.is_default,
            active: c.active,
            invoiceHistory: f.invoice_history.enabled,
            paymentMethodUpdate: f.payment_method_update.enabled,
            customerUpdate: { enabled: f.customer_update.enabled, allowedUpdates: [...(f.customer_update.allowed_updates ?? [])] },
            cancel: { enabled: f.subscription_cancel.enabled, mode: f.subscription_cancel.mode ?? null, prorationBehavior: f.subscription_cancel.proration_behavior ?? null },
            update: {
              enabled: su.enabled,
              defaultAllowedUpdates: [...(su.default_allowed_updates ?? [])],
              products: (su.products ?? []).map((p) => ({ product: p.product, prices: [...p.prices] })),
              prorationBehavior: su.proration_behavior ?? null,
              scheduleAtPeriodEnd: (su.schedule_at_period_end?.conditions ?? []).map((x) => x.type),
            },
            termsUrl: c.business_profile?.terms_of_service_url ?? null,
            privacyUrl: c.business_profile?.privacy_policy_url ?? null,
          } satisfies GwPortalConfig;
        });
      } catch (e) {
        wrapError(e);
      }
    },
    async createPortalSession(input) {
      try {
        const s = await client.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl, ...(input.configuration ? { configuration: input.configuration } : {}) });
        assertModeObject(s, mode);
        return { url: s.url };
      } catch (e) {
        wrapError(e);
      }
    },
  };
}

/**
 * Verificación OFICIAL de la firma de un webhook (`stripe.webhooks.constructEvent`) sobre el cuerpo
 * HTTP original, sin reinterpretarlo: admite varios `v1` (rotación del secreto), ignora `v0` y rechaza
 * marcas de tiempo fuera de la tolerancia (300 s) frente a repeticiones. Lanza si la firma no vale.
 * No hace ninguna llamada de red.
 */
export function stripeWebhookVerifier(config: StripeConfig, toleranceSeconds = 300): (rawBody: Buffer, signature: string) => GwEvent {
  const client = new Stripe(config.apiKey, { apiVersion: config.apiVersion as Stripe.LatestApiVersion, telemetry: false });
  return (rawBody, signature) => toEvent(client.webhooks.constructEvent(rawBody, signature, config.webhookSecret, toleranceSeconds) as never);
}
