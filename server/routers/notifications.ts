/**
 * Router: Notifications feed (campana del AdminLayout).
 *
 * Un solo endpoint `feed` agrega 6 fuentes de alertas para el admin/agente,
 * excluyendo los items que el usuario ha silenciado con `dismiss`. Cada
 * sección viene con su severidad, CTA y un máximo de 5 items de muestra.
 *
 * Fuentes:
 *   - lead                  → leads opportunityStatus='nueva' sin contacto >3d
 *                              y sin ruido GHL (noreply@*, "Contacto GHL", etc.)
 *   - quote                 → quotes status='enviado' enviadas hace >48h
 *   - cancellation          → cancellation_requests en estado pending
 *   - pending_payment       → pendingPayments status='pending' con dueDate vencida
 *   - tpv_alert             → 4 sub-tipos críticos de cardTerminalBatches/operations
 *   - upcoming_reservation  → reservas confirmadas (paid) con bookingDate=mañana
 *   - task                  → tareas del CRM del usuario que vencen hoy o vencidas (crm-tasks)
 *   - community             → comunidades con solicitudes, publicaciones, propuestas o reportes por revisar
 *                              (social-token-net; solo administración)
 *   - automation            → avisos al equipo de las Automatizaciones avanzadas de los últimos 7 días
 *                              (automations-advanced; sin la migración 0062, vacía)
 *
 * Dismiss es por-usuario: silenciar un item afecta solo a quien lo silencia.
 */

import { z } from "zod";
import { adminProcedure, router, staffProcedure } from "../_core/trpc";
import { expenseSites, tpvSiteFilters } from "../tpvSiteAccess";
import { listLedgerIncidents, listPaymentIncidents } from "../paymentRecovery/incidents";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, isNull, lte, or, sql, inArray, not, lt } from "drizzle-orm";
import {
  leads,
  quotes,
  cancellationRequests,
  pendingPayments,
  reservations,
  cardTerminalBatches,
  cardTerminalOperations,
  bankMovements,
  adminNotificationDismissals,
} from "../../drizzle/schema";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { dueTasksFor } from "../crmTasksDb";
import { localYmd } from "../../shared/crmTagsTasks";
import { panelVocabulary } from "../panelVocabulary";
import { INCIDENT_REASONS, PAYMENT_INCIDENT, type IncidentReason } from "../paymentRevival";

const _pool = legacyPool();
const db = legacyDb();

// ─── Tipos del feed ─────────────────────────────────────────────────────────

type Severity = "info" | "warning" | "critical";

type FeedKind =
  | "lead"
  | "quote"
  | "cancellation"
  | "pending_payment"
  | "tpv_alert"
  | "upcoming_reservation"
  | "task"
  | "community"
  | "automation"
  | "payment_incident";

interface FeedItem {
  kind: FeedKind;
  entityId: number;          // id de la entidad real (o sintético para tpv_alert)
  title: string;             // p.ej. nombre del cliente
  subtitle: string | null;   // p.ej. email · fecha
  amount: number | null;     // €, si aplica
  severity: Severity;
  ctaPath: string;           // a dónde lleva el click
  createdAtMs: number;       // para ordenar
}

