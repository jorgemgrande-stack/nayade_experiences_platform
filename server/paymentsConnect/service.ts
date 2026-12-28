/**
 * Cobros con la cuenta Stripe de la empresa: casos de uso (conexión, estado, sesión de pago de un presupuesto y
 * aplicación de eventos). Sin Express ni SQL: todo entra por puertos (`PaymentStore`, `ConnectGateway`, `QuotePort`),
 * así las pruebas ejercitan las reglas reales con dobles.
 *
 * Reglas que impone este módulo (docs/architecture/COBROS_POR_EMPRESA_STRIPE.md):
 *  - sin cuenta verificada y cobros en línea encendidos, no se crea ninguna sesión de pago;
 *  - importe y moneda salen del presupuesto, nunca del navegador;
 *  - un presupuesto solo pasa a pagado con el evento firmado (nunca por la redirección);
 *  - cada evento y cada sesión se aplican una sola vez; un evento de otra cuenta queda aislado.
 */
import { deriveAccountStatus, eurosToCents, onlinePaymentsAvailable, type PaymentMode, type StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";
import type { AccountIndexWriter } from "./accountIndex";
import { ConnectGatewayError, type ConnectGateway } from "./gateway";
import type { PaymentAccountRow, PaymentStore } from "./store";

export class PaymentsError extends Error {
  constructor(readonly code: "not_configured" | "not_connected" | "not_verified" | "online_disabled" | "quote_unavailable" | "unsupported_quote" | "bad_amount" | "cannot_enable" | "account_conflict", message: string) {
    super(message);
    this.name = "PaymentsError";
  }
}

export interface QuoteInfo {
  id: number;
  total: string;
  status: string;
  paidAt: Date | null;
  validUntil: Date | null;
  hasPaymentPlan: boolean;
  title: string | null;
  email: string | null;
  currency: string;
}

export interface QuotePort {
  byToken(token: string): Promise<QuoteInfo | null>;
  /** Marca el presupuesto como pagado con la lógica de siempre (factura, reserva, inscripción…). Idempotente. */
  markPaid(quoteId: number, reference: string): Promise<void | { alreadyPaid: true }>;
  /** Devolución o disputa de un cobro de presupuesto: deja constancia en su ficha y avisa a la administración. NO emite documentos fiscales. */
  noteIncident(quoteId: number, incident: PaymentIncident): Promise<void>;
}

/**
 * Hecho posterior al cobro que Stripe comunica (reembolso o disputa). El Core NUNCA ejecuta reembolsos: solo reacciona.
 * No genera abonos ni rectificativas (decisión fiscal de la administración): marca, protege el acceso y avisa.
 */
export type PaymentIncidentKind = "refund_full" | "refund_partial" | "dispute_opened" | "dispute_won" | "dispute_lost";
export interface PaymentIncident {
  kind: PaymentIncidentKind;
  /** Evento de Stripe que lo comunica (idempotencia de las marcas). */
  eventId: string;
  sessionId: string;
  paymentIntent: string | null;
  chargedCents: number;
  /** Total reembolsado hasta ahora (solo en reembolsos). */
  refundedCents: number | null;
  currency: string;
  /** Motivo de la disputa según Stripe (solo en disputas). */
  reason: string | null;
}

/** Pedidos de la tienda web: aplica el resultado de un pago con EL MISMO tratamiento que Redsys (reservas, factura, stock…). */
export interface ShopPort {
  applyPaid(merchantOrder: string, p: { amountCents: number; sessionId: string; paymentIntent: string | null }): Promise<void>;
  applyFailed(merchantOrder: string, p: { sessionId: string }): Promise<void>;
  /** La sesión de pago caducó sin cobrar: se cancelan las líneas aún pendientes y se liberan sus plazas de inmediato. */
  applyExpired(merchantOrder: string, p: { sessionId: string }): Promise<void>;
  /** Reembolso o disputa de un pedido pagado: marca el pedido, protege el acceso (matrícula) y avisa. Sin documentos fiscales. */
  applyIncident(merchantOrder: string, incident: PaymentIncident): Promise<void>;
}

/** Aportaciones voluntarias: no son reservas ni pedidos; solo se registran, se confirman y se avisan. Sin documentos fiscales. */
export interface ContributionPort {
  /** «second_charge»: la aportación ya constaba cobrada con OTRA sesión (se conservan ambos cobros y queda la incidencia). */
  applyPaid(reference: string, p: { amountCents: number; sessionId: string; paymentIntent: string | null }): Promise<void | "second_charge">;
  applyFailed(reference: string, p: { sessionId: string }): Promise<void>;
  applyExpired(reference: string, p: { sessionId: string }): Promise<void>;
  /** Reembolso o disputa: deja constancia y avisa a la administración. No emite abonos. */
  applyIncident(reference: string, incident: PaymentIncident): Promise<void>;
}

/**
 * Aportaciones MENSUALES (suscripción de Stripe en la cuenta de la empresa). Como las puntuales, no son reservas ni pedidos:
 * solo se registran, se confirman y se avisan, y no emiten documentos fiscales. Cada cobro (primero y renovaciones) es una fila.
 */
export interface ContributionSubscriptionPort {
  /** Alta confirmada por el evento firmado de la sesión: activa la suscripción, registra el primer cobro y avisa UNA vez. */
  applyStarted(reference: string, p: { amountCents: number; sessionId: string; subscriptionId: string | null; customerId: string | null; invoiceId: string | null; paymentIntent: string | null }): Promise<void | "second_charge">;
  /** La sesión caducó o falló antes de cobrar. */
  applyIntentClosed(reference: string, status: "expired" | "failed"): Promise<void>;
  /** Cobro de una factura (invoice.paid). «unknown»: la suscripción no está en esta empresa (aún). */
  applyRenewal(subscriptionId: string, p: { invoiceId: string; amountCents: number; currency: string; paymentIntent: string | null; chargeId: string | null; paidAt: number; first: boolean; reference?: string | null }): Promise<"recorded" | "duplicate" | "unknown" | "second_charge">;
  /** Cobro fallido de una factura: marca el impago y avisa una sola vez por factura. */
  applyPaymentFailed(subscriptionId: string, p: { invoiceId: string; amountCents: number; reference?: string | null }): Promise<"applied" | "duplicate" | "unknown" | "ignored">;
  /** Estado que comunica Stripe (actualizada o eliminada): cancelada, cancelación programada, impago o activa. */
  applyState(subscriptionId: string, p: { status: "active" | "past_due" | "canceled"; cancelAtPeriodEnd: boolean; currentPeriodEnd: number | null; reference?: string | null }): Promise<"applied" | "unknown" | "ignored">;
  /** Cobro de una suscripción por su payment_intent o cobro (los reembolsos y disputas llegan por ahí). */
  findPayment(p: { paymentIntent: string | null; chargeId: string | null }): Promise<{ reference: string; chargedCents: number } | null>;
  /** Reembolso o disputa de un cobro de suscripción: lo deja constancia en el cobro y avisa a la administración. */
  applyIncident(reference: string, incident: PaymentIncident, p: { paymentIntent: string | null; chargeId: string | null }): Promise<void>;
  /** Datos para cancelar desde el panel. */
  getForCancel(reference: string): Promise<{ status: string; stripeSubscriptionId: string | null } | null>;
  /** Cancelación pedida desde el panel (ya hecha en Stripe): marca y envía el correo de cancelación una sola vez. */
  applyCancelRequested(reference: string, p: { atPeriodEnd: boolean; currentPeriodEnd: number | null; status: string }): Promise<void>;
}

export interface PaymentsDeps {
  store: PaymentStore;
  gateway: ConnectGateway;
  config: ConnectConfig;
  quotes: QuotePort;
  shop: ShopPort;
  /** Opcional: solo lo necesitan las aportaciones voluntarias (si falta, un evento de ese tipo no se aplica y Stripe lo reintenta). */
  contributions?: ContributionPort;
  /** Opcional: solo lo necesita la modalidad mensual de las aportaciones. */
  contributionSubscriptions?: ContributionSubscriptionPort;
  /** Reserva global de la cuenta (una cuenta, una empresa). */
  index: AccountIndexWriter;
  tenantId: string;
  now?: () => number;
}

export async function connectAccount(d: PaymentsDeps, p: { email?: string | null; returnUrl: string; refreshUrl: string; by: string | null }): Promise<{ url: string; account: PaymentAccountRow }> {
  const now = (d.now ?? Date.now)();
  // En modo Real NUNCA se crea una cuenta: se vincula la que la empresa ya tiene (linkExistingAccount)
  if (d.config.mode !== "test") throw new PaymentsError("not_configured", "En modo Real se vincula la cuenta de Stripe que la empresa ya tiene");
  let account = await d.store.getAccount(d.config.mode);
  if (!account) {
    const created = await d.gateway.createAccount({ tenantId: d.tenantId, email: p.email, country: "ES", idempotencyKey: `connect-acct-v2-${d.tenantId}-${d.config.mode}` });
    // Antes de guardarla, la cuenta se reserva para ESTA empresa en el índice global: si ya es de otra, no se vincula
    const claim = await d.index.claim(d.tenantId, d.config.mode, created.accountId);
    if (!claim.ok) throw new PaymentsError("account_conflict", "Esa cuenta de Stripe ya está vinculada a otra empresa");
    account = await d.store.insertAccount(d.config.mode, created.accountId, now, p.by);
  }
  const link = await d.gateway.createAccountLink({ accountId: account.accountId, returnUrl: p.returnUrl, refreshUrl: p.refreshUrl });
  return { url: link.url, account };
}

/**
 * Modo Real: vincula la cuenta de Stripe que la empresa YA tiene. La empresa la autoriza en Stripe (OAuth) y vuelve con un
 * código de un solo uso; aquí se cambia por el identificador de la cuenta, se reserva en el índice global (una cuenta, una
 * empresa) y se lee su estado real. Nunca sustituye una cuenta ya vinculada por otra distinta.
 */
export async function linkExistingAccount(d: PaymentsDeps, p: { code: string; by: string | null }): Promise<PaymentAccountRow> {
  if (d.config.mode !== "live") throw new PaymentsError("not_configured", "El vínculo de una cuenta existente solo existe en modo Real");
  const now = (d.now ?? Date.now)();
  const authorized = await d.gateway.exchangeOAuthCode(p.code);
  if (!authorized.livemode) throw new PaymentsError("account_conflict", "La cuenta autorizada no es una cuenta real de Stripe");
  const existing = await d.store.getAccount("live");
  if (existing && existing.accountId !== authorized.accountId) throw new PaymentsError("account_conflict", "Esta empresa ya tiene otra cuenta real vinculada");
  if (!existing) {
    const claim = await d.index.claim(d.tenantId, "live", authorized.accountId);
    if (!claim.ok) throw new PaymentsError("account_conflict", "Esa cuenta de Stripe ya está vinculada a otra empresa");
    await d.store.insertAccount("live", authorized.accountId, now, p.by);
  }
  const refreshed = await refreshAccount(d, p.by);
  if (!refreshed) throw new PaymentsError("not_connected", "No se pudo leer la cuenta vinculada");
  return refreshed;
}

function applyFacts(d: PaymentsDeps, facts: StripeAccountFacts, by: string | null) {
  return d.store.updateAccount(d.config.mode, { ...facts, status: deriveAccountStatus(facts), now: (d.now ?? Date.now)(), by });
}

/** Relee la cuenta en Stripe (a demanda). Lo que dice el navegador no cuenta. */
export async function refreshAccount(d: PaymentsDeps, by: string | null): Promise<PaymentAccountRow | null> {
  const account = await d.store.getAccount(d.config.mode);
  if (!account) return null;
  return serializedAccountWrite(d, account.accountId, async () => applyFacts(d, await d.gateway.retrieveAccount(account.accountId), by));
}

/**
 * Toda escritura del estado de una cuenta que nace de una lectura (relectura en Stripe por webhook o a demanda, baja de la
 * autorización) pasa por aquí, en serie por cuenta y con DOS barreras:
 *  1. cola de promesas en memoria por `empresa:modo:cuenta` (este proceso): dos `account.updated` casi simultáneos lanzan dos
 *     relecturas y la primera puede resolver DESPUÉS de la segunda; encadenar relectura + escritura garantiza que cada
 *     relectura empieza tras la escritura anterior, así la última guardada es siempre la más reciente (también en empate de
 *     milisegundo), sin tocar el almacén;
 *  2. cerrojo compartido del almacén (`store.withAccountLock`, GET_LOCK en MySQL) para cuando haya más de una instancia
 *     del Core (réplicas o el solape entre el despliegue saliente y el entrante): la cola en memoria no cruza procesos.
 * Se descartó un compare-and-set por `updated_at` porque obligaba a cambiar el SQL de todas las escrituras y no resuelve el
 * empate de milisegundo.
 */
const accountWriteQueues = new Map<string, Promise<unknown>>();
function serializedAccountWrite<T>(d: PaymentsDeps, accountId: string, fn: () => Promise<T>): Promise<T> {
  const key = `${d.tenantId}:${d.config.mode}:${accountId}`;
  const locked = d.store.withAccountLock ? () => d.store.withAccountLock!(key, fn) : fn;
  const previous = accountWriteQueues.get(key) ?? Promise.resolve();
  const run = previous.then(locked, locked);
  const settled = run.then(() => undefined, () => undefined);
  accountWriteQueues.set(key, settled);
  void settled.then(() => {
    if (accountWriteQueues.get(key) === settled) accountWriteQueues.delete(key);
  });
  return run;
}

export async function setOnlineEnabled(d: Pick<PaymentsDeps, "store" | "now">, mode: PaymentMode, enabled: boolean, by: string | null): Promise<PaymentAccountRow | null> {
  const ok = await d.store.setOnline(mode, enabled, (d.now ?? Date.now)(), by);
  if (enabled && !ok) throw new PaymentsError("cannot_enable", "Solo se pueden activar los cobros en línea con la cuenta verificada");
  return d.store.getAccount(mode);
}

/** ¿Puede esta empresa cobrar en línea hoy (en el modo configurado)? Lo usa la página pública para mostrar el botón. */
export async function onlineAvailable(d: Pick<PaymentsDeps, "store" | "config">): Promise<boolean> {
  const a = await d.store.getAccount(d.config.mode);
  return !!a && onlinePaymentsAvailable({ status: a.status, onlineEnabled: a.onlineEnabled });
}

export async function startQuoteCheckout(
  d: PaymentsDeps,
  p: { token: string; successUrl: string; cancelUrl: string },
): Promise<{ url: string; sessionId: string }> {
  const account = await d.store.getAccount(d.config.mode);
  if (!account) throw new PaymentsError("not_connected", "Esta empresa aún no tiene cobros en línea");
  if (account.status !== "verificada") throw new PaymentsError("not_verified", "La cuenta de cobros de la empresa no está verificada");
  if (!account.onlineEnabled) throw new PaymentsError("online_disabled", "Los cobros en línea no están activados");
  const quote = await d.quotes.byToken(p.token);
  if (!quote) throw new PaymentsError("quote_unavailable", "Presupuesto no encontrado");
  const now = (d.now ?? Date.now)();
  if (quote.paidAt || quote.status === "rechazado") throw new PaymentsError("quote_unavailable", "Este presupuesto ya no admite pago");
  if (quote.status !== "aceptado" && quote.validUntil && quote.validUntil.getTime() < now) throw new PaymentsError("quote_unavailable", "Este presupuesto ha expirado");
  // Primera entrega: pago único. Un plan de pagos (cuotas) sigue por los medios de siempre.
  if (quote.hasPaymentPlan) throw new PaymentsError("unsupported_quote", "Este presupuesto tiene un plan de pagos: el cobro por cuotas con Stripe aún no está disponible");
  const amountCents = eurosToCents(quote.total);
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new PaymentsError("bad_amount", "El presupuesto tiene un importe no válido");
  const currency = quote.currency.toLowerCase();
  // Un presupuesto no puede tener DOS sesiones abiertas: con la clave por ventana de tiempo, una segunda sesión (otra
  // pestaña, otra ventana de 30 min) dejaba la primera pagable 24 h y el cliente podía pagar dos veces. Antes de abrir una
  // nueva se cierran las anteriores; si alguna ya está pagada (o pagándose), no se abre otra.
  const previous = await d.store.listQuoteCheckouts(quote.id);
  for (const c of previous) {
    // Solo cuentan las sesiones de ESTA cuenta y ESTE modo: una sesión de pruebas o de una cuenta anterior ni se puede cerrar
    // desde aquí ni debe bloquear el cobro actual
    if (c.mode !== d.config.mode || c.accountId !== account.accountId) continue;
    if (c.status === "paid") throw new PaymentsError("quote_unavailable", "Este presupuesto ya tiene un pago registrado");
    if (c.status !== "pending") continue;
    const r = await d.gateway.expireCheckoutSession({ accountId: c.accountId, sessionId: c.sessionId });
    if (r === "completed") throw new PaymentsError("quote_unavailable", "Este presupuesto ya tiene un pago en curso: espera a que se confirme");
    await d.store.setCheckoutStatus(c.sessionId, "expired");
  }
  const session = await d.gateway.createCheckoutSession({
    accountId: account.accountId,
    // La clave cambia con cada sesión anterior: dos clics a la vez comparten sesión; un intento nuevo, no
    idempotencyKey: `co-${d.tenantId}-${quote.id}-${amountCents}-${previous.length}`,
    amountCents,
    currency,
    description: quote.title ?? `Presupuesto ${quote.id}`,
    customerEmail: quote.email,
    successUrl: p.successUrl,
    cancelUrl: p.cancelUrl,
    metadata: { tenant_id: d.tenantId, quote_id: String(quote.id) },
  });
  if (!(await d.store.getCheckout(session.id))) {
    await d.store.insertCheckout({ sessionId: session.id, mode: d.config.mode, accountId: account.accountId, kind: "quote", quoteId: quote.id, merchantOrder: null, amountCents, currency, createdAt: now });
  }
  return { url: session.url, sessionId: session.id };
}

/** Mínimo de Stripe para cobrar con tarjeta en euros. */
export const STRIPE_MIN_AMOUNT_CENTS = 50;

/**
 * Sesión de pago de un pedido de la tienda (carrito). El importe lo calcula el servidor al crear el pedido (con sus
 * descuentos); aquí solo se cobra ese importe en la cuenta de la empresa. El pedido sigue pendiente (reservas en
 * `pending_payment`) hasta el evento firmado.
 */
export async function startShopCheckout(
  d: PaymentsDeps,
  p: { merchantOrder: string; amountCents: number; description: string; email?: string | null; successUrl: string; cancelUrl: string },
): Promise<{ url: string; sessionId: string }> {
  const account = await d.store.getAccount(d.config.mode);
  if (!account) throw new PaymentsError("not_connected", "Esta empresa aún no tiene cobros en línea");
  if (account.status !== "verificada") throw new PaymentsError("not_verified", "La cuenta de cobros de la empresa no está verificada");
  if (!account.onlineEnabled) throw new PaymentsError("online_disabled", "Los cobros en línea no están activados");
  if (!Number.isInteger(p.amountCents) || p.amountCents < STRIPE_MIN_AMOUNT_CENTS) throw new PaymentsError("bad_amount", "El importe del pedido no es válido para pagar con tarjeta");
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(p.merchantOrder)) throw new PaymentsError("bad_amount", "Pedido no válido");
  const now = (d.now ?? Date.now)();
  // Un clic repetido sobre el mismo pedido (el carrito reutiliza el pedido pendiente) debe devolver LA MISMA sesión: Stripe
  // solo repite la respuesta de una clave si los parámetros son idénticos, y la caducidad cambia con el reloj. Por eso la
  // caducidad se ancla al momento en que se creó la sesión abierta, y la clave distingue los intentos (sesión anterior
  // caducada o con otro importe → intento nuevo).
  const mine = (await d.store.listShopCheckouts(p.merchantOrder)).filter((c) => c.mode === d.config.mode && c.accountId === account.accountId);
  const open = mine.find((c) => c.status === "pending" && c.amountCents === p.amountCents);
  const attempt = open ? mine.indexOf(open) : mine.length;
  const anchorMs = open ? open.createdAt : now;
  const session = await d.gateway.createCheckoutSession({
    accountId: account.accountId,
    idempotencyKey: `shop-${d.tenantId}-${p.merchantOrder}-${p.amountCents}${attempt > 0 ? `-${attempt}` : ""}`,
    amountCents: p.amountCents,
    currency: "eur",
    description: p.description,
    customerEmail: p.email ?? null,
    successUrl: p.successUrl,
    cancelUrl: p.cancelUrl,
    // Mínimo de Stripe: 30 minutos. Pasado ese tiempo la sesión caduca y el pedido lo cancela la limpieza de siempre
    expiresAtSeconds: Math.floor(anchorMs / 1000) + 31 * 60,
    metadata: { tenant_id: d.tenantId, merchant_order: p.merchantOrder },
  });
  if (!(await d.store.getCheckout(session.id))) {
    await d.store.insertCheckout({ sessionId: session.id, mode: d.config.mode, accountId: account.accountId, kind: "shop_order", quoteId: null, merchantOrder: p.merchantOrder, amountCents: p.amountCents, currency: "eur", createdAt: now });
  }
  return { url: session.url, sessionId: session.id };
}

