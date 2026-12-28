/**
 * Pendientes del equipo (Inicio y /admin/pendientes, Admin 2.0): lógica pura que convierte las lecturas que YA existen
 * en una lista agrupada. Sin React ni red: la usan el hook y las pruebas.
 *
 * Reglas de producto:
 *  - Tres grupos: actividad (lo que espera a una persona), configuración (pasos del asistente, solo administración) y
 *    contrato (prueba, estado y plazas). Un módulo opcional sin contratar NO es una incidencia y nunca aparece.
 *  - Solo contadores: ningún teléfono, nombre de llamada ni extracto de mensaje entra en la lista.
 *  - Abrir una llamada perdida no la resuelve: el texto de la llamada lo dice.
 *  - `count: null` en una cola = no se pudo leer; no se convierte en 0 (se avisa de que la lista es parcial).
 */
import type { LucideIcon } from "lucide-react";
import {
  Banknote, CalendarX, CheckSquare, ClipboardList, FileClock, Inbox, MessageCircle, PhoneMissed, Receipt, Rocket, Settings, ShoppingBag, Target, Users,
} from "lucide-react";
import { homeQueueHref } from "@shared/homeQueues";
import type { HomePendingItem, HomePeriod } from "@shared/coreHomeSummary";
import { configurationSteps, type SetupPlan, type SetupStep } from "@shared/setupWizard";
import { PLANS_HREF, SUBSCRIPTION_PATH } from "@shared/subscriptionRecovery";
import { SETUP_WIZARD_PATH } from "@/components/SetupWizardLink";

export type PendingGroup = "activity" | "setup" | "contract";
export type PendingTone = "red" | "green" | "amber" | "purple" | "blue";

export interface PendingItem {
  id: string;
  group: PendingGroup;
  tone: PendingTone;
  icon: LucideIcon;
  /** Clave de texto (`home.pend.item.*`) y valores del plural. */
  titleKey: string;
  detailKey?: string;
  values: Record<string, string | number>;
  /** Cuántos registros representa (suma del contador de «Requiere atención»). */
  n: number;
  href: string;
}

export interface PendingInputs {
  days: HomePeriod;
  /** Capacidades y rol ya resueltos por quien llama. */
  can: { leads: boolean; quotes: boolean; orders: boolean; isAdmin: boolean };
  own?: HomePendingItem[] | null;
  feed?: Array<{ kind: string; total: number; ctaAllPath: string }> | null;
  enrollments?: Array<{ editionId: number; productTitle: string; requested: number; waitlisted: number; href: string }> | null;
  tasks?: { minePending: number; mineOverdue: number } | null;
  callbacks?: number | null;
  chats?: { waiting: number; truncated: boolean } | null;
  plan?: SetupPlan | null;
  fiscalMissing?: boolean;
  overview?: {
    state: string;
    trial: { daysLeft: number } | null;
    plan: { key: string; name: string } | null;
    limits: Array<{ metric: string; included: number | null; used: number | null }>;
    readOnly: string[];
  } | null;
  contractHref?: string;
}

const FEED: Record<string, { icon: LucideIcon; tone: PendingTone }> = {
  payment_incident: { icon: Banknote, tone: "red" },
  cancellation: { icon: CalendarX, tone: "red" },
  pending_payment: { icon: Banknote, tone: "red" },
  tpv_alert: { icon: Receipt, tone: "red" },
  community: { icon: Users, tone: "purple" },
};

const SETUP_ICON: Partial<Record<SetupStep, LucideIcon>> = { client: Users, comms: MessageCircle };