interface FeedSection {
  kind: FeedKind;
  label: string;
  icon: string;              // emoji corto para no acoplar a iconos
  severity: Severity;
  total: number;             // # items NO silenciados
  items: FeedItem[];         // sample (máx 5)
  ctaAllPath: string;        // "ver todos"
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const STALE_QUOTE_DAYS = 2;
const STALE_LEAD_DAYS = 3;
const NOISE_EMAIL_PATTERNS = ["noreply@%"];

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}
function tomorrowYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}
function msAgoMs(days: number): number {
  return Date.now() - days * 24 * 60 * 60 * 1000;
}
function dateAgoYmd(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

type SiteFilters = Awaited<ReturnType<typeof tpvSiteFilters>>;

async function getDismissedIds(userId: number, kind: FeedKind): Promise<Set<number>> {
  const rows = await db
    .select({ entityId: adminNotificationDismissals.entityId })
    .from(adminNotificationDismissals)
    .where(and(
      eq(adminNotificationDismissals.userId, userId),
      eq(adminNotificationDismissals.kind, kind),
    ));
  return new Set(rows.map(r => r.entityId));
}

// ─── Sources ────────────────────────────────────────────────────────────────

async function sourceLeads(userId: number): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "lead");
  const staleThresholdMs = msAgoMs(STALE_LEAD_DAYS);

  // Excluir ruido GHL: email noreply@*, sin email + nombre que arranca por "Contacto"
  // Esta query devuelve todos los candidatos; filtramos en memoria los dismissed.
  const rows = await db
    .select({
      id: leads.id,
      name: leads.name,
      email: leads.email,
      budget: leads.budget,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .where(and(
      eq(leads.opportunityStatus, "nueva"),
      // Las solicitudes marcadas como prueba (modo de pruebas del CRM) no son avisos
      eq(leads.isTest, false),
      or(
        isNull(leads.lastContactAt),
        sql`UNIX_TIMESTAMP(${leads.lastContactAt}) * 1000 < ${staleThresholdMs}`,
      ),
      // Anti-ruido: descartar contactos GHL auto-creados sin interacción real.
      sql`(${leads.email} IS NULL OR ${leads.email} NOT LIKE 'noreply@%')`,
      sql`(${leads.name} IS NULL OR ${leads.name} NOT LIKE 'Contacto GHL%')`,
    ))
    .orderBy(desc(leads.createdAt));

  const filtered = rows.filter(r => !dismissed.has(r.id));
  const items: FeedItem[] = filtered.slice(0, 5).map(r => ({
    kind: "lead" as const,
    entityId: r.id,
    title: r.name ?? "(sin nombre)",
    subtitle: r.email ?? null,
    amount: r.budget ? Number(r.budget) : null,
    severity: "warning" as const,
    ctaPath: `/admin/crm?tab=leads`,
    createdAtMs: r.createdAt ? r.createdAt.getTime() : 0,
  }));

  return {
    kind: "lead",
    label: "Leads sin atender",
    icon: "👤",
    severity: filtered.length > 0 ? "warning" : "info",
    total: filtered.length,
    items,
    ctaAllPath: "/admin/crm?tab=leads",
  };
}

async function sourceQuotes(userId: number): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "quote");
  const staleThresholdMs = msAgoMs(STALE_QUOTE_DAYS);

  // quotes no tiene clientName; viene del lead vinculado via leadId.
  const rows = await db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      title: quotes.title,
      total: quotes.total,
      sentAt: quotes.sentAt,
      clientName: leads.name,
    })
    .from(quotes)
    .leftJoin(leads, eq(quotes.leadId, leads.id))
    .where(and(
      eq(quotes.status, "enviado"),
      sql`${quotes.sentAt} IS NOT NULL`,
      sql`UNIX_TIMESTAMP(${quotes.sentAt}) * 1000 < ${staleThresholdMs}`,
    ))
    .orderBy(desc(quotes.sentAt));

  const filtered = rows.filter(r => !dismissed.has(r.id));
  const items: FeedItem[] = filtered.slice(0, 5).map(r => ({
    kind: "quote" as const,
    entityId: r.id,
    title: r.clientName ?? r.title ?? "(sin cliente)",
    subtitle: r.quoteNumber ?? null,
    amount: r.total ? Number(r.total) : null,
    severity: "warning" as const,
    ctaPath: `/admin/crm?tab=quotes`,
    createdAtMs: r.sentAt ? r.sentAt.getTime() : 0,
  }));

  return {
    kind: "quote",
    label: `Presupuestos sin respuesta (>${STALE_QUOTE_DAYS}d)`,
    icon: "📄",
    severity: filtered.length > 0 ? "warning" : "info",
    total: filtered.length,
    items,
    ctaAllPath: "/admin/crm?tab=quotes",
  };
}

