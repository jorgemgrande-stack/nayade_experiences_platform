/**
 * Bandeja de avisos de Redsys (tienda y reserva): el aviso firmado se guarda ANTES de contestar OK y se procesa con la
 * misma función de siempre (`applyPaymentResult`). Lo que se corte lo retoma el barrido (`sweepJob.ts`).
 *
 * Con la recuperación apagada o sin las tablas, `receiveRedsysNotice` responde `passthrough` y la ruta hace lo de siempre.
 * Nada de aquí llama a Redsys, cobra ni devuelve.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { validateRedsysNotification, getMerchantCode, getMerchantTerminal, type RedsysNotification, type RedsysNotificationData } from "../redsys";
import { getAllReservationsByMerchantOrder } from "../db";
import { notifyOwner } from "../_core/notification";
import { opsLog } from "../_core/ops/log";
import { chargeAlreadyApplied, INCIDENT_REASONS, recordedIncident, recordPaymentIncident, type BankNotice } from "../paymentRevival";
import { paymentRecoveryEnabled, rowsOf, defaultDb, errorText, isMissingTable, mailCutoff, newClaimToken, requireRecoveryTables, withHeartbeat, ALERT_AT_ATTEMPT, LEASE_MS, type DbProvider } from "./common";
import { MAIL_DEADLINE_MS } from "./ledger";
import { notificationStore, type NewNotification, type NotificationRoute, type NotificationRow, type NotificationStore } from "./notificationStore";
import type { PaymentResult } from "../redsysRoutes";

/** Redsys en modo síncrono espera unos 10 s: si no se ha podido guardar antes, se contesta error. */
export const RECEIVE_TIMEOUT_MS = 4_000;

/** Lo que la ruta aporta: aplicar el resultado y saber si el pedido quedó a medias. */
export interface PaymentProcessor {
  apply(result: PaymentResult): Promise<void>;
  effectsPending(rows: Awaited<ReturnType<typeof getAllReservationsByMerchantOrder>>): Promise<boolean>;
  /** Depósito de restaurante. */
  applyRestaurant?(result: PaymentResult): Promise<unknown>;
}

export interface InboxOptions {
  db?: DbProvider;
  now?: () => number;
  timeoutMs?: number;
  leaseMs?: number;
  route?: NotificationRoute;
}

export type ReceivedNotice =
  | { action: "passthrough" }
  /** No se pudo guardar: contestar error para que Redsys pueda reenviarlo. */
  | { action: "unavailable" }
  /** Guardado, pero no toca procesarlo ahora (repetido o apartado para revisión). Contestar OK. */
  | { action: "skip"; reason: string }
  | { action: "process"; process(processor: PaymentProcessor): Promise<void> };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const field = (raw: Record<string, string>, name: string) => String(raw[name] ?? raw[name.toUpperCase()] ?? "").trim();

export function noticeFrom(merchantParameters: string, signature: string, version: string, result: RedsysNotificationData, route: NotificationRoute = "shop"): NewNotification {
  const raw = result.rawData;
  const currency = field(raw, "Ds_Currency");
  const authCode = result.authCode.trim();
  const when = `${field(raw, "Ds_Date")} ${field(raw, "Ds_Hour")}`;
  // La operación bancaria: comercio, terminal, pedido, tipo, importe, moneda y su resultado. Un segundo cobro real del
  // mismo pedido trae otro código de autorización.
  const operation = [field(raw, "Ds_MerchantCode"), String(Number(field(raw, "Ds_Terminal") || 0)), result.merchantOrder, field(raw, "Ds_TransactionType"), String(result.amount), currency,
    result.isAuthorized ? `ok|${authCode && authCode !== "++++++" ? authCode : when}` : `ko|${result.responseCode}|${when}`];
  return {
    provider: "redsys",
    route,
    merchantOrder: result.merchantOrder,
    // La firma admite base64 y base64url: el aviso es el mismo, así que solo cuentan los parámetros firmados
    fingerprint: sha(merchantParameters),
    operationKey: sha(operation.join("|")),
    authorized: result.isAuthorized,
    amountCents: Number.isFinite(result.amount) ? result.amount : 0,
    currency,
    responseCode: result.responseCode,
    authCode,
    payload: JSON.stringify({ Ds_SignatureVersion: version, Ds_MerchantParameters: merchantParameters, Ds_Signature: signature }),
  };
}