/**
 * Sesión de pago de una aportación voluntaria: importe libre elegido por la persona y VALIDADO aquí (entero, entre el mínimo
 * de Stripe y su máximo). Sin reservas ni plazas. La clave de idempotencia es la referencia: repetir la llamada con la misma
 * referencia devuelve la misma sesión.
 */
export const CONTRIBUTION_MAX_AMOUNT_CENTS = 99_999_999;
export async function startContributionCheckout(
  d: PaymentsDeps,
  p: { reference: string; amountCents: number; description: string; email?: string | null; locale?: "de" | "es" | null; successUrl: string; cancelUrl: string; recurring?: boolean },
): Promise<{ url: string; sessionId: string }> {
  const account = await d.store.getAccount(d.config.mode);
  if (!account) throw new PaymentsError("not_connected", "Esta empresa aún no tiene cobros en línea");
  if (account.status !== "verificada") throw new PaymentsError("not_verified", "La cuenta de cobros de la empresa no está verificada");
  if (!account.onlineEnabled) throw new PaymentsError("online_disabled", "Los cobros en línea no están activados");
  if (!Number.isInteger(p.amountCents) || p.amountCents < STRIPE_MIN_AMOUNT_CENTS || p.amountCents > CONTRIBUTION_MAX_AMOUNT_CENTS) throw new PaymentsError("bad_amount", "El importe de la aportación no es válido");
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(p.reference)) throw new PaymentsError("bad_amount", "Referencia de aportación no válida");
  const now = (d.now ?? Date.now)();
  const session = await d.gateway.createCheckoutSession({
    accountId: account.accountId,
    idempotencyKey: `${p.recurring ? "contribm" : "contrib"}-${d.tenantId}-${p.reference}-${p.amountCents}`,
    amountCents: p.amountCents,
    currency: "eur",
    description: p.description,
    customerEmail: p.email ?? null,
    locale: p.locale ?? undefined,
    successUrl: p.successUrl,
    cancelUrl: p.cancelUrl,
    expiresAtSeconds: Math.floor(now / 1000) + 31 * 60,
    metadata: { tenant_id: d.tenantId, merchant_order: p.reference, kind: p.recurring ? "contribution_subscription" : "contribution" },
    ...(p.recurring ? { recurring: { interval: "month" as const } } : {}),
  });
  if (!(await d.store.getCheckout(session.id))) {
    await d.store.insertCheckout({ sessionId: session.id, mode: d.config.mode, accountId: account.accountId, kind: p.recurring ? "contribution_subscription" : "contribution", quoteId: null, merchantOrder: p.reference, amountCents: p.amountCents, currency: "eur", createdAt: now });
  }
  return { url: session.url, sessionId: session.id };
}