/** Construye la lista completa, ya ordenada por urgencia dentro de cada grupo. Pura. */
export function buildPendientes(i: PendingInputs): { items: PendingItem[]; partial: boolean } {
  const items: PendingItem[] = [];
  let partial = false;

  // ── Actividad ──────────────────────────────────────────────────────────────
  if (typeof i.callbacks === "number" && i.callbacks > 0) {
    items.push({ id: "callbacks", group: "activity", tone: "red", icon: PhoneMissed, titleKey: "callbacks", detailKey: "callbacksDetail", values: { n: i.callbacks }, n: i.callbacks, href: "/admin/atencion-comercial/centralita" });
  }
  if (i.chats && i.chats.waiting > 0) {
    items.push({ id: "chats", group: "activity", tone: "green", icon: MessageCircle, titleKey: i.chats.truncated ? "chatsMany" : "chats", detailKey: "chatsDetail", values: { n: i.chats.waiting }, n: i.chats.waiting, href: "/admin/atencion-comercial/whatsapp-business" });
  }
  const OWN = {
    requestsUnanswered: { tone: "blue", icon: Inbox, href: homeQueueHref("requestsUnanswered", i.days), allowed: i.can.leads },
    leadsUnattended: { tone: "purple", icon: Target, href: homeQueueHref("leadsUnattended", i.days), allowed: i.can.leads },
    quotesWaiting: { tone: "amber", icon: FileClock, href: homeQueueHref("quotesWaiting", i.days), allowed: i.can.quotes },
    paidOrders: { tone: "blue", icon: ShoppingBag, href: "/admin/tienda/pedidos?estado=paid", allowed: i.can.orders },
  } as const;
  for (const p of i.own ?? []) {
    const d = OWN[p.key];
    if (!d?.allowed) continue;
    if (p.count == null) {
      partial = true;
      continue;
    }
    if (p.count > 0) items.push({ id: p.key, group: "activity", tone: d.tone, icon: d.icon, titleKey: p.key, detailKey: `${p.key}Detail`, values: { n: p.count }, n: p.count, href: d.href });
  }
  const t = i.tasks;
  if (t) {
    if (t.mineOverdue > 0) items.push({ id: "tasksOverdue", group: "activity", tone: "red", icon: CheckSquare, titleKey: "tasksOverdue", detailKey: "tasksDetail", values: { n: t.mineOverdue }, n: t.mineOverdue, href: "/admin/crm/tareas" });
    else if (t.minePending > 0) items.push({ id: "tasksMine", group: "activity", tone: "blue", icon: CheckSquare, titleKey: "tasksMine", detailKey: "tasksDetail", values: { n: t.minePending }, n: t.minePending, href: "/admin/crm/tareas" });
  }
  for (const s of i.feed ?? []) {
    const d = FEED[s.kind];
    // Oportunidades, presupuestos y tareas salen con su propio filtro; «pedidos para mañana» no es un pendiente
    if (!d || s.total <= 0) continue;
    items.push({ id: `feed-${s.kind}`, group: "activity", tone: d.tone, icon: d.icon, titleKey: `feed_${s.kind}`, values: { n: s.total }, n: s.total, href: s.ctaAllPath });
  }
  for (const e of i.enrollments ?? []) {
    const n = e.requested + e.waitlisted;
    if (n > 0) items.push({ id: `enroll-${e.editionId}`, group: "activity", tone: "amber", icon: ClipboardList, titleKey: "enrollments", detailKey: "enrollmentsDetail", values: { n, product: e.productTitle }, n, href: e.href });
  }
  const urgency: Record<PendingTone, number> = { red: 0, amber: 1, green: 2, purple: 3, blue: 4 };
  items.sort((a, b) => urgency[a.tone] - urgency[b.tone]);

  // ── Contrato (solo administración) ─────────────────────────────────────────
  const o = i.overview;
  if (i.can.isAdmin && o) {
    const href = i.contractHref ?? PLANS_HREF;
    if (o.state === "trial" && o.trial && o.trial.daysLeft > 0) {
      items.push({ id: "trial", group: "contract", tone: o.trial.daysLeft <= 3 ? "amber" : "blue", icon: Rocket, titleKey: "trial", detailKey: "trialDetail", values: { n: o.trial.daysLeft, plan: o.plan?.name ?? "Elephant Core" }, n: 1, href });
    } else if (o.state === "trial_expired") {
      items.push({ id: "trialExpired", group: "contract", tone: "red", icon: Rocket, titleKey: "trialExpired", detailKey: "trialExpiredDetail", values: {}, n: 1, href });
    } else if (o.state === "suspended" || o.state === "read_only" || o.state === "pending") {
      items.push({ id: `state-${o.state}`, group: "contract", tone: o.state === "pending" ? "blue" : "red", icon: Rocket, titleKey: `state_${o.state}`, detailKey: `state_${o.state}Detail`, values: {}, n: 1, href: SUBSCRIPTION_PATH });
    }
    const users = o.limits.find((l) => l.metric === "users");
    if (users && users.included != null && users.used != null && users.included > 0 && users.used >= users.included) {
      items.push({ id: "seats", group: "contract", tone: "amber", icon: Users, titleKey: "seats", detailKey: "seatsDetail", values: { used: users.used, included: users.included }, n: 1, href: SUBSCRIPTION_PATH });
    }
    if (o.readOnly.length > 0 && o.state !== "read_only") {
      items.push({ id: "readOnly", group: "contract", tone: "amber", icon: Settings, titleKey: "readOnly", detailKey: "readOnlyDetail", values: { n: o.readOnly.length }, n: 1, href: SUBSCRIPTION_PATH });
    }
  }

  // ── Configuración (solo administración) ────────────────────────────────────
  if (i.can.isAdmin && i.plan) {
    const pending = configurationSteps(i.plan.steps).filter((s) => s.status !== "done");
    for (const s of pending) {
      items.push({ id: `setup-${s.id}`, group: "setup", tone: "purple", icon: SETUP_ICON[s.id] ?? Settings, titleKey: "setupStep", detailKey: s.status === "skipped" ? "setupSkipped" : s.recommended ? "setupRecommended" : "setupPending", values: { step: s.id }, n: 1, href: SETUP_WIZARD_PATH });
    }
    if (i.fiscalMissing && !pending.some((s) => s.id === "fiscal")) {
      items.push({ id: "fiscal", group: "setup", tone: "amber", icon: Receipt, titleKey: "fiscal", detailKey: "fiscalDetail", values: {}, n: 1, href: SETUP_WIZARD_PATH });
    }
  }
  return { items, partial };
}

/** Total del contador «Requiere atención»: suma de los registros pendientes de todos los grupos. */
export const pendientesTotal = (items: readonly PendingItem[]): number => items.reduce((s, x) => s + x.n, 0);

/** Orden de los grupos en la página. */
export const PENDING_GROUPS: readonly PendingGroup[] = ["activity", "contract", "setup"];
