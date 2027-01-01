/**
 * Caja de Business y Enterprise (estrategia TPV del 09/11/2026), migración 0064. Lo decide siempre el servidor:
 *  - Operadores por caja (Business, `registerOperators`): con alguno asignado, solo ellos y la administración del
 *    TPV operan esa caja. El rol `supervisor` por caja es la gestión avanzada de permisos (Enterprise).
 *  - Devoluciones y anulaciones autorizadas (Business, `authorizedReturns`): el operador la pide con motivo y un
 *    supervisor (permiso `tpv.authorize` o supervisor de esa caja) la aprueba, y se ejecuta, o la rechaza.
 *  - Supervisión centralizada e informes consolidados por establecimiento (Enterprise).
 * Si la empresa baja de plan, las asignaciones y solicitudes se conservan y dejan de aplicarse (nada se borra).
 */
import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { cashRegisters, cashSessions, tpvSales, users } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { checkPermission } from "./customRolesAccess";
import { cancelTpvSale } from "./routers/dailyControl";
import { companySites, siteRestrictionSql, userMayUseSite, type SiteRestriction } from "./sitesDb";
import { siteOfStored } from "../shared/sites";
import { addCorrection, companyCutoff, isDuplicateKeyError, postCorrectionToTreasury, registerOperationalDay, tpvFeatureEnabled } from "./tpvRulesDb";
import { withTenantLock } from "./tpvSaleIdempotency";
import { cashKindsInUse, recordCashMovementKind } from "./cashMovementKindsDb";
import { featureNotIncludedMessage } from "../shared/tpvPlan";
import { receivedSaleCondition } from "./tpvSessionTotals";

const db = legacyDb();
type Row = Record<string, unknown>;
async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
  const [r] = (await db.execute(q)) as unknown as [Row[]];
  return Array.isArray(r) ? r : [];
}
type Actor = { id: number; role: string; name?: string | null; email?: string | null };
const actorName = (u: Actor) => u.name ?? u.email ?? null;
const roleOf = (u: Actor) => String(u.role);

// ─── Operadores por caja ──────────────────────────────────────────────────────

export const OPERATOR_ROLES = ["operator", "supervisor"] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export interface RegisterOperator {
  registerId: number;
  userId: number;
  role: OperatorRole;
  name: string | null;
  email: string | null;
}

export async function listRegisterOperators(registerId?: number): Promise<RegisterOperator[]> {
  const list = await rows(sql`SELECT o.register_id, o.user_id, o.role, u.name, u.email FROM tpv_register_operators o
    LEFT JOIN users u ON u.id = o.user_id
    WHERE o.removed_at IS NULL ${registerId ? sql`AND o.register_id = ${registerId}` : sql``} ORDER BY o.register_id, o.id`);
  return list.map((r) => ({ registerId: Number(r.register_id), userId: Number(r.user_id), role: (r.role === "supervisor" ? "supervisor" : "operator") as OperatorRole, name: r.name == null ? null : String(r.name), email: r.email == null ? null : String(r.email) }));
}

// Cada cambio es de una sola persona y se aplica sobre lo guardado en ese momento: una pantalla desactualizada no
// puede reponer a quien otra acaba de retirar. Los retirados se marcan con fecha (no se borran).

const withOperatorsLock = <T>(registerId: number, fn: () => Promise<T>) =>
  withTenantLock("tpv_registers", `ops${registerId}`, 10, "Se están guardando los operadores de esta caja. Inténtalo de nuevo en unos segundos.", fn);

async function assertOperatorsFeature(role?: OperatorRole): Promise<void> {
  if (!(await tpvFeatureEnabled("registerOperators"))) throw new TRPCError({ code: "FORBIDDEN", message: featureNotIncludedMessage("registerOperators") });
  if (role === "supervisor" && !(await tpvFeatureEnabled("advancedPermissions"))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Los supervisores por caja forman parte de la gestión avanzada de permisos del plan Enterprise. Puedes ampliar tu plan desde «Suscripción»." });
  }
}