/**
 * Cancela una suscripción mensual desde el panel: primero en Stripe (al final del periodo pagado o ya) y solo después se marca
 * y se avisa. Si Stripe falla, no se toca nada local. Repetir la acción sobre una ya cancelada no hace nada.
 */
export async function cancelContributionSubscription(d: PaymentsDeps, p: { reference: string; atPeriodEnd: boolean }): Promise<{ status: string; cancelAtPeriodEnd: boolean }> {
  const port = requireSubscriptions(d);
  const account = await d.store.getAccount(d.config.mode);
  if (!account) throw new PaymentsError("not_connected", "Esta empresa aún no tiene cobros en línea");
  const sub = await port.getForCancel(p.reference);
  if (!sub) throw new PaymentsError("quote_unavailable", "Suscripción no encontrada");
  if (sub.status === "canceled") return { status: "canceled", cancelAtPeriodEnd: false };
  if (!sub.stripeSubscriptionId) throw new PaymentsError("quote_unavailable", "Esta suscripción aún no está activa en Stripe");
  const r = await d.gateway.cancelSubscription({ accountId: account.accountId, subscriptionId: sub.stripeSubscriptionId, atPeriodEnd: p.atPeriodEnd, idempotencyKey: `contribm-cancel-${d.tenantId}-${p.reference}-${p.atPeriodEnd ? "end" : "now"}` });
  await port.applyCancelRequested(p.reference, { atPeriodEnd: p.atPeriodEnd, currentPeriodEnd: r.currentPeriodEnd, status: r.status });
  return { status: r.status, cancelAtPeriodEnd: r.cancelAtPeriodEnd };
}

