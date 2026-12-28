/**
 * Cobros que llegan sobre pedidos que ya no esperan pago: cuándo puede reactivarse uno anulado por abandono y cómo se deja
 * constancia (incidencia prioritaria) cuando no puede. Aquí NUNCA se cobra ni se devuelve dinero.
 *
 * El origen de una anulación se anota en `reservations.changes_log` (sin columnas nuevas). Solo se reactiva con una marca
 * POSITIVA de anulación automática: sin marca (anulaciones anteriores, caminos no identificados) se revisa a mano.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { reservations, transactions } from "../drizzle/schema";
import { getDb, logActivity } from "./db";
import { notifyOwner } from "./_core/notification";
import { getMerchantCode } from "./redsys";
import { inventoryTx, lockRevivalRooms, reclaimHoldForRevival } from "./inventoryHoldsDb";
import { assertStockAvailable, orderLineQuantity } from "./inventoryDb";
import { discountFromLog } from "./shopCheckoutRules";

export const CANCEL_AUTO_ABANDONED = "cancel_auto_abandono";
export const CANCEL_AUTO_STRIPE_EXPIRED = "cancel_auto_stripe_caducada";
export const CANCEL_BY_PERSON = "cancel_persona";
export const PAYMENT_INCIDENT = "cobro_no_aplicado";

const AUTO_CANCELS: readonly string[] = [CANCEL_AUTO_ABANDONED, CANCEL_AUTO_STRIPE_EXPIRED];
const PERSON_CHANGES: readonly string[] = ["status_change", "bulk_status_change", "date_change"];

export const INCIDENT_REASONS = {
  anulada_por_persona: "Cobro sobre una reserva anulada por una persona",
  origen_desconocido: "Cobro sobre una reserva anulada sin origen registrado",
  ya_cobrado_antes: "Cobro nuevo sobre una reserva anulada que ya estaba cobrada",
  solicitud_de_anulacion: "Cobro sobre una reserva con solicitud de anulación",
  intervencion_posterior: "Cobro sobre una reserva modificada después de anularse",
  reembolso_o_disputa: "Cobro sobre una reserva con reembolso o disputa",
  presupuesto: "Cobro sobre la reserva anulada de un presupuesto",
  importe_no_coincide: "El importe cobrado no coincide con el del pedido",
  comercio_o_moneda: "El comercio o la moneda del cobro no coinciden",
  servicio_pasado: "Cobro de un servicio cuya fecha ya ha pasado",
  sin_disponibilidad: "Cobro sin disponibilidad: no quedan plazas",
  sin_existencias: "Cobro sin existencias del artículo",
  linea_anulada: "Cobro de un pedido con una línea anulada",
  reserva_no_pendiente: "Cobro sobre un pedido que constaba como no pagado",
  cobro_duplicado: "Posible segundo cobro de un pedido ya pagado",
} as const;
export type IncidentReason = keyof typeof INCIDENT_REASONS;

export interface BankNotice {
  merchantOrder: string;
  provider: "redsys" | "stripe";
  /** Céntimos cobrados. */
  amount: number;
  responseCode: string;
  rawData: unknown;
}

type Row = typeof reservations.$inferSelect;
type LogEntry = { ts: number; actor: string; action: string; reason?: string; opKey?: string; amountCents?: number; provider?: string };

const logOf = (r: { changesLog?: unknown }): LogEntry[] => (Array.isArray(r.changesLog) ? (r.changesLog as LogEntry[]) : []);

/** Añade una entrada al historial en la misma sentencia (sin leer y reescribir el JSON). */
export const appendLog = (entry: Record<string, unknown>) =>
  sql`JSON_ARRAY_APPEND(COALESCE(${reservations.changesLog}, JSON_ARRAY()), '$', CAST(${JSON.stringify(entry)} AS JSON))`;

