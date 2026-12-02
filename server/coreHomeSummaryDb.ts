/**
 * Inicio del panel (Elephant Core): resumen del negocio por periodo (7/30/90 días de Madrid), con datos reales de la
 * BD de la empresa en curso. Reglas puras en shared/coreHomeSummary.ts.
 *
 *  - Cada bloque se lee solo con su capacidad contratada (activa o en solo lectura); sin ella es `null` (no se enseña).
 *  - Cada bloque falla por separado: un error de lectura deja ese bloque «no disponible» y el resto sigue. Nunca se
 *    convierte un error en un cero.
 *  - Pruebas: se excluyen las oportunidades marcadas `is_test` y, en oportunidades, clientes y pedidos, los correos de
 *    dominio reservado (shared/testMode.ts). Nada más se filtra: lo que no lleva marca cuenta.
 *  - Cobros: pedidos cobrados por la FECHA EFECTIVA del cobro (`paid_at`); los cobrados sin esa fecha no se datan con
 *    la de creación: se cuentan aparte y el dato sale «parcial».
 */
import { and, count, countDistinct, eq, gte, inArray, isNull, lt, ne, sql, sum, type SQL } from "drizzle-orm";
import { clients, invoices, leads, quotes, reservations } from "../drizzle/schema";
import { getDb } from "./db";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { unpaidAfterCredits } from "./coreHomeDb";
import {
  periodRange,
  summarizeCollected,
  ok,
  partial,
  unavailable,
  type HomePeriod,
  type HomeSummary,
  type PaidRow,
  type Sourced,
} from "../shared/coreHomeSummary";

const RESERVED_TLDS = ["invalid", "example", "test", "localhost"];
const RESERVED_DOMAINS = ["example.com", "example.org", "example.net"];

/** Correo de dominio reservado (RFC 2606 / 6761): la misma regla que shared/testMode.ts, en SQL. */
export function reservedTestEmailSql(col: SQL | { name: string }): SQL {
  const c = sql`${col}`;
  const domain = sql`LOWER(SUBSTRING_INDEX(${c}, '@', -1))`;
  return sql`(${c} IS NOT NULL AND ${c} LIKE '%@%' AND (${domain} IN (${sql.join(RESERVED_DOMAINS.map((d) => sql`${d}`), sql`, `)}) OR SUBSTRING_INDEX(${domain}, '.', -1) IN (${sql.join(RESERVED_TLDS.map((d) => sql`${d}`), sql`, `)})))`;
}

async function allowed(cap: string): Promise<boolean> {
  try {
    return (await getCapabilityAccess().check(cap, { write: false })).allowed;
  } catch {
    return false;
  }
}

/** Ejecuta una lectura; cualquier error deja el bloque «no disponible» (se registra, no se esconde en un 0). */
async function guarded<T>(fn: () => Promise<Sourced<T>>, log: (e: unknown) => void): Promise<Sourced<T>> {
  try {
    return await fn();
  } catch (e) {
    log(e);
    return unavailable<T>();
  }
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const ms = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : v ? new Date(String(v)).getTime() || 0 : 0);

