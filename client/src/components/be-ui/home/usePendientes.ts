/**
 * Lecturas de Inicio y Pendientes (Admin 2.0). Reutiliza SOLO consultas que ya existen y las combina según rol y
 * capacidades; no hay backend nuevo. Distingue cuatro estados por fuente: `off` (sin permiso o sin licencia: no se pinta),
 * `loading`, `error` (la lectura falló: se dice, nunca se convierte en 0) y `ok`.
 *
 * Solo contadores de telefonía y WhatsApp: aunque las consultas devuelvan filas, aquí no se lee ningún teléfono, nombre
 * ni extracto de mensaje.
 *
 * Contratos que faltan en el servidor (la interfaz los omite con elegancia hasta que existan):
 *  - Llamadas «por devolver» sin cargar filas (hoy `zadarma.deskOverview` lee hasta 2.000 filas).
 *  - Llamadas del periodo seleccionado (hoy solo «hoy»), conversaciones de WhatsApp sin leer en total y por periodo.
 *  - Serie diaria y serie del periodo anterior de cada indicador (hoy solo la del cobrado, y el anterior solo como total).
 *  - Tareas vencidas de toda la empresa y reservas «de hoy».
 */
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { DEFAULT_HOME_PERIOD, type HomePeriod } from "@shared/coreHomeSummary";
import { trialConversionHref } from "@shared/subscriptionRecovery";
import { buildPendientes, pendientesTotal, type PendingItem } from "./pendientesModel";

export type SourceState<T> = { status: "off" } | { status: "loading" } | { status: "error" } | { status: "ok"; data: T };

const off = { status: "off" } as const;

/** ¿La consulta falló por falta de permiso (no es un error de lectura)? */
export function isForbidden(e: unknown): boolean {
  const code = (e as { data?: { code?: string } } | null | undefined)?.data?.code;
  return code === "FORBIDDEN" || code === "UNAUTHORIZED";
}

function state<T>(enabled: boolean, q: { isLoading: boolean; isError: boolean; error: unknown; data: unknown }, pick: (d: any) => T): SourceState<T> {
  if (!enabled) return off;
  if (q.isError) return isForbidden(q.error) ? off : { status: "error" };
  if (q.isLoading || q.data === undefined) return { status: "loading" };
  return { status: "ok", data: pick(q.data) };
}

/** Rol y capacidades que gobiernan qué se ve (comodidad de la interfaz: el servidor sigue autorizando cada lectura). */
export function useHomeAccess() {
  const { user } = useAuth();
  const role = (user as { role?: string } | null)?.role ?? "user";
  const isAdmin = role === "admin";
  const isSales = isAdmin || role === "agente";
  const sub = usePanelSubscription();
  const canClients = isSales && sub.can("crm-contacts");
  const canLeads = isSales && sub.can("crm-leads");
  const canQuotes = isSales && sub.can("crm-quotes");
  const canOrders = isSales && sub.can("shop-orders");
  const canInvoices = isSales && sub.can("bill-invoices");
  const canCash = isAdmin && sub.can("bill-cash");
  const canTasks = isSales && sub.can("crm-tasks");
  const canPhone = isSales && sub.can("phone");
  const canChats = isSales && sub.can("whatsapp-ai");
  const hasBusiness = canClients || canLeads || canQuotes || canOrders || canInvoices || canCash || canTasks;
  return { user, role, isAdmin, isSales, sub, canClients, canLeads, canQuotes, canOrders, canInvoices, canCash, canTasks, canPhone, canChats, hasBusiness, showBusiness: isSales && hasBusiness };
}
export type HomeAccess = ReturnType<typeof useHomeAccess>;

const POLL = { retry: 1, staleTime: 60_000, refetchInterval: 120_000, refetchIntervalInBackground: false } as const;