export const cancelEntry = (action: string, actor: string, via?: string) => ({ ts: Date.now(), actor, action, ...(via ? { reason: via } : {}) });

/** Identificador de la operación bancaria: un reenvío del mismo aviso lo repite; un cargo nuevo, no. */
export function bankOperationId(raw: unknown): string | null {
  let o = raw;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  const d = (o ?? {}) as Record<string, unknown>;
  if (d.provider === "stripe") {
    const ref = d.payment_intent || d.session;
    return ref ? `stripe:${String(ref)}` : null;
  }
  const code = String(d.Ds_AuthorisationCode ?? "").trim();
  return code ? `redsys:${code}` : null;
}

/** Clave de la incidencia de un aviso: una por operación bancaria. */
export const incidentKey = (n: BankNotice) => bankOperationId(n.rawData) ?? `${n.provider}:${n.amount}:${n.responseCode}`;

/** Motivo de la incidencia que este aviso ya dejó en el pedido (y por la que ya se avisó), si la hay. */
export function recordedIncident(rows: Array<{ changesLog?: unknown }>, notice: BankNotice): IncidentReason | null {
  const key = incidentKey(notice);
  const entry = rows.flatMap(logOf).find((e) => e?.action === PAYMENT_INCIDENT && e.opKey === key);
  return (entry?.reason as IncidentReason | undefined) ?? null;
}

/** ¿Es este el cargo con el que el pedido ya se cobró (aunque después se anulara)? */
export function chargeAlreadyApplied(rows: Array<{ paidAt?: unknown; redsysResponse?: string | null }>, notice: BankNotice): boolean {
  const op = bankOperationId(notice.rawData);
  return !!op && rows.some((r) => r.paidAt && bankOperationId(r.redsysResponse) === op);
}

/** Importe que se pidió cobrar por estas líneas: el del código de descuento si lo hubo; si no, la suma. */
function expectedCents(rows: Row[]): number {
  const d = rows.map((r) => discountFromLog(r.changesLog)).find(Boolean);
  return d ? d.finalCents : rows.reduce((s, r) => s + (r.amountTotal ?? 0), 0);
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

/** ¿Algo impide reactivar estas líneas anuladas? (puro; la disponibilidad se comprueba aparte, dentro de la transacción) */
export function revivalBlock(rows: Row[], todayYmd = today()): IncidentReason | null {
  for (const r of rows) {
    const log = logOf(r);
    let last = -1;
    log.forEach((e, i) => {
      if (e?.action?.startsWith("cancel_")) last = i;
    });
    if (r.statusReservation === "ANULADA" || log[last]?.action === CANCEL_BY_PERSON) return "anulada_por_persona";
    if (r.paidAt || r.invoiceId) return "ya_cobrado_antes";
    if (r.cancellationRequestId) return "solicitud_de_anulacion";
    if (r.quoteId) return "presupuesto";
    if (log.some((e) => /^stripe_(refund|dispute)/.test(e?.action ?? ""))) return "reembolso_o_disputa";
    if (last < 0 || !AUTO_CANCELS.includes(log[last].action)) return "origen_desconocido";
    if (log.slice(last + 1).some((e) => PERSON_CHANGES.includes(e?.action))) return "intervencion_posterior";
    if (/^\d{4}-\d{2}-\d{2}$/.test(r.bookingDate ?? "") && r.bookingDate < todayYmd) return "servicio_pasado";
  }
  return null;
}

class Blocked extends Error {
  constructor(readonly reason: IncidentReason) {
    super(reason);
  }
}

export type RevivalOutcome = { status: "revived"; lines: number } | { status: "already_resolved" } | { status: "blocked"; reason: IncidentReason };

async function stockBlock(merchantOrder: string): Promise<IncidentReason | null> {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  try {
    const [lines] = (await d.execute(sql`SELECT id, product_id, product_name, people, pricing_type, units_booked, stock_variant_id FROM reservations
      WHERE merchant_order = ${merchantOrder} AND status = 'cancelled' AND stock_variant_id IS NOT NULL`)) as unknown as [Array<Record<string, any>>];
    await assertStockAvailable(lines.map((l) => ({ key: String(l.id), productId: Number(l.product_id), variantId: l.stock_variant_id, quantity: orderLineQuantity(l as any), name: String(l.product_name) })), null);
  } catch (e) {
    if (e instanceof TRPCError) return "sin_existencias";
    if (!/stock_variant_id/.test(String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message))) throw e;
  }
  return null;
}

