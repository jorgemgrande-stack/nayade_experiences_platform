/**
 * Centro de Control Diario — Backend
 *
 * Read-only aggregation of daily economic/operational data.
 * Sources: reservations (bookingDate), tpv_sales (serviceDate),
 *          tpv_sale_items, tpv_sale_payments.
 * Does NOT modify any existing table or flow.
 */

import { z } from "zod";
import { router, permissionProcedure } from "../_core/trpc";
import { assertSaleSiteAccess, tpvSiteFilters } from "../tpvSiteAccess";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import {
  reservations,
  tpvSales,
  tpvSaleItems,
  tpvSalePayments,
  transactions,
  invoices,
  cashMovements,
} from "../../drizzle/schema";
import { madridStartOfDayUtc, madridEndOfDayUtc } from "../utils/timezone";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { restockReservations, restockTpvSale } from "../inventoryDb";
import { reverseReservationPoints, reverseTpvSalePoints } from "../loyaltyDb";

const pool = legacyPool();
const db = legacyDb();

const dailyControlProc = permissionProcedure("accounting.daily_control", ["admin", "controler"]);

// ─── Helpers ────────────────────────────────────────────────────────────────

function offsetDate(date: string, days: number): string {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function p(v: string | null | undefined): number {
  return parseFloat(v ?? "0") || 0;
}

const CHANNEL_LABELS: Record<string, string> = {
  ONLINE_DIRECTO: "Ecommerce / Online",
  ONLINE_ASISTIDO: "Online asistido",
  VENTA_DELEGADA: "Venta delegada",
  TPV_FISICO: "TPV físico (reserva)",
  PARTNER: "Partner / Operador",
  MANUAL: "Manual / Admin",
  API: "API",
  web: "Web",
  crm: "CRM",
  telefono: "Teléfono",
  email: "Email",
  otro: "Otro",
  tpv: "TPV",
  groupon: "Groupon",
  tpv_module: "TPV (módulo caja)",
};

function channelLabel(ch: string | null | undefined): string {
  return CHANNEL_LABELS[ch ?? ""] ?? ch ?? "Desconocido";
}

const METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  other: "Otro",
};

// ─── Core function ───────────────────────────────────────────────────────────

