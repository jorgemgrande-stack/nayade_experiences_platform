/**
 * Aportaciones voluntarias MENSUALES (migración 0108): suscripción de Stripe en la cuenta de la empresa. Como las puntuales, NO
 * son reservas ni pedidos y no emiten factura. `contribution_subscriptions` guarda la suscripción y `contribution_payments` cada
 * cobro (el primero y las renovaciones), único por factura de Stripe. Sin la migración, las lecturas devuelven «vacío» y las
 * escrituras lanzan `PaymentsSchemaMissing`.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { PaymentsSchemaMissing } from "./paymentsConnect/store";
import type { ContributionLocale } from "./contributionsDb";

export type SubscriptionStatus = "pending" | "active" | "past_due" | "canceled" | "expired" | "failed";
export type SubscriptionPaymentStatus = "paid" | "partially_refunded" | "refunded" | "disputed" | "dispute_lost";

export interface ContributionSubscriptionRow {
  id: number;
  reference: string;
  amountCents: number;
  currency: string;
  locale: string;
  name: string;
  email: string;
  message: string | null;
  status: SubscriptionStatus;
  sessionId: string | null;
  stripeSubscriptionId: string | null;
  stripeCustomerId: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  consentAt: number;
  createdAt: number;
  activatedAt: number | null;
  canceledAt: number | null;
  /** Cobros registrados y total cobrado (solo en los listados). */
  paymentsCount?: number;
  paidCents?: number;
  refundedCents?: number;
}

export interface ContributionPaymentRow {
  id: number;
  subscriptionId: number;
  reference: string;
  invoiceId: string;
  amountCents: number;
  currency: string;
  paymentIntentId: string | null;
  status: SubscriptionPaymentStatus;
  refundedCents: number;
  paidAt: number;
  mailedAt: number | null;
  name?: string;
  email?: string;
}

type Row = Record<string, any>;
const num = (v: unknown) => (v == null ? null : Number(v));
const isMissing = (e: unknown) => {
  const x = e as { code?: string; errno?: number; cause?: { code?: string; errno?: number } };
  return (x?.code ?? x?.cause?.code) === "ER_NO_SUCH_TABLE" || (x?.errno ?? x?.cause?.errno) === 1146;
};