/** Lo que no cuadra con la cuenta de cobro de la empresa (la firma ya está comprobada). `null` = correcto. */
export function noticeProblem(result: RedsysNotificationData, account: { merchantCode: string; terminal: string }): string | null {
  const raw = result.rawData;
  const code = field(raw, "Ds_MerchantCode");
  const terminal = field(raw, "Ds_Terminal");
  const currency = field(raw, "Ds_Currency");
  const type = field(raw, "Ds_TransactionType");
  if (!/^[A-Za-z0-9]{4,12}$/.test(result.merchantOrder)) return "número de pedido no válido";
  if (account.merchantCode.trim() && code && code !== account.merchantCode.trim()) return "el comercio del aviso no es el de la empresa";
  if (terminal && Number(account.terminal) && Number(terminal) !== Number(account.terminal)) return "el terminal del aviso no es el de la empresa";
  if (currency && currency !== "978") return "moneda distinta de euros";
  if (type && type !== "0") return `tipo de operación ${type.slice(0, 4)} no esperado`;
  if (result.isAuthorized && !(Number.isInteger(result.amount) && result.amount > 0)) return "importe no válido";
  return null;
}

async function alertPerson(row: Pick<NotificationRow, "id" | "merchantOrder" | "authorized" | "amountCents">, status: string, reason: string): Promise<void> {
  opsLog("error", "PaymentRecovery", "needs_attention", { notificationId: row.id, order: row.merchantOrder, status, reason });
  if (!row.authorized) return;
  await Promise.resolve(
    notifyOwner({
      title: `Cobro pendiente de revisar: pedido ${row.merchantOrder}`,
      content: `Redsys confirmó un cobro de ${(row.amountCents / 100).toFixed(2)} € del pedido ${row.merchantOrder} que no está cerrado: ${reason}. No se ha devuelto ni repetido ningún cargo.`,
    }),
  ).catch(() => undefined);
}

const bankNotice = (r: RedsysNotificationData): BankNotice => ({ merchantOrder: r.merchantOrder, provider: "redsys", amount: r.amount, responseCode: r.responseCode, rawData: r.rawData });

/**
 * ¿Quedó el cobro reflejado en el pedido? Solo para avisos autorizados. `alerted`: la guarda de pedidos anulados
 * (paymentRevival) ya dejó la incidencia y avisó, así que aquí no se avisa otra vez.
 */
async function outcomeOf(row: NotificationRow, bank: BankNotice, processor: PaymentProcessor, db: DbProvider): Promise<{ review?: string; alerted?: boolean; retry?: string }> {
  const rows = await getAllReservationsByMerchantOrder(row.merchantOrder);
  if (!rows.length) return { review: "cobro sin reserva asociada" };
  const incident = recordedIncident(rows, bank);
  const asIncident = incident ? { review: INCIDENT_REASONS[incident] ?? incident, alerted: true } : null;
  const paid = rows.filter((r) => r.status === "paid");
  // Lo que falte de las líneas cobradas se completa antes de apartar el aviso (p. ej. carrito con una línea anulada)
  if (paid.length && (await processor.effectsPending(rows))) return { retry: "el pedido pagado no llegó a cerrarse (falta la factura)" };
  if (asIncident) return asIncident;
  const total = rows.reduce((s, r) => s + (r.amountTotal ?? 0), 0);
  if (row.amountCents > total) return { review: "el importe cobrado supera el del pedido" };
  // Cobrado con este mismo cargo y anulado después por el circuito de anulaciones: no queda nada que cerrar
  if (!paid.length && chargeAlreadyApplied(rows, bank)) return {};
  if (!paid.length) return { review: `cobrado sin confirmar el pedido (estado: ${rows[0].status})` };
  // Con presupuesto la función de siempre no rehace lo que falte: que no quede en silencio
  const quoteRows = paid.filter((r) => r.quoteId && !r.invoiceId);
  if (quoteRows.length) {
    const installments = await rowsOf(await db(), sql`SELECT id FROM payment_installments WHERE reservation_id = ${quoteRows[0].id} LIMIT 1`);
    if (!installments.length) return { review: "presupuesto cobrado sin factura" };
  }
  return {};
}