/** `user` null = toda la empresa (avisos a la dirección); con usuario, lo de sus sedes. */
export async function getDailyControlCenter(date: string, user: { id: number; role: string } | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Formato de fecha inválido (YYYY-MM-DD)" });
  }

  const yesterday = offsetDate(date, -1);
  const own = await tpvSiteFilters(user);

  // Reservations auto-created by createSale are already counted via tpv_sales.
  // Exclude them from all reservations aggregations to avoid double-counting.
  const notLinkedToTpv = sql`${reservations.id} NOT IN (
  SELECT ${tpvSales.reservationId} FROM ${tpvSales}
  WHERE ${tpvSales.reservationId} IS NOT NULL
)`;

  const [
    resExecSum,         // 0  reservations executed today — aggregate
    tpvExecSum,         // 1  tpv_sales executed today — aggregate
    resByChannel,       // 2  reservations channel breakdown (exec today)
    resActivities,      // 3  reservations product breakdown (exec today)
    tpvActivities,      // 4  tpv_sale_items product breakdown (exec today)
    resList,            // 5  reservations list (exec today)
    tpvList,            // 6  tpv_sales list (exec today)
    tpvPayMethods,      // 7  tpv payment methods (exec today, completed)
    tpvCancelled,       // 8  tpv cancelled today
    resCancelled,       // 9  reservations cancelled today (exec date)
    yRes,               // 10 yesterday reservations exec
    yTpv,               // 11 yesterday tpv exec
    pendingPayAlert,    // 12 exec today + payment pending
    missingPhoneAlert,  // 13 exec today + no phone
  ] = await Promise.all([

    // 0 — reservations exec today summary
    db.select({
      count:      sql<number>`COUNT(*)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal}), 0)`,
      paidCents:  sql<string>`COALESCE(SUM(${reservations.amountPaid}), 0)`,
      people:     sql<string>`COALESCE(SUM(${reservations.people}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, date),
        sql`${reservations.status} NOT IN ('cancelled','failed')`,
        notLinkedToTpv,
      )
    ),

    // 1 — tpv exec today summary
    db.select({
      count:      sql<number>`COUNT(*)`,
      total:      sql<string>`COALESCE(SUM(${tpvSales.total}), 0)`,
      taxBase:    sql<string>`COALESCE(SUM(${tpvSales.taxBase}), 0)`,
      taxAmount:  sql<string>`COALESCE(SUM(${tpvSales.taxAmount}), 0)`,
      reavMargin: sql<string>`COALESCE(SUM(${tpvSales.reavMargin}), 0)`,
    }).from(tpvSales).where(
      and(
        eq(tpvSales.serviceDate, date),
        sql`${tpvSales.status} = 'paid'`,
        own.sale,
      )
    ),

    // 2 — reservations by channel (exec today)
    db.select({
      channel:    reservations.channel,
      count:      sql<number>`COUNT(*)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal}), 0)`,
      paidCents:  sql<string>`COALESCE(SUM(${reservations.amountPaid}), 0)`,
      people:     sql<string>`COALESCE(SUM(${reservations.people}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, date),
        sql`${reservations.status} NOT IN ('cancelled','failed')`,
        notLinkedToTpv,
      )
    ).groupBy(reservations.channel),

    // 3 — reservations by product (exec today)
    db.select({
      activity:   reservations.productName,
      count:      sql<number>`COUNT(*)`,
      people:     sql<string>`COALESCE(SUM(${reservations.people}), 0)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal}), 0)`,
      paidCents:  sql<string>`COALESCE(SUM(${reservations.amountPaid}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, date),
        sql`${reservations.status} NOT IN ('cancelled','failed')`,
        notLinkedToTpv,
      )
    ).groupBy(reservations.productName)
      .orderBy(sql`SUM(${reservations.amountTotal}) DESC`),

    // 4 — tpv items by product (exec today)
    db.select({
      activity:   tpvSaleItems.productName,
      count:      sql<number>`COUNT(DISTINCT ${tpvSaleItems.saleId})`,
      people:     sql<string>`COALESCE(SUM(${tpvSaleItems.participants}), 0)`,
      total:      sql<string>`COALESCE(SUM(${tpvSaleItems.subtotal}), 0)`,
      reavMargin: sql<string>`COALESCE(SUM(${tpvSaleItems.reavMargin}), 0)`,
      taxAmount:  sql<string>`COALESCE(SUM(${tpvSaleItems.taxAmount}), 0)`,
    }).from(tpvSaleItems)
      .innerJoin(tpvSales, eq(tpvSaleItems.saleId, tpvSales.id))
      .where(
        and(
          eq(tpvSales.serviceDate, date),
          sql`${tpvSales.status} = 'paid'`,
          own.sale,
        )
      )
      .groupBy(tpvSaleItems.productName)
      .orderBy(sql`SUM(${tpvSaleItems.subtotal}) DESC`),

    // 5 — reservations list (exec today, all statuses)
    db.select({
      id:                reservations.id,
      reservationNumber: reservations.reservationNumber,
      customerName:      reservations.customerName,
      customerPhone:     reservations.customerPhone,
      customerEmail:     reservations.customerEmail,
      channel:           reservations.channel,
      status:            reservations.status,
      statusReservation: reservations.statusReservation,
      statusPayment:     reservations.statusPayment,
      bookingDate:       reservations.bookingDate,
      createdAt:         reservations.createdAt,
      amountTotal:       reservations.amountTotal,
      amountPaid:        reservations.amountPaid,
      people:            reservations.people,
      productName:       reservations.productName,
      paymentMethod:     reservations.paymentMethod,
      notes:             reservations.notes,
    }).from(reservations)
      .where(and(eq(reservations.bookingDate, date), notLinkedToTpv))
      .orderBy(desc(reservations.createdAt))
      .limit(200),

    // 6 — tpv sales list (exec today, all statuses)
    db.select({
      id:           tpvSales.id,
      ticketNumber: tpvSales.ticketNumber,
      customerName: tpvSales.customerName,
      customerPhone:tpvSales.customerPhone,
      customerEmail:tpvSales.customerEmail,
      serviceDate:  tpvSales.serviceDate,
      createdAt:    tpvSales.createdAt,
      total:        tpvSales.total,
      status:       tpvSales.status,
      saleChannel:  tpvSales.saleChannel,
      taxBase:      tpvSales.taxBase,
      taxAmount:    tpvSales.taxAmount,
      reavMargin:   tpvSales.reavMargin,
      sellerName:   tpvSales.sellerName,
      paidAt:       tpvSales.paidAt,
    }).from(tpvSales)
      .where(and(eq(tpvSales.serviceDate, date), own.sale))
      .orderBy(desc(tpvSales.createdAt))
      .limit(200),

    // 7 — tpv payment methods (exec today, completed)
    db.select({
      method: tpvSalePayments.method,
      total:  sql<string>`COALESCE(SUM(${tpvSalePayments.amount}), 0)`,
      count:  sql<number>`COUNT(*)`,
    }).from(tpvSalePayments)
      .innerJoin(tpvSales, eq(tpvSalePayments.saleId, tpvSales.id))
      .where(
        and(
          eq(tpvSales.serviceDate, date),
          eq(tpvSalePayments.status, "completed"),
          sql`${tpvSales.status} = 'paid'`,
          own.sale,
        )
      )
      .groupBy(tpvSalePayments.method),

    // 8 — tpv cancelled today
    db.select({
      count: sql<number>`COUNT(*)`,
      total: sql<string>`COALESCE(SUM(${tpvSales.total}), 0)`,
    }).from(tpvSales).where(
      and(
        eq(tpvSales.serviceDate, date),
        sql`${tpvSales.status} IN ('cancelled','refunded')`,
        own.sale,
      )
    ),

    // 9 — reservations cancelled (exec today)
    db.select({
      count:      sql<number>`COUNT(*)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, date),
        sql`${reservations.status} IN ('cancelled','failed')`,
        notLinkedToTpv,
      )
    ),

    // 10 — yesterday reservations executed
    db.select({
      count:      sql<number>`COUNT(*)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal}), 0)`,
      people:     sql<string>`COALESCE(SUM(${reservations.people}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, yesterday),
        sql`${reservations.status} NOT IN ('cancelled','failed')`,
        notLinkedToTpv,
      )
    ),

    // 11 — yesterday tpv executed
    db.select({
      count: sql<number>`COUNT(*)`,
      total: sql<string>`COALESCE(SUM(${tpvSales.total}), 0)`,
    }).from(tpvSales).where(
      and(
        eq(tpvSales.serviceDate, yesterday),
        sql`${tpvSales.status} = 'paid'`,
        own.sale,
      )
    ),

    // 12 — exec today + pending payment (alert)
    db.select({
      count:      sql<number>`COUNT(*)`,
      totalCents: sql<string>`COALESCE(SUM(${reservations.amountTotal} - ${reservations.amountPaid}), 0)`,
    }).from(reservations).where(
      and(
        eq(reservations.bookingDate, date),
        sql`${reservations.status} NOT IN ('cancelled','failed')`,
        sql`${reservations.statusPayment} IN ('PENDIENTE','PAGO_PARCIAL')`,
        notLinkedToTpv,
      )
    ),

    // 13 — exec today + missing phone (alert)
    db.select({ count: sql<number>`COUNT(*)` })
      .from(reservations)
      .where(
        and(
          eq(reservations.bookingDate, date),
          sql`${reservations.status} NOT IN ('cancelled','failed')`,
          sql`(${reservations.customerPhone} IS NULL OR ${reservations.customerPhone} = '')`,
          notLinkedToTpv,
        )
      ),
  ]);

  // ─── Derived KPIs ────────────────────────────────────────────────────────

  const re = resExecSum[0]!;
  const te = tpvExecSum[0]!;

  const resTotalEur   = p(re.totalCents) / 100;
  const resPaidEur    = p(re.paidCents)  / 100;
  const tpvTotalEur   = p(te.total);
  const facturacion   = resTotalEur + tpvTotalEur;
  const cobradoHoy    = resPaidEur  + tpvTotalEur; // TPV is always paid when status=paid
  const pendiente     = resTotalEur - resPaidEur;
  const nOps          = Number(re.count) + Number(te.count);
  const nPersonas     = Number(p(re.people));
  const ticketMedio   = nOps > 0 ? facturacion / nOps : 0;
  const importeIVA    = p(te.taxAmount);
  const importeReav   = p(te.reavMargin);
  const nAnuladas     = Number(resCancelled[0]?.count ?? 0) + Number(tpvCancelled[0]?.count ?? 0);

  // ─── Channel breakdown ───────────────────────────────────────────────────

  const chMap = new Map<string, {
    channel: string; label: string; count: number; total: number;
    paid: number; pending: number; people: number;
  }>();

  for (const r of resByChannel) {
    const key   = r.channel ?? "MANUAL";
    const total = p(r.totalCents) / 100;
    const paid  = p(r.paidCents)  / 100;
    const cur   = chMap.get(key) ?? { channel: key, label: channelLabel(key), count: 0, total: 0, paid: 0, pending: 0, people: 0 };
    cur.count  += Number(r.count);
    cur.total  += total;
    cur.paid   += paid;
    cur.pending += total - paid;
    cur.people += Number(p(r.people));
    chMap.set(key, cur);
  }

  if (Number(te.count) > 0) {
    const key = "tpv_module";
    const cur = chMap.get(key) ?? { channel: key, label: "TPV (módulo caja)", count: 0, total: 0, paid: 0, pending: 0, people: 0 };
    cur.count  += Number(te.count);
    cur.total  += tpvTotalEur;
    cur.paid   += tpvTotalEur;
    chMap.set(key, cur);
  }

  const channels = Array.from(chMap.values())
    .map(c => ({ ...c, ticketMedio: c.count > 0 ? c.total / c.count : 0 }))
    .sort((a, b) => b.total - a.total);

  // ─── Activity breakdown ──────────────────────────────────────────────────

  const actMap = new Map<string, {
    name: string; count: number; people: number; totalEur: number;
    paidEur: number; reavMargin: number; taxAmount: number; source: string;
  }>();

  for (const r of resActivities) {
    const key   = r.activity;
    const total = p(r.totalCents) / 100;
    const paid  = p(r.paidCents)  / 100;
    const cur   = actMap.get(key) ?? { name: key, count: 0, people: 0, totalEur: 0, paidEur: 0, reavMargin: 0, taxAmount: 0, source: "Reservas" };
    cur.count  += Number(r.count);
    cur.people += Number(p(r.people));
    cur.totalEur += total;
    cur.paidEur  += paid;
    actMap.set(key, cur);
  }

  for (const r of tpvActivities) {
    const key   = r.activity;
    const total = p(r.total);
    const cur   = actMap.get(key) ?? { name: key, count: 0, people: 0, totalEur: 0, paidEur: 0, reavMargin: 0, taxAmount: 0, source: "TPV" };
    cur.count     += Number(r.count);
    cur.people    += Number(p(r.people));
    cur.totalEur  += total;
    cur.paidEur   += total;
    cur.reavMargin += p(r.reavMargin);
    cur.taxAmount  += p(r.taxAmount);
    actMap.set(key, cur);
  }

  const activities = Array.from(actMap.values())
    .map(a => ({
      ...a,
      avgPrice:  a.count > 0 ? a.totalEur / a.count : 0,
      pendingEur: a.totalEur - a.paidEur,
    }))
    .sort((a, b) => b.totalEur - a.totalEur);

  // ─── Operations list ─────────────────────────────────────────────────────

  const operations = [
    ...resList.map(r => ({
      type:              "reservation" as const,
      id:                r.id,
      ref:               r.reservationNumber ?? `RES-${r.id}`,
      customer:          r.customerName,
      phone:             r.customerPhone  ?? null,
      email:             r.customerEmail  ?? null,
      channel:           channelLabel(r.channel),
      channelKey:        r.channel ?? "MANUAL",
      status:            r.status,
      statusReservation: r.statusReservation ?? "PENDIENTE_CONFIRMACION",
      statusPayment:     r.statusPayment     ?? "PENDIENTE",
      saleDate:          r.createdAt,
      executionDate:     r.bookingDate,
      totalEur:          r.amountTotal / 100,
      paidEur:           (r.amountPaid ?? 0) / 100,
      pendingEur:        (r.amountTotal - (r.amountPaid ?? 0)) / 100,
      paymentMethod:     r.paymentMethod ?? null,
      activity:          r.productName,
      people:            r.people,
      notes:             r.notes ?? null,
    })),
    ...tpvList.map(t => ({
      type:              "tpv" as const,
      id:                t.id,
      ref:               t.ticketNumber,
      customer:          t.customerName ?? "—",
      phone:             t.customerPhone ?? null,
      email:             t.customerEmail ?? null,
      channel:           "TPV (módulo caja)",
      channelKey:        "tpv_module",
      status:            t.status,
      statusReservation: "CONFIRMADA" as const,
      statusPayment:     (t.status === "paid" ? "PAGADO" : "PENDIENTE") as string,
      saleDate:          t.createdAt,
      executionDate:     t.serviceDate ?? date,
      totalEur:          p(t.total),
      paidEur:           t.status === "paid" ? p(t.total) : 0,
      pendingEur:        t.status === "paid" ? 0 : p(t.total),
      paymentMethod:     null,
      activity:          "—",
      people:            0,
      notes:             null,
    })),
  ].sort((a, b) => Number(b.saleDate) - Number(a.saleDate));

  // ─── Cash & payments ─────────────────────────────────────────────────────

  const byMethod = tpvPayMethods.map(m => ({
    method: m.method,
    label:  METHOD_LABELS[m.method] ?? m.method,
    amount: p(m.total),
    count:  Number(m.count),
  }));

  // ─── Yesterday comparison ─────────────────────────────────────────────────

  const yr = yRes[0]!;
  const yt = yTpv[0]!;
  const yFact = p(yr.totalCents) / 100 + p(yt.total);
  const yOps  = Number(yr.count) + Number(yt.count);
  const yPers = Number(p(yr.people));

  function pctChange(today: number, yesterday: number): number | null {
    if (yesterday === 0) return null;
    return Math.round(((today - yesterday) / yesterday) * 100);
  }

  // ─── Alerts ──────────────────────────────────────────────────────────────

  const alerts: Array<{
    level: "info" | "warning" | "critical";
    type: string;
    description: string;
    amount?: number;
  }> = [];

  const pendingCount = Number(pendingPayAlert[0]?.count ?? 0);
  if (pendingCount > 0) {
    alerts.push({
      level: "warning",
      type: "pending_payment",
      description: `${pendingCount} reserva${pendingCount > 1 ? "s" : ""} ejecutada${pendingCount > 1 ? "s" : ""} hoy con pago pendiente`,
      amount: p(pendingPayAlert[0]!.totalCents) / 100,
    });
  }

  const noPhoneCount = Number(missingPhoneAlert[0]?.count ?? 0);
  if (noPhoneCount > 0) {
    alerts.push({
      level: "info",
      type: "missing_phone",
      description: `${noPhoneCount} reserva${noPhoneCount > 1 ? "s" : ""} sin teléfono de contacto`,
    });
  }

  const cancelledCount = Number(resCancelled[0]?.count ?? 0) + Number(tpvCancelled[0]?.count ?? 0);
  if (cancelledCount > 0) {
    const cancelledAmt = p(resCancelled[0]?.totalCents) / 100 + p(tpvCancelled[0]?.total);
    alerts.push({
      level: "info",
      type: "cancelled",
      description: `${cancelledCount} operación${cancelledCount > 1 ? "es" : ""} anulada${cancelledCount > 1 ? "s" : ""} en el día`,
      amount: cancelledAmt,
    });
  }

  // ─── Fiscal summary ───────────────────────────────────────────────────────

  const fiscal = {
    taxBase:             p(te.taxBase),
    ivaAmount:           importeIVA,
    reavMargin:          importeReav,
    total:               facturacion,
    operacionesTPV:      Number(te.count),
    operacionesReservas: Number(re.count),
  };

  return {
    date,
    yesterday,
    lastUpdatedAt: new Date().toISOString(),
    kpis: {
      facturacionTotal:    facturacion,
      cobradoHoy,
      pendienteCobro:      pendiente,
      nReservasEjecutadas: Number(re.count),
      nOperacionesTPV:     Number(te.count),
      nPersonasAtendidas:  nPersonas,
      ticketMedio,
      importeReav,
      importeIVA,
      nAnuladas,
      // Yesterday deltas
      pctFacturacion: pctChange(facturacion,  yFact),
      pctOperaciones: pctChange(nOps,          yOps),
      pctPersonas:    pctChange(nPersonas,     yPers),
    },
    channels,
    operations,
    activities,
    cash: {
      totalCobrado: cobradoHoy,
      byMethod,
      pendiente,
      anulaciones: p(resCancelled[0]?.totalCents) / 100 + p(tpvCancelled[0]?.total),
    },
    alerts,
    fiscal,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// CASH FLOW DEL DÍA — qué pasó en términos económicos HOY (filtrado por fecha
// de la transacción, no de la actividad). Complementa getDailyControlCenter
// que filtra por bookingDate/serviceDate (actividad operativa del día).
// ═════════════════════════════════════════════════════════════════════════════

export type CashEvent = {
  ts: number;                  // epoch ms
  kind: "cobro_reserva" | "cobro_tpv" | "devolucion" | "anulacion" | "factura" | "caja_in" | "caja_out";
  reference: string;
  customerName: string | null;
  productName?: string | null;
  amountEur: number;           // positivo = entrada, negativo = salida
  channel?: string | null;
  status?: string | null;
};

export async function getCashFlowDay(date: string, user: { id: number; role: string }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Formato de fecha inválido (YYYY-MM-DD)" });
  }

  // Rango UTC equivalente al día completo en Madrid (gestiona DST automáticamente)
  const start = madridStartOfDayUtc(date);
  const end = madridEndOfDayUtc(date);
  const startMs = start.getTime();
  const endMs = end.getTime();
  const own = await tpvSiteFilters(user);

  // Dinero devuelto: el cobro sigue contando el día en que entró y la devolución, el día en que salió. Una anulación sin
  // devolución registrada (venta o reserva dada de alta por error) sigue sin contar.
  const returnApproved = sql`EXISTS (SELECT 1 FROM tpv_return_requests q WHERE q.sale_id = ${tpvSales.id} AND q.status = 'approved')`;
  const saleRefundTx = sql`EXISTS (SELECT 1 FROM ${transactions} WHERE ${transactions.type} = 'reembolso' AND (${transactions.tpvSaleId} = ${tpvSales.id} OR ${transactions.reservationId} = ${tpvSales.reservationId}))`;
  const saleCollected = sql`(${tpvSales.status} = 'paid' OR (${tpvSales.status} IN ('cancelled', 'refunded') AND (${returnApproved} OR ${saleRefundTx})))`;
  // Una devolución de caja se registra el día en que se autoriza. Un reembolso anotado después sobre la misma venta es ese
  // mismo dinero; uno anterior (una línea anulada) es otro y cuenta aparte.
  const refundOfReturnedSale = sql`EXISTS (SELECT 1 FROM tpv_sales s JOIN tpv_return_requests q ON q.sale_id = s.id AND q.status = 'approved' WHERE (s.id = ${transactions.tpvSaleId} OR s.reservationId = ${transactions.reservationId}) AND q.decided_at <= UNIX_TIMESTAMP(${transactions.processedAt}) * 1000)`;
  const reservationRefunded = sql`EXISTS (SELECT 1 FROM ${transactions} WHERE ${transactions.type} = 'reembolso' AND ${transactions.reservationId} = ${reservations.id})`;

  // bigint timestamps (paidAt, createdAt) — comparamos en ms
  // Date timestamps (processedAt, issuedAt) — comparamos con Date objects

  const [
    cobrosReservas,       // 0  reservations con paidAt = hoy
    cobrosTpv,            // 1  tpvSales con paidAt = hoy
    devoluciones,         // 2  transactions reembolso processedAt = hoy
    anulaciones,          // 3  reservations updated hoy con status=cancelled
    facturasEmitidas,     // 4  invoices issuedAt = hoy
    movimientosCaja,      // 5  cashMovements createdAt = hoy
    devolucionesCaja,     // 6  devoluciones de caja autorizadas hoy
  ] = await Promise.all([
    // 0 — Cobros reservas
    db.select({
      id: reservations.id,
      reservationNumber: reservations.reservationNumber,
      customerName: reservations.customerName,
      productName: reservations.productName,
      amountPaid: reservations.amountPaid,
      channel: reservations.channel,
      paidAt: reservations.paidAt,
    }).from(reservations).where(
      and(
        gte(reservations.paidAt, startMs),
        lt(reservations.paidAt, endMs),
        sql`(${reservations.status} = 'paid' OR (${reservations.status} = 'cancelled' AND ${reservationRefunded}))`,
        // La venta de caja ya sale como «cobro_tpv»: su reserva automática no es un segundo cobro
        sql`${reservations.id} NOT IN (SELECT ${tpvSales.reservationId} FROM ${tpvSales} WHERE ${tpvSales.reservationId} IS NOT NULL AND ${saleCollected})`,
        own.reservation?.id(reservations.id),
      )
    ),

    // 1 — Cobros TPV
    db.select({
      id: tpvSales.id,
      ticketNumber: tpvSales.ticketNumber,
      customerName: tpvSales.customerName,
      total: tpvSales.total,
      paidAt: tpvSales.paidAt,
    }).from(tpvSales).where(
      and(
        gte(tpvSales.paidAt, startMs),
        lt(tpvSales.paidAt, endMs),
        saleCollected,
        own.sale,
      )
    ),

    // 2 — Devoluciones (reembolsos)
    db.select({
      id: transactions.id,
      transactionNumber: transactions.transactionNumber,
      clientName: transactions.clientName,
      productName: transactions.productName,
      amount: transactions.amount,
      processedAt: transactions.processedAt,
    }).from(transactions).where(
      and(
        eq(transactions.type, "reembolso"),
        gte(transactions.processedAt, start),
        lt(transactions.processedAt, end),
        sql`NOT ${refundOfReturnedSale}`,
        own.reservation?.id(transactions.reservationId),
        own.reservation?.sale(transactions.tpvSaleId),
      )
    ),

    // 3 — Anulaciones hoy (reservas actualizadas a cancelled hoy)
    db.select({
      id: reservations.id,
      reservationNumber: reservations.reservationNumber,
      customerName: reservations.customerName,
      productName: reservations.productName,
      amountTotal: reservations.amountTotal,
      channel: reservations.channel,
      updatedAt: reservations.updatedAt,
    }).from(reservations).where(
      and(
        gte(reservations.updatedAt, startMs),
        lt(reservations.updatedAt, endMs),
        eq(reservations.status, "cancelled"),
        own.reservation?.id(reservations.id),
      )
    ),

    // 4 — Facturas emitidas hoy
    db.select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      clientName: invoices.clientName,
      total: invoices.total,
      issuedAt: invoices.issuedAt,
    }).from(invoices).where(
      and(
        gte(invoices.issuedAt, start),
        lt(invoices.issuedAt, end),
        own.reservation?.id(invoices.reservationId),
        own.reservation?.invoice(invoices.id),
      )
    ),

    // 5 — Movimientos manuales caja
    db.select({
      id: cashMovements.id,
      type: cashMovements.type,
      amount: cashMovements.amount,
      reason: cashMovements.reason,
      cashierName: cashMovements.cashierName,
      createdAt: cashMovements.createdAt,
    }).from(cashMovements).where(
      and(
        gte(cashMovements.createdAt, startMs),
        lt(cashMovements.createdAt, endMs),
        own.session?.(cashMovements.sessionId),
      )
    ),

    // 6 — Devoluciones de caja autorizadas: el efectivo sale de caja sin crear una transacción de reembolso
    db.select({
      id: tpvSales.id,
      ticketNumber: tpvSales.ticketNumber,
      customerName: tpvSales.customerName,
      total: tpvSales.total,
      decidedAt: sql<number>`(SELECT MAX(q.decided_at) FROM tpv_return_requests q WHERE q.sale_id = tpv_sales.id AND q.status = 'approved')`,
    }).from(tpvSales).where(
      and(
        sql`EXISTS (SELECT 1 FROM tpv_return_requests q WHERE q.sale_id = ${tpvSales.id} AND q.status = 'approved' AND q.decided_at >= ${startMs} AND q.decided_at < ${endMs})`,
        sql`${tpvSales.status} IN ('cancelled', 'refunded')`,
        own.sale,
      )
    ),
  ]);

  // Unificar todos los eventos en un solo array ordenado por hora desc
  const events: CashEvent[] = [];

  for (const r of cobrosReservas) {
    events.push({
      ts: Number(r.paidAt ?? 0),
      kind: "cobro_reserva",
      reference: r.reservationNumber ?? `#${r.id}`,
      customerName: r.customerName ?? null,
      productName: r.productName,
      amountEur: (r.amountPaid ?? 0) / 100,
      channel: r.channel ?? null,
      status: "paid",
    });
  }
  for (const t of cobrosTpv) {
    events.push({
      ts: Number(t.paidAt ?? 0),
      kind: "cobro_tpv",
      reference: t.ticketNumber,
      customerName: t.customerName ?? null,
      productName: null,
      amountEur: parseFloat(String(t.total ?? 0)),
      channel: "TPV",
      status: "paid",
    });
  }
  for (const d of devoluciones) {
    const amt = parseFloat(String(d.amount ?? 0));
    events.push({
      ts: d.processedAt ? new Date(d.processedAt).getTime() : 0,
      kind: "devolucion",
      reference: d.transactionNumber,
      customerName: d.clientName ?? null,
      productName: d.productName,
      amountEur: amt < 0 ? amt : -Math.abs(amt),  // forzar negativo
      channel: null,
      status: "reembolsado",
    });
  }
  for (const t of devolucionesCaja) {
    events.push({
      ts: Number(t.decidedAt ?? 0),
      kind: "devolucion",
      reference: t.ticketNumber,
      customerName: t.customerName ?? null,
      productName: null,
      amountEur: -Math.abs(parseFloat(String(t.total ?? 0))),
      channel: "TPV",
      status: "reembolsado",
    });
  }
  for (const a of anulaciones) {
    events.push({
      ts: Number(a.updatedAt ?? 0),
      kind: "anulacion",
      reference: a.reservationNumber ?? `#${a.id}`,
      customerName: a.customerName ?? null,
      productName: a.productName,
      amountEur: 0,  // anulación sin importe — el reembolso (si lo hay) sale en otra fila
      channel: a.channel ?? null,
      status: "cancelled",
    });
  }
  for (const inv of facturasEmitidas) {
    events.push({
      ts: inv.issuedAt ? new Date(inv.issuedAt).getTime() : 0,
      kind: "factura",
      reference: inv.invoiceNumber,
      customerName: inv.clientName ?? null,
      productName: null,
      amountEur: parseFloat(String(inv.total ?? 0)),
      channel: null,
      status: "emitida",
    });
  }
  for (const m of movimientosCaja) {
    const amt = parseFloat(String(m.amount ?? 0));
    events.push({
      ts: Number(m.createdAt ?? 0),
      kind: m.type === "in" ? "caja_in" : "caja_out",
      reference: m.reason,
      customerName: m.cashierName ?? null,
      productName: null,
      amountEur: m.type === "in" ? amt : -Math.abs(amt),
      channel: "Caja",
      status: null,
    });
  }

  events.sort((a, b) => b.ts - a.ts);

  // KPIs
  const cobrosTotal =
    cobrosReservas.reduce((s, r) => s + (r.amountPaid ?? 0) / 100, 0) +
    cobrosTpv.reduce((s, t) => s + parseFloat(String(t.total ?? 0)), 0);

  const devolucionesTotal =
    devoluciones.reduce((s, d) => s + Math.abs(parseFloat(String(d.amount ?? 0))), 0) +
    devolucionesCaja.reduce((s, t) => s + Math.abs(parseFloat(String(t.total ?? 0))), 0);

  const facturadoTotal = facturasEmitidas.reduce(
    (s, inv) => s + parseFloat(String(inv.total ?? 0)), 0
  );

  return {
    kpis: {
      cobrosEur: cobrosTotal,
      devolucionesEur: devolucionesTotal,
      netoEur: cobrosTotal - devolucionesTotal,
      facturadoEur: facturadoTotal,
      operacionesCount: events.length,
      facturasCount: facturasEmitidas.length,
      anulacionesCount: anulaciones.length,
    },
    events,
  };
}