/**
 * Reactiva un pedido anulado por abandono si TODAS sus líneas pueden: en una transacción con las líneas bloqueadas, se
 * vuelven a comprobar las condiciones y cada plaza se ocupa de nuevo solo si sigue libre. Si algo falla no cambia nada.
 * `notice` nulo = recuperación manual de un administrador (sin aviso bancario que contrastar).
 */
export async function reviveAbandonedOrder(
  merchantOrder: string,
  notice: BankNotice | null,
  now = Date.now(),
  /** Se ejecuta dentro de la transacción de la reactivación (anotar los efectos del cobro junto a él). */
  onRevived?: (tx: NonNullable<Awaited<ReturnType<typeof getDb>>>) => Promise<void>
): Promise<RevivalOutcome> {
  if (notice?.provider === "redsys") {
    const raw = (notice.rawData ?? {}) as Record<string, unknown>;
    if (String(raw.Ds_MerchantCode ?? "").trim() !== getMerchantCode().trim() || String(raw.Ds_Currency ?? "") !== "978") return { status: "blocked", reason: "comercio_o_moneda" };
  }
  const noStock = await stockBlock(merchantOrder);
  try {
    return await inventoryTx(async (exec) => {
      const tx = exec as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
      await lockRevivalRooms(exec, merchantOrder);
      const rows = await tx.select().from(reservations).where(eq(reservations.merchantOrder, merchantOrder)).orderBy(asc(reservations.id)).for("update");
      const cancelled = rows.filter((r) => r.status === "cancelled");
      if (!cancelled.length || rows.some((r) => r.status === "paid")) return { status: "already_resolved" as const };
      if (cancelled.length !== rows.length) throw new Blocked("reserva_no_pendiente");
      const block = revivalBlock(rows);
      if (block) throw new Blocked(block);
      const ids = rows.map((r) => r.id);
      const [refund] = await tx.select({ id: transactions.id }).from(transactions).where(and(inArray(transactions.reservationId, ids), eq(transactions.type, "reembolso"))).limit(1);
      if (refund) throw new Blocked("reembolso_o_disputa");
      const expected = expectedCents(rows);
      if (notice && notice.amount !== expected) throw new Blocked("importe_no_coincide");
      if (noStock) throw new Blocked(noStock);
      const total = rows.reduce((s, r) => s + (r.amountTotal ?? 0), 0);
      for (const r of rows) {
        await tx.update(reservations).set({
          status: "paid",
          amountPaid: notice ? notice.amount : total > 0 ? Math.round((expected * (r.amountTotal ?? 0)) / total) : r.amountTotal,
          paidAt: now,
          statusReservation: "CONFIRMADA",
          statusPayment: "PAGADO",
          ...(notice ? { redsysResponse: JSON.stringify(notice.rawData), redsysDsResponse: notice.responseCode } : {}),
          changesLog: appendLog({ ts: now, actor: notice ? "Sistema" : "Recuperación manual", action: "reactivada_por_cobro", ...(notice ? { opKey: bankOperationId(notice.rawData) } : {}) }),
          updatedAt: now,
        } as any).where(eq(reservations.id, r.id));
        // Ya marcada como pagada, para que la siguiente línea la cuente como ocupando sitio
        if (!(await reclaimHoldForRevival(exec, r.id, now))) throw new Blocked("sin_disponibilidad");
      }
      await onRevived?.(tx);
      return { status: "revived" as const, lines: rows.length };
    });
  } catch (e) {
    if (e instanceof Blocked) return { status: "blocked", reason: e.reason };
    throw e;
  }
}

