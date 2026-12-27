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

// Fase 11 (fixtures del arnés, solo e2e): datos sintéticos para las pantallas que antes fallaban porque el mock devolvía null
// donde el servidor devuelve lista u objeto (el componente espera el contrato real del router; no se tocó ningún componente por esto).
const kpis = (o: Record<string, number | null> = {}) => ({ ctr: 0.021, cpcCents: 38, cpaCents: 1450, roas: 3.4, platformRoas: 4.1, costPerSaleCents: 2100, ...o });
Object.assign(data, {
  // Elephant Learning
  "learning.admin.pendingOrders": [{ reservationId: 7, merchantOrder: "PED-2026-0007", email: "marta.ruiz@ejemplo.invalid", paidAt: NOW - 2 * DAY }],
  "learning.admin.pendingQuotes": [],
  "learning.admin.quoteRefundReviews": [],
  "learning.admin.enrollments": [
    { id: 1, userId: 11, userName: "Marta Ruiz Olmedo", userEmail: "marta.ruiz@ejemplo.invalid", status: "active", startsAt: NOW - 10 * DAY, endsAt: NOW + 80 * DAY, moduleIds: [1, 2], modules: [
      { moduleId: 1, title: "Fundamentos", position: 1, state: "active", startsAt: NOW - 10 * DAY, endsAt: NOW + 80 * DAY },
      { moduleId: 2, title: "Práctica guiada", position: 2, state: "scheduled", startsAt: NOW + 5 * DAY, endsAt: NOW + 80 * DAY },
    ], source: "payment", paymentRef: "PED-2026-0004", technical: false },
    { id: 2, userId: 12, userName: "Daniel Fischer", userEmail: "daniel.fischer@ejemplo.invalid", status: "suspended", startsAt: NOW - 40 * DAY, endsAt: null, moduleIds: [1], modules: [
      { moduleId: 1, title: "Fundamentos", position: 1, state: "inactive", startsAt: NOW - 40 * DAY, endsAt: null },
    ], source: "demo", paymentRef: null, technical: false },
  ],
  "learning.admin.courses": [
    { id: 1, title: "Respiración consciente", status: "published", sourceNote: null, modules: [{ id: 1, title: "Fundamentos" }, { id: 2, title: "Práctica guiada" }], coverage: { files: { verified: 6, pending: 1 } },
      pending: [{ resourceId: 31, module: 2, lesson: 3, lessonTitle: "Meditación de cierre", kind: "audio", originalName: "cierre.mp3" }] },
    { id: 2, title: "Formación: fundamentos", status: "draft", sourceNote: "Contenido de ejemplo", modules: [{ id: 3, title: "Introducción" }], coverage: { files: { verified: 2, pending: 0 } }, pending: [] },
  ],
  "learning.admin.previewAccess": [],
  "learning.admin.previewCourse": { course: { id: 1, title: "Respiración consciente", language: "es" }, extensionOffers: [], modules: [
    { id: 1, title: "Fundamentos", unlocked: true, state: "active", lessons: [{ id: 1, title: "Postura y base", completed: true }, { id: 2, title: "Respiración abdominal", completed: false }] },
    { id: 2, title: "Práctica guiada", unlocked: false, state: "not_included", lessons: [{ id: 3, title: "Meditación de cierre", completed: false }] },
  ] },
  "learning.admin.previewLesson": { lesson: { id: 1, title: "Postura y base" }, blocks: [
    { id: 1, kind: "text", title: "Introducción", body: "Siéntate con la espalda recta y observa cómo entra el aire.", externalUrl: null, activity: null, resourceId: null, resource: null },
    { id: 2, kind: "audio", title: "Práctica de cinco minutos", body: null, externalUrl: null, activity: "meditación", resourceId: 31, resource: { status: "pending", kind: "audio" } },
  ] },
  // Packs
  "legoPacks.list": [
    { id: 1, title: "Día de bienestar en grupo", slug: "dia-bienestar", category: "dia", isActive: true, basePrice: 6500, createdAt: new Date(NOW - 20 * DAY).toISOString() },
    { id: 2, title: "Escapada escolar de otoño", slug: "escolar-otono", category: "escolar", isActive: false, basePrice: 3200, createdAt: new Date(NOW - 8 * DAY).toISOString() },
  ],
  "packs.getAll": { items: [], total: 0 },
  // Brevo (cuenta conectada simulada)
  "brevoMarketing.status": { connected: true, listId: 12, listName: "Clientes con consentimiento", autoSync: false, consents: { granted: 4, withdrawn: 1 } },
  "brevoMarketing.lists": [{ id: 12, name: "Clientes con consentimiento", subscribers: 4 }, { id: 13, name: "Boletín", subscribers: 120 }],
  "brevoMarketing.runs": [{ id: 3, trigger: "job", status: "completed", startedAt: new Date(NOW - DAY).toISOString(), exported: 4, removed: 0, unsubscribed: 1, errors: 0, apiCalls: 6, errorMessage: null }],
  "brevoMarketing.preview": { toExport: 2, toRemove: 0, skipped: 1, truncated: false },
  "brevoMarketing.clients": clients.slice(0, 4).map((c, i) => ({ clientId: c.id, name: c.name, email: c.email, consent: i === 0 ? "granted" : i === 1 ? "withdrawn" : null, consentSource: i < 2 ? "form" : null, consentAt: i < 2 ? new Date(NOW - 9 * DAY).toISOString() : null, syncStatus: i === 0 ? "synced" : null, lastError: null })),
  // GEO
  "geoControl.dashboard": { activeQueries: 6, opportunities: { open: 3, inProgress: 1, resolved: 2 }, changes: [
    { queryId: 1, surface: "CHATGPT", kind: "brand_appeared", negative: false, previousOn: "2026-10-02", currentOn: "2026-10-16", queryText: "¿Qué retiros de bienestar hay cerca de Cádiz?", detail: null },
  ], competitors: [{ name: "Retiros del Norte", mentions: 5, queries: 3 }, { name: "Casa Serena", mentions: 2, queries: 2 }],
  visibility: { queriesObserved: 4, dateRange: { from: "2026-09-01", to: "2026-11-30" }, total: { observations: 20, present: 8, cited: 5, presenceRate: 0.4, citationRate: 0.25 },
    bySurface: ["GOOGLE_AI", "CHATGPT", "PERPLEXITY", "COPILOT", "GEMINI"].map((s, i) => ({ surface: s, observations: i < 3 ? 6 : 1, presenceRate: i < 3 ? 0.5 - i * 0.1 : 0 })),
    series: [{ period: "2026-10-05", total: { observations: 8, presenceRate: 0.25 }, bySurface: { CHATGPT: { observations: 4, presenceRate: 0.25 } } }, { period: "2026-10-12", total: { observations: 12, presenceRate: 0.5 }, bySurface: { CHATGPT: { observations: 6, presenceRate: 0.5 } } }] } },
  "geoControl.queries": [], "geoControl.suggestions": [], "geoControl.observations": [], "geoControl.opportunities": [], "geoControl.settings": null,
  // SEO
  "seoControl.dashboard": { keywords: { averagePosition: 14.2, withPosition: 5, active: 8, top10: 2, top3: 1 }, audit: { score: 82, withIssues: 3, pages: 14 }, reviews: { average: 4.6, count: 12 },
    alerts: [{ kind: "broken_links", severity: "medium", title: "Enlaces rotos en 2 páginas", detail: "Revisa /servicios y /contacto." }],
    evolution: [{ week: "2026-W41", averagePosition: 16.5, clicks: 38 }, { week: "2026-W42", averagePosition: 14.2, clicks: 51 }] },
  // Ads
  "adsManager.dashboard": { hasData: true, range: { from: "2026-11-01", to: "2026-11-30" }, alerts: [{ key: "a1", severity: "info", title: "Campaña sin etiquetar", detail: "Añade la etiqueta utm_campaign para atribuir las ventas." }],
    totals: { spendCents: 184500, sales: 9, revenueCents: 612000, clicks: 3120, impressions: 98400, conversions: 14.5, kpis: kpis() }, coreSales: { sales: 21, revenueCents: 1480000, tagged: 9 },
    byPlatform: [{ platform: "meta", spendCents: 104500, sales: 5, revenueCents: 340000, conversions: 8, clicks: 1900, impressions: 61000, kpis: kpis(), unattributed: { sales: 1, revenueCents: 40000 } }, { platform: "google", spendCents: 80000, sales: 4, revenueCents: 272000, conversions: 6.5, clicks: 1220, impressions: 37400, kpis: kpis({ roas: 3.4 }), unattributed: { sales: 0, revenueCents: 0 } }],
    daily: [{ day: "2026-11-01", platform: "meta", spendCents: 3200 }, { day: "2026-11-01", platform: "google", spendCents: 2600 }, { day: "2026-11-02", platform: "meta", spendCents: 4100 }, { day: "2026-11-02", platform: "google", spendCents: 2900 }],
    campaigns: [{ id: 1, name: "Retiro de otoño · Meta", platform: "meta", source: "api", utmCampaign: "retiro-otono", spendCents: 104500, clicks: 1900, conversions: 8, sales: 5, revenueCents: 340000, reliable: true, kpis: kpis() }] },
  // Contabilidad general
  "accountingGeneral.overview": { started: true, defaultStartDate: "2026-01-01", settings: { startDate: "2026-01-01", lockedUntil: null, map: {} }, lastSyncAt: new Date(NOW - 3600_000).toISOString(),
    lastSync: { created: 12, replaced: 0, reversed: 1, unchanged: 30, deferred: 0, blocked: 0, truncated: false, warnings: [], errors: [], failedGroups: [], review: [], reviewCount: 0 },
    counts: { entries: 43, automatic: 40, manual: 3, reversals: 1 }, balanced: true, unbalanced: [], year: 2026, yearRevenueCents: 3180500, yearResultCents: 912000,
    balances: { customers: 112000, suppliers: 48000, cash: 240000, bank: 1560000, vatOutput: 66800, vatInput: 21400 } },
  "accountingGeneral.syncRuns": { items: [{ id: 1, status: "ok", startedAt: new Date(NOW - 3600_000).toISOString(), actor: "usuario", actorName: "Jorge Grande", errorSummary: null }] },
  // Proveedores y liquidaciones
  "suppliers.list": [
    { id: 1, fiscalName: "Casa Rural El Olivar SL", commercialName: "El Olivar", nif: "B11111111", adminEmail: "reservas@olivar.example", phone: "+34 956 111 222", contactPerson: "Ana Torres", iban: "ES9121000418450200051332", paymentMethod: "transferencia", standardCommissionPercent: "15.00", settlementFrequency: "mensual", settlementDayOfMonth: 5, autoGenerateSettlements: true, status: "activo", internalNotes: null, fiscalAddress: "Camino del Olivar 3, Conil" },
    { id: 2, fiscalName: "Actividades Costa Sur SC", commercialName: null, nif: "J22222222", adminEmail: "info@costasur.example", phone: null, contactPerson: null, iban: null, paymentMethod: "transferencia", standardCommissionPercent: "12.50", settlementFrequency: "manual", settlementDayOfMonth: 1, autoGenerateSettlements: false, status: "bloqueado", internalNotes: null, fiscalAddress: null },
  ],
  "suppliers.getProducts": [], "suppliers.getNextPeriods": null,
  "settlements.list": [
    { id: 1, settlementNumber: "LIQ-2026-0003", supplierId: 1, supplierName: "El Olivar", periodFrom: "2026-10-01", periodTo: "2026-10-31", grossAmount: "2400.00", commissionAmount: "360.00", netAmountProvider: "2040.00", status: "emitida", createdAt: new Date(NOW - 12 * DAY).toISOString() },
    { id: 2, settlementNumber: "LIQ-2026-0002", supplierId: 1, supplierName: "El Olivar", periodFrom: "2026-09-01", periodTo: "2026-09-30", grossAmount: "1800.00", commissionAmount: "270.00", netAmountProvider: "1530.00", status: "abonada", createdAt: new Date(NOW - 42 * DAY).toISOString() },
  ],
  // Automatizaciones
  "automations.overview": { today: { used: 3, cap: 200 }, mail: { ready: false, message: "falta configurar un correo de salida" }, options: { assignees: [{ id: 1, name: "Jorge Grande" }], tags: [{ id: 1, name: "VIP" }], stages: null },
    rules: [{ id: 1, name: "Recordatorio de la reserva (24 h antes)", trigger: "reservation_upcoming", conditions: [], enabled: true, enabledAt: NOW - 5 * DAY, templateKey: "recordatorio-reserva", dailyCap: 50,
      steps: [{ delayMinutes: 1440, action: { kind: "notify", title: "Reserva mañana", body: "" } }] }],
    templates: [{ key: "recordatorio-reserva", title: "Recordatorio de la reserva el día antes", summary: "Correo al cliente 24 horas antes de su reserva confirmada.", trigger: "reservation_upcoming", used: true, warning: null }] },
  "automations.history": [], "automations.notices": [],
});

