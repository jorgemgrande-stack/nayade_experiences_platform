/**
 * Cobertura de Big Elephant Admin 2.0 sobre el inventario de pantallas (solo medicion, no edita nada).
 * Datos y mock() copiados de e2e/visual-global.spec.ts (tRPC simulado en el navegador, sin backend): lo medido es PRESENTACION con datos
 * ficticios, no prueba de datos reales. Cada ruta /admin/** del inventario se abre con Admin 2.0 (be.admin2=1), tema oscuro,
 * 1440x900 y 390x844; se registra render, errores de consola, auditoria (e2e/admin2-audit.ts) y una captura reducida.
 *
 *   COB_BATCH=1/8 VISUAL_PORT=5251 pnpm exec playwright test e2e/admin2-cobertura.spec.ts --workers=2 --timeout=180000 --retries=0
 */
import { test, type Page } from "@playwright/test";
import { auditPage } from "./admin2-audit";
import fs from "node:fs";
import path from "node:path";

const COB = path.resolve(process.env.COB_DIR ?? "../cobertura");
const RAW = path.join(COB, process.env.COB_LEGACY ? "raw-legacy" : "raw");
const SHOTS = path.join(COB, "capturas");
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const DAY = 86_400_000;
const NOW = Date.now();
const CAPS = [
  "crm-contacts", "crm-accounts", "crm-activity", "crm-tags", "crm-leads", "crm-quotes", "crm-tasks",
  "shop-catalog", "shop-variants", "shop-store", "shop-checkout", "shop-orders", "shop-coupons",
  "cms-editor", "cms-domain", "cms-pages-forms", "cms-blog", "cms-seo",
  "bill-invoices", "bill-series", "bill-taxes", "bill-payments", "bill-cash", "bill-reports",
  "admin-panel", "admin-users", "tax-filings", "comms-email", "comms-whatsapp-links", "auto-basic",
];
const overview = {
  mode: "multi", licensing: "capabilities", plan: { key: "essential", name: "Essential" }, state: "trial",
  trial: { endsAt: NOW + 6 * DAY, daysLeft: 6 },
  capabilities: CAPS.map((id) => ({ id, name: id, tier: "essential", group: id.split("-")[0], writable: true })),
  visible: CAPS, readOnly: [],
  limits: [{ metric: "users", label: "Usuarios", included: 3, used: 1 }],
  upgradeUrl: "https://elephant.example/planes",
};
const steps = ["welcome", "company", "fiscal", "brand", "activity", "client", "product", "web", "operation", "comms", "finish"];
const doneSet = new Set(["welcome", "company", "fiscal", "client"]);
const plan = { steps: steps.map((id) => ({ id, status: doneSet.has(id) ? "done" : "pending", recommended: false, byData: false })), hidden: ["sector"], nextStep: "brand", percent: 36, done: doneSet.size, total: steps.length, completedAt: null };
const wizard = {
  progress: { version: 1, steps: Object.fromEntries(steps.map((id) => [id, { status: doneSet.has(id) ? "done" : "pending", at: null }])), completedAt: null, updatedAt: NOW },
  nextStep: "brand", percent: 36, plan,
  facts: { identity: true, fiscal: true, brand: false, activity: false, clients: 4, products: 2, quotes: 0, comms: false },
  company: { tradeName: "Casa Ejemplo", legalName: "Casa Ejemplo SL", taxId: "B00000000", address: "", postalCode: "", city: "", province: "", country: "ES", currency: "EUR", timezone: "Europe/Madrid", publicPhone: "", publicEmail: "", publicLocation: "" },
  comms: { fromName: "", replyTo: "", whatsapp: "" }, activity: null, profile: null, activities: ["servicios"], sectorModules: [],
  seats: { used: 1, limit: 3 }, licence: { plan: "essential", userLimit: 3, endsAt: null, daysLeft: 6, readOnly: false }, fiscalFromRegistry: true,
};

const NAMES = [
  ["Marta Ruiz Olmedo", "marta.ruiz@ejemplo.invalid", "+34 600 111 222", "Sevilla", null],
  ["Estudio Alba Verde SL", "hola@albaverde.example", "+34 955 000 321", "Cádiz", "Estudio Alba Verde SL"],
  ["Daniel Fischer", "daniel.fischer@ejemplo.invalid", "+49 170 555 0101", "München", null],
  ["Laura Gómez Prieto", "laura.gomez@ejemplo.invalid", "+34 611 222 333", "Zahora", null],
  ["Retiros del Sur SC", "info@retirosdelsur.example", "+34 956 777 888", "Conil", "Retiros del Sur SC"],
  ["Julia Hartmann", "julia.hartmann@ejemplo.invalid", null, "Berlin", null],
  ["Pablo Navarro Díaz", "pablo.navarro@ejemplo.invalid", "+34 622 333 444", "Málaga", null],
] as const;
const clients = NAMES.map((n, i) => ({ id: i + 1, name: n[0], email: n[1], phone: n[2], company: n[4], nif: n[4] ? `B1234567${i}` : null, city: n[3], createdAt: new Date(NOW - (i + 1) * 3 * DAY).toISOString() }));

