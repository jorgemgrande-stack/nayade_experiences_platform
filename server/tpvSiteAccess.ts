/**
 * Acceso por sede en el TPV (varias sedes, Business): toda operación sobre una caja, una sesión o una venta exige
 * trabajar en su sede. La sesión y sus ventas conservan la sede que tenían, aunque después la caja cambie de sede.
 */
import { eq } from "drizzle-orm";
import { cashRegisters, cashSessions, tpvSales } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { assertUserSite } from "./sitesDb";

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
