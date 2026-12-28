/**
 * Cobros con incidencia de la empresa en curso, para su administración: reúne lo anotado en el libro de efectos, en la
 * bandeja de avisos y en las reservas (guarda de pedidos anulados). Solo lee; no cobra, devuelve ni reintenta nada.
 * La base es la de la empresa, así que no puede verse nada de otra.
 */
import { sql } from "drizzle-orm";
import { companyName } from "../tenantBrand";
import { INCIDENT_REASONS, PAYMENT_INCIDENT, type IncidentReason } from "../paymentRevival";
import { defaultDb, isMissingTable, rowsOf, ALERT_AT_ATTEMPT } from "./common";

export type IncidentType = "charged_without_service" | "double_charge" | "charge_on_cancelled" | "step_failed" | "unknown_result" | "mail_blocked" | "retrying";

/** Orden de atención: primero cobrado sin servicio, segundo cargo y cobro sobre anulado. */
const PRIORITY: Record<IncidentType, number> = {
  charged_without_service: 1,
  double_charge: 2,
  charge_on_cancelled: 3,
  step_failed: 4,
  unknown_result: 5,
  mail_blocked: 6,
  retrying: 7,
};

export interface PaymentIncidentItem {
  id: string;
  source: "effect" | "notice" | "reservation" | "checkout";
  sourceId: number;
  company: string;
  /** Milisegundos. */
  date: number;
  order: string;
  amountCents: number | null;
  gateway: "redsys" | "stripe" | null;
  type: IncidentType;
  priority: number;
  state: "failed" | "unknown" | "blocked" | "pending" | "review" | "open";
  attempts: number | null;
  lastError: string | null;
  /** Paso o motivo concreto (clase del efecto o motivo de la guarda). */
  detail: string | null;
}

const BY_REASON: Partial<Record<IncidentReason, IncidentType>> = {
  cobro_duplicado: "double_charge",
  anulada_por_persona: "charge_on_cancelled",
  origen_desconocido: "charge_on_cancelled",
  intervencion_posterior: "charge_on_cancelled",
  solicitud_de_anulacion: "charge_on_cancelled",
  presupuesto: "charge_on_cancelled",
  linea_anulada: "charge_on_cancelled",
};

const typeFromText = (text: string): IncidentType => (/segundo cobro|duplicad/i.test(text) ? "double_charge" : /anulad/i.test(text) ? "charge_on_cancelled" : "charged_without_service");

async function optional<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch (e) {
    // Sin la 0119 o sin el módulo: esa fuente no aporta nada
    if (isMissingTable(e) || /PaymentsSchemaMissing|Unknown column/.test(String((e as Error).name) + String((e as Error).message))) return [];
    throw e;
  }
}

type Row = Record<string, any>;
const query = async (q: ReturnType<typeof sql>) => rowsOf<Row>(await defaultDb(), q);
const gatewayOf = (response: unknown): "redsys" | "stripe" => (/"provider"\s*:\s*"stripe"/.test(String(response ?? "")) ? "stripe" : "redsys");
const cents = (euros: unknown) => (euros == null ? null : Math.round(Number(euros) * 100));

/** Importe y pasarela del pedido, presupuesto, reserva de restaurante o aportación del efecto. */
async function subjectInfo(type: string, id: string): Promise<{ order: string; amountCents: number | null; gateway: "redsys" | "stripe" | null }> {
  const none = { order: id, amountCents: null, gateway: null };
  const [found] = await optional(async () => {
    if (type === "order") {
      const rows = await query(sql`SELECT amount_paid, redsys_response FROM reservations WHERE merchant_order = ${id}`);
      return rows.length ? [{ order: id, amountCents: rows.reduce((s, r) => s + Number(r.amount_paid ?? 0), 0), gateway: gatewayOf(rows[0].redsys_response) }] : [];
    }
    if (type === "quote") {
      const [r] = await query(sql`SELECT quoteNumber, total, paymentMethod, redsysOrderId FROM quotes WHERE id = ${Number(id)}`);
      return r ? [{ order: String(r.quoteNumber), amountCents: cents(r.total), gateway: r.redsysOrderId ? ("redsys" as const) : ("stripe" as const) }] : [];
    }
    if (type === "restaurant") {
      const [r] = await query(sql`SELECT locator, depositAmount FROM restaurant_bookings WHERE merchantOrder = ${id}`);
      return r ? [{ order: `${r.locator} (${id})`, amountCents: cents(r.depositAmount), gateway: "redsys" as const }] : [];
    }
    const [c] = await query(sql`SELECT amount_cents FROM voluntary_contributions WHERE reference = ${id}`);
    const [m] = c ? [c] : await query(sql`SELECT amount_cents FROM contribution_subscriptions WHERE reference = ${id}`);
    return m ? [{ order: id, amountCents: Number(m.amount_cents), gateway: "stripe" as const }] : [];
  });
  return found ?? none;
}