const data: Record<string, unknown> = {
  "auth.me": { id: 1, openId: "o", name: "Jorge Grande", email: "jorge@empresa.example", role: "admin" },
  "subscription.overview": overview,
  "subscription.conversionStatus": { enabled: false },
  "config.getPublicSettings": { brand_name: "Casa Ejemplo", panel_install_mode: "multi" },
  "config.listFeatureFlags": [],
  "modules.active": { modules: [], navigation: [] },
  "panel.navigation": { entries: [], routes: [] },
  "notifications.feed": { totalAlerts: 5, sections: [
    { kind: "lead", label: "Solicitudes nuevas", total: 3, severity: "warning", ctaAllPath: "/admin/crm?tab=leads", items: [] },
    { kind: "quote", label: "Presupuestos sin respuesta", total: 2, severity: "info", ctaAllPath: "/admin/crm?tab=quotes", items: [] },
  ] },
  "crmTasks.summary": { minePending: 4, mineOverdue: 1 },
  "setupWizard.status": wizard,
  "coreHome.indicators": {
    sales: { today: { amount: 240, count: 2 }, month: { amount: 3180.5, count: 14 } },
    unpaidInvoices: { count: 3, amount: 1120 }, awaitingQuotes: { count: 5, amount: 4890 }, newClients: { count: 7 }, pendingOnlineOrders: { count: 0 },
  },
  "coreHome.recentActivity": { items: [
    { kind: "sale", title: "Venta en caja · ticket 0042", detail: "Marta Ruiz Olmedo", at: NOW - 40 * 60_000, href: "/admin/crm" },
    { kind: "quote", title: "Presupuesto PRES-2026-0031 enviado", detail: "Estudio Alba Verde SL", at: NOW - 3 * 3600_000, href: "/admin/crm" },
    { kind: "client", title: "Cliente nuevo", detail: "Daniel Fischer", at: NOW - 26 * 3600_000, href: "/admin/crm/clientes/3" },
    { kind: "lead", title: "Solicitud web", detail: "Laura Gómez Prieto", at: NOW - 30 * 3600_000, href: "/admin/crm" },
  ] },
  "crm.clients.list": { items: clients, total: clients.length },
  "crm.clients.stats": { total: 7, companies: 2, individuals: 5, newThisMonth: 4 },
  "crmTags.list": [{ id: 1, name: "VIP", color: "#b99a73" }, { id: 2, name: "Retiro 2027", color: "#4f8ef7" }],
  "crmTags.forEntities": { 1: [{ id: 1, name: "VIP", color: "#b99a73" }], 2: [{ id: 2, name: "Retiro 2027", color: "#4f8ef7" }], 4: [{ id: 1, name: "VIP", color: "#b99a73" }, { id: 2, name: "Retiro 2027", color: "#4f8ef7" }] },
  "crm.clients.getHistory": {
    client: { ...clients[1], id: 2, address: "Calle del Mar 12", postalCode: "11004", country: "ES", leadId: null, notes: "Prefiere contacto por correo. Facturar a la sociedad." },
    quotes: [{ id: 31, quoteNumber: "PRES-2026-0031", title: "Retiro de bienestar · 5 noches", total: "1890.00", status: "enviado", createdAt: new Date(NOW - 3 * DAY).toISOString() }],
    reservations: [{ id: 12, reservationNumber: "RES-0012", productName: "Retiro de primavera", amountTotal: 94500, amountPaid: 94500, status: "paid", channel: "ONLINE_ASISTIDO", paymentMethod: "transferencia", createdAt: new Date(NOW - 12 * DAY).toISOString(), paidAt: new Date(NOW - 11 * DAY).toISOString() }],
    invoices: [{ id: 5, invoiceNumber: "FAC-2026-0005", total: "945.00", status: "cobrada", reservationId: 12, issuedAt: new Date(NOW - 11 * DAY).toISOString(), createdAt: new Date(NOW - 11 * DAY).toISOString(), paymentMethod: "transferencia" }],
    tpvTickets: {}, emails: [{ id: 1, subject: "Confirmación de su reserva", recipientEmail: "hola@albaverde.example", status: "sent", createdAt: new Date(NOW - 12 * DAY).toISOString() }], lead: null,
  },
  "crm.clients.notes": { available: true, items: [{ id: 1, body: "Interesada en el retiro de otoño; llamar la semana que viene.", authorName: "Jorge Grande", createdAt: new Date(NOW - 5 * DAY).toISOString() }] },
  "crmTasks.list": { rows: [
    { id: 1, title: "Enviar propuesta del retiro de otoño", status: "pendiente", dueDate: new Date(NOW + 2 * DAY).toISOString() },
    { id: 2, title: "Confirmar alojamiento", status: "hecha", dueDate: null },
  ] },
  "customerEmail.deliveryStatus": null,
};