async function sourceCancellations(userId: number, own: SiteFilters): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "cancellation");

  const rows = await db
    .select({
      id: cancellationRequests.id,
      fullName: cancellationRequests.fullName,
      locator: cancellationRequests.locator,
      refundableAmount: cancellationRequests.refundableAmount,
      activityDate: cancellationRequests.activityDate,
      createdAt: cancellationRequests.createdAt,
    })
    .from(cancellationRequests)
    .where(and(inArray(cancellationRequests.operationalStatus, [
      "recibida", "en_revision", "pendiente_documentacion", "pendiente_decision",
    ] as any), own.requests))
    .orderBy(desc(cancellationRequests.createdAt));

  const filtered = rows.filter(r => !dismissed.has(r.id));
  const items: FeedItem[] = filtered.slice(0, 5).map(r => ({
    kind: "cancellation" as const,
    entityId: r.id,
    title: r.fullName ?? `#${r.id}`,
    subtitle: r.locator ?? r.activityDate ?? null,
    amount: r.refundableAmount ? Number(r.refundableAmount) : null,
    severity: "warning" as const,
    ctaPath: `/admin/crm?tab=anulaciones`,
    createdAtMs: r.createdAt ? r.createdAt.getTime() : 0,
  }));

  return {
    kind: "cancellation",
    label: "Anulaciones pendientes",
    icon: "⚠️",
    severity: filtered.length > 0 ? "critical" : "info",
    total: filtered.length,
    items,
    ctaAllPath: "/admin/crm?tab=anulaciones",
  };
}

async function sourcePendingPayments(userId: number, own: SiteFilters): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "pending_payment");
  const today = todayYmd();

  const rows = await db
    .select({
      id: pendingPayments.id,
      clientName: pendingPayments.clientName,
      productName: pendingPayments.productName,
      amountCents: pendingPayments.amountCents,
      dueDate: pendingPayments.dueDate,
      createdAt: pendingPayments.createdAt,
    })
    .from(pendingPayments)
    .where(and(
      eq(pendingPayments.status, "pending"),
      lt(pendingPayments.dueDate, today),
      own.reservation?.id(pendingPayments.reservationId),
    ))
    .orderBy(pendingPayments.dueDate);

  const filtered = rows.filter(r => !dismissed.has(r.id));
  const items: FeedItem[] = filtered.slice(0, 5).map(r => ({
    kind: "pending_payment" as const,
    entityId: r.id,
    title: r.clientName ?? "(sin cliente)",
    subtitle: `${r.productName ?? ""} · vence ${r.dueDate}`.trim(),
    amount: r.amountCents ? r.amountCents / 100 : null,
    severity: "critical" as const,
    ctaPath: `/admin/crm?tab=pagos_pendientes`,
    createdAtMs: Number(r.createdAt) || 0,
  }));

  return {
    kind: "pending_payment",
    label: "Pagos pendientes vencidos",
    icon: "💸",
    severity: filtered.length > 0 ? "critical" : "info",
    total: filtered.length,
    items,
    ctaAllPath: "/admin/crm?tab=pagos_pendientes",
  };
}

// Alertas TPV (4 KPIs agregados) — usan entityId sintético (-1..-4) porque
// no corresponden a una sola entidad concreta. El dismiss silencia el sub-tipo
// hasta que vuelva a aparecer nuevas filas que lo activen.
const TPV_ALERT_KEYS = [
  { entityId: -1, key: "stale_batches",     label: "Lotes TPV >2d sin conciliar",     icon: "⏱️" },
  { entityId: -2, key: "difference_batches",label: "Lotes TPV con diferencia",        icon: "⚖️" },
  { entityId: -3, key: "stale_movements",   label: "Movimientos banco >2d sin casar", icon: "🏦" },
  { entityId: -4, key: "unlinked_ops",      label: "Operaciones TPV sin vincular",    icon: "🔗" },
] as const;

