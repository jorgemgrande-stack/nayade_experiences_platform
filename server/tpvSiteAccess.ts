/**
 * Acceso por sede en el TPV (varias sedes, Business): toda operación sobre una caja, una sesión o una venta exige
 * trabajar en su sede. La sesión y sus ventas conservan la sede que tenían, aunque después la caja cambie de sede.
 */
import { eq, sql, type SQLWrapper } from "drizzle-orm";
import { cashRegisters, cashSessions, tpvSales } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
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
  if (!r) return { sale: undefined, reservation: undefined, session: undefined };
  const own = sql`SELECT ${cashSessions.id} FROM ${cashSessions} WHERE ${siteRestrictionSql(cashSessions.siteId, r)}`;
  const foreign = (column: typeof tpvSales.reservationId | typeof tpvSales.invoiceId | typeof tpvSales.id) =>
    sql`SELECT ${column} FROM ${tpvSales} WHERE ${column} IS NOT NULL AND ${tpvSales.sessionId} NOT IN (${own})`;
  return {
    /** Ventas de caja de sus sedes. */
    sale: sql`${tpvSales.sessionId} IN (${own})`,
    /** Fuera lo que nació de una venta de caja de otra sede (lo demás no tiene sede). */
    reservation: {
      id: (column: SQLWrapper) => sql`(${column} IS NULL OR ${column} NOT IN (${foreign(tpvSales.reservationId)}))`,
      invoice: (column: SQLWrapper) => sql`${column} NOT IN (${foreign(tpvSales.invoiceId)})`,
      sale: (column: SQLWrapper) => sql`(${column} IS NULL OR ${column} NOT IN (${foreign(tpvSales.id)}))`,
    },
    /** Turnos de caja de sus sedes. */
    session: (column: SQLWrapper) => sql`${column} IN (${own})`,
  };
}