// Economía y Administración (feat/ux2-economia-admin): datos ficticios mínimos para que las pantallas rendericen
const usr = (i: number, n: string, role: string, active = true) => ({ id: i, name: n, email: n.toLowerCase().replace(/[^a-z]+/g, ".") + "@ejemplo.invalid", role, isActive: active, createdAt: new Date(NOW - i * 20 * DAY).toISOString(), lastSignedIn: new Date(NOW - i * DAY).toISOString(), loginMethod: "email", openId: "o" + i });
Object.assign(data, {
  "admin.getUsers": [usr(1, "Jorge Grande", "admin"), usr(2, "Marta Ruiz", "agent"), usr(3, "Daniel Fischer", "user"), usr(4, "Laura Gómez", "agent", false)],
  "admin.getRbacStatus": { available: false },
  "gestoria.obligations.list": [
    { id: 1, model: "303", name: "IVA 1T", period: "1T", dueDate: new Date(NOW + 5 * DAY).toISOString(), status: "pendiente" },
    { id: 2, model: "111", name: "Retenciones 1T", period: "1T", dueDate: new Date(NOW - 3 * DAY).toISOString(), status: "pagado" },
  ],
  "gestoria.dossiers.list": [], "gestoria.access.list": [],
});

const products = [
  ["Retiro de bienestar · 5 noches", "Retiros", 189000, true, true], ["Taller de respiración consciente", "Talleres", 4500, true, false],
  ["Sesión individual de coaching", "Sesiones", 9000, true, false], ["Escapada de otoño en Berchtesgaden", "Viajes", 129000, false, false],
  ["Formación: fundamentos", "Formación", 24900, true, true], ["Pack bienestar (3 sesiones)", "Packs", 24000, true, false],
].map((p, i) => ({ id: i + 1, title: p[0], slug: "p" + i, categoryId: 1, category: { id: 1, name: p[1] }, categoryName: p[1], basePrice: p[2], price: p[2], isActive: p[3], isFeatured: p[4], image1: null, duration: "1 día", difficulty: "all", sortOrder: i, taxRate: 21 }));
const inv = (i: number, n: string, t: number, st: string, ty = "factura") => ({ id: i, invoiceNumber: (ty === "abono" ? "AB-2026-" : "FAC-2026-") + String(i).padStart(4, "0"), invoiceType: ty, clientName: n, clientEmail: n.toLowerCase().replace(/[^a-z]+/g, ".") + "@ejemplo.invalid", total: t, subtotal: +(t / 1.21).toFixed(2), tax: +(t - t / 1.21).toFixed(2), status: st, paymentMethod: "transferencia", paymentMethodShown: "transferencia", createdAt: new Date(NOW - i * 2 * DAY).toISOString(), pdfUrl: null });
Object.assign(data, {
  "crm.quotes.list": { rows: [
    { id: 1, quoteNumber: "PRES-2026-0031", title: "Retiro de bienestar · 5 noches", status: "enviado", total: 1890, clientId: 2, clientName: "Estudio Alba Verde SL", clientEmail: "hola@albaverde.example", createdAt: new Date(NOW - 3 * DAY).toISOString(), sentAt: new Date(NOW - 2 * DAY).toISOString(), viewedAt: null, paidAt: null },
    { id: 2, quoteNumber: "PRES-2026-0030", title: "Taller de respiración", status: "borrador", total: 450, clientId: 1, clientName: "Marta Ruiz Olmedo", clientEmail: "marta.ruiz@ejemplo.invalid", createdAt: new Date(NOW - 5 * DAY).toISOString() },
    { id: 3, quoteNumber: "PRES-2026-0029", title: "Escapada de otoño", status: "aceptado", total: 1290, clientId: 3, clientName: "Daniel Fischer", clientEmail: "daniel@ejemplo.invalid", createdAt: new Date(NOW - 9 * DAY).toISOString(), paidAt: new Date(NOW - 7 * DAY).toISOString() },
  ], total: 3 },
  "crm.reservations.list": { rows: [
    { id: 1, reservationNumber: "RES-0012", customerName: "Estudio Alba Verde SL", customerEmail: "hola@albaverde.example", productName: "Retiro de primavera", amountTotal: 94500, amountPaid: 94500, status: "paid", channel: "ONLINE_ASISTIDO", paymentMethod: "transferencia", createdAt: new Date(NOW - 12 * DAY).toISOString(), paidAt: new Date(NOW - 11 * DAY).toISOString(), invoiceNumber: "FAC-2026-0005", invoicePdfUrl: null },
    { id: 2, reservationNumber: "RES-0013", customerName: "Daniel Fischer", customerEmail: "daniel@ejemplo.invalid", productName: "Sesión individual", amountTotal: 9000, amountPaid: 0, status: "pending_payment", channel: "TELEFONO", createdAt: new Date(NOW - 2 * DAY).toISOString() },
  ], total: 2 },
  "products.getAll": products,
  "products.getCategories": [{ id: 1, name: "Retiros", slug: "retiros" }],
  "products.getLocations": [],
  "crm.invoices.listAll": { items: [inv(9, "Estudio Alba Verde SL", 945, "cobrada"), inv(8, "Marta Ruiz Olmedo", 240, "emitida"), inv(7, "Daniel Fischer", 1890, "cobrada"), inv(6, "Retiros del Sur SC", 520.5, "vencida"), inv(5, "Laura Gómez Prieto", 90, "cobrada"), inv(4, "Julia Hartmann", 120, "abono", "abono")], total: 6, summary: { subtotal: 3050, grandTotal: 3690.5, tax: 640.5, abonosTotal: 120, netTotal: 3570.5 } },
  "crm.leads.counters": { total: 12, nueva: 5, enviada: 4, ganada: 2, perdida: 1, valorNueva: 3200, valorEnviada: 5400, valorGanada: 2100, valorPerdida: 400 },
});