export type CashFlowDayData = Awaited<ReturnType<typeof getCashFlowDay>>;

// ─── tRPC router ─────────────────────────────────────────────────────────────

export const dailyControlRouter = router({
  get: dailyControlProc
    .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida") }))
    .query(async ({ input, ctx }) => {
      return getDailyControlCenter(input.date, { id: ctx.user.id, role: String(ctx.user.role) });
    }),

  getCashFlow: dailyControlProc
    .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida") }))
    .query(async ({ input, ctx }) => {
      return getCashFlowDay(input.date, { id: ctx.user.id, role: String(ctx.user.role) });
    }),

  /**
   * Anula una operación (TPV o reserva) y propaga el estado a todas las
   * entidades vinculadas. Soft delete — no borra filas, solo marca como
   * 'cancelled'. El Control Diario filtra status='paid' / status NOT cancelled,
   * así que la operación desaparece visualmente sin perder trazabilidad.
   */
  cancelOperation: dailyControlProc
    .input(z.object({
      type: z.enum(["tpv", "reservation"]),
      id: z.number().int().positive(),
    }))
    .mutation(async ({ input, ctx }) => {
      // Inventario (Business): las unidades vendidas se reponen una sola vez (sin inventario, no hace nada)
      const stockActor = { id: ctx.user?.id ?? null, name: ctx.user?.name ?? null };
      // Varias sedes: anular una venta de caja (directamente o por su reserva) exige trabajar en su sede
      const saleIds = input.type === "tpv"
        ? [input.id]
        : (await db.select({ id: tpvSales.id }).from(tpvSales).where(eq(tpvSales.reservationId, input.id))).map((s) => s.id);
      for (const saleId of saleIds) await assertSaleSiteAccess({ id: ctx.user.id, role: String(ctx.user.role) }, saleId);
      if (input.type === "tpv") {
        await cancelTpvSale(input.id, stockActor);
      } else {
        const [res] = await db.select({ id: reservations.id })
          .from(reservations)
          .where(eq(reservations.id, input.id))
          .limit(1);
        if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Reserva no encontrada" });

        // Marcar reserva como cancelled
        await db.update(reservations)
          .set({ status: "cancelled", statusReservation: "ANULADA" })
          .where(eq(reservations.id, input.id));

        // Cascade a venta TPV vinculada
        await db.update(tpvSales)
          .set({ status: "cancelled" })
          .where(eq(tpvSales.reservationId, input.id));

        // Cascade a transacciones contables (mantener status='completado' si
        // no hay devolución explícita — esto es solo "ocultar del control diario")
        await db.update(transactions)
          .set({ operationStatus: "anulada" })
          .where(eq(transactions.reservationId, input.id));
        await restockReservations([input.id], stockActor);
        await reverseReservationPoints([input.id], stockActor);
      }
      return { ok: true };
    }),
});