/** Depósito de restaurante: ¿consta cobrado y la reserva sigue en pie? */
async function restaurantOutcome(row: NotificationRow): Promise<{ review?: string; alerted?: boolean }> {
  const { getBookingByMerchantOrder } = await import("../restaurantsDb");
  const booking = await getBookingByMerchantOrder(row.merchantOrder);
  if (!booking) return { review: "cobro sin reserva de restaurante asociada" };
  if (booking.status === "cancelled") return { review: "cobro sobre una reserva de restaurante anulada", alerted: true };
  if (booking.paymentStatus !== "paid") return { review: `cobrado sin confirmar la reserva de restaurante (pago: ${booking.paymentStatus})` };
  return {};
}

export interface ProcessContext {
  store: NotificationStore;
  db: DbProvider;
  now: () => number;
  leaseMs: number;
}

/** Procesa un aviso ya reclamado con `token`. No lanza: lo que falle queda anotado en la fila. */
export async function processNotification(id: number, token: string, processor: PaymentProcessor, ctx: ProcessContext, opts: { retry: boolean; validated?: RedsysNotificationData }): Promise<"done" | "review" | "retry" | "failed" | "lost"> {
  let row: NotificationRow | null = null;
  try {
    row = await ctx.store.get(id);
    if (!row) return "lost";
    const review = async (reason: string, alerted = false) => {
      if (!(await ctx.store.finish(id, token, "review", ctx.now(), reason))) return "lost" as const;
      if (alerted) opsLog("error", "PaymentRecovery", "needs_attention", { notificationId: id, order: row!.merchantOrder, status: "review", reason });
      else await alertPerson(row!, "review", reason);
      return "review" as const;
    };
    let result = opts.validated;
    if (!result) {
      if (!row.payload) return await review("sin el contenido del aviso");
      result = validateRedsysNotification(JSON.parse(row.payload) as RedsysNotification);
      if (!result.isValid) return await review("la firma no valida con la clave actual del comercio");
      const problem = noticeProblem(result, { merchantCode: getMerchantCode(), terminal: getMerchantTerminal() });
      if (problem) return await review(problem);
    }
    const validated = result;
    const bank = bankNotice(validated);
    const restaurant = row.route === "restaurant";
    if (row.authorized && (await ctx.store.hasEarlierAuthorized(row))) {
      if (restaurant) return await review("segundo cobro de la misma reserva de restaurante");
      // La incidencia queda en la reserva y avisa una sola vez, como la de cualquier segundo cargo
      await recordPaymentIncident(bank, "cobro_duplicado");
      return await review("segundo cobro del mismo pedido", !!recordedIncident(await getAllReservationsByMerchantOrder(row.merchantOrder), bank));
    }
    const apply = restaurant ? processor.applyRestaurant : processor.apply;
    if (!apply) return await review("sin quien aplique este aviso");
    await withHeartbeat(
      () => ctx.store.renew(id, token, ctx.now(), ctx.leaseMs),
      ctx.leaseMs,
      () => mailCutoff.run(row!.receivedAt + MAIL_DEADLINE_MS, async () => void (await apply({ ...validated, provider: "redsys", retry: opts.retry }))),
    );
    if (row.authorized) {
      const out: Awaited<ReturnType<typeof outcomeOf>> = restaurant ? await restaurantOutcome(row) : await outcomeOf(row, bank, processor, ctx.db);
      if (out.review) return await review(out.review, out.alerted);
      if (out.retry) throw new Error(out.retry);
    }
    return (await ctx.store.finish(id, token, "done", ctx.now())) ? "done" : "lost";
  } catch (e) {
    console.error(`[PaymentRecovery] Aviso ${id} sin completar:`, errorText(e));
    try {
      if (!row) return "lost";
      const status = await ctx.store.fail(id, token, row.attempts, e, ctx.now());
      if (!status) return "lost";
      if (status === "failed" || row.attempts === ALERT_AT_ATTEMPT) await alertPerson(row, status, errorText(e));
      return status === "failed" ? "failed" : "retry";
    } catch (storeError) {
      // Base caída: la reserva caduca y el barrido lo retoma
      console.error(`[PaymentRecovery] No se pudo anotar el fallo del aviso ${id}:`, errorText(storeError));
      return "retry";
    }
  }
}