// ─── Eventos ──────────────────────────────────────────────────────────────────

/** Forma mínima del evento de Stripe que usamos (el SDK la cumple). */
export interface ConnectEvent {
  id: string;
  type: string;
  livemode: boolean;
  /** Cuenta conectada que originó el evento. */
  account?: string | null;
  created?: number;
  data: { object: Record<string, any> };
}

/** «duplicate_payment»: se cobró una sesión de un presupuesto o de una aportación que YA estaban pagados. No se factura de nuevo: queda para reembolso manual. */
export type EventOutcome = "applied" | "duplicate" | "ignored" | "isolated" | "mode_mismatch" | "failed" | "amount_mismatch" | "duplicate_payment" | "refunded" | "partial_refund" | "dispute_open" | "dispute_won" | "dispute_lost";

/** Empresa a la que el emisor dice que pertenece el evento (metadato que pusimos nosotros). Se contrasta luego con su base. */
export function claimedTenantId(ev: ConnectEvent): string | null {
  const o = ev.data?.object;
  // Una factura de suscripción lleva los metadatos de la suscripción en su propio bloque (según la versión de la API)
  const m = o?.metadata?.tenant_id ? o.metadata : (o?.parent?.subscription_details?.metadata ?? o?.subscription_details?.metadata ?? o?.metadata);
  const t = m && typeof m === "object" ? (m as Record<string, unknown>).tenant_id : null;
  return typeof t === "string" && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(t) ? t : null;
}