Object.assign(data, {
  "crm.quotes.list": { rows: [
    { id: 1, quoteNumber: "PRES-2026-0031", title: "Retiro de bienestar · 5 noches", status: "enviado", total: 1890, clientId: 2, clientName: "Estudio Alba Verde SL", clientEmail: "hola@albaverde.example", createdAt: new Date(NOW - 3 * DAY).toISOString(), sentAt: new Date(NOW - 2 * DAY).toISOString(), viewedAt: null, paidAt: null },
    { id: 2, quoteNumber: "PRES-2026-0030", title: "Taller de respiración", status: "borrador", total: 450, clientId: 1, clientName: "Marta Ruiz Olmedo", clientEmail: "marta.ruiz@ejemplo.invalid", createdAt: new Date(NOW - 5 * DAY).toISOString() },
    { id: 3, quoteNumber: "PRES-2026-0029", title: "Escapada de otoño", status: "aceptado", total: 1290, clientId: 3, clientName: "Daniel Fischer", clientEmail: "daniel@ejemplo.invalid", createdAt: new Date(NOW - 9 * DAY).toISOString(), paidAt: new Date(NOW - 7 * DAY).toISOString() },
  ], total: 3 },
  "crm.reservations.list": { rows: [
    { id: 1, reservationNumber: "RES-0012", customerName: "Estudio Alba Verde SL", customerEmail: "hola@albaverde.example", productName: "Retiro de primavera", amountTotal: 94500, amountPaid: 94500, status: "paid", channel: "ONLINE_ASISTIDO", paymentMethod: "transferencia", createdAt: new Date(NOW - 12 * DAY).toISOString(), paidAt: new Date(NOW - 11 * DAY).toISOString(), invoiceNumber: "FAC-2026-0005", invoicePdfUrl: null },
    { id: 2, reservationNumber: "RES-0013", customerName: "Daniel Fischer", customerEmail: "daniel@ejemplo.invalid", productName: "Sesión individual", amountTotal: 9000, amountPaid: 0, status: "pending_payment", channel: "TELEFONO", createdAt: new Date(NOW - 2 * DAY).toISOString() },
  ], total: 2 },
});