/**
 * Anula (o marca como devuelta) una venta del TPV y propaga el estado: transacción contable reembolsada, reserva
 * generada anulada, existencias repuestas y puntos anulados, una sola vez. La usan el Control diario y las
 * devoluciones y anulaciones autorizadas de Business (server/tpvBusinessDb.ts).
 */
export async function cancelTpvSale(saleId: number, actor: { id: number | null; name: string | null }, status: "cancelled" | "refunded" = "cancelled"): Promise<void> {
  const [sale] = await db.select({ reservationId: tpvSales.reservationId })
    .from(tpvSales)
    .where(eq(tpvSales.id, saleId))
    .limit(1);
  if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Venta TPV no encontrada" });

  // Marcar venta TPV como anulada (o devuelta)
  await db.update(tpvSales)
    .set({ status })
    .where(eq(tpvSales.id, saleId));

  // Marcar transacción contable vinculada como reembolsada
  await db.update(transactions)
    .set({ status: "reembolsado", operationStatus: "reembolsada" })
    .where(eq(transactions.tpvSaleId, saleId));

  // Si tiene reserva auto-generada, también anularla
  if (sale.reservationId) {
    await db.update(reservations)
      .set({ status: "cancelled", statusReservation: "ANULADA" })
      .where(eq(reservations.id, sale.reservationId));
  }
  await restockTpvSale(saleId, actor);
  // Tokens internos: se anulan los puntos emitidos por la venta, una sola vez (sin programa, no hace nada)
  await reverseTpvSalePoints(saleId, actor);
}

export type DailyControlData = Awaited<ReturnType<typeof getDailyControlCenter>>;