/** Alta de un operador. Si ya está asignado no cambia nada. El rol `supervisor` exige Enterprise. */
export async function addRegisterOperator(registerId: number, userId: number, role: OperatorRole, actor: Actor): Promise<RegisterOperator[]> {
  await assertOperatorsFeature(role);
  const [reg] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.id, registerId));
  if (!reg) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe" });
  const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isActive, true)));
  if (!user) throw new TRPCError({ code: "BAD_REQUEST", message: "El usuario no existe o está desactivado" });
  return withOperatorsLock(registerId, async () => {
    try {
      await db.execute(sql`INSERT INTO tpv_register_operators (register_id, user_id, role, created_by, created_at, active_key) VALUES (${registerId}, ${userId}, ${role}, ${actor.id}, ${Date.now()}, ${`${registerId}:${userId}`})`);
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e; // ya asignado
    }
    return listRegisterOperators(registerId);
  });
}

/** Cambia el permiso de alguien que sigue asignado; a quien ya no lo está no se le vuelve a dar de alta. */
export async function setRegisterOperatorRole(registerId: number, userId: number, role: OperatorRole): Promise<RegisterOperator[]> {
  await assertOperatorsFeature();
  return withOperatorsLock(registerId, async () => {
    const current = (await listRegisterOperators(registerId)).find((c) => c.userId === userId);
    if (!current) throw new TRPCError({ code: "CONFLICT", message: "Esa persona ya no está entre los operadores de esta caja." });
    if (current.role !== role) {
      await assertOperatorsFeature(role);
      await db.execute(sql`UPDATE tpv_register_operators SET role = ${role} WHERE register_id = ${registerId} AND user_id = ${userId} AND removed_at IS NULL`);
    }
    return listRegisterOperators(registerId);
  });
}

/**
 * Baja de un operador. Una caja restringida no se puede dejar sin operadores: sin ninguno asignado la usaría
 * cualquiera con acceso al TPV.
 */
export async function removeRegisterOperator(registerId: number, userId: number, actor: Actor): Promise<RegisterOperator[]> {
  await assertOperatorsFeature();
  return withOperatorsLock(registerId, async () => {
    const current = await listRegisterOperators(registerId);
    if (!current.some((c) => c.userId === userId)) return current; // ya retirado
    if (current.length === 1) throw new TRPCError({ code: "CONFLICT", message: "Es el único operador de esta caja. Asigna primero a otra persona para poder quitarlo." });
    await db.execute(sql`UPDATE tpv_register_operators SET removed_at = ${Date.now()}, removed_by = ${actor.id}, active_key = NULL WHERE register_id = ${registerId} AND user_id = ${userId} AND removed_at IS NULL`);
    return listRegisterOperators(registerId);
  });
}

async function isTpvAdmin(user: Actor): Promise<boolean> {
  const role = roleOf(user);
  return checkPermission(user.id, role, "tpv.backoffice", ["admin"]);
}

/**
 * ¿Puede este usuario operar la caja? Sin operadores asignados (o sin la función en el plan), como siempre.
 * Con operadores: solo ellos y la administración del TPV.
 */
export async function assertRegisterOperator(registerId: number, user: Actor): Promise<void> {
  const ops = await rows(sql`SELECT user_id FROM tpv_register_operators WHERE register_id = ${registerId} AND removed_at IS NULL`);
  if (!ops.length) return;
  if (ops.some((o) => Number(o.user_id) === user.id)) return;
  if (!(await tpvFeatureEnabled("registerOperators").catch(() => true))) return;
  if (await isTpvAdmin(user)) return;
  throw new TRPCError({ code: "FORBIDDEN", message: "Esta caja tiene operadores asignados y no estás entre ellos. Pide a la administración que te asigne." });
}