/** Contadores de telefonía y WhatsApp (solo números) para las tarjetas y para Pendientes. */
export function useCommsCounters(a: HomeAccess) {
  const desk = trpc.zadarma.deskOverview.useQuery(undefined, { enabled: a.canPhone, ...POLL });
  const chats = trpc.whatsappCloud.conversations.useQuery({ needsHuman: true, limit: 100, offset: 0 }, { enabled: a.canChats, ...POLL });
  const calls: SourceState<{ today: number; missed: number; callbacks: number }> = state(a.canPhone, desk, (d: { counts: { received: number; made: number; missed: number; pendingCallbacks: number } }) => ({
    today: d.counts.received + d.counts.made,
    missed: d.counts.missed,
    callbacks: d.counts.pendingCallbacks,
  }));
  const conv: SourceState<{ waiting: number; truncated: boolean }> = state(a.canChats, chats, (d: { total: number; rows: Array<{ awaitingHuman?: boolean }> }) => ({
    waiting: d.rows.filter((r) => r.awaitingHuman).length,
    // Más de 100 conversaciones con una persona al mando: el contador se corta en el tamaño de página
    truncated: d.total > d.rows.length,
  }));
  return { calls, conv, retry: () => { void desk.refetch(); void chats.refetch(); } };
}

/** Pendientes agrupados (actividad, contrato, configuración) con el estado de cada fuente. */
export function usePendientes(days: HomePeriod = DEFAULT_HOME_PERIOD, access?: HomeAccess) {
  const own = useHomeAccess();
  const a = access ?? own;
  const inTrial = !!a.sub.data?.trial && a.sub.data.trial.daysLeft > 0;
  const conversion = trpc.subscription.conversionStatus.useQuery(undefined, { enabled: a.isAdmin && inTrial, retry: false, staleTime: 300_000 });
  const wizard = trpc.setupWizard.status.useQuery(undefined, { enabled: a.isAdmin && (a.hasBusiness || a.sub.can("admin-panel")), retry: false, staleTime: 60_000 });
  const feed = trpc.notifications.feed.useQuery(undefined, { enabled: a.showBusiness, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const pending = trpc.coreHome.pending.useQuery(undefined, { enabled: a.showBusiness, ...POLL });
  const ops = trpc.coreHome.operations.useQuery(undefined, { enabled: a.isAdmin && a.hasBusiness, retry: 1, staleTime: 30_000 });
  const tasks = trpc.crmTasks.summary.useQuery(undefined, { enabled: a.canTasks, retry: 1 });
  const comms = useCommsCounters(a);

  const sources = {
    pending: state(a.showBusiness, pending, (d) => d),
    feed: state(a.showBusiness, feed, (d) => d),
    tasks: state(a.canTasks, tasks, (d) => d),
    wizard: state(a.isAdmin, wizard, (d) => d),
    calls: comms.calls,
    chats: comms.conv,
  };
  const failed = Object.values(sources).some((s) => s.status === "error");
  const loading = Object.values(sources).some((s) => s.status === "loading");
  const ok = <T,>(s: SourceState<T>): T | null => (s.status === "ok" ? s.data : null);

  const w = wizard.data;
  const contractHref = trialConversionHref(a.sub.data?.plan?.key, conversion.data?.enabled);
  const built = buildPendientes({
    days,
    can: { leads: a.canLeads, quotes: a.canQuotes, orders: a.canOrders, isAdmin: a.isAdmin },
    own: ok(sources.pending),
    feed: ok(sources.feed)?.sections ?? null,
    enrollments: ops.data?.pendingEnrollments.items ?? null,
    tasks: ok(sources.tasks),
    callbacks: ok(sources.calls)?.callbacks ?? null,
    chats: ok(sources.chats),
    plan: w && !(w.plan.completedAt !== null && w.plan.steps.every((s) => s.status === "done")) ? w.plan : null,
    fiscalMissing: !!w && !w.facts.fiscal && a.sub.can("bill-invoices"),
    overview: a.sub.data ?? null,
    contractHref,
  });
  const items: PendingItem[] = built.items;
  // «Hay algo que leer»: alguna fuente está activa para esta persona
  const anySource = Object.values(sources).some((s) => s.status !== "off") || (a.isAdmin && !!a.sub.data);
  return {
    items,
    total: pendientesTotal(items),
    activityTotal: pendientesTotal(items.filter((x) => x.group === "activity")),
    partial: built.partial || failed,
    failed,
    loading,
    anySource,
    access: a,
    retry: () => {
      void pending.refetch(); void feed.refetch(); void tasks.refetch(); void wizard.refetch(); void ops.refetch(); comms.retry();
    },
  };
}