export async function homeSummary(days: HomePeriod, now = Date.now(), log: (e: unknown) => void = () => undefined): Promise<HomeSummary> {
  const period = periodRange(now, days);
  const empty: HomeSummary = { period, collected: null, receivable: null, requests: null, paidOrdersInProgress: null, awaitingQuotes: null, newClients: null };
  const db = await getDb();
  if (!db) return empty;
  const [orders, cash, inv, quo, cli, lea] = await Promise.all(["shop-orders", "bill-cash", "bill-invoices", "crm-quotes", "crm-contacts", "crm-leads"].map(allowed));
  const fromDate = new Date(period.from);
  const notTestEmail = (col: SQL | { name: string }) => sql`NOT ${reservedTestEmailSql(col)}`;

  const [collected, receivable, requests, paidOrdersInProgress, awaitingQuotes, newClients] = await Promise.all([
    orders || cash
      ? guarded(async () => {
        const rows = await db
          .select({ id: reservations.id, merchantOrder: reservations.merchantOrder, paidAt: reservations.paidAt, createdAt: reservations.createdAt, amountPaid: reservations.amountPaid, amountTotal: reservations.amountTotal })
          .from(reservations)
          .where(and(
            eq(reservations.status, "paid"),
            notTestEmail(reservations.customerEmail),
            sql`((${reservations.paidAt} >= ${period.prevFrom} AND ${reservations.paidAt} < ${period.to}) OR (${reservations.paidAt} IS NULL AND ${reservations.createdAt} >= ${period.from} AND ${reservations.createdAt} < ${period.to}))`,
          ));
        const paid: PaidRow[] = rows.map((r) => ({
          paidAt: r.paidAt == null ? null : num(r.paidAt),
          createdAt: num(r.createdAt),
          amountPaid: r.amountPaid,
          amountTotal: r.amountTotal,
          key: r.merchantOrder ? `p:${r.merchantOrder}` : `r:${r.id}`,
        }));
        const s = summarizeCollected(paid, period);
        return s.coverage.withoutPaidAt > 0 ? partial(s, "home.source.collectedNoDate") : ok(s);
      }, log)
      : null,
    inv
      ? guarded(async () => {
        const pending = await db
          .select({ id: invoices.id, total: invoices.total })
          .from(invoices)
          .where(and(
            inArray(invoices.status, ["generada", "enviada"]),
            eq(invoices.invoiceType, "factura"),
            sql`NOT EXISTS (SELECT 1 FROM ${reservations} WHERE ${reservations.status} = 'paid' AND (${reservations.id} = ${invoices.reservationId} OR ${reservations.invoiceId} = ${invoices.id}))`,
          ));
        const ids = pending.map((p) => p.id);
        const credits = ids.length
          ? await db.select({ creditNoteForId: invoices.creditNoteForId, total: invoices.total }).from(invoices).where(and(eq(invoices.invoiceType, "abono"), ne(invoices.status, "anulada"), inArray(invoices.creditNoteForId, ids)))
          : [];
        return ok(unpaidAfterCredits(pending, credits));
      }, log)
      : null,
    lea
      ? guarded(async () => {
        const base = and(eq(leads.isTest, false), notTestEmail(leads.email));
        const [rec, un] = await Promise.all([
          db.select({ n: count() }).from(leads).where(and(base, gte(leads.createdAt, fromDate), lt(leads.createdAt, new Date(period.to)))).then((r) => num(r[0]?.n)),
          db.select({ n: count() }).from(leads).where(and(base, eq(leads.status, "nuevo"))).then((r) => num(r[0]?.n)),
        ]);
        return ok({ received: rec, unattended: un });
      }, log)
      : null,
    orders
      ? guarded(async () => {
        const r = await db
          .select({ n: countDistinct(reservations.merchantOrder) })
          .from(reservations)
          .where(and(
            eq(reservations.channel, "ONLINE_DIRECTO"),
            isNull(reservations.quoteId),
            eq(reservations.status, "paid"),
            inArray(reservations.statusReservation, ["PENDIENTE_CONFIRMACION", "CONFIRMADA", "EN_CURSO"]),
            notTestEmail(reservations.customerEmail),
          ));
        return ok({ count: num(r[0]?.n) });
      }, log)
      : null,
    quo
      ? guarded(async () => {
        const r = await db.select({ n: count(), total: sum(quotes.total) }).from(quotes).where(inArray(quotes.status, ["enviado", "visualizado"]));
        return ok({ count: num(r[0]?.n), amount: num(r[0]?.total) });
      }, log)
      : null,
    cli
      ? guarded(async () => {
        const r = await db.select({ n: count() }).from(clients).where(and(gte(clients.createdAt, fromDate), lt(clients.createdAt, new Date(period.to)), notTestEmail(clients.email)));
        return ok({ count: num(r[0]?.n) });
      }, log)
      : null,
  ]);
  void ms;
  return { period, collected, receivable, requests, paidOrdersInProgress, awaitingQuotes, newClients };
}