async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
  const d = await getDb();
  if (!d) throw new Error("Base de datos no disponible");
  try {
    const [r] = (await d.execute(q)) as unknown as [Row[]];
    return Array.isArray(r) ? r : [];
  } catch (e) {
    if (isMissing(e)) throw new PaymentsSchemaMissing();
    throw e;
  }
}
async function run(q: ReturnType<typeof sql>, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<number> {
  const d = runner ?? (await getDb());
  if (!d) throw new Error("Base de datos no disponible");
  try {
    const [r] = (await d.execute(q)) as unknown as [{ affectedRows: number }];
    return Number(r?.affectedRows ?? 0);
  } catch (e) {
    if (isMissing(e)) throw new PaymentsSchemaMissing();
    throw e;
  }
}
/** Lecturas del panel: sin la migración 0108 el panel sigue funcionando (sin suscripciones). */
async function rowsOrEmpty(q: ReturnType<typeof sql>): Promise<Row[]> {
  try {
    return await rows(q);
  } catch (e) {
    if (e instanceof PaymentsSchemaMissing) return [];
    throw e;
  }
}

function toSub(r: Row): ContributionSubscriptionRow {
  return {
    id: Number(r.id),
    reference: String(r.reference),
    amountCents: Number(r.amount_cents),
    currency: String(r.currency),
    locale: String(r.locale),
    name: String(r.name),
    email: String(r.email),
    message: r.message ?? null,
    status: r.status,
    sessionId: r.session_id ?? null,
    stripeSubscriptionId: r.stripe_subscription_id ?? null,
    stripeCustomerId: r.stripe_customer_id ?? null,
    cancelAtPeriodEnd: Number(r.cancel_at_period_end) === 1,
    currentPeriodEnd: num(r.current_period_end),
    consentAt: Number(r.consent_at),
    createdAt: Number(r.created_at),
    activatedAt: num(r.activated_at),
    canceledAt: num(r.canceled_at),
    ...(r.payments_count !== undefined ? { paymentsCount: Number(r.payments_count ?? 0), paidCents: Number(r.paid_cents ?? 0), refundedCents: Number(r.refunded_cents ?? 0) } : {}),
  };
}

function toPayment(r: Row): ContributionPaymentRow {
  return {
    id: Number(r.id),
    subscriptionId: Number(r.subscription_id),
    reference: String(r.reference),
    invoiceId: String(r.invoice_id),
    amountCents: Number(r.amount_cents),
    currency: String(r.currency),
    paymentIntentId: r.payment_intent_id ?? null,
    status: r.status,
    refundedCents: Number(r.refunded_cents ?? 0),
    paidAt: Number(r.paid_at),
    mailedAt: num(r.mailed_at),
    ...(r.name !== undefined ? { name: String(r.name), email: String(r.email) } : {}),
  };
}

export async function insertSubscription(p: { reference: string; amountCents: number; locale: ContributionLocale; name: string; email: string; message: string | null; now?: number }): Promise<void> {
  const now = p.now ?? Date.now();
  await run(sql`INSERT INTO contribution_subscriptions (reference, amount_cents, currency, locale, name, email, message, status, consent_at, created_at)
                VALUES (${p.reference}, ${p.amountCents}, 'eur', ${p.locale}, ${p.name}, ${p.email}, ${p.message}, 'pending', ${now}, ${now})`);
}

export async function attachSubscriptionSession(reference: string, sessionId: string): Promise<void> {
  await run(sql`UPDATE contribution_subscriptions SET session_id=${sessionId} WHERE reference=${reference} AND status='pending'`);
}

export async function getSubscription(reference: string): Promise<ContributionSubscriptionRow | null> {
  const r = await rows(sql`SELECT * FROM contribution_subscriptions WHERE reference=${reference} LIMIT 1`);
  return r[0] ? toSub(r[0]) : null;
}

export async function getSubscriptionByStripeId(stripeSubscriptionId: string): Promise<ContributionSubscriptionRow | null> {
  const r = await rows(sql`SELECT * FROM contribution_subscriptions WHERE stripe_subscription_id=${stripeSubscriptionId} LIMIT 1`);
  return r[0] ? toSub(r[0]) : null;
}

/** pending|expired|failed → active, una sola vez (true solo para quien la gana). Un alta tardía tras caducar también cuenta: ya está cobrada. */
export async function activateSubscription(reference: string, p: { sessionId: string; subscriptionId: string | null; customerId: string | null; now?: number }, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  return (
    (await run(sql`UPDATE contribution_subscriptions SET status='active', activated_at=${p.now ?? Date.now()}, session_id=${p.sessionId}, stripe_subscription_id=${p.subscriptionId}, stripe_customer_id=${p.customerId}
                   WHERE reference=${reference} AND status IN ('pending','expired','failed')`, runner)) > 0
  );
}

/** pending → expired|failed. Nunca pisa una suscripción ya activa. */
export async function closeSubscriptionIntent(reference: string, status: "expired" | "failed"): Promise<void> {
  await run(sql`UPDATE contribution_subscriptions SET status=${status} WHERE reference=${reference} AND status='pending'`);
}

/** Registra un cobro por su factura. `true` solo la primera vez; si ya existía, completa el payment_intent/cobro que faltaban. */
export async function insertPayment(p: { subscriptionId: number; reference: string; invoiceId: string; amountCents: number; currency: string; paymentIntent: string | null; chargeId: string | null; paidAt: number; now?: number }, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  const created = await run(sql`INSERT IGNORE INTO contribution_payments (subscription_id, reference, invoice_id, amount_cents, currency, payment_intent_id, charge_id, status, paid_at, created_at)
                                VALUES (${p.subscriptionId}, ${p.reference}, ${p.invoiceId}, ${p.amountCents}, ${p.currency}, ${p.paymentIntent}, ${p.chargeId}, 'paid', ${p.paidAt}, ${p.now ?? Date.now()})`, runner);
  if (created > 0) return true;
  await run(sql`UPDATE contribution_payments SET payment_intent_id=COALESCE(payment_intent_id, ${p.paymentIntent}), charge_id=COALESCE(charge_id, ${p.chargeId}) WHERE invoice_id=${p.invoiceId}`, runner);
  return false;
}

export async function getPaymentByInvoice(invoiceId: string): Promise<ContributionPaymentRow | null> {
  const r = await rows(sql`SELECT * FROM contribution_payments WHERE invoice_id=${invoiceId} LIMIT 1`);
  return r[0] ? toPayment(r[0]) : null;
}

export async function findPayment(p: { paymentIntent: string | null; chargeId: string | null }): Promise<ContributionPaymentRow | null> {
  const parts = [];
  if (p.paymentIntent) parts.push(sql`payment_intent_id=${p.paymentIntent}`);
  if (p.chargeId) parts.push(sql`charge_id=${p.chargeId}`);
  if (!parts.length) return null;
  const r = await rows(sql`SELECT * FROM contribution_payments WHERE ${sql.join(parts, sql` OR `)} LIMIT 1`);
  return r[0] ? toPayment(r[0]) : null;
}

/** Marca un cobro con su reembolso o disputa (el Core solo registra; no emite abonos). */
export async function setPaymentIncident(paymentId: number, status: SubscriptionPaymentStatus, refundedCents: number | null): Promise<void> {
  await run(sql`UPDATE contribution_payments SET status=${status}, refunded_cents=COALESCE(${refundedCents}, refunded_cents) WHERE id=${paymentId}`);
}

/** Aviso enviado: true solo la primera vez. */
export async function claimSubscriptionNotice(reference: string, which: "customer" | "owner" | "cancel", now = Date.now(), runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  const col = which === "customer" ? sql`customer_mailed_at` : which === "owner" ? sql`owner_notified_at` : sql`cancel_mailed_at`;
  return (await run(sql`UPDATE contribution_subscriptions SET ${col}=${now} WHERE reference=${reference} AND ${col} IS NULL`, runner)) > 0;
}

export async function claimPaymentMail(paymentId: number, now = Date.now()): Promise<boolean> {
  return (await run(sql`UPDATE contribution_payments SET mailed_at=${now} WHERE id=${paymentId} AND mailed_at IS NULL`)) > 0;
}

export async function claimPaymentMailByInvoice(invoiceId: string, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">, now = Date.now()): Promise<boolean> {
  return (await run(sql`UPDATE contribution_payments SET mailed_at=${now} WHERE invoice_id=${invoiceId} AND mailed_at IS NULL`, runner)) > 0;
}

/** Impago de una factura: true solo si es la primera vez que se registra ESTA factura fallida (para avisar una sola vez). */
export async function markPastDue(stripeSubscriptionId: string, invoiceId: string, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  return (
    (await run(sql`UPDATE contribution_subscriptions SET status='past_due', last_failed_invoice_id=${invoiceId}
                   WHERE stripe_subscription_id=${stripeSubscriptionId} AND status IN ('active','past_due') AND (last_failed_invoice_id IS NULL OR last_failed_invoice_id<>${invoiceId})`, runner)) > 0
  );
}

/** Estado comunicado por Stripe. Una suscripción cancelada no se reabre. Devuelve la fila resultante o null si no existe. */
export async function applySubscriptionState(stripeSubscriptionId: string, p: { status: "active" | "past_due" | "canceled"; cancelAtPeriodEnd: boolean; currentPeriodEnd: number | null; now?: number }): Promise<ContributionSubscriptionRow | null> {
  const before = await getSubscriptionByStripeId(stripeSubscriptionId);
  if (!before) return null;
  const now = p.now ?? Date.now();
  if (p.status === "canceled") {
    await run(sql`UPDATE contribution_subscriptions SET status='canceled', cancel_at_period_end=0, canceled_at=COALESCE(canceled_at, ${now}), current_period_end=COALESCE(${p.currentPeriodEnd}, current_period_end)
                  WHERE stripe_subscription_id=${stripeSubscriptionId}`);
  } else {
    await run(sql`UPDATE contribution_subscriptions SET status=${p.status}, cancel_at_period_end=${p.cancelAtPeriodEnd ? 1 : 0}, current_period_end=COALESCE(${p.currentPeriodEnd}, current_period_end)
                  WHERE stripe_subscription_id=${stripeSubscriptionId} AND status<>'canceled'`);
  }
  return getSubscriptionByStripeId(stripeSubscriptionId);
}

/** Renovación y siguiente cobro: avanza el fin del periodo si se conoce. */
export async function setPeriodEnd(subscriptionId: number, currentPeriodEnd: number | null): Promise<void> {
  if (currentPeriodEnd) await run(sql`UPDATE contribution_subscriptions SET current_period_end=${currentPeriodEnd} WHERE id=${subscriptionId}`);
}

/** Cancelación pedida desde el panel (ya hecha en Stripe). */
export async function markCancelRequested(reference: string, p: { atPeriodEnd: boolean; currentPeriodEnd: number | null; now?: number }): Promise<void> {
  const now = p.now ?? Date.now();
  if (p.atPeriodEnd) {
    await run(sql`UPDATE contribution_subscriptions SET cancel_at_period_end=1, current_period_end=COALESCE(${p.currentPeriodEnd}, current_period_end) WHERE reference=${reference} AND status<>'canceled'`);
  } else {
    await run(sql`UPDATE contribution_subscriptions SET status='canceled', cancel_at_period_end=0, canceled_at=COALESCE(canceled_at, ${now}) WHERE reference=${reference}`);
  }
}

// ─── Panel ────────────────────────────────────────────────────────────────────

export async function listSubscriptions(p: { status?: SubscriptionStatus | "all" | "open"; search?: string; limit: number; offset: number }): Promise<{ items: ContributionSubscriptionRow[]; total: number }> {
  const where = [sql`s.status NOT IN ('pending','expired','failed')`];
  if (p.status && p.status !== "all") where.push(p.status === "open" ? sql`s.status IN ('active','past_due')` : sql`s.status=${p.status}`);
  if (p.search?.trim()) {
    const like = `%${p.search.trim().replace(/[%_\\]/g, "\\$&")}%`;
    where.push(sql`(s.name LIKE ${like} OR s.email LIKE ${like} OR s.reference LIKE ${like} OR s.stripe_subscription_id LIKE ${like})`);
  }
  const cond = sql.join(where, sql` AND `);
  const [t] = await rowsOrEmpty(sql`SELECT COUNT(*) AS n FROM contribution_subscriptions s WHERE ${cond}`);
  const r = await rowsOrEmpty(sql`SELECT s.*, COUNT(p.id) AS payments_count, COALESCE(SUM(p.amount_cents),0) AS paid_cents, COALESCE(SUM(p.refunded_cents),0) AS refunded_cents
                                  FROM contribution_subscriptions s LEFT JOIN contribution_payments p ON p.subscription_id=s.id
                                  WHERE ${cond} GROUP BY s.id ORDER BY s.created_at DESC, s.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`);
  return { items: r.map(toSub), total: Number(t?.n ?? 0) };
}

export async function listSubscriptionPayments(p: { reference?: string; limit: number; offset: number }): Promise<{ items: ContributionPaymentRow[]; total: number }> {
  const cond = p.reference ? sql`p.reference=${p.reference}` : sql`1=1`;
  const [t] = await rowsOrEmpty(sql`SELECT COUNT(*) AS n FROM contribution_payments p WHERE ${cond}`);
  const r = await rowsOrEmpty(sql`SELECT p.*, s.name, s.email FROM contribution_payments p JOIN contribution_subscriptions s ON s.id=p.subscription_id
                                  WHERE ${cond} ORDER BY p.paid_at DESC, p.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`);
  return { items: r.map(toPayment), total: Number(t?.n ?? 0) };
}

export async function subscriptionSummary(): Promise<{ activeCount: number; pastDueCount: number; canceledCount: number; monthlyCents: number }> {
  const [r] = await rowsOrEmpty(sql`SELECT SUM(status='active') AS a, SUM(status='past_due') AS pd, SUM(status='canceled') AS c,
                                           COALESCE(SUM(CASE WHEN status IN ('active','past_due') AND cancel_at_period_end=0 THEN amount_cents END),0) AS m
                                    FROM contribution_subscriptions`);
  return { activeCount: Number(r?.a ?? 0), pastDueCount: Number(r?.pd ?? 0), canceledCount: Number(r?.c ?? 0), monthlyCents: Number(r?.m ?? 0) };
}

export interface ContributionTotalsRow {
  period: string;
  oneTimeCount: number;
  oneTimeCents: number;
  monthlyCount: number;
  monthlyCents: number;
  refundedCents: number;
}

/**
 * Total recibido por periodo (mes o año) y modalidad en un rango (milisegundos). Puntual: aportaciones pagadas por su fecha de
 * pago; mensual: cada cobro de suscripción por su fecha. Lo devuelto en reembolsos de suscripciones se resta aparte (`refundedCents`).
 * El periodo se agrupa en UTC.
 */
export async function contributionTotals(p: { period: "month" | "year"; fromMs?: number; toMs?: number }): Promise<ContributionTotalsRow[]> {
  const fmt = p.period === "year" ? "%Y" : "%Y-%m";
  const from = p.fromMs ?? 0;
  const to = p.toMs ?? 253_402_300_799_000;
  const one = await rowsOrEmpty(sql`SELECT DATE_FORMAT(FROM_UNIXTIME(paid_at/1000), ${fmt}) AS period, COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c
                                    FROM voluntary_contributions WHERE status='paid' AND paid_at>=${from} AND paid_at<=${to} GROUP BY period`);
  const mon = await rowsOrEmpty(sql`SELECT DATE_FORMAT(FROM_UNIXTIME(paid_at/1000), ${fmt}) AS period, COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c, COALESCE(SUM(refunded_cents),0) AS r
                                    FROM contribution_payments WHERE paid_at>=${from} AND paid_at<=${to} GROUP BY period`);
  const out = new Map<string, ContributionTotalsRow>();
  const get = (k: string) => {
    let v = out.get(k);
    if (!v) out.set(k, (v = { period: k, oneTimeCount: 0, oneTimeCents: 0, monthlyCount: 0, monthlyCents: 0, refundedCents: 0 }));
    return v;
  };
  for (const r of one) Object.assign(get(String(r.period)), { oneTimeCount: Number(r.n), oneTimeCents: Number(r.c) });
  for (const r of mon) Object.assign(get(String(r.period)), { monthlyCount: Number(r.n), monthlyCents: Number(r.c), refundedCents: Number(r.r) });
  return Array.from(out.values()).sort((a, b) => b.period.localeCompare(a.period));
}
