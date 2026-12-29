/**
 * Escenarios del laboratorio. Cada fixture es `procedimiento -> valor | (entrada, escenario) => valor`.
 * Para sustituir un fixture por el de otro agente basta crear `ref-<lo-que-sea>.mjs` en esta carpeta que exporte
 * `export default (ctx) => ({ "procedimiento": valor })`: se carga el último y pisa lo anterior (ver index.mjs).
 */
import { DAY, NOW, HOY_INICIO, rng, pick, dia } from "./util.mjs";
import { crearClientes, serieCobros, resumenCobros, periodo, historialCliente, PRODUCTOS_EJ } from "./negocio.mjs";

const CAP_NEGOCIO = ["crm-contacts", "crm-accounts", "crm-activity", "crm-tags", "crm-leads", "crm-quotes", "crm-tasks", "crm-funnel-advanced",
  "shop-catalog", "shop-variants", "shop-store", "shop-checkout", "shop-orders", "shop-coupons", "deals-coupons", "pricing-rules", "inventory-basic", "purchasing-basic", "supplier-settlements", "multichannel", "bookings-generic",
  "bill-invoices", "bill-series", "bill-taxes", "bill-payments", "bill-cash", "bill-reports", "tax-filings", "accounting-general", "bank-import-pos", "pos-advanced", "reports-advanced", "contracts-esign", "travel-net"];
const CAP_WEB = ["cms-editor", "cms-domain", "cms-pages-forms", "cms-blog", "cms-seo", "seo-control", "geo-control", "ads-manager"];
const CAP_COMMS = ["comms-email", "comms-whatsapp-links", "email-campaigns", "whatsapp-ai", "voice-ai", "reception-ai", "phone", "auto-basic", "automations-advanced", "copilot-advanced"];
const CAP_ADMIN = ["admin-panel", "admin-users"];