export function incidentNotice(reference: string, reason: IncidentReason, amountCents: number, provider: string) {
  return {
    title: `Incidencia de cobro: ${INCIDENT_REASONS[reason].toLowerCase()} (${reference})`,
    content: [
      `${INCIDENT_REASONS[reason]}.`,
      `Pedido: ${reference}. Pasarela: ${provider === "stripe" ? "Stripe" : "Redsys"}. Importe del aviso: ${(amountCents / 100).toFixed(2).replace(".", ",")} €.`,
      "No se ha reactivado ni confirmado nada y no se ha devuelto el dinero. Comprueba el cargo en la pasarela y decide: devolverlo o atender el pedido a mano.",
    ].join("\n"),
  };
}

/**
 * Deja la incidencia en el historial de todas las líneas del pedido (una por operación bancaria: los reenvíos no la
 * repiten), en la actividad del CRM y avisa a la administración. Devuelve si era nueva. No toca estados ni importes.
 */
export async function recordPaymentIncident(notice: BankNotice, reason: IncidentReason): Promise<boolean> {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  const op = bankOperationId(notice.rawData);
  const opKey = incidentKey(notice);
  const rows = await d.transaction(async (tx) => {
    const locked = await tx.select().from(reservations).where(eq(reservations.merchantOrder, notice.merchantOrder)).orderBy(asc(reservations.id)).for("update");
    // Reenvío del aviso con el que ya se cobró (p. ej. cobrada y después anulada): no es un cargo nuevo
    if (op && locked.some((r) => r.paidAt && bankOperationId(r.redsysResponse) === op)) return null;
    if (!locked.length || locked.some((r) => logOf(r).some((e) => e?.action === PAYMENT_INCIDENT && e.opKey === opKey))) return null;
    const now = Date.now();
    await tx.update(reservations).set({
      changesLog: appendLog({ ts: now, actor: "Sistema", action: PAYMENT_INCIDENT, reason, opKey, amountCents: notice.amount, provider: notice.provider, responseCode: notice.responseCode }),
      updatedAt: now,
    } as any).where(eq(reservations.merchantOrder, notice.merchantOrder));
    return locked;
  });
  if (!rows) return false;
  console.error(`[Cobros] ${INCIDENT_REASONS[reason]} — pedido ${notice.merchantOrder} (${notice.provider}): revisión manual`);
  await logActivity("reservation", rows[0].id, PAYMENT_INCIDENT, null, "Sistema", { merchantOrder: notice.merchantOrder, reason, amountCents: notice.amount, provider: notice.provider }).catch(() => undefined);
  try {
    await notifyOwner(incidentNotice(notice.merchantOrder, reason, notice.amount, notice.provider));
  } catch (e) {
    console.error("[Cobros] No se pudo avisar de la incidencia:", (e as Error).message);
  }
  return true;
}

/**
 * Pedido ya pagado que recibe un aviso de OTRA operación bancaria (segundo cargo): incidencia. Un reenvío del mismo aviso,
 * o un aviso sin identificador con el que comparar, no lo es.
 */
export async function flagSecondCharge(rows: Array<{ status?: string | null; redsysResponse?: string | null }>, notice: BankNotice): Promise<void> {
  const op = bankOperationId(notice.rawData);
  if (!op) return;
  const paid = rows.filter((r) => r.status === "paid");
  const known = paid.map((r) => bankOperationId(r.redsysResponse)).filter(Boolean);
  if (known.includes(op)) return;
  // Con respuesta guardada pero sin identificador no se puede comparar
  if (!known.length && paid.some((r) => r.redsysResponse)) return;
  await recordPaymentIncident(notice, "cobro_duplicado");
}