async function sourceTpvAlerts(userId: number): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "tpv_alert");
  const twoDaysAgo = dateAgoYmd(2);

  const [staleBatches, differenceBatches, staleMovements, unlinkedOps] = await Promise.all([
    db.select({ cnt: sql<number>`COUNT(*)` }).from(cardTerminalBatches)
      .where(and(
        sql`${cardTerminalBatches.status} IN ('pending','suggested','auto_ready','review_required')`,
        lte(cardTerminalBatches.batchDate, twoDaysAgo),
      )),
    db.select({ cnt: sql<number>`COUNT(*)` }).from(cardTerminalBatches)
      .where(eq(cardTerminalBatches.status, "difference")),
    db.select({ cnt: sql<number>`COUNT(*)` }).from(bankMovements)
      .where(and(
        sql`CAST(${bankMovements.importe} AS DECIMAL(12,2)) > 0`,
        eq(bankMovements.conciliationStatus, "pendiente"),
        eq(bankMovements.status, "pendiente"),
        lte(bankMovements.fecha, twoDaysAgo),
      )),
    db.select({ cnt: sql<number>`COUNT(*)` }).from(cardTerminalOperations)
      .where(sql`${cardTerminalOperations.linkedEntityId} IS NULL AND ${cardTerminalOperations.status} NOT IN ('ignorado','incidencia','included_in_batch','settled')`),
  ]);

  const counts: Record<string, number> = {
    stale_batches:      Number(staleBatches[0]?.cnt ?? 0),
    difference_batches: Number(differenceBatches[0]?.cnt ?? 0),
    stale_movements:    Number(staleMovements[0]?.cnt ?? 0),
    unlinked_ops:       Number(unlinkedOps[0]?.cnt ?? 0),
  };

  const items: FeedItem[] = TPV_ALERT_KEYS
    .filter(k => counts[k.key] > 0 && !dismissed.has(k.entityId))
    .map(k => ({
      kind: "tpv_alert" as const,
      entityId: k.entityId,
      title: k.label,
      subtitle: `${counts[k.key]} ${counts[k.key] === 1 ? "elemento" : "elementos"}`,
      amount: null,
      severity: "critical" as const,
      ctaPath: "/admin/contabilidad/operaciones-tpv",
      createdAtMs: Date.now(),
    }));

  return {
    kind: "tpv_alert",
    label: "Conciliación TPV crítica",
    icon: "🖥️",
    severity: items.length > 0 ? "critical" : "info",
    total: items.length,
    items,
    ctaAllPath: "/admin/contabilidad/operaciones-tpv",
  };
}

async function sourceUpcomingReservations(userId: number, own: SiteFilters): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "upcoming_reservation");
  const tomorrow = tomorrowYmd();

  const rows = await db
    .select({
      id: reservations.id,
      reservationNumber: reservations.reservationNumber,
      customerName: reservations.customerName,
      productName: reservations.productName,
      people: reservations.people,
      bookingDate: reservations.bookingDate,
      createdAt: reservations.createdAt,
    })
    .from(reservations)
    .where(and(
      eq(reservations.status, "paid"),
      eq(reservations.bookingDate, tomorrow),
      own.reservation?.id(reservations.id),
    ))
    .orderBy(reservations.createdAt);

  const filtered = rows.filter(r => !dismissed.has(r.id));
  const items: FeedItem[] = filtered.slice(0, 5).map(r => ({
    kind: "upcoming_reservation" as const,
    entityId: r.id,
    title: r.customerName ?? r.reservationNumber ?? `#${r.id}`,
    subtitle: `${r.productName ?? ""} · ${r.people ?? 1} pax`,
    amount: null,
    severity: "info" as const,
    ctaPath: `/admin/crm?tab=reservations`,
    createdAtMs: Number(r.createdAt) || 0,
  }));

  return {
    kind: "upcoming_reservation",
    label: "Reservas mañana",
    icon: "📅",
    severity: "info",
    total: filtered.length,
    items,
    ctaAllPath: "/admin/crm?tab=reservations",
  };
}

/**
 * Tareas del CRM asignadas a este usuario que vencen hoy o están vencidas (crm-tasks). Solo si la
 * empresa tiene la capacidad; si la BD aún no tiene la tabla (migración 0008 sin aplicar), la sección
 * queda vacía y no rompe el resto del feed. No envía correos.
 */