const PERFILES = {
  completa: {
    etiqueta: "Casa Ejemplo · completa", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, ...CAP_COMMS], clientes: 48, negocio: true, comunicaciones: true, escala: 1,
  },
  web: {
    etiqueta: "Casa Ejemplo · web y comunicaciones", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_WEB.slice(0, 5), "comms-email", "comms-whatsapp-links", "whatsapp-ai", "voice-ai", "reception-ai", "phone"], clientes: 0, negocio: false, comunicaciones: true, escala: 0.4,
  },
  telefonia: {
    etiqueta: "Casa Ejemplo · telefonía simulada (sin Zadarma)", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, ...CAP_COMMS], clientes: 48, negocio: true, comunicaciones: true, escala: 1,
  },
  telefoniavacia: {
    etiqueta: "Casa Ejemplo · telefonía simulada, sin actividad (estados vacíos)", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, ...CAP_COMMS], clientes: 48, negocio: true, comunicaciones: true, escala: 1,
  },
  sinlicencia: {
    etiqueta: "Casa Ejemplo · sin telefonía contratada", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, "comms-email", "comms-whatsapp-links"], clientes: 48, negocio: true, comunicaciones: false, escala: 1,
  },
  minima: {
    etiqueta: "Casa Ejemplo · mínima (estados vacíos)", empresa: "Casa Ejemplo", razon: "Casa Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "trial",
    caps: [...CAP_ADMIN, "crm-contacts", "crm-tasks", "comms-email"], clientes: 3, negocio: false, comunicaciones: false, escala: 0.05, vacio: true,
  },
  // Admin 3.0: una empresa por producto (identidad en el menú); detalle en ref-admin3.mjs
  academia: { etiqueta: "Academia Ejemplo · Elephant Academy, web y tienda", empresa: "Academia Ejemplo", razon: "Academia Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "crm-contacts", "crm-leads", "crm-quotes", "shop-catalog", "shop-orders", "shop-checkout", "bill-invoices", "bill-payments", "cms-editor", "cms-pages-forms", "comms-email"], modulos: ["learning"], clientes: 12, negocio: true, comunicaciones: false, escala: 0.4 },
  solostudio: { etiqueta: "Web Ejemplo · solo Elephant Studio", empresa: "Web Ejemplo", razon: "Web Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "cms-editor", "cms-pages-forms"], clientes: 0, negocio: false, comunicaciones: false, escala: 0.05, vacio: true },
  solovoz: { etiqueta: "Voz Ejemplo · solo Elephant Voice", empresa: "Voz Ejemplo", razon: "Voz Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "phone"], telefonia: true, clientes: 0, negocio: false, comunicaciones: true, escala: 0.1, vacio: true },
  solorecepcion: { etiqueta: "Recepción Ejemplo · solo Reception AI", empresa: "Recepción Ejemplo", razon: "Recepción Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "reception-ai"], clientes: 0, negocio: false, comunicaciones: true, escala: 0.1, vacio: true },
  solowhatsapp: { etiqueta: "Chat Ejemplo · solo WhatsApp AI", empresa: "Chat Ejemplo", razon: "Chat Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "whatsapp-ai"], telefonia: true, clientes: 0, negocio: false, comunicaciones: true, escala: 0.1, vacio: true },
  connect: { etiqueta: "Connect Ejemplo · pack Elephant Connect", empresa: "Connect Ejemplo", razon: "Connect Ejemplo SL", plan: { key: "essential", name: "Essential" }, estado: "active",
    caps: [...CAP_ADMIN, "crm-contacts", "phone", "reception-ai", "whatsapp-ai"], telefonia: true, clientes: 6, negocio: false, comunicaciones: true, escala: 0.2 },
  ecosistema: { etiqueta: "Ecosistema Ejemplo · todos los productos", empresa: "Ecosistema Ejemplo", razon: "Ecosistema Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, ...CAP_COMMS], modulos: ["learning"], telefonia: true, clientes: 48, negocio: true, comunicaciones: true, escala: 1 },
  // Estados de contratación: Studio en solo lectura, WhatsApp AI pendiente de configurar, Voice suspendida y Reception AI cancelada
  estados: { etiqueta: "Estados Ejemplo · solo lectura, pendiente, suspendido y cancelado", empresa: "Estados Ejemplo", razon: "Estados Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active",
    caps: [...CAP_ADMIN, ...CAP_WEB, "whatsapp-ai"], soloLectura: CAP_WEB, pendientes: ["whatsapp-ai"], modulos: ["learning"], clientes: 0, escala: 1 },
  restringido: { etiqueta: "Academia Ejemplo · empleado con permisos limitados", empresa: "Academia Ejemplo", razon: "Academia Ejemplo SL", plan: { key: "business", name: "Business" }, estado: "active", rol: "agente",
    caps: [...CAP_ADMIN, ...CAP_NEGOCIO, ...CAP_WEB, ...CAP_COMMS], modulos: ["learning"], telefonia: true, clientes: 12, negocio: true, comunicaciones: true, escala: 0.4 },
};
export const NOMBRES_ESCENARIO = Object.keys(PERFILES);

export function construirEscenario(id) {
  const p = PERFILES[id];
  if (!p) throw new Error(`Escenario desconocido: ${id} (usa ${NOMBRES_ESCENARIO.join(" | ")})`);
  const caps = p.caps;
  const tiene = (c) => caps.includes(c);
  const crm = tiene("crm-leads") || tiene("crm-quotes");
  const facturacion = tiene("bill-invoices");
  const tienda = tiene("shop-orders");
  const r = rng(99);
  const clientes = crearClientes(p.clientes).map((c, i) => c); // sin clientes en «web»
  const serie = serieCobros(11, p.escala);

  const overview = {
    mode: "multi", licensing: "capabilities", plan: p.plan, state: p.estado,
    trial: p.estado === "trial" ? { endsAt: NOW + 9 * DAY, daysLeft: 9 } : null,
    capabilities: caps.map((cid) => ({ id: cid, name: cid, tier: p.plan.key, group: cid.split("-")[0], writable: true })),
    visible: caps.filter((c) => !p.pendientes?.includes(c)), readOnly: p.soloLectura ?? [], setupPending: p.pendientes ?? [],
    limits: [{ metric: "users", label: "Usuarios", included: 10, used: 4 }],
    upgradeUrl: "https://elephant.example/planes",
  };

  const nPend = p.vacio ? 0 : p.negocio ? 1 : 1;
  const feedSecciones = p.vacio ? [] : [
    ...(crm ? [{ kind: "lead", label: "Solicitudes sin atender", icon: "👤", severity: "warning", total: 7, ctaAllPath: "/admin/crm?tab=leads", items: [
      { kind: "lead", entityId: 1, title: "Retiros del Sur SC", subtitle: "info@retirosdelsur.example", amount: 2400, severity: "warning", ctaPath: "/admin/crm?tab=leads", createdAtMs: NOW - 2 * 3600_000 },
      { kind: "lead", entityId: 2, title: "Julia Hartmann", subtitle: "julia@ejemplo.invalid", amount: 780, severity: "warning", ctaPath: "/admin/crm?tab=leads", createdAtMs: NOW - 7 * 3600_000 },
      { kind: "lead", entityId: 3, title: "Pablo Navarro Díaz", subtitle: "pablo@ejemplo.invalid", amount: null, severity: "warning", ctaPath: "/admin/crm?tab=leads", createdAtMs: NOW - 26 * 3600_000 },
    ] },
    { kind: "quote", label: "Presupuestos por vencer", icon: "📄", severity: "info", total: 5, ctaAllPath: "/admin/crm?tab=quotes", items: [
      { kind: "quote", entityId: 31, title: "PRES-2026-0031 · Retiro de bienestar", subtitle: "Estudio Alba Verde SL", amount: 1890, severity: "info", ctaPath: "/admin/crm?tab=quotes", createdAtMs: NOW - 9 * DAY },
      { kind: "quote", entityId: 30, title: "PRES-2026-0030 · Taller de respiración", subtitle: "Marta Ruiz Olmedo", amount: 450, severity: "info", ctaPath: "/admin/crm?tab=quotes", createdAtMs: NOW - 8 * DAY },
    ] }] : []),
    ...(facturacion ? [{ kind: "pending_payment", label: "Cobros pendientes", icon: "💶", severity: "warning", total: 4, ctaAllPath: "/admin/crm?tab=invoices", items: [
      { kind: "pending_payment", entityId: 8, title: "FAC-2026-0008", subtitle: "Marta Ruiz Olmedo", amount: 240, severity: "warning", ctaPath: "/admin/crm?tab=invoices", createdAtMs: NOW - 12 * DAY },
    ] }] : []),
    { kind: "task", label: "Tareas para hoy o vencidas", icon: "✅", severity: "warning", total: 4, ctaAllPath: "/admin/crm/tareas", items: [
      { kind: "task", entityId: 1, title: "Enviar propuesta del retiro de otoño", subtitle: "Vence hoy", amount: null, severity: "info", ctaPath: "/admin/crm/tareas", createdAtMs: 0 },
      { kind: "task", entityId: 2, title: "Llamar a Estudio Alba Verde", subtitle: "Vencida · 2026-12-23", amount: null, severity: "warning", ctaPath: "/admin/crm/tareas", createdAtMs: 0 },
    ] },
  ];

  const vacioResumen = (dias) => ({ period: periodo(dias), collected: null, receivable: null, requests: null, paidOrdersInProgress: null, awaitingQuotes: null, newClients: null, funnel: null });
  const resumen = ({ days } = { days: 30 }) => {
    const dias = [7, 30, 90].includes(days) ? days : 30;
    const base = vacioResumen(dias);
    if (p.vacio) return { ...base, collected: { status: "ok", data: { amount: 0, count: 0, series: Array.from({ length: dias }, (_, k) => ({ date: dia(HOY_INICIO - (dias - 1 - k) * DAY), amount: 0 })), previous: null, change: null, coverage: { withoutPaidAt: 0, amountFromTotal: 0 } } }, newClients: { status: "ok", data: { count: 0 } } };
    const out = { ...base };
    if (tienda || facturacion) out.collected = { status: "ok", data: resumenCobros(serie, dias) };
    if (facturacion) out.receivable = { status: "ok", data: { count: 9, amount: 6840.5 } };
    if (crm) {
      out.requests = { status: "ok", data: { received: Math.round(dias * 0.9), unattended: 7 } };
      out.awaitingQuotes = { status: "ok", data: { count: 5, amount: 8420 } };
      out.funnel = { status: "ok", data: { received: Math.round(dias * 0.9), quoted: Math.round(dias * 0.5), accepted: Math.round(dias * 0.22), paid: Math.round(dias * 0.17) } };
    }
    if (tienda) out.paidOrdersInProgress = { status: "ok", data: { count: 3 } };
    if (tiene("crm-contacts")) out.newClients = { status: "ok", data: { count: Math.round(dias * 0.35) } };
    return out;
  };

  const f = {
    "auth.me": { id: 1, openId: "lab-admin", name: "Jorge Grande", email: "jorge@ejemplo.invalid", role: "admin", isActive: true, tenantId: "casa-ejemplo" },
    "auth.logout": { success: true },
    "subscription.overview": overview,
    "subscription.conversionStatus": { enabled: false },
    "config.getPublicSettings": { brand_name: p.empresa, panel_install_mode: "multi", admin_ui_version: "2" },
    "config.listFeatureFlags": [],
    "config.setAdminUiVersion": { success: true },
    "modules.active": { modules: [], navigation: [] },
    "panel.navigation": { entries: [], routes: [] },
    "notifications.feed": { totalAlerts: feedSecciones.reduce((s, x) => s + x.total, 0), sections: feedSecciones },
    "notifications.dismiss": { success: true }, "notifications.dismissAll": { success: true },
    "crmTasks.summary": { minePending: p.vacio ? 0 : 4, mineOverdue: p.vacio ? 0 : 1 },
    "crmTasks.list": { rows: p.vacio ? [] : [
      { id: 1, title: "Enviar propuesta del retiro de otoño", status: "pendiente", dueDate: new Date(NOW + 0 * DAY).toISOString() },
      { id: 2, title: "Llamar a Estudio Alba Verde", status: "pendiente", dueDate: new Date(NOW - 3 * DAY).toISOString() },
      { id: 3, title: "Confirmar alojamiento del retiro", status: "pendiente", dueDate: new Date(NOW + 2 * DAY).toISOString() },
      { id: 4, title: "Revisar el presupuesto de Retiros del Sur", status: "hecha", dueDate: null },
    ] },
    "setupWizard.status": (() => { const ids = ["welcome","company","fiscal","brand","activity","client","product","web","operation","comms","finish"]; return { progress: { version: 1, steps: Object.fromEntries(ids.map((i) => [i, { status: "done", at: null }])), completedAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY }, nextStep: null, percent: 100, plan: { steps: ids.map((i) => ({ id: i, status: "done", recommended: false, byData: false })), hidden: [], nextStep: null, percent: 100, done: ids.length, total: ids.length, completedAt: NOW - 30 * DAY }, facts: { identity: true, fiscal: true, brand: true, activity: true, clients: 48, products: 7, quotes: 12, comms: true }, company: { tradeName: p.empresa, legalName: p.razon, taxId: "B00000000", address: "Calle del Mar 12", postalCode: "11004", city: "Cádiz", province: "Cádiz", country: "ES", currency: "EUR", timezone: "Europe/Madrid", publicPhone: "", publicEmail: "", publicLocation: "" }, comms: { fromName: "", replyTo: "", whatsapp: "" }, activity: null, profile: null, activities: ["servicios"], sectorModules: [], seats: { used: 4, limit: 10 }, licence: { plan: p.plan.key, userLimit: 10, endsAt: null, daysLeft: null, readOnly: false }, fiscalFromRegistry: true }; })(),
    "support.list": [], "support.available": { available: false },
    "zadarma.status": { enabled: false, configured: false },
    "recurringSessions.status": { available: false },
    "newsletter.status": { available: false },
    "ghlInbox.legacyStatus": { enabled: false },
    "zadarma.deskIncoming": [], "zadarma.webPhoneSession": { enabled: false }, "zadarma.phoneSchema": { checked: true, ready: false },
    "whatsappCloud.conversations": { rows: [], total: 0 },
    "public.getTheme": {}, "public.getSiteLocales": ["es", "de"], "public.getMenuItems": [], "uiLocale.get": { locale: "es" },
    // Inicio
    "coreHome.summary": resumen,
    "coreHome.pending": p.vacio ? [] : [
      { key: "requestsUnanswered", count: crm ? 7 : null }, { key: "leadsUnattended", count: crm ? 3 : null },
      { key: "quotesWaiting", count: crm ? 5 : null }, { key: "paidOrders", count: tienda ? 3 : null },
    ].filter((x) => x.count !== null || false),
    "coreHome.agenda": p.vacio || !tiene("bookings-generic") ? { days: 7, from: HOY_INICIO, to: HOY_INICIO + 7 * DAY, total: 0, groups: [], nextAfter: null, calendarHref: "/admin/calendario" } : {
      days: 7, from: HOY_INICIO, to: HOY_INICIO + 7 * DAY, total: 9, calendarHref: "/admin/calendario", nextAfter: null,
      groups: [
        { experienceId: 1, productTitle: "Taller de respiración consciente", next: { editionId: 11, label: "Taller de respiración · 28.12", startsAt: HOY_INICIO + 2 * DAY + 18 * 3600_000, endsAt: null, timezone: "Europe/Madrid", capacity: 14, reserved: 11 }, count: 3, href: "/admin/crm/convocatorias?producto=1" },
        { experienceId: 2, productTitle: "Retiro de bienestar · 5 noches", next: { editionId: 12, label: "Retiro de invierno", startsAt: HOY_INICIO + 4 * DAY, endsAt: HOY_INICIO + 9 * DAY, timezone: "Europe/Madrid", capacity: 12, reserved: 12 }, count: 1, href: "/admin/crm/convocatorias?producto=2" },
        { experienceId: 3, productTitle: "Sesión individual de coaching", next: { editionId: 13, label: "Sesión · 30.12", startsAt: HOY_INICIO + 4 * DAY + 10 * 3600_000, endsAt: null, timezone: "Europe/Madrid", capacity: null, reserved: 2 }, count: 5, href: "/admin/crm/convocatorias?producto=3" },
      ],
    },
    "coreHome.academy": null,
    "coreHome.operations": { visible: false, allClear: true, webRequests: { total: 0, items: [] }, pendingEnrollments: { total: 0, items: [] }, unpaidQuotes: { total: 0, items: [] }, upcomingEditions: { total: 0, items: [] }, upcomingSessions: { total: 0, items: [] }, pendingServices: { total: 0, items: [] } },
    "coreHome.indicators": p.vacio ? { sales: { today: { amount: 0, count: 0 }, month: { amount: 0, count: 0 } }, unpaidInvoices: { count: 0, amount: 0 }, awaitingQuotes: { count: 0, amount: 0 }, newClients: { count: 0 }, pendingOnlineOrders: { count: 0 } } : {
      sales: { today: { amount: serie[179].amount, count: serie[179].count }, month: { amount: resumenCobros(serie, 26).amount, count: resumenCobros(serie, 26).count } },
      unpaidInvoices: { count: 9, amount: 6840.5 }, awaitingQuotes: { count: 5, amount: 8420 }, newClients: { count: 11 }, pendingOnlineOrders: { count: tienda ? 3 : 0 },
    },
    "coreHome.recentActivity": { items: p.vacio ? [] : [
      { kind: "sale", title: "Venta en caja · ticket 0142", detail: "Marta Ruiz Olmedo", at: NOW - 40 * 60_000, href: "/admin/crm" },
      { kind: "quote", title: "Presupuesto PRES-2026-0031 enviado", detail: "Estudio Alba Verde SL", at: NOW - 3 * 3600_000, href: "/admin/crm" },
      { kind: "client", title: "Cliente nuevo", detail: "Daniel Fischer", at: NOW - 6 * 3600_000, href: "/admin/crm/clientes/3" },
      { kind: "lead", title: "Solicitud web", detail: "Laura Gómez Prieto", at: NOW - 9 * 3600_000, href: "/admin/crm" },
      { kind: "invoice", title: "Factura FAC-2026-0098 cobrada", detail: "Julia Hartmann", at: NOW - 26 * 3600_000, href: "/admin/crm" },
      { kind: "sale", title: "Pedido online #1043", detail: "Pablo Navarro Díaz", at: NOW - 30 * 3600_000, href: "/admin/crm" },
      { kind: "client", title: "Cliente nuevo", detail: "Sofía Vega Soto", at: NOW - 48 * 3600_000, href: "/admin/crm" },
      { kind: "quote", title: "Presupuesto PRES-2026-0029 aceptado", detail: "Daniel Fischer", at: NOW - 50 * 3600_000, href: "/admin/crm" },
    ] },
    "crmTags.list": [{ id: 1, name: "VIP", color: "#b99a73" }, { id: 2, name: "Retiro 2027", color: "#4f8ef7" }, { id: 3, name: "Alemania", color: "#2f9e6b" }],
    "crmTags.forEntities": (entrada) => Object.fromEntries((entrada?.ids ?? entrada?.entityIds ?? []).map((id) => [id, id % 3 === 0 ? [{ id: 1, name: "VIP", color: "#b99a73" }] : id % 5 === 0 ? [{ id: 2, name: "Retiro 2027", color: "#4f8ef7" }] : []])),
    // Clientes
    "crm.clients.list": (e = {}) => {
      const q = (e.search ?? "").toLowerCase();
      const fil = clientes.filter((c) => (!q || `${c.name} ${c.email} ${c.company ?? ""} ${c.city}`.toLowerCase().includes(q)) && (!e.type || (e.type === "company" ? !!c.company : !c.company)));
      return { items: fil.slice(e.offset ?? 0, (e.offset ?? 0) + (e.limit ?? 50)), total: fil.length };
    },
    "crm.clients.stats": { total: clientes.length, companies: clientes.filter((c) => c.company).length, individuals: clientes.filter((c) => !c.company).length, newThisMonth: Math.min(clientes.length, 11) },
    "crm.clients.get": (e) => { const c = clientes.find((x) => x.id === e?.id) ?? clientes[0]; return c ? { ...c, quotes: [] } : {}; },
    "crm.clients.getHistory": (e) => { const c = clientes.find((x) => x.id === e?.id) ?? clientes[0]; return c ? historialCliente(c) : { client: null, quotes: [], reservations: [], invoices: [], tpvTickets: {}, emails: [], lead: null }; },
    "crm.clients.notes": (e) => ({ available: true, items: e?.clientId % 2 ? [
      { id: 1, body: "Interesada en el retiro de otoño; llamar la semana que viene.", authorName: "Jorge Grande", createdAt: new Date(NOW - 5 * DAY).toISOString() },
      { id: 2, body: "Pide factura a nombre de la sociedad.", authorName: "Marta Ruiz", createdAt: new Date(NOW - 21 * DAY).toISOString() },
    ] : [{ id: 3, body: "Primera toma de contacto por teléfono. Muy amable.", authorName: "Jorge Grande", createdAt: new Date(NOW - 40 * DAY).toISOString() }] }),
    "crm.clients.findDuplicates": [],
    "crm.clients.mailDelivery": {}, "customerEmail.deliveryStatus": null,
    "crm.quotes.list": { rows: clientes.slice(0, p.negocio ? 12 : 0).map((c, i) => ({ id: 31 - i, quoteNumber: `PRES-2026-${String(31 - i).padStart(4, "0")}`, title: PRODUCTOS_EJ[i % PRODUCTOS_EJ.length], status: ["enviado", "borrador", "aceptado", "enviado"][i % 4], total: 300 + i * 137, clientId: c.id, clientName: c.name, clientEmail: c.email, createdAt: new Date(NOW - (i * 3 + 1) * DAY).toISOString() })), total: p.negocio ? 12 : 0 },
    "crm.invoices.listAll": { items: clientes.slice(0, p.negocio ? 12 : 0).map((c, i) => ({ id: 98 - i, invoiceNumber: `FAC-2026-${String(98 - i).padStart(4, "0")}`, invoiceType: "factura", clientName: c.name, total: String(120 + i * 91), status: i % 4 === 1 ? "emitida" : "cobrada", issuedAt: new Date(NOW - (i * 4 + 2) * DAY).toISOString(), createdAt: new Date(NOW - (i * 4 + 2) * DAY).toISOString() })), total: p.negocio ? 12 : 0 },
    "crm.leads.counters": { total: crm ? 12 : 0, nueva: crm ? 5 : 0, enviada: crm ? 4 : 0, ganada: crm ? 2 : 0, perdida: crm ? 1 : 0, valorNueva: 3200, valorEnviada: 5400, valorGanada: 2100, valorPerdida: 400 },
    "search.global": (e) => ({ results: clientes.filter((c) => c.name.toLowerCase().includes(String(e?.query ?? e?.q ?? "").toLowerCase())).slice(0, 8).map((c) => ({ type: "client", id: c.id, title: c.name, subtitle: c.email, href: `/admin/crm/clientes/${c.id}` })) }),
  };
  return { id, perfil: p, etiqueta: p.etiqueta, fixtures: f, caps };
}