// Formularios de Configuración (feat/ux3-economia-formularios): datos ficticios para Correo, Cobros, Integraciones, Dominios y Sedes
const acc = (i: number, n: string, def: boolean, err: string | null = null) => ({ id: i, name: n, email: `info${i}@ejemplo.invalid`, imapHost: "imap.ejemplo.invalid", imapPort: 993, imapSecure: true, imapUser: `info${i}@ejemplo.invalid`, smtpHost: "smtp.ejemplo.invalid", smtpPort: 587, smtpSecure: false, smtpUser: `info${i}@ejemplo.invalid`, fromName: n, fromEmail: `info${i}@ejemplo.invalid`, isDefault: def, isActive: true, syncEnabled: true, syncIntervalMinutes: 5, folderInbox: "INBOX", folderSent: "Sent", folderArchive: "Archive", folderTrash: "Trash", maxEmailsPerSync: 50, lastSyncAt: NOW - 3600_000, lastSyncError: err });
const modeOf = (mode: "test" | "live", status: string, hint: string | null) => ({ mode, label: mode === "test" ? "Modo de prueba" : "Modo real", connectable: true, status, statusLabel: status === "verificada" ? "Verificada" : "No conectada", accountHint: hint, chargesEnabled: !!hint, payoutsEnabled: !!hint, requirementsDue: [], disabledReason: null, onlineEnabled: false, connectedAt: hint ? NOW - 9 * DAY : null, verifiedAt: null, lastEventAt: null, lastEventType: null, checkedAt: NOW - DAY });
const integ = (id: string, group: string, title: string, state: string, stateLabel: string, fields: unknown[]) => ({ id, group, title, summary: "Conexión con el servicio de ejemplo.", configured: state !== "off", state, stateLabel, stateDetail: state === "failing" ? "La última comprobación falló: credenciales rechazadas." : null, canTest: true, fields });
const fld = (id: string, label: string, secret = false, required = false) => ({ key: id, label, help: secret ? "Se guarda cifrada y no se vuelve a mostrar." : null, secret, required, control: secret ? "secret" : "text", options: [], pattern: null, formatMessage: null, example: null, set: true, display: secret ? "••••••••" : "ejemplo.invalid" });
Object.assign(data, {
  "emailAccounts.list": [acc(1, "Administración", true), acc(2, "Reservas", false, "Autenticación rechazada por el servidor"), acc(3, "Soporte", false)],
  "cobros.status": { platformReady: true, platformProblem: null, modes: [modeOf("test", "verificada", "cuenta ejemplo"), modeOf("live", "no_conectada", null)] },
  "integrations.available": { available: true },
  "integrations.list": [
    integ("correo-saliente", "email", "Correo saliente", "working", "Funciona", [fld("host", "Servidor", false, true), fld("acceso", "Credencial de acceso", true, true)]),
    integ("mensajeria", "mensajeria", "Mensajería", "failing", "Con errores", [fld("sender", "Remitente"), fld("acceso", "Credencial de acceso", true)]),
    integ("pagos-extra", "pagos", "Pasarela adicional", "off", "Sin configurar", [fld("merchant", "Comercio", false, true)]),
  ],
  "domains.status": { available: true, overview: { fallback: "casa-ejemplo.ejemplo.invalid", primary: "casa-ejemplo.ejemplo.invalid", automatic: true, allowance: { allowed: true, reason: null, max: 3, used: 1 }, domains: [
    { domain: "www.casaejemplo.invalid", stage: "pending_dns", primary: false, apex: false, zone: "casaejemplo.invalid", certificate: "pending", https: null, message: "Falta crear el registro CNAME en tu proveedor de dominio.", createdAt: new Date(NOW - DAY).toISOString(), activatedAt: null, lastCheckedAt: new Date(NOW - 3600_000).toISOString(), records: [
      { type: "CNAME", name: "www", fqdn: "www.casaejemplo.invalid", value: "destino.ejemplo.invalid", purpose: "traffic", ok: false },
    ] },
  ] } },
  "sites.list": { sites: [
    { siteId: "s1", name: "Sede central", status: "active", isPrimary: true, virtual: false, address: "Calle del Mar 12, Cádiz", phone: "+34 956 000 111", email: "central@ejemplo.invalid", createdAt: NOW - 90 * DAY },
    { siteId: "s2", name: "Sede Sevilla", status: "active", isPrimary: false, virtual: false, address: null, phone: null, email: null, createdAt: NOW - 30 * DAY },
    { siteId: "s3", name: "Sede antigua", status: "archived", isPrimary: false, virtual: false, address: null, phone: null, email: null, createdAt: NOW - 200 * DAY },
  ], primarySiteId: "s1", limit: 3, used: 2, canAdd: true, canManage: true, managed: true, multiSite: true },
});