// Fase 11: Life Net (Mi día) y TPV con caja abierta
const lifeMembers = [
  { id: 1, displayName: "Marta", color: "azul", hasAccess: true, isHolder: true },
  { id: 2, displayName: "Daniel", color: "verde", hasAccess: true, isHolder: false },
  { id: 3, displayName: "Lucía", color: "ambar", hasAccess: false, isHolder: false },
];
const todayIso = new Date(NOW).toISOString().slice(0, 10);
Object.assign(data, {
  "lifeNet.access": { canWrite: true, isAdmin: true, memberId: 1 },
  "lifeNet.members": lifeMembers,
  "lifeNet.overview": {
    household: { householdName: "Hogar Ejemplo", configured: true, activeMembers: 3, memberLimit: 5 }, today: todayIso, memberId: 1,
    counts: { openTasks: 5, overdueTasks: 1, eventsToday: 2 },
    myTasks: [{ id: 1, title: "Pedir cita en el dentista", dueDate: todayIso, dueTime: "17:00", assigneeIds: [1], state: "pending" }, { id: 2, title: "Renovar el seguro del coche", dueDate: new Date(NOW - 2 * DAY).toISOString().slice(0, 10), dueTime: null, assigneeIds: [1, 2], state: "overdue" }],
    myEvents: [{ id: 1, title: "Reunión del colegio", date: todayIso, startTime: "18:30", endTime: "19:30", kind: "compromiso", location: "Colegio", memberIds: [1, 2] }],
  },
  "tpv.getRegisterStatus": [{ id: 1, name: "Mostrador", location: "Sede central", siteId: null, openSession: { id: 5, cashierName: "Jorge Grande", openedAt: NOW - 3 * 3600_000 } }],
  "tpv.getActiveSession": { id: 5, registerId: 1, cashierName: "Jorge Grande", openedAt: NOW - 3 * 3600_000, status: "open" },
  "tpv.getSessionSummary": { session: { id: 5, registerId: 1, openingAmount: "150.00", cashierName: "Jorge Grande", openedAt: NOW - 3 * 3600_000, status: "open" }, closure: null, corrections: [], correctionsCashDelta: 0, sales: [{ id: 1 }, { id: 2 }, { id: 3 }], totalSales: 184.5, totalCash: 60, totalCard: 124.5, totalBizum: 0, totalMixed: 0, totalOut: 0, totalIn: 0, movements: [] },
  "tpv.getCatalog": { licensed: true, categories: [{ id: 1, name: "Retiros" }, { id: 2, name: "Talleres" }],
    experiences: [
      { id: 1, title: "Taller de respiración consciente", basePrice: 45, coverImageUrl: null, discountPercent: null, discountExpiresAt: null, categoryId: 2, isActive: true, hasTimeSlots: false, productType: "experience", variants: [] },
      { id: 2, title: "Sesión individual de coaching", basePrice: 90, coverImageUrl: null, discountPercent: null, discountExpiresAt: null, categoryId: 2, isActive: true, hasTimeSlots: false, productType: "experience", variants: [] },
      { id: 3, title: "Retiro de bienestar · día", basePrice: 120, coverImageUrl: null, discountPercent: 10, discountExpiresAt: null, categoryId: 1, isActive: true, hasTimeSlots: false, productType: "experience", variants: [] },
    ], packs: [], spa: [], hotel: [], legoPacks: [] },
  "tpv.pricingPreview": [],
});