export async function receiveRedsysNotice(body: RedsysNotification, result: RedsysNotificationData, o: InboxOptions = {}): Promise<ReceivedNotice> {
  if (!paymentRecoveryEnabled()) return { action: "passthrough" };
  const db = o.db ?? defaultDb;
  const ctx: ProcessContext = { store: notificationStore(db), db, now: o.now ?? Date.now, leaseMs: o.leaseMs ?? LEASE_MS };
  let timer: NodeJS.Timeout | undefined;
  try {
    const save = async () => {
      await requireRecoveryTables(db);
      const notice = noticeFrom(body.Ds_MerchantParameters, body.Ds_Signature, body.Ds_SignatureVersion, result, o.route);
      const token = newClaimToken();
      const saved = await ctx.store.insertClaimed(notice, token, ctx.now(), ctx.leaseMs);
      return { saved, token, notice };
    };
    const { saved, token, notice } = await Promise.race([
      save(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("tiempo agotado guardando el aviso")), o.timeoutMs ?? RECEIVE_TIMEOUT_MS);
      }),
    ]);
    if (!saved.isNew) return { action: "skip", reason: `repetido (${saved.status})` };
    const problem = noticeProblem(result, { merchantCode: getMerchantCode(), terminal: getMerchantTerminal() });
    if (problem) {
      // Ya está guardado: si esto fallara, el barrido vuelve a validarlo
      await ctx.store.finish(saved.id, token, "review", ctx.now(), problem).then(
        () => alertPerson({ id: saved.id, merchantOrder: notice.merchantOrder, authorized: notice.authorized, amountCents: notice.amountCents }, "review", problem),
        (e) => console.error("[PaymentRecovery] No se pudo apartar el aviso:", errorText(e)),
      );
      return { action: "skip", reason: problem };
    }
    return { action: "process", process: async (processor) => void (await processNotification(saved.id, token, processor, ctx, { retry: false, validated: result })) };
  } catch (e) {
    if (isMissingTable(e)) {
      console.warn("[PaymentRecovery] Falta la migración 0119: el aviso se procesa sin bandeja");
      return { action: "passthrough" };
    }
    console.error("[PaymentRecovery] No se pudo guardar el aviso de Redsys:", errorText(e));
    return { action: "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Pedidos que la limpieza de abandonados no debe tocar: tienen un cobro autorizado sin cerrar. Vale también con la
 * recuperación apagada (desactivarla no puede dar por abandonado un cobro ya confirmado y guardado); sin tablas,
 * ninguno. Si la base falla, lanza: es preferible no cancelar nada en esa pasada.
 */
export async function ordersProtectedFromCleanup(orders: readonly string[], db: DbProvider = defaultDb): Promise<Set<string>> {
  if (!orders.length) return new Set();
  try {
    return await notificationStore(db).ordersWithUnsettledAuthorized(orders);
  } catch (e) {
    if (isMissingTable(e)) return new Set();
    throw e;
  }
}