// Centro de suscripción (feat/centro-suscripcion-ui): escenarios simulados de `subscription.billingCenter`
const eur = "EUR";
const baseCenter = {
  company: { name: "Casa Ejemplo SL" }, customTerms: false, trial: null, stripeStatus: null, included: ["Clientes y presupuestos", "Facturación", "Web y tienda", "Soporte por correo"],
  billingPeriod: null, paymentMethod: { state: "authorized" }, payments: [], invoices: [],
  actions: { portal: true, selfServicePlanChange: true, note: null },
};
const centers: Record<string, Record<string, unknown> | null> = {
  "sc-quantum": {
    ...baseCenter, company: { name: "Quantum Soulrise" }, stage: "trial_authorized", stripeStatus: "trialing",
    trial: { planName: "Essential", endsAt: NOW + 9 * DAY }, contracted: { planName: "Business", interval: "month", reference: null },
    fee: { netCents: 7900, taxCents: 1659, totalCents: 9559, currency: eur, interval: "month" },
    nextCharge: { at: NOW + 9 * DAY, estimatedTotalCents: 9559, currency: eur, basis: "trial_end" }, lastPayment: null,
    billingPeriod: { start: NOW - 5 * DAY, end: NOW + 9 * DAY },
    invoices: [{ id: "in_demo_001", source: "stripe", number: "QS-0001", issuedAt: NOW - 5 * DAY, concept: "Prueba gratuita de 14 días · Business", baseCents: 0, taxCents: 0, totalCents: 0, currency: eur, state: "free", free: true, hasDocument: true }],
    actions: { portal: true, selfServicePlanChange: false, note: "Tu contrato está en curso: los cambios de plan se gestionan con tu responsable de cuenta." },
  },
  "sc-several": {
    ...baseCenter, company: { name: "Several Energy" }, stage: "active", stripeStatus: "active", contracted: { planName: "Business", interval: "month", reference: null },
    fee: { netCents: 4500, taxCents: 945, totalCents: 5445, currency: eur, interval: "month" },
    nextCharge: { at: NOW + 24 * DAY, estimatedTotalCents: 5445, currency: eur, basis: "period_end" },
    lastPayment: { at: NOW - 6 * DAY, amountCents: 5445, currency: eur, invoiceNumber: "SE-0001" },
    billingPeriod: { start: NOW - 6 * DAY, end: NOW + 24 * DAY },
    payments: [{ id: "pay_demo_1", at: NOW - 6 * DAY, amountCents: 5445, currency: eur, periodStart: NOW - 6 * DAY, status: "paid", kind: "first", reference: "in_demo_001", invoiceNumber: "SE-0001", refundedCents: null }],
    invoices: [{ id: "in_demo_001", source: "stripe", number: "SE-0001", issuedAt: NOW - 6 * DAY, concept: "Business · mensual", baseCents: 4500, taxCents: 945, totalCents: 5445, currency: eur, state: "paid", free: false, hasDocument: true }],
  },
  "sc-fallido": {
    ...baseCenter, stage: "payment_issue", stripeStatus: "past_due", contracted: { planName: "Business", interval: "month", reference: null },
    fee: { netCents: 4500, taxCents: 945, totalCents: 5445, currency: eur, interval: "month" },
    nextCharge: { at: NOW + 3 * DAY, estimatedTotalCents: 5445, currency: eur, basis: "period_end" },
    lastPayment: { at: NOW - 33 * DAY, amountCents: 5445, currency: eur, invoiceNumber: "CE-0001" }, paymentMethod: { state: "unknown" },
    payments: [
      { id: "pay_demo_2", at: NOW - 2 * DAY, amountCents: 5445, currency: eur, periodStart: NOW - 3 * DAY, status: "failed", kind: "renewal", reference: "in_demo_002", invoiceNumber: "CE-0002", refundedCents: null },
      { id: "pay_demo_1", at: NOW - 33 * DAY, amountCents: 5445, currency: eur, periodStart: NOW - 33 * DAY, status: "paid", kind: "first", reference: "in_demo_001", invoiceNumber: "CE-0001", refundedCents: null },
    ],
    invoices: [
      { id: "in_demo_002", source: "stripe", number: "CE-0002", issuedAt: NOW - 2 * DAY, concept: "Business · mensual", baseCents: 4500, taxCents: 945, totalCents: 5445, currency: eur, state: "open", free: false, hasDocument: true },
      { id: "in_demo_001", source: "stripe", number: "CE-0001", issuedAt: NOW - 33 * DAY, concept: "Business · mensual", baseCents: 4500, taxCents: 945, totalCents: 5445, currency: eur, state: "paid", free: false, hasDocument: true },
    ],
  },
  "sc-sin": { ...baseCenter, stage: "no_contract", contracted: null, fee: null, nextCharge: null, lastPayment: null, paymentMethod: { state: "unknown" }, included: [], actions: { portal: false, selfServicePlanChange: true, note: null } },
  "sc-custom": {
    ...baseCenter, company: { name: "Retiros del Sur SC" }, stage: "active", customTerms: true, stripeStatus: "active", contracted: { planName: "Enterprise", interval: "year", reference: null },
    fee: { netCents: 120000, taxCents: 25200, totalCents: 145200, currency: eur, interval: "year" },
    nextCharge: { at: NOW + 200 * DAY, estimatedTotalCents: 145200, currency: eur, basis: "period_end" },
    lastPayment: { at: NOW - 165 * DAY, amountCents: 145200, currency: eur, invoiceNumber: "RS-0001" },
    billingPeriod: { start: NOW - 165 * DAY, end: NOW + 200 * DAY },
    payments: [{ id: "pay_demo_1", at: NOW - 165 * DAY, amountCents: 145200, currency: eur, periodStart: NOW - 165 * DAY, status: "paid", kind: "first", reference: "in_demo_001", invoiceNumber: "RS-0001", refundedCents: null }],
    invoices: [{ id: "in_demo_001", source: "crm", number: "RS-0001", issuedAt: NOW - 165 * DAY, concept: "Enterprise · anual (condiciones acordadas)", baseCents: 120000, taxCents: 25200, totalCents: 145200, currency: eur, state: "paid", free: false, hasDocument: true }],
    actions: { portal: false, selfServicePlanChange: false, note: "Tu contratación tiene condiciones personalizadas: cualquier cambio de plan se gestiona con tu responsable de cuenta." },
  },
};
const scOverview = { ...overview, state: "active", trial: null, plan: { key: "business", name: "Business" } };
const centerOver = (k: string): Record<string, unknown> => ({
  "subscription.billingCenter": centers[k],
  "subscription.billingInvoiceLinks": { pdfUrl: null, hostedUrl: null, documentHtml: null },
  ...(k === "sc-quantum" ? {} : k === "sc-sin" ? {} : { "subscription.overview": scOverview }),
});

