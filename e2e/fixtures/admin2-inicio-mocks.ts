/**
 * Fixtures sintéticos deterministas de Inicio y Pendientes (SOLO laboratorio y pruebas; la producción nunca los usa).
 * `dataFor(perfil)` devuelve un objeto por procedimiento tRPC (valor o función de la entrada). Perfiles: completa (empresa
 * ficticia completa con cobrado con serie y periodo anterior, clientes, llamadas, conversaciones y pendientes de todos los
 * tipos), web (solo web y comunicaciones), vacio, error, sinpermiso, carga, prueba. Hora fija: sábado 26/12/2026 10:00.
 */
export const NOW = new Date("2026-12-26T10:00:00+01:00").getTime();
export const DAY = 86_400_000;

const BIZ = [
  "crm-contacts", "crm-accounts", "crm-activity", "crm-tags", "crm-leads", "crm-quotes", "crm-tasks",
  "shop-catalog", "shop-orders", "shop-checkout", "bill-invoices", "bill-cash", "bill-payments", "cms-editor", "cms-pages-forms", "admin-panel", "admin-users",
];
const WEB = ["cms-editor", "cms-domain", "cms-pages-forms", "cms-blog", "cms-seo", "admin-panel", "comms-email"];
const COMMS = ["phone", "whatsapp-ai"];

const overviewFor = (caps: string[], state = "active", seatsFull = true) => ({
  mode: "multi", licensing: "capabilities", plan: { key: "business", name: "Business" }, state,
  trial: state === "trial" ? { endsAt: NOW + 3 * DAY, daysLeft: 3 } : null,
  capabilities: caps.map((id) => ({ id, name: id, tier: "business", group: id.split("-")[0], writable: true, status: "active" })),
  visible: caps, readOnly: [],
  limits: [{ metric: "users", label: "Usuarios", included: 3, used: seatsFull ? 3 : 1 }],
  upgradeUrl: "https://elephant.example/planes",
});

/** Serie diaria determinista (suma = total). */
function series(days: number, total: number, seed: number) {
  const raw = Array.from({ length: days }, (_, i) => 22 + i * 0.4 + Math.sin(i * 1.47 + seed) * 9 + Math.cos(i * 0.84 + seed) * 5);
  const s = raw.reduce((a, b) => a + b, 0);
  let rest = total;
  return raw.map((v, i) => {
    const r = i === days - 1 ? rest : Math.round((v * total) / s);
    rest -= r;
    const d = new Date(NOW - (days - 1 - i) * DAY);
    return { date: d.toISOString().slice(0, 10), amount: r };
  });
}
const TOTAL: Record<number, number> = { 7: 6480, 30: 24860, 90: 71350 };
const summaryFor = (days: number, zero = false) => {
  const total = zero ? 0 : TOTAL[days] ?? 24860;
  return {
    period: { days, from: NOW - days * DAY, to: NOW, prevFrom: NOW - 2 * days * DAY, prevTo: NOW - days * DAY, tz: "Europe/Madrid" },
    collected: { status: "ok", data: { amount: total, count: zero ? 0 : days, series: series(days, total, 3), previous: zero ? null : { amount: Math.round(total / 1.186), count: days }, change: zero ? null : 0.186, coverage: { withoutPaidAt: 0, amountFromTotal: 0 } } },
    receivable: { status: "ok", data: { count: 2, amount: 2100 } },
    requests: { status: "ok", data: { received: zero ? 0 : days === 7 ? 9 : days === 30 ? 29 : 81, unattended: zero ? 0 : 2 } },
    paidOrdersInProgress: { status: "ok", data: { count: 1 } },
    awaitingQuotes: { status: "ok", data: { count: 2, amount: 3330 } },
    newClients: { status: "ok", data: { count: zero ? 0 : days === 7 ? 12 : days === 30 ? 48 : 135 } },
    funnel: { status: "ok", data: { received: 29, quoted: 12, accepted: 6, paid: 4 } },
  };
};

const RECENT = [
  { kind: "sale", title: "Venta en caja · ticket 0042", detail: "Marta López", at: NOW - 40 * 60_000, href: "/admin/crm" },
  { kind: "invoice", title: "Factura FAC-2026-0148 emitida", detail: "Estudio Norte", at: NOW - 2 * 3600_000, href: "/admin/crm?tab=invoices" },
  { kind: "quote", title: "Presupuesto PRES-2026-0086 enviado", detail: "Sierra Digital", at: NOW - 3 * 3600_000, href: "/admin/crm?tab=quotes" },
  { kind: "client", title: "Cliente nuevo", detail: "Carlos Martín", at: NOW - 26 * 3600_000, href: "/admin/crm/clientes/3" },
  { kind: "lead", title: "Solicitud web", detail: "Laura Gómez Prieto", at: NOW - 30 * 3600_000, href: "/admin/crm" },
];