/**
 * Eventos de la modalidad mensual de las aportaciones (suscripciones): hay que añadirlos al destino de Connect en Stripe junto
 * con los de siempre. Un evento de una suscripción que NO es de una aportación (la empresa puede tener otras en su cuenta) se ignora.
 */
export const SUBSCRIPTION_EVENT_TYPES = ["invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "customer.subscription.deleted"] as const;
const HANDLED = new Set(["account.updated", "account.application.deauthorized", "checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.expired", "checkout.session.async_payment_failed", "charge.refunded", "charge.dispute.created", "charge.dispute.closed", ...SUBSCRIPTION_EVENT_TYPES]);

export function factsFromEventAccount(o: Record<string, any>): StripeAccountFacts {
  const r = o.requirements ?? {};
  return {
    chargesEnabled: !!o.charges_enabled,
    payoutsEnabled: !!o.payouts_enabled,
    detailsSubmitted: !!o.details_submitted,
    requirementsDue: Array.from(new Set([...(Array.isArray(r.currently_due) ? r.currently_due : []), ...(Array.isArray(r.past_due) ? r.past_due : [])].map(String))),
    disabledReason: typeof r.disabled_reason === "string" ? r.disabled_reason : null,
  };
}

/**
 * Tiempo que una entrega conserva su evento en «processing». Vencido, se da por muerto el proceso que lo aplicaba y el
 * siguiente reintento de Stripe lo vuelve a aplicar (aplicar un evento tarda segundos; Stripe reintenta durante días).
 */
export const EVENT_LEASE_MS = 30 * 60_000;

/** Otra entrega tiene el evento reservado: no se contesta «repetido» (Stripe dejaría de reintentar), sino que se rechaza. */
export class PaymentEventInProgress extends Error {
  constructor() {
    super("El evento se está aplicando en otra entrega: Stripe lo reintentará");
    this.name = "PaymentEventInProgress";
  }
}

/**
 * Aplica un evento YA VERIFICADO (firma comprobada fuera) en la base de esta empresa. Nunca lanza por eventos ajenos o
 * repetidos; lanza solo si fallar al aplicar un pago real, para que Stripe reintente (el evento queda «failed» y
 * reintentable).
 */
export async function handleConnectEvent(d: PaymentsDeps, ev: ConnectEvent): Promise<EventOutcome> {
  const now = (d.now ?? Date.now)();
  const mode = d.config.mode;
  if (ev.livemode !== (mode === "live")) return "mode_mismatch";
  if (!HANDLED.has(ev.type)) return "ignored";

  const account = await d.store.getAccount(mode);
  // Un evento de otra cuenta (o de una empresa sin cuenta vinculada) no se aplica ni deja rastro en esta empresa
  if (!account || !ev.account || ev.account !== account.accountId) return "isolated";

  const fresh = await d.store.claimEvent({ eventId: ev.id, accountId: ev.account, mode, type: ev.type, outcome: "processing", at: now });
  let reclaimed = false;
  if (!fresh) {
    const claim = await d.store.reclaimEvent(ev.id, now, EVENT_LEASE_MS);
    if (claim === "done") return "duplicate";
    if (claim === "busy") throw new PaymentEventInProgress();
    reclaimed = true;
  }

  try {
    const outcome = await applyEvent(d, ev, now, reclaimed);
    await d.store.setEventOutcome(ev.id, outcome, now);
    await d.store.noteEvent(mode, { id: ev.id, type: ev.type, at: now });
    return outcome;
  } catch (e) {
    await d.store.setEventOutcome(ev.id, "failed", now).catch(() => undefined);
    throw e;
  }
}

/**
 * `account.updated`: Stripe reintenta las entregas fallidas y puede entregarlas FUERA DE ORDEN (24/11/2026: un evento del
 * 23/11 14:41, cuenta aún sin verificar, llegó después de otro del 23/11 23:19 con la cuenta habilitada y la dejó
 * «restringida» en el Core). El almacén no guarda la marca de origen (`created`) del último evento aplicado, así que, en
 * lugar de fiarse de la foto del evento, se relee el estado REAL de la cuenta en Stripe y se aplica ese. Si Stripe no
 * responde, NO se aplica la foto del evento (podría ser antigua): se conserva el último estado conocido y el error se
 * propaga para que el evento quede «failed» y Stripe lo reintente (mismo camino que un pago que falla al aplicarse).
 */
function applyAccountUpdated(d: PaymentsDeps, accountId: string): Promise<PaymentAccountRow | null> {
  return serializedAccountWrite(d, accountId, async () => applyFacts(d, await d.gateway.retrieveAccount(accountId), "Stripe"));
}

/** Códigos con los que Stripe niega la lectura de una cuenta que ya no está conectada con la plataforma. */
const ACCESS_REVOKED = new Set(["account_invalid", "resource_missing"]);

/**
 * `account.application.deauthorized`: el aviso puede ser un reintento anterior a una RECONEXIÓN. Se comprueba el acceso
 * AHORA: si Stripe lo niega, la retirada está vigente; si la cuenta se puede leer, se aplica su estado real. Ante
 * cualquier otro fallo no se decide nada y Stripe reintenta.
 */
function applyDeauthorized(d: PaymentsDeps, accountId: string): Promise<PaymentAccountRow | null> {
  return serializedAccountWrite(d, accountId, async () => {
    let facts: StripeAccountFacts;
    try {
      facts = await d.gateway.retrieveAccount(accountId);
    } catch (e) {
      if (!(e instanceof ConnectGatewayError && ACCESS_REVOKED.has(e.code))) throw e;
      facts = { chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true, requirementsDue: [], disabledReason: "deauthorized" };
    }
    return applyFacts(d, facts, "Stripe");
  });
}

/** Cierra, sin fallar nunca, las sesiones aún abiertas del presupuesto distintas de la pagada (best effort). */
async function closeOtherQuoteSessions(d: PaymentsDeps, accountId: string, quoteId: number, paidSessionId: string): Promise<void> {
  try {
    for (const c of await d.store.listQuoteCheckouts(quoteId)) {
      if (c.sessionId === paidSessionId || c.status !== "pending") continue;
      const r = await d.gateway.expireCheckoutSession({ accountId, sessionId: c.sessionId });
      if (r !== "completed") await d.store.setCheckoutStatus(c.sessionId, "expired");
    }
  } catch {
    /* el pago ya está aplicado: un fallo al cerrar otras sesiones no lo deshace (se reintenta al abrir otra o al cobrar) */
  }
}

function requireSubscriptions(d: PaymentsDeps): ContributionSubscriptionPort {
  if (!d.contributionSubscriptions) throw new PaymentsError("quote_unavailable", "Las aportaciones mensuales no están disponibles en este entorno");
  return d.contributionSubscriptions;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof (v as { id?: unknown })?.id === "string" ? String((v as { id: string }).id) : null);

/** Mapa del estado de Stripe al nuestro; «incomplete» y similares no cambian nada. */
function mapSubscriptionStatus(s: unknown): "active" | "past_due" | "canceled" | null {
  if (s === "active" || s === "trialing") return "active";
  if (s === "past_due" || s === "unpaid") return "past_due";
  if (s === "canceled" || s === "incomplete_expired") return "canceled";
  return null;
}

/**
 * Eventos de la modalidad mensual: invoice.paid (cada cobro), invoice.payment_failed y customer.subscription.updated/deleted.
 * Una suscripción que NO es de una aportación (metadato propio ausente) se ignora; una nuestra aún desconocida en esta empresa
 * lanza para que Stripe reintente (el evento puede llegar antes que la confirmación de la sesión). La empresa y la cuenta ya se
 * contrastaron antes (handleConnectEvent).
 */
async function applySubscriptionEvent(d: PaymentsDeps, ev: ConnectEvent, now: number): Promise<EventOutcome> {
  const o = ev.data.object;
  const isInvoice = ev.type.startsWith("invoice.");
  const subscriptionId = isInvoice ? (str(o.subscription) ?? str(o.parent?.subscription_details?.subscription)) : str(o.id);
  if (!subscriptionId) return "ignored";
  const meta = (isInvoice ? (o.parent?.subscription_details?.metadata ?? o.subscription_details?.metadata) : o.metadata) as Record<string, unknown> | undefined;
  const ours = meta?.kind === "contribution_subscription";
  if (!ours) return "ignored";
  if (typeof meta?.tenant_id === "string" && meta.tenant_id !== d.tenantId) return "isolated";
  const port = requireSubscriptions(d);
  const reference = typeof meta?.merchant_order === "string" ? meta.merchant_order : null;
  const unknown = (): never => {
    throw new PaymentsError("quote_unavailable", "Suscripción de aportación aún no registrada: Stripe reintentará el evento");
  };
  if (ev.type === "invoice.paid") {
    const amount = Number(o.amount_paid);
    if (!Number.isFinite(amount) || amount <= 0 || typeof o.id !== "string") return "ignored";
    const r = await port.applyRenewal(subscriptionId, {
      invoiceId: o.id,
      amountCents: Math.round(amount),
      currency: String(o.currency ?? "eur").toLowerCase(),
      paymentIntent: str(o.payment_intent) ?? str(o.payments?.data?.[0]?.payment?.payment_intent),
      chargeId: str(o.charge),
      paidAt: typeof o.status_transitions?.paid_at === "number" ? o.status_transitions.paid_at * 1000 : typeof ev.created === "number" ? ev.created * 1000 : now,
      first: o.billing_reason === "subscription_create",
      reference,
    });
    if (r === "unknown") return unknown();
    // La primera factura de una segunda suscripción es el mismo dinero que su sesión, que ya se marcó al confirmarse
    if (r === "second_charge") return o.billing_reason === "subscription_create" ? "applied" : "duplicate_payment";
    return r === "duplicate" ? "duplicate" : "applied";
  }
  if (ev.type === "invoice.payment_failed") {
    if (typeof o.id !== "string") return "ignored";
    const r = await port.applyPaymentFailed(subscriptionId, { invoiceId: o.id, amountCents: Math.round(Number(o.amount_due) || 0), reference });
    if (r === "unknown") return unknown();
    return r;
  }
  // customer.subscription.updated / deleted
  const status = ev.type === "customer.subscription.deleted" ? "canceled" : mapSubscriptionStatus(o.status);
  if (!status) return "ignored";
  const end = o.current_period_end ?? o.items?.data?.[0]?.current_period_end;
  const r = await port.applyState(subscriptionId, { status, cancelAtPeriodEnd: !!o.cancel_at_period_end, currentPeriodEnd: typeof end === "number" ? end * 1000 : null, reference });
  if (r === "unknown") return unknown();
  return r;
}

function requireContributions(d: PaymentsDeps): ContributionPort {
  if (!d.contributions) throw new PaymentsError("quote_unavailable", "Las aportaciones voluntarias no están disponibles en este entorno");
  return d.contributions;
}

async function applyEvent(d: PaymentsDeps, ev: ConnectEvent, now: number, reclaimed: boolean): Promise<EventOutcome> {
  const o = ev.data.object;
  if (ev.type === "account.application.deauthorized") {
    // La empresa (o Stripe) ha retirado el acceso de la plataforma: deja de cobrar de inmediato (el interruptor se apaga)
    await applyDeauthorized(d, ev.account!);
    return "applied";
  }
  if (ev.type === "account.updated") {
    // ev.account ya se contrastó con la cuenta vinculada en handleConnectEvent
    await applyAccountUpdated(d, ev.account!);
    return "applied";
  }
  if (ev.type === "charge.refunded" || ev.type === "charge.dispute.created" || ev.type === "charge.dispute.closed") return applyPostPayment(d, ev);
  if ((SUBSCRIPTION_EVENT_TYPES as readonly string[]).includes(ev.type)) return applySubscriptionEvent(d, ev, now);
  const sessionId = typeof o.id === "string" ? o.id : "";
  const stored = sessionId ? await d.store.getCheckout(sessionId) : null;
  // `payment_checkouts.kind` es VARCHAR(12) (0081) y el alta usa INSERT IGNORE: «contribution_subscription» se guarda recortado
  // como «contribution». Manda el metadato que pusimos en la sesión; sin esto una mensual nunca se activaba.
  const checkout = stored?.kind === "contribution" && (o.metadata as Record<string, unknown> | undefined)?.kind === "contribution_subscription" ? { ...stored, kind: "contribution_subscription" as const } : stored;
  // Sesión que no creó esta empresa (o de otra cuenta): sin efecto
  if (!checkout || checkout.accountId !== ev.account) return "isolated";
  if (ev.type === "checkout.session.expired") {
    await d.store.setCheckoutStatus(sessionId, "expired");
    // Pedido de la tienda: sus líneas pendientes se cancelan y las plazas se liberan YA (sin esperar a la limpieza periódica)
    if (checkout.kind === "shop_order" && checkout.merchantOrder && checkout.status !== "paid") await d.shop.applyExpired(checkout.merchantOrder, { sessionId });
    if (checkout.kind === "contribution" && checkout.merchantOrder && checkout.status !== "paid") await requireContributions(d).applyExpired(checkout.merchantOrder, { sessionId });
    if (checkout.kind === "contribution_subscription" && checkout.merchantOrder && checkout.status !== "paid") await requireSubscriptions(d).applyIntentClosed(checkout.merchantOrder, "expired");
    return "applied";
  }
  if (ev.type === "checkout.session.async_payment_failed") {
    await d.store.setCheckoutStatus(sessionId, "failed");
    if (checkout.kind === "shop_order" && checkout.merchantOrder) await d.shop.applyFailed(checkout.merchantOrder, { sessionId });
    if (checkout.kind === "contribution" && checkout.merchantOrder) await requireContributions(d).applyFailed(checkout.merchantOrder, { sessionId });
    if (checkout.kind === "contribution_subscription" && checkout.merchantOrder) await requireSubscriptions(d).applyIntentClosed(checkout.merchantOrder, "failed");
    return "applied";
  }
  // checkout.session.completed / async_payment_succeeded: solo cuenta con el pago realmente cobrado
  if (o.payment_status !== "paid") return "ignored";
  if (o.amount_total !== checkout.amountCents || String(o.currency ?? "").toLowerCase() !== checkout.currency) {
    // El importe cobrado no es el del presupuesto: no se aplica solo (queda registrado para revisión, sin reintentos)
    return "amount_mismatch";
  }
  const pi = typeof o.payment_intent === "string" ? o.payment_intent : null;
  const won = await d.store.markCheckoutPaid(sessionId, pi, now);
  // Un evento retomado puede encontrar la sesión ya «paid» sin sus efectos (el proceso murió entre medias): se vuelven a
  // aplicar, y cada puerto es idempotente
  if (!won && !reclaimed) return "duplicate";
  try {
    if (checkout.kind === "shop_order") {
      if (!checkout.merchantOrder) throw new PaymentsError("quote_unavailable", "Sesión de pedido sin referencia");
      await d.shop.applyPaid(checkout.merchantOrder, { amountCents: checkout.amountCents, sessionId, paymentIntent: pi });
    } else if (checkout.kind === "contribution_subscription") {
      // Aportación mensual: la sesión en modo suscripción no trae payment_intent; el primer cobro llega con su factura
      if (!checkout.merchantOrder) throw new PaymentsError("quote_unavailable", "Sesión de aportación sin referencia");
      const r = await requireSubscriptions(d).applyStarted(checkout.merchantOrder, { amountCents: checkout.amountCents, sessionId, subscriptionId: str(o.subscription), customerId: str(o.customer), invoiceId: str(o.invoice), paymentIntent: pi });
      if (r === "second_charge") return "duplicate_payment";
    } else if (checkout.kind === "contribution") {
      // Una aportación NUNCA se trata como presupuesto (no tiene quoteId): solo se registra, se confirma y se avisa
      if (!checkout.merchantOrder) throw new PaymentsError("quote_unavailable", "Sesión de aportación sin referencia");
      const r = await requireContributions(d).applyPaid(checkout.merchantOrder, { amountCents: checkout.amountCents, sessionId, paymentIntent: pi });
      if (r === "second_charge") return "duplicate_payment";
    } else {
      const r = await d.quotes.markPaid(checkout.quoteId!, `stripe:${pi ?? sessionId}`);
      // Se cobró una sesión de un presupuesto que ya estaba pagado: no se factura de nuevo (la factura ya existe) y el
      // cargo queda trazado como «duplicate_payment» (evento + ficha del presupuesto) para su reembolso manual
      if (r && r.alreadyPaid) return "duplicate_payment";
      // Presupuesto pagado: se cierran sus otras sesiones abiertas para que no puedan cobrarse
      await closeOtherQuoteSessions(d, checkout.accountId, checkout.quoteId!, sessionId);
    }
  } catch (e) {
    // Solo deshace la marca quien la puso: una ya puesta antes se conserva y el evento «failed» se vuelve a retomar
    if (won) await d.store.revertCheckoutPaid(sessionId, { eventId: ev.id, claimedAt: now }).catch(() => undefined);
    throw e;
  }
  return "applied";
}

/**
 * Reembolsos y disputas (charge.refunded, charge.dispute.created / closed). El cobro se localiza por su payment_intent entre
 * las sesiones que creó ESTA empresa en ESTA cuenta; lo ajeno queda aislado o ignorado. Nunca se llama a Stripe ni se emite
 * un documento fiscal: el pedido queda marcado y la administración recibe el aviso para decidir (abono, rectificativa…).
 */
async function applyPostPayment(d: PaymentsDeps, ev: ConnectEvent): Promise<EventOutcome> {
  const o = ev.data.object;
  // Un reembolso trae el cobro (charge) y una disputa trae su cobro en `charge`; ambos llevan el payment_intent
  const pi = typeof o.payment_intent === "string" ? o.payment_intent : null;
  // El cobro (charge): en un reembolso es el propio objeto; en una disputa, su campo `charge`
  const chargeId = ev.type === "charge.refunded" ? str(o.id) : str(o.charge);
  if (!pi && !chargeId) return "ignored";
  const checkout = pi ? await d.store.getCheckoutByPaymentIntent(pi) : null;
  if (checkout && checkout.accountId !== ev.account) return "isolated";
  // Cobro de una suscripción mensual (cada renovación es otro payment_intent): se localiza en los cobros de la modalidad mensual
  const sub = !checkout && d.contributionSubscriptions ? await d.contributionSubscriptions.findPayment({ paymentIntent: pi, chargeId }) : null;
  if (!checkout && !sub) {
    // El cargo es de una sesión nuestra cuyo cobro aún no consta (el aviso de cobro no ha llegado o falló): descartarlo lo
    // perdería para siempre. Se falla el evento para que Stripe lo reenvíe. Lo ajeno se sigue ignorando.
    const meta = (o.metadata ?? {}) as Record<string, unknown>;
    const ours = meta.tenant_id === d.tenantId;
    const unpaid = await d.store.findUnpaidCheckout({
      accountId: ev.account!,
      paymentIntent: pi,
      merchantOrder: ours && typeof meta.merchant_order === "string" ? meta.merchant_order : null,
      quoteId: ours && Number(meta.quote_id) > 0 ? Number(meta.quote_id) : null,
    });
    if (unpaid) throw new PaymentsError("quote_unavailable", "Cobro aún sin registrar: Stripe reintentará el aviso");
    return "ignored";
  }
  const chargedCents = checkout ? checkout.amountCents : sub!.chargedCents;
  const currency = String(o.currency ?? checkout?.currency ?? "eur").toLowerCase();
  let kind: PaymentIncidentKind;
  let outcome: EventOutcome;
  let refundedCents: number | null = null;
  let reason: string | null = null;
  if (ev.type === "charge.refunded") {
    const refunded = Number(o.amount_refunded);
    if (!Number.isFinite(refunded) || refunded <= 0) return "ignored";
    refundedCents = Math.round(refunded);
    // Total: Stripe lo marca (refunded) o la suma devuelta alcanza lo cobrado
    const full = o.refunded === true || refundedCents >= chargedCents;
    kind = full ? "refund_full" : "refund_partial";
    outcome = full ? "refunded" : "partial_refund";
  } else {
    reason = typeof o.reason === "string" ? o.reason : null;
    if (ev.type === "charge.dispute.created") {
      kind = "dispute_opened";
      outcome = "dispute_open";
    } else if (o.status === "lost") {
      kind = "dispute_lost";
      outcome = "dispute_lost";
    } else if (o.status === "won" || o.status === "warning_closed") {
      kind = "dispute_won";
      outcome = "dispute_won";
    } else {
      // Otro cierre (p. ej. cargo devuelto por el emisor): sin resolución conocida, no se toca nada
      return "ignored";
    }
  }
  const incident: PaymentIncident = { kind, eventId: ev.id, sessionId: checkout?.sessionId ?? sub!.reference, paymentIntent: pi, chargedCents, refundedCents, currency, reason };
  if (!checkout) {
    await d.contributionSubscriptions!.applyIncident(sub!.reference, incident, { paymentIntent: pi, chargeId });
  } else if (checkout.kind === "shop_order") {
    if (!checkout.merchantOrder) return "ignored";
    await d.shop.applyIncident(checkout.merchantOrder, incident);
  } else if (checkout.kind === "contribution") {
    if (!checkout.merchantOrder) return "ignored";
    await requireContributions(d).applyIncident(checkout.merchantOrder, incident);
  } else if (checkout.quoteId != null) {
    await d.quotes.noteIncident(checkout.quoteId, incident);
  }
  return outcome;
}