// CMS y Elephant Studio (feat/ux2-cms-studio): datos ficticios mínimos
const sp = (id: number, slug: string, title: string, o: Record<string, unknown> = {}) => ({ id, slug, title, isPublished: true, metaTitle: null, metaDescription: null, updatedAt: new Date(NOW - id * DAY).toISOString(), hasDraft: false, isHome: false, isLegal: false, inHeader: false, inFooter: false, ...o });
const sitePages = [
  sp(1, "inicio", "Inicio", { isHome: true, inHeader: true }), sp(2, "servicios", "Servicios", { inHeader: true, hasDraft: true }),
  sp(3, "quienes-somos", "Quiénes somos", { isPublished: false, hasDraft: true }), sp(4, "contacto", "Contacto", { inHeader: true }),
  sp(5, "aviso-legal", "Aviso legal", { isLegal: true, inFooter: true }), sp(6, "retiros-otono", "Retiros de otoño en la costa", { isPublished: false }),
];
const hid = () => Math.random().toString(36).slice(2, 10);
Object.assign(data, {
  "cms.sitePages": sitePages,
  "cms.i18nConfig": { defaultLocale: "es", fallback: "hide", locales: [{ locale: "es", isDefault: true, validated: true }, { locale: "de", isDefault: false, validated: false }] },
  "cms.pageTranslations": [],
  "cms.getMenuItems": [
    { id: 1, label: "Inicio", url: "/", menuZone: "header", sortOrder: 0, parentId: null, isActive: true, openInNewTab: false },
    { id: 2, label: "Servicios", url: "/servicios", menuZone: "header", sortOrder: 1, parentId: null, isActive: true, openInNewTab: false },
    { id: 3, label: "Contacto", url: "/contacto", menuZone: "header", sortOrder: 2, parentId: null, isActive: true, openInNewTab: false },
  ],
  "cms.getMediaFiles": ["terraza.jpg", "retiro-otono.webp", "equipo.png", "logo.svg", "sala-yoga.jpg", "desayuno.jpg"].map((n, i) => ({ id: i + 1, filename: n, originalName: n, url: "/placeholder-" + i + ".jpg", mimeType: "image/jpeg", size: 120000 * (i + 1), fileSize: 120000 * (i + 1), createdAt: new Date(NOW - i * DAY).toISOString() })),
  "cms.getSlideshowItems": [], "gallery.adminGetAll": [], "redirects.list": [{ id: 1, fromPath: "/retiro", toPath: "/retiros-otono", statusCode: 301, isActive: true, note: null, hits: 14 }], "redirects.log": [],
  "homeModules.getModule": [],
  "blog.list": [
    { id: 1, title: "Cinco hábitos para empezar el otoño", slug: "cinco-habitos-otono", visibleStatus: "published", category: "Bienestar", publishedAt: new Date(NOW - 4 * DAY).toISOString() },
    { id: 2, title: "Qué esperar de un retiro de silencio", slug: "retiro-silencio", visibleStatus: "draft", category: "Retiros", publishedAt: null },
    { id: 3, title: "Recetas de temporada", slug: "recetas-temporada", visibleStatus: "scheduled", category: null, publishedAt: new Date(NOW + 6 * DAY).toISOString() },
  ],
  "cms.studioTokens": null, "cms.savedBlocks": [], "cms.pageVersions": [],
  "cms.pageEditor": { page: sitePages[1], source: "draft", draftSavedAt: new Date(NOW - 60_000).toISOString(), blocks: [
    { id: hid(), type: "heading", data: { eyebrow: "Servicios", title: "Acompañamos tu proceso", subtitle: "Retiros, talleres y sesiones individuales", align: "center" } },
    { id: hid(), type: "text", data: { title: "", html: "<p>Texto de ejemplo para la página de servicios.</p>", align: "left" } },
  ] },
});