const wizard = (done: boolean) => {
  const ids = ["welcome", "company", "fiscal", "brand", "activity", "client", "product", "web", "operation", "comms", "finish"];
  const doneSet = new Set(done ? ids : ["welcome", "company", "fiscal", "client"]);
  const plan = { steps: ids.map((id) => ({ id, status: doneSet.has(id) ? "done" : "pending", recommended: id === "brand", byData: false })), hidden: [], nextStep: done ? null : "brand", percent: done ? 100 : 36, done: doneSet.size, total: ids.length, completedAt: done ? NOW : null };
  return {
    progress: { version: 1, steps: Object.fromEntries(ids.map((id) => [id, { status: doneSet.has(id) ? "done" : "pending", at: null }])), completedAt: done ? NOW : null, updatedAt: NOW - 10 * DAY },
    nextStep: plan.nextStep, percent: plan.percent, plan,
    facts: { identity: true, fiscal: true, brand: false, activity: false, clients: 4, products: 2, quotes: 0, comms: false, webEdited: true },
    company: { tradeName: "Big Elephant", legalName: "Big Elephant SL", taxId: "B00000000", country: "ES", currency: "EUR", timezone: "Europe/Madrid" },
    comms: { fromName: "", replyTo: "", whatsapp: "" }, activity: null, profile: null, activities: ["servicios"], sectorModules: [],
    seats: { used: 1, limit: 3 }, licence: { plan: "business", userLimit: 3, endsAt: null, daysLeft: null, readOnly: false }, fiscalFromRegistry: true,
  };
};

export type Profile = "completa" | "web" | "vacio" | "error" | "sinpermiso" | "carga" | "prueba";
export function dataFor(profile: Profile): Record<string, unknown | ((input: any) => unknown)> {
  const caps = profile === "web" ? [...WEB, ...COMMS] : [...BIZ, ...COMMS];
  const zero = profile === "vacio";
  const role = profile === "sinpermiso" ? "monitor" : "admin";
  return {
    "auth.me": { id: 1, openId: "o", name: "Jorge Grande", email: "jorge@empresa.example", role },
    "subscription.overview": overviewFor(caps, profile === "prueba" ? "trial" : "active", !zero),
    "subscription.conversionStatus": { enabled: false },
    "config.getPublicSettings": { brand_name: "Big Elephant", panel_install_mode: "multi" },
    "config.listFeatureFlags": [{ key: "zadarma_enabled", enabled: true }],
    "modules.active": { modules: [], navigation: [] },
    "panel.navigation": { entries: [], routes: [] },
    "notifications.feed": { totalAlerts: zero ? 0 : 1, sections: zero ? [] : [{ kind: "lead", label: "Oportunidades", total: 2, severity: "warning", ctaAllPath: "/admin/crm?tab=leads", items: [] }] },
    "crmTasks.summary": { minePending: zero ? 0 : 3, mineOverdue: zero ? 0 : 1, mineDueToday: 0, unassigned: 0 },
    "setupWizard.status": wizard(zero),
    "coreHome.summary": (i: { days?: number }) => summaryFor(i?.days ?? 30, zero),
    "coreHome.pending": zero ? [] : [{ key: "requestsUnanswered", count: 2 }, { key: "leadsUnattended", count: 1 }, { key: "quotesWaiting", count: 2 }, { key: "paidOrders", count: 0 }],
    "coreHome.recentActivity": { items: zero ? [] : RECENT },
    "coreHome.operations": { pendingEnrollments: { items: [] } },
    "coreHome.agenda": { days: 7, from: NOW, to: NOW + 7 * DAY, total: 0, groups: [], nextAfter: null, calendarHref: "/admin/operaciones/calendario" },
    "coreHome.academy": null,
    "zadarma.deskOverview": { since: 0, timeZone: "Europe/Madrid", counts: { received: zero ? 0 : 30, made: zero ? 0 : 16, missed: zero ? 0 : 5, answeredByAi: 2, answered: 20, pendingCallbacks: zero ? 0 : 3 }, recent: [], sync: { state: "ok" } },
    "whatsappCloud.conversations": { total: zero ? 0 : 1, rows: zero ? [] : [{ id: 1, needsHuman: true, awaitingHuman: true, unreadCount: 2 }] },
  };
}