async function fromEffects(company: string, limit: number): Promise<PaymentIncidentItem[]> {
  const rows = await optional(() =>
    query(sql`SELECT id, kind, subject_type, subject_id, status, attempts, last_error, updated_at FROM post_payment_effects
      WHERE status IN ('failed','unknown') OR (status = 'skipped' AND last_error LIKE 'bloqueado:%') OR (status = 'pending' AND attempts >= ${ALERT_AT_ATTEMPT})
      ORDER BY id DESC LIMIT ${limit}`),
  );
  const out: PaymentIncidentItem[] = [];
  const cache = new Map<string, ReturnType<typeof subjectInfo>>();
  for (const r of rows) {
    const kind = String(r.kind);
    const state = r.status === "skipped" ? "blocked" : (r.status as "failed" | "unknown" | "pending");
    const type: IncidentType =
      kind === "double_charge" ? "double_charge"
        : kind === "unmatched_charge" ? "charged_without_service"
          : state === "blocked" ? "mail_blocked"
            : state === "unknown" ? "unknown_result"
              : state === "pending" ? "retrying"
                : kind === "resv_booking" || kind === "quote_order" ? "charged_without_service"
                  : "step_failed";
    const key = `${r.subject_type}:${r.subject_id}`;
    if (!cache.has(key)) cache.set(key, subjectInfo(String(r.subject_type), String(r.subject_id)));
    out.push({
      id: `effect:${r.id}`, source: "effect", sourceId: Number(r.id), company, date: Number(r.updated_at), ...(await cache.get(key)!),
      type, priority: PRIORITY[type], state, attempts: Number(r.attempts), lastError: r.last_error ?? null, detail: kind,
    });
  }
  return out;
}

async function fromNotices(company: string, limit: number): Promise<PaymentIncidentItem[]> {
  const rows = await optional(() =>
    query(sql`SELECT id, route, merchant_order, authorized, amount_cents, status, attempts, last_error, received_at FROM payment_notifications
      WHERE status IN ('review','failed') OR (status = 'pending' AND attempts >= ${ALERT_AT_ATTEMPT}) ORDER BY id DESC LIMIT ${limit}`),
  );
  return rows.map((r) => {
    const type: IncidentType = !Number(r.authorized) ? "step_failed" : r.status === "pending" ? "retrying" : typeFromText(String(r.last_error ?? ""));
    return {
      id: `notice:${r.id}`, source: "notice" as const, sourceId: Number(r.id), company, date: Number(r.received_at), order: String(r.merchant_order),
      amountCents: Number(r.amount_cents), gateway: "redsys" as const, type, priority: PRIORITY[type], state: r.status as "review" | "failed" | "pending",
      attempts: Number(r.attempts), lastError: r.last_error ?? null, detail: String(r.route),
    };
  });
}