/** Quien va a recibir la caja tiene que poder operarla: si no, la entrega quedaría pendiente sin que pueda confirmarla. */
export async function assertRegisterRecipient(registerId: number, userId: number): Promise<void> {
  const [u] = await db.select({ id: users.id, role: users.role, name: users.name, email: users.email }).from(users).where(eq(users.id, userId));
  if (!u) return; // la entrega ya explica que el usuario no existe
  const [reg] = await db.select({ siteId: cashRegisters.siteId }).from(cashRegisters).where(eq(cashRegisters.id, registerId));
  if (reg && !(await userMayUseSite({ id: u.id, role: String(u.role) }, reg.siteId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${u.name ?? u.email} no trabaja en la sede de esta caja. Elige a otra persona.` });
  }
  await assertRegisterOperator(registerId, u).catch((e) => {
    if (!(e instanceof TRPCError) || e.code !== "FORBIDDEN") throw e;
    throw new TRPCError({ code: "BAD_REQUEST", message: `${u.name ?? u.email} no está entre los operadores de esta caja. Elige a otra persona o pide a la administración que la asigne.` });
  });
}

export async function assertSessionOperator(sessionId: number, user: Actor): Promise<void> {
  const [s] = await db.select({ registerId: cashSessions.registerId }).from(cashSessions).where(eq(cashSessions.id, sessionId));
  if (s) await assertRegisterOperator(s.registerId, user);
}

/** ¿Puede autorizar devoluciones y anulaciones de esa caja? Permiso `tpv.authorize` o supervisor de la caja (Enterprise). */
export async function canAuthorizeReturns(registerId: number, user: Actor): Promise<boolean> {
  const role = roleOf(user);
  if (await checkPermission(user.id, role, "tpv.authorize", ["admin"])) return true;
  if (!(await tpvFeatureEnabled("advancedPermissions").catch(() => false))) return false;
  const [r] = await rows(sql`SELECT 1 AS x FROM tpv_register_operators WHERE register_id = ${registerId} AND user_id = ${user.id} AND role = 'supervisor' AND removed_at IS NULL`);
  return !!r;
}

/**
 * Acceso vigente a la caja de una sesión: la sede del usuario y la regla de operadores, como en las autorizaciones
 * especiales. Devuelve el motivo si no lo tiene.
 */
async function sessionDenial(sessionId: number, user: Actor): Promise<string | null> {
  const [s] = await db.select({ registerId: cashSessions.registerId, siteId: cashSessions.siteId }).from(cashSessions).where(eq(cashSessions.id, sessionId));
  if (!s) return "Sesión de caja no encontrada";
  if (!(await userMayUseSite({ id: user.id, role: roleOf(user) }, s.siteId))) return "Esta caja es de una sede en la que no trabajas";
  try {
    await assertRegisterOperator(s.registerId, user);
  } catch (e) {
    if (e instanceof TRPCError && e.code === "FORBIDDEN") return e.message;
    throw e;
  }
  return null;
}

async function assertReturnSessionAccess(sessionId: number, user: Actor): Promise<void> {
  const denial = await sessionDenial(sessionId, user);
  if (denial) throw new TRPCError({ code: "FORBIDDEN", message: denial });
}

// ─── Devoluciones y anulaciones autorizadas ──────────────────────────────────

export const RETURN_ACTIONS = ["cancel", "refund"] as const;
export type ReturnAction = (typeof RETURN_ACTIONS)[number];

export interface ReturnRequest {
  id: number;
  saleId: number;
  ticketNumber: string | null;
  sessionId: number;
  registerId: number;
  action: ReturnAction;
  amount: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedBy: number | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNotes: string | null;
  decidedAt: number | null;
  createdAt: number;
}
const toRequest = (r: Row): ReturnRequest => ({
  id: Number(r.id),
  saleId: Number(r.sale_id),
  ticketNumber: r.ticketNumber == null ? null : String(r.ticketNumber),
  sessionId: Number(r.session_id),
  registerId: Number(r.register_id),
  action: (r.action === "refund" ? "refund" : "cancel") as ReturnAction,
  amount: Number(r.amount),
  reason: String(r.reason),
  status: String(r.status) as ReturnRequest["status"],
  requestedBy: r.requested_by == null ? null : Number(r.requested_by),
  requestedByName: r.requested_by_name == null ? null : String(r.requested_by_name),
  decidedByName: r.decided_by_name == null ? null : String(r.decided_by_name),
  decisionNotes: r.decision_notes == null ? null : String(r.decision_notes),
  decidedAt: r.decided_at == null ? null : Number(r.decided_at),
  createdAt: Number(r.created_at),
});
const SELECT_REQ = sql`SELECT q.*, s.ticketNumber FROM tpv_return_requests q LEFT JOIN tpv_sales s ON s.id = q.sale_id`;

async function requestByKey(key: string): Promise<ReturnRequest | null> {
  const [r] = await rows(sql`${SELECT_REQ} WHERE q.idempotency_key = ${key}`);
  return r ? toRequest(r) : null;
}
async function requestById(id: number): Promise<ReturnRequest | null> {
  const [r] = await rows(sql`${SELECT_REQ} WHERE q.id = ${id}`);
  return r ? toRequest(r) : null;
}

export async function assertReturnsFeature(): Promise<void> {
  if (!(await tpvFeatureEnabled("authorizedReturns"))) {
    throw new TRPCError({ code: "FORBIDDEN", message: featureNotIncludedMessage("authorizedReturns") });
  }
}

/** Pide una devolución o anulación (idempotente por clave; una sola pendiente por venta). */
export async function requestReturn(input: { saleId: number; action: ReturnAction; reason: string; key: string }, user: Actor): Promise<ReturnRequest> {
  await assertReturnsFeature();
  const prev = await requestByKey(input.key);
  if (prev) {
    if (prev.saleId !== input.saleId || prev.action !== input.action) throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para otra solicitud" });
    await assertReturnSessionAccess(prev.sessionId, user);
    return prev;
  }
  const [sale] = await db.select({ id: tpvSales.id, status: tpvSales.status, total: tpvSales.total, sessionId: tpvSales.sessionId }).from(tpvSales).where(eq(tpvSales.id, input.saleId));
  if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Venta no encontrada" });
  if (sale.status !== "paid") throw new TRPCError({ code: "BAD_REQUEST", message: "Solo se puede devolver o anular una venta cobrada" });
  const [session] = await db.select({ registerId: cashSessions.registerId }).from(cashSessions).where(eq(cashSessions.id, sale.sessionId));
  if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión de caja no encontrada" });
  await assertReturnSessionAccess(sale.sessionId, user);
  try {
    await db.execute(sql`INSERT INTO tpv_return_requests (sale_id, session_id, register_id, action, amount, reason, status, requested_by, requested_by_name, idempotency_key, pending_key, created_at)
      VALUES (${sale.id}, ${sale.sessionId}, ${session.registerId}, ${input.action}, ${String(sale.total)}, ${input.reason}, 'pending', ${user.id}, ${actorName(user)}, ${input.key}, ${`sale:${sale.id}`}, ${Date.now()})`);
  } catch (e) {
    if (!isDuplicateKeyError(e)) throw e;
    const again = await requestByKey(input.key);
    if (again && again.saleId === input.saleId && again.action === input.action) return again;
    throw new TRPCError({ code: "CONFLICT", message: "Esta venta ya tiene una solicitud pendiente" });
  }
  return (await requestByKey(input.key))!;
}

export async function listReturnRequests(o: { status?: ReturnRequest["status"]; registerIds?: number[] | null }): Promise<ReturnRequest[]> {
  const list = await rows(sql`${SELECT_REQ} WHERE 1 = 1 ${o.status ? sql`AND q.status = ${o.status}` : sql``} ORDER BY q.id DESC LIMIT 200`);
  return list.map(toRequest).filter((r) => !o.registerIds || o.registerIds.includes(r.registerId));
}

export type ReturnRequestView = ReturnRequest & {
  /** Puede aprobarla o rechazarla ahora. */
  canDecide: boolean;
  /** Por qué no, si está pendiente y no puede. */
  blockedReason: string | null;
};

/**
 * Cada cual ve las suyas. Quien autoriza ve además las de otros, solo de cajas a las que tiene acceso hoy.
 */
export async function returnRequestsFor(user: Actor, status?: ReturnRequest["status"]): Promise<ReturnRequestView[]> {
  const denials = new Map<number, Promise<string | null>>();
  const denialOf = (sessionId: number) => {
    let d = denials.get(sessionId);
    if (!d) denials.set(sessionId, (d = sessionDenial(sessionId, user)));
    return d;
  };
  const out: ReturnRequestView[] = [];
  for (const r of await listReturnRequests({ status })) {
    const own = r.requestedBy === user.id;
    const authorizer = await canAuthorizeReturns(r.registerId, user);
    const denial = authorizer ? await denialOf(r.sessionId) : null;
    if (!own && (!authorizer || denial)) continue;
    const blockedReason = r.status !== "pending" ? null
      : !authorizer ? "Pendiente de que la autorice un supervisor."
      : denial ?? (own ? "La tiene que autorizar otra persona." : null);
    out.push({ ...r, canDecide: r.status === "pending" && !blockedReason, blockedReason });
  }
  return out;
}

/**
 * Decide una solicitud. Aprobarla la ejecuta (venta anulada o devuelta, con su reposición y la contabilidad como en el
 * Control diario). Repetir la misma decisión devuelve el resultado; nadie decide su propia solicitud.
 */
export async function decideReturn(input: { id: number; approve: boolean; notes?: string }, user: Actor): Promise<ReturnRequest> {
  await assertReturnsFeature();
  const req = await requestById(input.id);
  if (!req) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitud no encontrada" });
  if (!(await canAuthorizeReturns(req.registerId, user))) throw new TRPCError({ code: "FORBIDDEN", message: "No puedes autorizar devoluciones ni anulaciones de esta caja" });
  // El permiso no basta: hace falta acceso vigente a la caja (se le puede haber retirado con la solicitud pendiente)
  await assertReturnSessionAccess(req.sessionId, user);
  const target = input.approve ? "approved" : "rejected";
  if (req.status !== "pending") {
    if (req.status === target) {
      // Si la primera ejecución se quedó a medias, se completa (todos los pasos son idempotentes)
      if (target === "approved") await executeApprovedReturn(req, user);
      return (await requestById(input.id))!;
    }
    throw new TRPCError({ code: "CONFLICT", message: "Esta solicitud ya está resuelta" });
  }
  if (req.requestedBy === user.id) throw new TRPCError({ code: "FORBIDDEN", message: "La solicitud la tiene que autorizar otra persona" });
  // Se reclama la solicitud (pending → decidida): dos supervisores a la vez no la ejecutan dos veces
  const [res] = (await db.execute(sql`UPDATE tpv_return_requests SET status = ${target}, decided_by = ${user.id}, decided_by_name = ${actorName(user)}, decision_notes = ${input.notes ?? null}, decided_at = ${Date.now()}, pending_key = NULL
    WHERE id = ${input.id} AND status = 'pending'`)) as unknown as [{ affectedRows?: number }];
  if (Number(res?.affectedRows ?? 0) !== 1) {
    const now = await requestById(input.id);
    if (now?.status === target) return now;
    throw new TRPCError({ code: "CONFLICT", message: "Esta solicitud ya está resuelta" });
  }
  if (input.approve) await executeApprovedReturn(req, user);
  return (await requestById(input.id))!;
}

/**
 * Ejecuta una devolución o anulación aprobada (idempotente: se puede repetir si se quedó a medias):
 *  - la venta pasa a anulada o devuelta con su contabilidad, existencias y puntos (cancelTpvSale, una sola vez);
 *  - lo cobrado en efectivo sale de la caja: con la caja de la venta aún abierta, una salida de tipo «devolución»
 *    (clave `dev-<id>`); con la caja ya cerrada, una corrección de salida reflejada en la caja contable.
 */
async function executeApprovedReturn(req: ReturnRequest, user: Actor): Promise<void> {
  const [sale] = await db.select({ status: tpvSales.status, ticketNumber: tpvSales.ticketNumber }).from(tpvSales).where(eq(tpvSales.id, req.saleId));
  const target = req.action === "refund" ? "refunded" : "cancelled";
  if (sale?.status === "paid" || sale?.status === target) await cancelTpvSale(req.saleId, { id: user.id, name: actorName(user) }, target);
  const [cash] = (await db.execute(sql`SELECT COALESCE(SUM(amount_tsp), 0) AS c FROM tpv_sale_payments WHERE saleId = ${req.saleId} AND method_tsp = 'cash' AND status_tsp = 'completed'`)) as unknown as [Array<{ c: string | number }>];
  const cashCents = Math.round(Number(cash?.[0]?.c ?? 0) * 100);
  if (cashCents <= 0) return;
  const key = `dev-${req.id}`;
  const reason = `Devolución del ticket ${sale?.ticketNumber ?? req.saleId} (autorizada por ${actorName(user) ?? "supervisor"})`;
  const [session] = await db.select({ status: cashSessions.status }).from(cashSessions).where(eq(cashSessions.id, req.sessionId));
  if (session?.status === "open") {
    const [done] = await rows(sql`SELECT id FROM cash_movements WHERE idempotency_key = ${key}`);
    if (done) return;
    const accounting = await cashKindsInUse();
    try {
      await db.transaction(async (tx) => {
        const [locked] = await tx.select({ status: cashSessions.status }).from(cashSessions).where(eq(cashSessions.id, req.sessionId)).for("update");
        if (locked?.status !== "open") throw new Error("cerrada");
        const [res] = (await tx.execute(sql`INSERT INTO cash_movements (sessionId, type_cm, amount, reason, cashierName, createdAt, idempotency_key)
          VALUES (${req.sessionId}, 'out', ${(cashCents / 100).toFixed(2)}, ${reason.slice(0, 300)}, ${actorName(user)}, ${Date.now()}, ${key})`)) as unknown as [{ insertId: number }];
        if (accounting) await recordCashMovementKind(tx, Number(res.insertId), "devolucion");
      });
      return;
    } catch (e) {
      if (isDuplicateKeyError(e)) return;
      if (!(e instanceof Error && e.message === "cerrada")) throw e;
    }
  }
  const correction = await addCorrection({ sessionId: req.sessionId, kind: "cash_out", amount: cashCents / 100, reason, key, userId: user.id, userName: actorName(user) });
  await postCorrectionToTreasury(correction).catch(() => null);
}

// ─── Enterprise: supervisión centralizada e informes consolidados ────────────

export interface SiteOverview {
  siteId: string;
  siteName: string;
  registers: Array<{ id: number; name: string; isActive: boolean; openSession: { id: number; cashierName: string; openedAt: number } | null }>;
  todaySales: number;
  todayTickets: number;
  pendingReturns: number;
  closuresWithDifference: number;
}

/** Todas las cajas de todos los establecimientos, en directo (Enterprise). */
export async function supervisionOverview(own: SiteRestriction = null): Promise<{ day: string; sites: SiteOverview[] }> {
  const sites = await companySites();
  const regs = await db.select().from(cashRegisters);
  const open = await db.select({ id: cashSessions.id, registerId: cashSessions.registerId, cashierName: cashSessions.cashierName, openedAt: cashSessions.openedAt }).from(cashSessions).where(eq(cashSessions.status, "open"));
  const company = await companyCutoff();
  const day = await registerOperationalDay(Date.now(), null, company);
  const since = Date.now() - 2 * 86_400_000;
  const recent = await db.select({ id: cashSessions.id, registerId: cashSessions.registerId, openedAt: cashSessions.openedAt }).from(cashSessions).where(and(gte(cashSessions.openedAt, since), own ? siteRestrictionSql(cashSessions.siteId, own) : undefined));
  const pending = await rows(sql`SELECT register_id, COUNT(*) AS n FROM tpv_return_requests WHERE status = 'pending' GROUP BY register_id`);
  const diffs = await rows(sql`SELECT s.registerId AS register_id, COUNT(*) AS n FROM fin_cash_closures c JOIN cash_sessions s ON s.id = c.source_entity_id
    WHERE c.source_entity_type = 'tpv_session' AND c.status_fcc = 'difference' ${own ? sql`AND ${siteRestrictionSql(sql`s.site_id`, own)}` : sql``} GROUP BY s.registerId`).catch(() => [] as Row[]);
  const regById = new Map(regs.map((r) => [r.id, r]));
  const todaySessions: number[] = [];
  for (const s of recent) {
    const reg = regById.get(s.registerId);
    if (reg && (await registerOperationalDay(Number(s.openedAt), reg.cutoffTime ?? null, company)) === day) todaySessions.push(s.id);
  }
  const sales = todaySessions.length
    ? await db.select({ sessionId: tpvSales.sessionId, total: tpvSales.total }).from(tpvSales).where(and(inArray(tpvSales.sessionId, todaySessions), receivedSaleCondition(), eq(tpvSales.status, "paid")))
    : [];
  const sessionRegister = new Map(recent.map((s) => [s.id, s.registerId]));
  const siteOfReg = (id: number) => siteOfStored(regById.get(id)?.siteId ?? null, sites.primarySiteId);
  const out: SiteOverview[] = sites.sites.map((site) => ({ siteId: site.siteId, siteName: site.name, registers: [], todaySales: 0, todayTickets: 0, pendingReturns: 0, closuresWithDifference: 0 }));
  const bySite = (siteId: string) => out.find((o) => o.siteId === siteId) ?? out[0];
  for (const r of regs) {
    const s = open.find((o) => o.registerId === r.id);
    bySite(siteOfReg(r.id))?.registers.push({ id: r.id, name: r.name, isActive: r.isActive, openSession: s ? { id: s.id, cashierName: s.cashierName, openedAt: Number(s.openedAt) } : null });
  }
  for (const x of sales) {
    const site = bySite(siteOfReg(sessionRegister.get(x.sessionId) ?? 0));
    if (site) { site.todaySales += Number(x.total); site.todayTickets += 1; }
  }
  for (const p of pending) { const site = bySite(siteOfReg(Number(p.register_id))); if (site) site.pendingReturns += Number(p.n); }
  for (const d of diffs) { const site = bySite(siteOfReg(Number(d.register_id))); if (site) site.closuresWithDifference += Number(d.n); }
  for (const o of out) o.todaySales = Math.round(o.todaySales * 100) / 100;
  return { day, sites: out.filter((o) => (!own || own.siteIds.includes(o.siteId)) && (o.registers.length > 0 || o.todayTickets > 0)) };
}

/** Ventas, tickets y descuadres por establecimiento en un periodo (Enterprise). */
export async function consolidatedReport(dateFrom: string, dateTo: string, own: SiteRestriction = null): Promise<{ dateFrom: string; dateTo: string; sites: Array<{ siteId: string; siteName: string; tickets: number; total: number; sessions: number; difference: number }>; total: number; tickets: number }> {
  const from = Date.parse(`${dateFrom}T00:00:00Z`) - 86_400_000;
  const to = Date.parse(`${dateTo}T00:00:00Z`) + 2 * 86_400_000;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > 400 * 86_400_000 || dateFrom > dateTo) throw new TRPCError({ code: "BAD_REQUEST", message: "Periodo no válido (como mucho un año)" });
  const sites = await companySites();
  const regs = await db.select().from(cashRegisters);
  const regById = new Map(regs.map((r) => [r.id, r]));
  const company = await companyCutoff();
  const sessions = await db.select().from(cashSessions).where(and(gte(cashSessions.openedAt, from), lte(cashSessions.openedAt, to), own ? siteRestrictionSql(cashSessions.siteId, own) : undefined));
  const inRange: typeof sessions = [];
  for (const s of sessions) {
    const d = await registerOperationalDay(Number(s.openedAt), regById.get(s.registerId)?.cutoffTime ?? null, company);
    if (d >= dateFrom && d <= dateTo) inRange.push(s);
  }
  const sales = inRange.length ? await db.select({ sessionId: tpvSales.sessionId, total: tpvSales.total }).from(tpvSales).where(and(inArray(tpvSales.sessionId, inRange.map((s) => s.id)), receivedSaleCondition(), eq(tpvSales.status, "paid"))) : [];
  const out = new Map(sites.sites.map((s) => [s.siteId, { siteId: s.siteId, siteName: s.name, tickets: 0, total: 0, sessions: 0, difference: 0 }]));
  const siteOfSession = new Map(inRange.map((s) => [s.id, siteOfStored(s.siteId ?? null, sites.primarySiteId)]));
  const get = (id: string) => out.get(id) ?? out.get(sites.primarySiteId)!;
  for (const s of inRange) {
    const row = get(siteOfSession.get(s.id)!);
    row.sessions += 1;
    if (s.status === "closed") row.difference += Number(s.cashDifference ?? 0);
  }
  for (const x of sales) { const row = get(siteOfSession.get(x.sessionId)!); row.tickets += 1; row.total += Number(x.total); }
  const list = Array.from(out.values()).filter((r) => !own || own.siteIds.includes(r.siteId)).map((r) => ({ ...r, total: Math.round(r.total * 100) / 100, difference: Math.round(r.difference * 100) / 100 }));
  return { dateFrom, dateTo, sites: list, total: Math.round(list.reduce((a, r) => a + r.total, 0) * 100) / 100, tickets: list.reduce((a, r) => a + r.tickets, 0) };
}