async function sourceTasks(userId: number): Promise<FeedSection> {
  const empty: FeedSection = { kind: "task", label: "Tareas para hoy o vencidas", icon: "✅", severity: "info", total: 0, items: [], ctaAllPath: "/admin/crm/tareas" };
  try {
    const decision = await getCapabilityAccess().check("crm-tasks", { write: false });
    if (!decision.allowed) return empty;
    const dismissed = await getDismissedIds(userId, "task");
    const today = localYmd();
    const filtered = (await dueTasksFor(userId, today)).filter((t) => !dismissed.has(t.id));
    const overdue = filtered.some((t) => t.dueDate < today);
    const items: FeedItem[] = filtered.slice(0, 5).map((t) => ({
      kind: "task" as const,
      entityId: t.id,
      title: t.title,
      subtitle: t.dueDate < today ? `Vencida · ${t.dueDate}` : "Vence hoy",
      amount: null,
      severity: t.dueDate < today ? ("warning" as const) : ("info" as const),
      ctaPath: "/admin/crm/tareas",
      createdAtMs: 0,
    }));
    return { ...empty, severity: overdue ? "warning" : "info", total: filtered.length, items };
  } catch {
    return empty;
  }
}

/**
 * Comunidades con algo por revisar (social-token-net): solicitudes de entrada, publicaciones en revisión previa,
 * propuestas de miembros y reportes. Solo administración. Silenciar un aviso lo calla hasta que cambie lo pendiente
 * (el id lleva la comunidad y el total). Sin la capacidad o sin las migraciones 0027/0028, vacía.
 */
async function sourceCommunities(userId: number, role: string): Promise<FeedSection> {
  const empty: FeedSection = { kind: "community", label: "Comunidades por revisar", icon: "👥", severity: "info", total: 0, items: [], ctaAllPath: "/admin/comunidades" };
  if (role !== "admin") return empty;
  try {
    const decision = await getCapabilityAccess().check("social-token-net", { write: false });
    if (!decision.allowed) return empty;
    const { pendingByCommunity } = await import("../communityPollsDb");
    const dismissed = await getDismissedIds(userId, "community");
    const all = (await pendingByCommunity()).map((c) => ({ ...c, entityId: c.communityId * 10_000 + Math.min(9_999, c.members + c.posts + c.proposals + c.reports) }));
    const pending = all.filter((c) => !dismissed.has(c.entityId));
    const plural = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);
    const items: FeedItem[] = pending.slice(0, 5).map((c) => ({
      kind: "community" as const,
      entityId: c.entityId,
      title: c.name,
      subtitle: [plural(c.members, "solicitud", "solicitudes"), plural(c.posts, "publicación", "publicaciones"), plural(c.proposals, "propuesta", "propuestas"), plural(c.reports, "reporte", "reportes")].filter(Boolean).join(" · "),
      amount: null,
      severity: c.reports > 0 ? ("warning" as const) : ("info" as const),
      ctaPath: `/admin/comunidades/${c.communityId}`,
      createdAtMs: 0,
    }));
    return { ...empty, severity: pending.some((c) => c.reports > 0) ? "warning" : "info", total: pending.length, items };
  } catch {
    return empty;
  }
}

/**
 * Avisos al equipo de las Automatizaciones avanzadas (acción «Avisar al equipo en el panel») de los últimos 7 días. Solo
 * con la capacidad; sin la migración 0062 o sin poder leerlos, la sección queda vacía y no rompe el resto del feed.
 */
async function sourceAutomations(userId: number): Promise<FeedSection> {
  const empty: FeedSection = { kind: "automation", label: "Avisos de tus automatizaciones", icon: "⚙️", severity: "info", total: 0, items: [], ctaAllPath: "/admin/automatizaciones" };
  try {
    const decision = await getCapabilityAccess().check("automations-advanced", { write: false });
    if (!decision.allowed) return empty;
    const { automationService } = await import("../automations/runtime");
    const dismissed = await getDismissedIds(userId, "automation");
    const pending = (await automationService().notices(7, 100)).filter((n) => !dismissed.has(n.id));
    const items: FeedItem[] = pending.slice(0, 5).map((n) => ({
      kind: "automation" as const,
      entityId: n.id,
      title: n.title,
      subtitle: n.body,
      amount: null,
      severity: "info" as const,
      ctaPath: n.ctaPath ?? "/admin/automatizaciones",
      createdAtMs: new Date(n.createdAt).getTime(),
    }));
    return { ...empty, total: pending.length, items };
  } catch {
    return empty;
  }
}

