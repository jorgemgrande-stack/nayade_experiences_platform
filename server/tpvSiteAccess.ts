/**
 * Acceso por sede en el TPV (varias sedes, Business): toda operación sobre una caja, una sesión o una venta exige
 * trabajar en su sede. La sesión y sus ventas conservan la sede que tenían, aunque después la caja cambie de sede.
 */
import { and, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { cancellationRequests, cashRegisters, cashSessions, expenses, tpvSales } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { TRPCError } from "@trpc/server";
import { assertUserSite, siteRestrictionSql, userSiteRestriction } from "./sitesDb";

type User = { id: number; role: string };

/** Sin esa caja no decide nada: quien llama responde como siempre. */
export async function assertRegisterSiteAccess(user: User, registerId: number): Promise<void> {
  const [r] = await legacyDb().select({ siteId: cashRegisters.siteId }).from(cashRegisters).where(eq(cashRegisters.id, registerId));
  if (r) await assertUserSite(user, r.siteId);
}

export async function assertSessionSiteAccess(user: User, sessionId: number): Promise<void> {
  const [s] = await legacyDb().select({ siteId: cashSessions.siteId }).from(cashSessions).where(eq(cashSessions.id, sessionId));
  if (s) await assertUserSite(user, s.siteId);
}

export async function assertSaleSiteAccess(user: User, saleId: number): Promise<void> {
  const [s] = await legacyDb().select({ sessionId: tpvSales.sessionId }).from(tpvSales).where(eq(tpvSales.id, saleId));
  if (s) await assertSessionSiteAccess(user, s.sessionId);
}

/** Filtros SQL para quien tiene sedes asignadas; sin restricción no añaden nada (`undefined`). */
export async function tpvSiteFilters(user: User | null) {
  const r = user && (await userSiteRestriction(user));
  if (!r) return { sale: undefined, reservation: undefined, session: undefined, requests: undefined };
  const own = sql`SELECT ${cashSessions.id} FROM ${cashSessions} WHERE ${siteRestrictionSql(cashSessions.siteId, r)}`;
  const foreign = (column: typeof tpvSales.reservationId | typeof tpvSales.invoiceId | typeof tpvSales.id) =>
    sql`SELECT ${column} FROM ${tpvSales} WHERE ${column} IS NOT NULL AND ${tpvSales.sessionId} NOT IN (${own})`;
  const invoice = (column: SQLWrapper) => sql`${column} NOT IN (${foreign(tpvSales.invoiceId)})`;
  const reservationId = (column: SQLWrapper) => sql`(${column} IS NULL OR ${column} NOT IN (${foreign(tpvSales.reservationId)}))`;
  return {
    /** Solicitudes de anulación visibles. */
    requests: and(
      reservationId(cancellationRequests.linkedReservationId),
      sql`(${cancellationRequests.linkedInvoiceId} IS NULL OR ${invoice(cancellationRequests.linkedInvoiceId)})`,
    ),
    /** Ventas de caja de sus sedes. */
    sale: sql`${tpvSales.sessionId} IN (${own})`,
    /** Fuera lo que nació de una venta de caja de otra sede (lo demás no tiene sede). */
    reservation: {
      id: reservationId,
      invoice,
      sale: (column: SQLWrapper) => sql`(${column} IS NULL OR ${column} NOT IN (${foreign(tpvSales.id)}))`,
    },
    /** Turnos de caja de sus sedes. */
    session: (column: SQLWrapper) => sql`${column} IN (${own})`,
  };
}

export type SiteFilters = Awaited<ReturnType<typeof tpvSiteFilters>>;

/** Reservas nacidas de ventas de caja de otras sedes, para las consultas en SQL directo (vacío: sin restricción). */
export async function foreignReservationIds(user: User): Promise<number[]> {
  const own = await tpvSiteFilters(user);
  if (!own.sale) return [];
  const rows = await legacyDb().select({ id: tpvSales.reservationId }).from(tpvSales)
    .where(and(sql`${tpvSales.reservationId} IS NOT NULL`, sql`NOT (${own.sale})`));
  return rows.map((r) => Number(r.id));
}

/** Ventas de caja de sedes ajenas (vacío: sin restricción). */
export async function foreignSaleIds(user: User): Promise<number[]> {
  const own = await tpvSiteFilters(user);
  if (!own.sale) return [];
  const rows = await legacyDb().select({ id: tpvSales.id }).from(tpvSales).where(sql`NOT (${own.sale})`);
  return rows.map((r) => Number(r.id));
}

/**
 * Gastos visibles con sedes asignadas (el gasto no guarda sede): las retiradas de sus turnos de caja y los que
 * registró a mano la propia persona. `undefined`: sin restricción.
 */
export async function expenseSiteFilter(user: User): Promise<SQL | undefined> {
  const own = await tpvSiteFilters(user);
  if (!own.session) return undefined;
  const session = sql`CAST(REGEXP_SUBSTR(${expenses.notes}, '(?<=#)[0-9]+') AS UNSIGNED)`;
  return sql`((${expenses.source} = 'tpv' AND ${own.session(session)}) OR (COALESCE(${expenses.source}, 'manual') <> 'tpv' AND ${expenses.createdBy} = ${user.id}))`;
}

export async function assertOwnExpense(user: User, expenseId: number): Promise<void> {
  const visible = await expenseSiteFilter(user);
  if (!visible) return;
  const [row] = await legacyDb().select({ id: expenses.id }).from(expenses).where(and(eq(expenses.id, expenseId), visible));
  if (!row) throw new TRPCError({ code: "FORBIDDEN", message: "El gasto es de una sede en la que no trabajas" });
}