async function fromReservations(company: string, limit: number): Promise<PaymentIncidentItem[]> {
  const rows = await optional(() =>
    query(sql`SELECT id, merchant_order, changes_log FROM reservations
      WHERE JSON_SEARCH(changes_log, 'one', ${PAYMENT_INCIDENT}, NULL, '$[*].action') IS NOT NULL ORDER BY id DESC LIMIT ${limit}`),
  );
  const out = new Map<string, PaymentIncidentItem>();
  for (const r of rows) {
    const log = (typeof r.changes_log === "string" ? JSON.parse(r.changes_log) : r.changes_log) as Array<{ ts: number; action: string; reason?: IncidentReason; opKey?: string; amountCents?: number; provider?: string }>;
    for (const e of log ?? []) {
      if (e?.action !== PAYMENT_INCIDENT) continue;
      const key = `${r.merchant_order}:${e.opKey ?? e.ts}`;
      if (out.has(key)) continue;
      const type = BY_REASON[e.reason as IncidentReason] ?? "charged_without_service";
      out.set(key, {
        id: `reservation:${r.id}:${e.opKey ?? e.ts}`, source: "reservation", sourceId: Number(r.id), company, date: Number(e.ts), order: String(r.merchant_order),
        amountCents: e.amountCents ?? null, gateway: e.provider === "stripe" ? "stripe" : "redsys", type, priority: PRIORITY[type], state: "open",
        attempts: null, lastError: e.reason ? INCIDENT_REASONS[e.reason] ?? e.reason : null, detail: e.reason ?? null,
      });
    }
  }
  // Depósitos de restaurante sobre reservas anuladas
  const restaurant = await optional(() =>
    query(sql`SELECT l.id, b.merchantOrder, b.locator, b.depositAmount, l.createdAt, l.details FROM restaurant_booking_logs l
      JOIN restaurant_bookings b ON b.id = l.bookingId WHERE l.action = ${PAYMENT_INCIDENT} ORDER BY l.id DESC LIMIT ${limit}`),
  );
  for (const r of restaurant) {
    out.set(`rest:${r.id}`, {
      id: `restaurant:${r.id}`, source: "reservation", sourceId: Number(r.id), company, date: new Date(r.createdAt).getTime(), order: `${r.locator} (${r.merchantOrder})`,
      amountCents: cents(r.depositAmount), gateway: "redsys", type: "charge_on_cancelled", priority: PRIORITY.charge_on_cancelled, state: "open",
      attempts: null, lastError: r.details ?? null, detail: "anulada_por_persona",
    });
  }
  return Array.from(out.values());
}

/**
 * Aportaciones con dos o más sesiones de Stripe cobradas (segundo cobro real). Sale de los propios registros económicos, así
 * que se ve también sin la 0119. El importe es lo cobrado de más.
 */
async function fromCheckouts(company: string, limit: number): Promise<PaymentIncidentItem[]> {
  const rows = await optional(() =>
    query(sql`SELECT MIN(created_at) AS id, merchant_order, SUM(amount_cents) - MIN(amount_cents) AS extra, MAX(paid_at) AS paid_at, COUNT(*) AS n FROM payment_checkouts
      WHERE status = 'paid' AND kind IN ('contribution', 'contribution_subscription') AND merchant_order IS NOT NULL
      GROUP BY mode, merchant_order HAVING COUNT(*) > 1 ORDER BY paid_at DESC LIMIT ${limit}`),
  );
  return rows.map((r) => ({
    id: `checkout:${r.merchant_order}`, source: "checkout" as const, sourceId: Number(r.id) % 100_000_000, company, date: Number(r.paid_at), order: String(r.merchant_order),
    amountCents: Number(r.extra), gateway: "stripe" as const, type: "double_charge" as const, priority: PRIORITY.double_charge, state: "open" as const,
    attempts: null, lastError: `${r.n} sesiones de pago cobradas para la misma aportación`, detail: "contribution",
  }));
}

/** Avisos, efectos y dobles cargos que necesitan una persona, sin las incidencias que ya constan en la reserva. */
export async function listLedgerIncidents(limit = 200): Promise<PaymentIncidentItem[]> {
  const company = companyName();
  const effects = await fromEffects(company, limit);
  const flagged = new Set(effects.filter((e) => e.type === "double_charge").map((e) => e.order));
  return [...effects, ...(await fromNotices(company, limit)), ...(await fromCheckouts(company, limit)).filter((c) => !flagged.has(c.order))];
}

export async function listPaymentIncidents(limit = 200): Promise<PaymentIncidentItem[]> {
  const n = Math.min(Math.max(limit, 1), 500);
  const reservations = await fromReservations(companyName(), n);
  const recorded = new Set(reservations.map((i) => `${i.order}|${i.type}`));
  // El aviso apartado y la marca en la reserva cuentan el mismo hecho: se muestra una vez
  const rest = (await listLedgerIncidents(n)).filter((i) => !(i.source === "notice" && recorded.has(`${i.order}|${i.type}`)));
  return [...reservations, ...rest].sort((a, b) => a.priority - b.priority || b.date - a.date).slice(0, n);
}