/**
 * Cobros que no han podido aplicarse (sobre pedidos anulados, sin disponibilidad, segundo cargo…; paymentRevival.ts).
 * Prioritarios. El id lleva el número de incidencias del pedido: una nueva vuelve a avisar aunque se silenciara.
 */
async function paymentIncidents(role: string): Promise<FeedItem[]> {
  const rows = await db
    .select({ id: reservations.id, merchantOrder: reservations.merchantOrder, customerName: reservations.customerName, changesLog: reservations.changesLog })
    .from(reservations)
    .where(and(
      gte(reservations.updatedAt, msAgoMs(180)),
      sql`JSON_SEARCH(${reservations.changesLog}, 'one', ${PAYMENT_INCIDENT}, NULL, '$[*].action') IS NOT NULL`,
    ))
    .orderBy(reservations.id);
  const byOrder = new Map<string, FeedItem>();
  for (const r of rows) {
    if (byOrder.has(r.merchantOrder)) continue;
    const found = ((r.changesLog ?? []) as Array<{ ts: number; action: string; reason?: string; amountCents?: number; provider?: string }>).filter((e) => e?.action === PAYMENT_INCIDENT);
    const last = found[found.length - 1];
    if (!last) continue;
    byOrder.set(r.merchantOrder, {
      kind: "payment_incident",
      entityId: r.id * 100 + Math.min(99, found.length),
      title: INCIDENT_REASONS[last.reason as IncidentReason] ?? "Incidencia de cobro",
      subtitle: `${r.customerName ?? ""} · ${r.merchantOrder} · ${last.provider === "stripe" ? "Stripe" : "Redsys"} · ${new Date(last.ts).toISOString().slice(0, 10)}`,
      amount: last.amountCents != null ? last.amountCents / 100 : null,
      severity: "critical",
      ctaPath: "/admin/crm?tab=reservations",
      createdAtMs: last.ts,
    });
  }
  // Depósitos de restaurante (entityId negativo); sin el módulo o sin sus tablas, nada
  try {
    const [logs] = (await db.execute(sql`SELECT b.id, b.locator, b.guestName, b.depositAmount FROM restaurant_booking_logs l
      JOIN restaurant_bookings b ON b.id = l.bookingId WHERE l.action = ${PAYMENT_INCIDENT}`)) as unknown as [Array<Record<string, any>>];
    for (const b of logs) {
      byOrder.set(`r${b.id}`, { kind: "payment_incident", entityId: -Number(b.id), title: INCIDENT_REASONS.anulada_por_persona, subtitle: `${b.guestName} · ${b.locator} · Redsys`, amount: Number(b.depositAmount) || null, severity: "critical", ctaPath: "/admin/restaurantes", createdAtMs: 0 });
    }
  } catch (e) {
    console.error("[Avisos] No se pudieron leer las incidencias de restaurante:", (e as Error).message);
  }
  // Libro de efectos y bandeja de avisos: solo para la administración (ids negativos propios)
  if (role === "admin") {
    try {
      for (const i of await listLedgerIncidents(100)) {
        if (i.type === "retrying") continue;
        byOrder.set(i.id, { kind: "payment_incident", entityId: -((i.source === "effect" ? 1_000_000_000 : i.source === "notice" ? 1_500_000_000 : 2_000_000_000) + i.sourceId), title: LEDGER_TITLES[i.type], subtitle: `${i.order} · ${new Date(i.date).toISOString().slice(0, 10)}`, amount: i.amountCents == null ? null : i.amountCents / 100, severity: "critical", ctaPath: INCIDENTS_PATH, createdAtMs: i.date });
      }
    } catch (e) {
      console.error("[Avisos] No se pudieron leer las incidencias de cobro:", (e as Error).message);
    }
  }
  return Array.from(byOrder.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

const INCIDENTS_PATH = "/admin/pagos/incidencias";
const LEDGER_TITLES = {
  charged_without_service: "Cobrado sin servicio",
  double_charge: "Doble cargo",
  charge_on_cancelled: "Cobro sobre anulado",
  step_failed: "Paso posterior al cobro sin completar",
  unknown_result: "Resultado desconocido tras un cobro",
  mail_blocked: "Correo de un cobro sin enviar",
  retrying: "Paso reintentándose",
} as const;

async function sourcePaymentIncidents(userId: number, role: string): Promise<FeedSection> {
  const dismissed = await getDismissedIds(userId, "payment_incident");
  const pending = (await paymentIncidents(role)).filter((i) => !dismissed.has(i.entityId));
  return { kind: "payment_incident", label: "Cobros con incidencia", icon: "🚨", severity: pending.length ? "critical" : "info", total: pending.length, items: pending.slice(0, 5), ctaAllPath: role === "admin" ? INCIDENTS_PATH : "/admin/crm?tab=reservations" };
}

// ─── Router ─────────────────────────────────────────────────────────────────

export const notificationsRouter = router({
  /** Cobros con incidencia de la empresa: solo su administración. */
  paymentIncidentList: adminProcedure.query(() => listPaymentIncidents()),

  /**
   * Feed agregado. Devuelve las 6 secciones en orden de severidad.
   * Polling recomendado: cada 60s.
   */
  feed: staffProcedure.query(async ({ ctx }) => {
    const userId = ctx.user.id;
    const own = await tpvSiteFilters({ id: ctx.user.id, role: String(ctx.user.role) });
    const allSites = !own.sale || (await expenseSites({ id: ctx.user.id, role: String(ctx.user.role) })).global;
    const [
      sLeads, sQuotes, sCancellations, sPending, sTpv, sUpcoming, sTasks, sCommunities, sAutomations, sIncidents,
    ] = await Promise.all([
      sourceLeads(userId),
      sourceQuotes(userId),
      sourceCancellations(userId, own),
      sourcePendingPayments(userId, own),
      // Datáfonos y banco son de toda la empresa: avisos solo para quien trabaja en todas sus sedes
      allSites ? sourceTpvAlerts(userId) : sourceTpvAlerts(userId).then((s): FeedSection => ({ ...s, severity: "info", total: 0, items: [] })),
      sourceUpcomingReservations(userId, own),
      sourceTasks(userId),
      sourceCommunities(userId, String(ctx.user.role)),
      sourceAutomations(userId),
      sourcePaymentIncidents(userId, String(ctx.user.role)),
    ]);

    // Textos de las secciones según el modo de la empresa (pyme: oportunidades y pedidos)
    const voc = await panelVocabulary();
    sLeads.label = voc.leadsUnattended;
    sUpcoming.label = voc.upcomingOrders;
    if (voc.licensed) sPending.label = "Cobros pendientes vencidos";

    const sections: FeedSection[] = [
      sIncidents,      // dinero cobrado sin aplicar: lo primero
      sCancellations,  // critical primero
      sPending,
      sTpv,
      sTasks,
      sCommunities,
      sAutomations,
      sLeads,
      sQuotes,
      sUpcoming,       // info al final (no es alerta)
    ];

    // Total cuenta las secciones "actionable" (excluye upcoming_reservation,
    // que es solo informativa).
    const totalAlerts = sections
      .filter(s => s.kind !== "upcoming_reservation")
      .reduce((sum, s) => sum + s.total, 0);

    return { sections, totalAlerts };
  }),

  /** Silencia un item concreto para este usuario. Idempotente. */
  dismiss: staffProcedure
    .input(z.object({
      kind: z.enum([
        "lead", "quote", "cancellation", "pending_payment", "tpv_alert", "upcoming_reservation", "task", "community", "automation", "payment_incident",
      ]),
      entityId: z.number().int(),
    }))
    .mutation(async ({ input, ctx }) => {
      // INSERT IGNORE-equivalent vía ON DUPLICATE KEY UPDATE no-op
      await db.execute(sql`
        INSERT INTO admin_notification_dismissals (user_id, kind, entity_id, dismissed_at)
        VALUES (${ctx.user.id}, ${input.kind}, ${input.entityId}, ${Date.now()})
        ON DUPLICATE KEY UPDATE dismissed_at = VALUES(dismissed_at)
      `);
      return { ok: true };
    }),

  /** Silencia todos los items actuales de una sección para este usuario. */
  dismissAll: staffProcedure
    .input(z.object({
      kind: z.enum([
        "lead", "quote", "cancellation", "pending_payment", "tpv_alert", "upcoming_reservation", "task", "community", "automation", "payment_incident",
      ]),
    }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.user.id;
      const own = await tpvSiteFilters({ id: ctx.user.id, role: String(ctx.user.role) });
      // Recolectar entityIds vigentes de la sección y dismiss-arlos todos.
      let entityIds: number[] = [];
      if (input.kind === "lead") {
        const s = await sourceLeads(userId);
        entityIds = s.items.map(i => i.entityId);
        // Si la sección tiene más de 5 items, también dismiss los no-mostrados.
        if (s.total > entityIds.length) {
          const rows = await db.select({ id: leads.id }).from(leads)
            .where(eq(leads.opportunityStatus, "nueva"));
          entityIds = rows.map(r => r.id);
        }
      } else if (input.kind === "quote") {
        const rows = await db.select({ id: quotes.id }).from(quotes)
          .where(eq(quotes.status, "enviado"));
        entityIds = rows.map(r => r.id);
      } else if (input.kind === "cancellation") {
        const rows = await db.select({ id: cancellationRequests.id }).from(cancellationRequests)
          .where(and(inArray(cancellationRequests.operationalStatus, [
            "recibida", "en_revision", "pendiente_documentacion", "pendiente_decision",
          ] as any), own.requests));
        entityIds = rows.map(r => r.id);
      } else if (input.kind === "pending_payment") {
        const rows = await db.select({ id: pendingPayments.id }).from(pendingPayments)
          .where(and(eq(pendingPayments.status, "pending"), own.reservation?.id(pendingPayments.reservationId)));
        entityIds = rows.map(r => r.id);
      } else if (input.kind === "tpv_alert") {
        entityIds = TPV_ALERT_KEYS.map(k => k.entityId);
      } else if (input.kind === "upcoming_reservation") {
        const rows = await db.select({ id: reservations.id }).from(reservations)
          .where(and(eq(reservations.bookingDate, tomorrowYmd()), own.reservation?.id(reservations.id)));
        entityIds = rows.map(r => r.id);
      } else if (input.kind === "task") {
        entityIds = (await dueTasksFor(userId).catch(() => [])).map(t => t.id);
      } else if (input.kind === "community") {
        entityIds = (await sourceCommunities(userId, String(ctx.user.role))).items.map(i => i.entityId);
      } else if (input.kind === "payment_incident") {
        entityIds = (await paymentIncidents(String(ctx.user.role))).map(i => i.entityId);
      } else if (input.kind === "automation") {
        const { automationService } = await import("../automations/runtime");
        entityIds = (await automationService().notices(7, 100).catch(() => [])).map(n => n.id);
      }

      if (entityIds.length === 0) return { ok: true, dismissed: 0 };

      // Batch insert con ON DUPLICATE KEY UPDATE.
      const now = Date.now();
      const values = entityIds.map(id => sql`(${ctx.user.id}, ${input.kind}, ${id}, ${now})`);
      await db.execute(sql`
        INSERT INTO admin_notification_dismissals (user_id, kind, entity_id, dismissed_at)
        VALUES ${sql.join(values, sql`, `)}
        ON DUPLICATE KEY UPDATE dismissed_at = VALUES(dismissed_at)
      `);
      return { ok: true, dismissed: entityIds.length };
    }),
});
