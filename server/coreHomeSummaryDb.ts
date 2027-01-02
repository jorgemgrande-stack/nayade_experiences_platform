/**
 * Inicio del panel (Elephant Core): resumen del negocio por periodo (7/30/90 días de Madrid), con datos reales de la
 * BD de la empresa en curso. Reglas puras en shared/coreHomeSummary.ts.
 *
 *  - Cada bloque se lee solo con su capacidad contratada (activa o en solo lectura); sin ella es `null` (no se enseña).
 *  - Cada bloque falla por separado: un error de lectura deja ese bloque «no disponible» y el resto sigue. Nunca se
 *    convierte un error en un cero.
 *  - Pruebas y colas: las mismas definiciones que abren los listados (server/coreHomeQueuesDb.ts).
 *  - Cobros: pedidos cobrados por la FECHA EFECTIVA del cobro (`paid_at`); los cobrados sin esa fecha no se datan con
 *    la de creación: se cuentan aparte y el dato sale «parcial».
 */
import { and, count, countDistinct, eq, gte, inArray, isNull, lt, sql, sum, type SQL } from "drizzle-orm";
import { clients, leads, quotes, reservations } from "../drizzle/schema";
import { getDb } from "./db";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { notTestLead, notTestSql, queueIdsFrom, receivableInvoices, reservedTestEmailSql } from "./coreHomeQueuesDb";
import { tpvSiteFilters } from "./tpvSiteAccess";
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
  type HomePendingItem,
} from "../shared/coreHomeSummary";

export { reservedTestEmailSql };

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

export async function homeSummary(days: HomePeriod, now = Date.now(), log: (e: unknown) => void = () => undefined, user: { id: number; role: string } | null = null): Promise<HomeSummary> {
  const period = periodRange(now, days);
  const empty: HomeSummary = { period, collected: null, receivable: null, requests: null, paidOrdersInProgress: null, awaitingQuotes: null, newClients: null, funnel: null };
  const db = await getDb();
  if (!db) return empty;
  const [orders, cash, inv, quo, cli, lea] = await Promise.all(["shop-orders", "bill-cash", "bill-invoices", "crm-quotes", "crm-contacts", "crm-leads"].map(allowed));
  const own = await tpvSiteFilters(user);
  const fromDate = new Date(period.from);
  const notTestEmail = (col: SQL | { name: string }) => sql`NOT ${reservedTestEmailSql(col)}`;
  const queue = (key: Parameters<typeof queueIdsFrom>[1]) => queueIdsFrom(db, key, days, now).then((x) => x.length);

  const [collected, receivable, requests, paidOrdersInProgress, awaitingQuotes, newClients, funnel] = await Promise.all([
    orders || cash
      ? guarded(async () => {
        const rows = await db
          .select({ id: reservations.id, merchantOrder: reservations.merchantOrder, paidAt: reservations.paidAt, createdAt: reservations.createdAt, amountPaid: reservations.amountPaid, amountTotal: reservations.amountTotal })
          .from(reservations)
          .where(and(
            eq(reservations.status, "paid"),
            own.reservation?.id(reservations.id),
            notTestSql(reservations.customerEmail, reservations.customerName),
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
        const open = await receivableInvoices(db, own);
        return ok({ count: open.length, amount: open.reduce((s, i) => s + i.cents, 0) / 100 });
      }, log)
      : null,
    lea
      ? guarded(async () => {
        const [received, unattended] = await Promise.all([queue("requestsNew"), queue("requestsUnanswered")]);
        return ok({ received, unattended });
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
            notTestSql(reservations.customerEmail, reservations.customerName),
          ));
        return ok({ count: num(r[0]?.n) });
      }, log)
      : null,
    quo
      ? guarded(async () => {
        const r = await db.select({ n: count(), total: sum(quotes.total) }).from(quotes).innerJoin(leads, eq(leads.id, quotes.leadId)).where(and(inArray(quotes.status, ["enviado", "visualizado"]), notTestLead()));
        return ok({ count: num(r[0]?.n), amount: num(r[0]?.total) });
      }, log)
      : null,
    cli
      ? guarded(async () => {
        const r = await db.select({ n: count() }).from(clients).where(and(gte(clients.createdAt, fromDate), lt(clients.createdAt, new Date(period.to)), notTestSql(clients.email, clients.name)));
        return ok({ count: num(r[0]?.n) });
      }, log)
      : null,
    // Embudo: solo si se pueden seguir las etapas (oportunidades y presupuestos contratados)
    lea && quo
      ? guarded(async () => {
        const [received, quoted, accepted, paid] = await Promise.all([queue("funnelReceived"), queue("funnelQuoted"), queue("funnelAccepted"), queue("funnelPaid")]);
        return ok({ received, quoted, accepted, paid });
      }, log)
      : null,
  ]);
  return { period, collected, receivable, requests, paidOrdersInProgress, awaitingQuotes, newClients, funnel };
}

/** Pendientes propios del Inicio (situación actual, sin límite de fecha). Cada uno abre su listado con el mismo filtro. */
export async function homePending(now = Date.now(), log: (e: unknown) => void = () => undefined): Promise<HomePendingItem[]> {
  const db = await getDb();
  if (!db) return [];
  const [lea, quo, orders] = await Promise.all(["crm-leads", "crm-quotes", "shop-orders"].map(allowed));
  const one = async (key: HomePendingItem["key"], enabled: boolean, fn: () => Promise<number>): Promise<HomePendingItem | null> => {
    if (!enabled) return null;
    try {
      return { key, count: await fn() };
    } catch (e) {
      log(e);
      return { key, count: null };
    }
  };
  const queue = (key: "requestsUnanswered" | "leadsUnattended" | "quotesWaiting") => () => queueIdsFrom(db, key, 30, now).then((x) => x.length);
  const out = await Promise.all([
    one("requestsUnanswered", lea, queue("requestsUnanswered")),
    one("leadsUnattended", lea, queue("leadsUnattended")),
    one("quotesWaiting", quo, queue("quotesWaiting")),
    one("paidOrders", orders, async () => {
      const r = await db
        .select({ n: countDistinct(reservations.merchantOrder) })
        .from(reservations)
        .where(and(eq(reservations.channel, "ONLINE_DIRECTO"), isNull(reservations.quoteId), eq(reservations.status, "paid"), inArray(reservations.statusReservation, ["PENDIENTE_CONFIRMACION", "CONFIRMADA"]), notTestSql(reservations.customerEmail, reservations.customerName)));
      return num(r[0]?.n);
    }),
  ]);
  return out.filter((x): x is HomePendingItem => !!x && x.count !== 0);
}