// Fase 11: sin red externa (el logotipo de Big Elephant, fuentes…): una imagen vacía o aborto inmediato, para que el evento load no espere a internet
const PNG1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
async function mock(page: Page, over: Record<string, unknown> = {}) {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => (route.request().resourceType() === "image" ? route.fulfill({ status: 200, contentType: "image/png", body: PNG1x1 }) : route.abort()));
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
const SUBST: Record<string, string> = { ":id": "1", ":slug": "servicios", ":locale": "de", ":courseId": "1", ":lessonId": "1", ":pedido": "1", ":clave": "voice", ":producto": process.env.COB_PRODUCTO ?? "life" };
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
        // Fase 11: diagnóstico opcional (COB_PROBE=selector css): color, fondo de cada ancestro y opacidad del primer elemento que coincide
        if (process.env.COB_PROBE) view.diag = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const chain: string[] = []; for (let e: Element | null = el; e; e = e.parentElement) { const c = getComputedStyle(e); chain.push(`${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)} color=${c.color} bg=${c.backgroundColor} op=${c.opacity}`); } return chain.slice(0, 14); }, process.env.COB_PROBE);
        await page.screenshot({ path: path.join(SHOTS, slug(r.nombre + "_" + r.ruta) + "_" + v.name + ".jpg"), type: "jpeg", quality: 35, fullPage: false });
      } catch (e) { view.crash = String((e as Error).message).slice(0, 200); }
      view.errors = errs.slice(start);
      (out.views as Record<string, unknown>)[v.name] = view;
    }
    fs.writeFileSync(file, JSON.stringify(out));
  });
}
