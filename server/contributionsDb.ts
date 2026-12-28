/**
 * Aportaciones voluntarias (migración 0106): pago único de importe libre que una persona hace a la empresa por Stripe.
 * NO es una reserva ni un pedido de la tienda: no crea plazas, citas, matrículas ni accesos, y no emite factura por sí
 * misma (la decisión fiscal y de facturación corresponde a la empresa). Sin la migración, las lecturas devuelven «vacío»
 * y las escrituras lanzan `PaymentsSchemaMissing`.
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { PaymentsSchemaMissing } from "./paymentsConnect/store";

/** Mínimo de Stripe para cobrar en euros y máximo admitido por Stripe (999.999,99 €). */
export { CONTRIBUTION_MIN_CENTS, CONTRIBUTION_MAX_CENTS } from "../shared/contributionAmounts";
export const CONTRIBUTION_LOCALES = ["de", "es"] as const;
export type ContributionLocale = (typeof CONTRIBUTION_LOCALES)[number];
export type ContributionStatus = "pending" | "paid" | "expired" | "failed";

export interface ContributionRow {
  id: number;
  reference: string;
  amountCents: number;
  currency: string;
  locale: string;
  name: string;
  email: string;
  message: string | null;
  status: ContributionStatus;
  sessionId: string | null;
  paymentIntentId: string | null;
  createdAt: number;
  paidAt: number | null;
  customerMailedAt: number | null;
  ownerNotifiedAt: number | null;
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

function toRow(r: Row): ContributionRow {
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
    paymentIntentId: r.payment_intent_id ?? null,
    createdAt: Number(r.created_at),
    paidAt: num(r.paid_at),
    customerMailedAt: num(r.customer_mailed_at),
    ownerNotifiedAt: num(r.owner_notified_at),
  };
}

/** Referencia pública corta y opaca (cabe en merchant_order: 4–32 caracteres [A-Za-z0-9_-]). */
export function newContributionReference(): string {
  return `AP-${randomBytes(9).toString("base64url")}`;
}

/** Importe en euros mostrado: «75 €», «12,50 €». */
export function formatEuro(cents: number, locale: string = "es"): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
}

export async function insertContribution(p: { reference: string; amountCents: number; locale: ContributionLocale; name: string; email: string; message: string | null; now?: number }): Promise<void> {
  await run(sql`INSERT INTO voluntary_contributions (reference, amount_cents, currency, locale, name, email, message, status, created_at)
                VALUES (${p.reference}, ${p.amountCents}, 'eur', ${p.locale}, ${p.name}, ${p.email}, ${p.message}, 'pending', ${p.now ?? Date.now()})`);
}

export async function attachContributionSession(reference: string, sessionId: string): Promise<void> {
  await run(sql`UPDATE voluntary_contributions SET session_id=${sessionId} WHERE reference=${reference} AND status='pending'`);
}

export async function getContribution(reference: string): Promise<ContributionRow | null> {
  const r = await rows(sql`SELECT * FROM voluntary_contributions WHERE reference=${reference} LIMIT 1`);
  return r[0] ? toRow(r[0]) : null;
}

/** pending → paid, una sola vez (true solo para quien la gana). Un pago tardío tras caducar también cuenta: el dinero ya está cobrado. */
export async function markContributionPaid(reference: string, p: { sessionId: string; paymentIntent: string | null; now?: number }, runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  return (
    (await run(sql`UPDATE voluntary_contributions SET status='paid', paid_at=${p.now ?? Date.now()}, session_id=${p.sessionId}, payment_intent_id=${p.paymentIntent}
                   WHERE reference=${reference} AND status<>'paid'`, runner)) > 0
  );
}

/** pending → expired|failed. Nunca pisa una aportación ya pagada. */
export async function markContributionClosed(reference: string, status: "expired" | "failed"): Promise<void> {
  await run(sql`UPDATE voluntary_contributions SET status=${status} WHERE reference=${reference} AND status='pending'`);
}

/** Marca de aviso enviado: true solo la primera vez (evita repetir correos ante reintentos del webhook). */
export async function claimNotice(reference: string, which: "customer" | "owner", now = Date.now(), runner?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">): Promise<boolean> {
  const col = which === "customer" ? sql`customer_mailed_at` : sql`owner_notified_at`;
  return (await run(sql`UPDATE voluntary_contributions SET ${col}=${now} WHERE reference=${reference} AND ${col} IS NULL`, runner)) > 0;
}

export async function listContributions(p: { status?: ContributionStatus | "all"; search?: string; limit: number; offset: number }): Promise<{ items: ContributionRow[]; total: number }> {
  const where = [sql`1=1`];
  if (p.status && p.status !== "all") where.push(sql`status=${p.status}`);
  if (p.search?.trim()) {
    const like = `%${p.search.trim().replace(/[%_\\]/g, "\\$&")}%`;
    where.push(sql`(name LIKE ${like} OR email LIKE ${like} OR reference LIKE ${like})`);
  }
  const cond = sql.join(where, sql` AND `);
  const [t] = await rows(sql`SELECT COUNT(*) AS n FROM voluntary_contributions WHERE ${cond}`);
  const r = await rows(sql`SELECT * FROM voluntary_contributions WHERE ${cond} ORDER BY created_at DESC, id DESC LIMIT ${p.limit} OFFSET ${p.offset}`);
  return { items: r.map(toRow), total: Number(t?.n ?? 0) };
}

/** Totales de las aportaciones PAGADAS (solo confirmadas por el evento firmado). */
export async function contributionSummary(): Promise<{ paidCount: number; paidCents: number; pendingCount: number }> {
  const [r] = await rows(sql`SELECT SUM(status='paid') AS paid_n, COALESCE(SUM(CASE WHEN status='paid' THEN amount_cents END),0) AS paid_c, SUM(status='pending') AS pend_n FROM voluntary_contributions`);
  return { paidCount: Number(r?.paid_n ?? 0), paidCents: Number(r?.paid_c ?? 0), pendingCount: Number(r?.pend_n ?? 0) };
}