async function mock(page: Page, over: Record<string, unknown> = {}) {
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const names = decodeURIComponent(url.pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    const body = names.map((n) => ({ result: { data: { json: n in over ? over[n] : n in data ? data[n] : null } } }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}
// ---- Inventario ----
function parseCsv(txt: string): Record<string, string>[] {
  const rows: string[][] = []; let f = "", r: string[] = [], q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ";") { r.push(f); f = ""; }
    else if (c === "\n") { r.push(f.replace(/\r$/, "")); rows.push(r); r = []; f = ""; }
    else f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r); }
  const h = rows[0].map((x) => x.replace(/^\uFEFF/, ""));
  return rows.slice(1).filter((x) => x.length > 1).map((x) => Object.fromEntries(h.map((k, i) => [k, x[i] ?? ""])));
}
const SUBST: Record<string, string> = { ":id": "1", ":slug": "servicios", ":locale": "de", ":courseId": "1", ":lessonId": "1", ":pedido": "1", ":clave": "voice", ":producto": "life" };
const invent = parseCsv(fs.readFileSync(path.resolve(process.env.COB_INV ?? "../inventario-pantallas.csv"), "utf8"));
export const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "raiz";

const ROUTES = invent.map((x) => {
  const ruta = x.ruta_principal;
  let na = "";
  if (!ruta.startsWith("/admin")) na = "fuera del panel /admin (publica, portal o login)";
  else if (ruta === "/admin/verificar-correo") na = "enlace de correo con token";
  else if (ruta === "/admin/studio-lienzo") na = "editor Studio (lienzo)";
  const url = ruta.replace(/:\w+/g, (m) => SUBST[m] ?? "1");
  return { nombre: x.nombre, ruta, url, modulo: x.modulo, na };
});
const [bi, bn] = (process.env.COB_BATCH ?? "1/1").split("/").map(Number);
const ONLY = process.env.COB_ONLY ? new RegExp(process.env.COB_ONLY) : null;
const todo = ROUTES.filter((r, i) => (i % bn) + 1 === bi && (!ONLY || ONLY.test(r.url)));

const VIEWS = [{ name: "escritorio", width: 1440, height: 900 }, { name: "movil", width: 390, height: 844 }];

for (const r of todo) {
  test("cobertura " + r.ruta, async ({ page }) => {
    const out: Record<string, unknown> = { ...r, views: {} };
    const file = path.join(RAW, slug(r.nombre + "_" + r.ruta) + ".json");
    if (process.env.COB_SKIPDONE && fs.existsSync(file)) return;
    if (r.na) { fs.writeFileSync(file, JSON.stringify(out)); return; }
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => { localStorage.setItem("nayade-admin-theme", "dark"); localStorage.setItem("be.admin2", "1"); });
    await mock(page, process.env.COB_LEGACY ? { "subscription.overview": { ...overview, licensing: "legacy" } } : {});
    const errs: string[] = [];
    page.on("pageerror", (e) => errs.push("pageerror: " + String(e.message).slice(0, 160)));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errs.push("console: " + m.text().slice(0, 160)); });
    for (const v of VIEWS) {
      const start = errs.length;
      const view: Record<string, unknown> = {};
      try {
        await page.setViewportSize({ width: v.width, height: v.height });
        await page.goto(r.url, { timeout: 120_000 });
        await page.locator("[data-be='main'], h1, #root > *").first().waitFor({ timeout: 60_000 }).catch(() => undefined);
        await page.waitForTimeout(3500);
        view.final = await page.evaluate(() => location.pathname);
        view.probe = await page.evaluate(() => {
          const main = document.querySelector("[data-be='main']") as HTMLElement | null;
          const txt = (main?.innerText ?? document.body.innerText ?? "").replace(/\s+/g, " ").trim();
          return {
            hasMain: !!main, h1: document.querySelectorAll("h1").length, textLen: txt.length, sample: txt.slice(0, 120),
            notIncluded: /No incluido en tu plan/i.test(document.body.innerText),
            notFound: /P[aá]gina no encontrada|404/i.test(document.body.innerText) && !main,
            boundary: /Algo no ha ido bien al mostrar esta p[aá]gina/i.test(document.body.innerText),
            spinner: !!document.querySelector("[role=status] .animate-spin, .animate-spin"),
            beAdmin: document.documentElement.hasAttribute("data-be-admin"),
            controls: main ? main.querySelectorAll("button,a[href],input,select,textarea,table,[role=tab]").length : 0,
          };
        });
        view.audit = await auditPage(page, { maxPerKind: 4 });
        await page.screenshot({ path: path.join(SHOTS, slug(r.nombre + "_" + r.ruta) + "_" + v.name + ".jpg"), type: "jpeg", quality: 35, fullPage: false });
      } catch (e) { view.crash = String((e as Error).message).slice(0, 200); }
      view.errors = errs.slice(start);
      (out.views as Record<string, unknown>)[v.name] = view;
    }
    fs.writeFileSync(file, JSON.stringify(out));
  });
}
