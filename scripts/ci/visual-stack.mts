/**
 * Pila AISLADA para la validación visual remota (solo CI / laboratorio; nunca producción).
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:<clave>@127.0.0.1:3306/registry_test \
 *   LAB_PASSWORD_A=<efímera> LAB_PASSWORD_B=<efímera> pnpm exec tsx scripts/ci/visual-stack.mts
 *
 * Levanta con el arnés de pruebas (MySQL temporal) DOS empresas de laboratorio recién aprovisionadas desde la baseline:
 *   A = todas las capacidades y módulos concedidos (para recorrer todo el panel) con datos sintéticos;
 *   B = solo Essential, con sus propios datos sintéticos (comprobación de aislamiento entre empresas).
 * Un único origen para el navegador: http://<empresa>.localhost:<puerto> → cliente compilado del Core (dist/public)
 * y su API. Integraciones simuladas: sin red de salida (fetch bloqueado por el arnés), correo en proveedor falso.
 * Escribe STACK_INFO_FILE (sin contraseñas ni tokens) cuando está listo. Se detiene con SIGTERM.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";

(globalThis as any).__dirname = path.resolve("server");
const { startEssentialApp, data } = await import("../../server/essentialApp.testkit");
const { CAPABILITY_IDS } = await import("../../server/catalog/capabilities");
const { getModuleRegistry } = await import("../../server/_core/modules/runtime");
const { seedMinimos } = await import("./visual-seed.mts");

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
if (!URL_) throw new Error("Falta REGISTRY_TEST_DATABASE_URL");
const PW = { a: process.env.LAB_PASSWORD_A, b: process.env.LAB_PASSWORD_B };
if (!PW.a || !PW.b) throw new Error("Faltan LAB_PASSWORD_A / LAB_PASSWORD_B (contraseñas efímeras del job)");
const PORT = Number(process.env.STACK_PORT ?? 8100);
const CORE_DIST = path.resolve(process.env.CORE_DIST ?? "dist/public");
const INFO = path.resolve(process.env.STACK_INFO_FILE ?? "ci-out/stack.json");

// Perfil de laboratorio de la empresa A (LAB_PERFIL). Por defecto «a» = comportamiento de siempre.
//   a | limitada (solo Essential) | vacia (sin datos) | suspendida (estado «suspended» en el registro) | marca (marca propia)
//   volumen (datos de volumen) | rol-acotado (el administrador del laboratorio es el usuario con rol «agente»)
const PERFIL = (process.env.LAB_PERFIL || "a").trim().toLowerCase();
if (!["a", "limitada", "vacia", "suspendida", "marca", "volumen", "rol-acotado"].includes(PERFIL)) throw new Error(`LAB_PERFIL desconocido: ${PERFIL}`);
console.log(`Perfil de laboratorio: ${PERFIL}`);

const realFetch = globalThis.fetch; // antes de que el arnés bloquee la red de salida
const ess = await startEssentialApp(URL_, "visual", { realVoucherPdf: false });

// ── Soporte con plano de control SIMULADO (solo LAB_SOPORTE=true; por defecto la pila no cambia) ───────────────
// Hace que `support.available` sea true: el Core exige TENANT_MODE=multi (ya lo pone el arnés) y CP_COMMERCE_URL +
// CP_COMMERCE_TOKEN. El «plano de control» es un servidor en 127.0.0.1 con los routers reales de incidencias y adjuntos
// sobre almacenes EN MEMORIA (sin MySQL, sin correo, sin ClamAV: adjuntos con análisis «skipped»). El resto de
// /cp/v1/commerce responde 404 (el Core lo trata como error de servicio; nunca sale a la red).
let supportLab: { origin: string } | undefined;
let supportLabServer: http.Server | undefined;
if (process.env.LAB_SOPORTE === "true") {
  const { default: express } = await import("express");
  const { authenticate, hashToken } = await import("../../server/controlPlane/auth");
  const { MemoryTicketStore, TicketService } = await import("../../server/_core/support/tickets");
  const { AttachmentService, MemoryAttachmentStore } = await import("../../server/_core/support/attachments");
  const { createCustomerTicketsRouter } = await import("../../server/support/customerTickets");
  const { createCustomerAttachmentsRouter } = await import("../../server/support/customerAttachments");
  const token = crypto.randomBytes(24).toString("hex");
  const tickets = new TicketService(new MemoryTicketStore(), async () => true);
  const files = new AttachmentService(new MemoryAttachmentStore(), { initialScan: "skipped" });
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  const cp = express.Router();
  cp.use(authenticate([{ id: "lab-core", sha256: hashToken(token), scopes: ["commerce:support"] }]));
  cp.use("/commerce", createCustomerAttachmentsRouter(tickets, files));
  cp.use("/commerce", createCustomerTicketsRouter(tickets, { attachments: files }));
  cp.use("/commerce", (_req, res) => void res.status(404).json({ error: "not_found", message: "No disponible en el laboratorio" }));
  app.use("/cp/v1", cp);
  // Lado «equipo» para los specs (solo loopback del runner; los specs lo leen de stack.json → supportLab.origin)
  const team = (fn: (id: number, body: { text?: string }) => Promise<unknown>) => async (req: any, res: any) => {
    try { await fn(Number(req.params.id), req.body ?? {}); res.json({ ok: true }); } catch (e) { res.status(409).json({ ok: false, message: e instanceof Error ? e.message : "error" }); }
  };
  app.post("/lab/tickets/:id/team-reply", team((id, b) => tickets.reply(id, String(b.text ?? "Respuesta sintética del equipo"), "agent:lab", { silent: true })));
  app.post("/lab/tickets/:id/resolve", team(async (id) => {
    await tickets.setStatus(id, "in_progress", "agent:lab").catch(() => undefined);
    await tickets.setStatus(id, "resolved", "agent:lab", "Resuelta (laboratorio)");
  }));
  supportLabServer = http.createServer(app);
  await new Promise<void>((r) => supportLabServer!.listen(Number(process.env.SUPPORT_LAB_PORT ?? 8101), "127.0.0.1", r));
  supportLab = { origin: `http://127.0.0.1:${(supportLabServer.address() as { port: number }).port}` };
  process.env.CP_COMMERCE_URL = supportLab.origin;
  process.env.CP_COMMERCE_TOKEN = token;
  // El arnés bloquea todo fetch salvo el correo falso: se deja pasar SOLO este servidor local
  const blocked = globalThis.fetch;
  globalThis.fetch = ((input: unknown, init?: unknown) => {
    const target = String(input instanceof URL ? input.href : typeof input === "string" ? input : (input as { url: string }).url);
    return target.startsWith(supportLab!.origin) ? (realFetch as any)(input, init) : (blocked as any)(input, init);
  }) as typeof fetch;
}

// ── Empresa A: todo concedido (salvo el perfil «limitada») ─────────────────────────────────────
if (PERFIL !== "limitada") {
  for (const cap of CAPABILITY_IDS) await ess.setCapability("a", cap, "active");
  for (const m of getModuleRegistry().list()) {
    if (m.includedInBase) continue;
    await ess.grantModule("a", m.id).catch(() => undefined);
  }
}
// Solo laboratorio con LEARNING_LICENSE_ENFORCED encendida: la empresa B también tiene `learning` concedido (aislamiento A/B con licencia en ambas)
if (["1", "true", "on"].includes((process.env.LEARNING_LICENSE_ENFORCED ?? "").trim().toLowerCase())) {
  await ess.setCapability("b", "learning", "active");
  await ess.grantModule("b", "learning").catch(() => undefined);
}
await ess.markPaid("a");

const adminEmail = (co: "a" | "b") => `admin@${ess.ids[co]}.example`;

// ── Datos sintéticos propios de cada empresa (nombres distintos para comprobar el aislamiento) ───
const ok = (r: { status: number; text: string }, what: string) => {
  if (r.status !== 200) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 300)}`);
  return r;
};
const seeded: Record<string, { client: string; lead: string; page?: string }> = {};
for (const co of ["a", "b"] as const) {
  const up = co.toUpperCase();
  const ck = await ess.login(co, "admin");
  if (co === "a" && PERFIL === "vacia") { seeded[co] = { client: "", lead: "" }; continue; } // empresa nueva: sin ningún dato
  const client = `Cliente exclusivo ${up}`;
  ok(await ess.m(co, "crm.clients.create", { name: client, email: `cliente-${co}@lab.invalid`, company: `Laboratorio ${up} SL`, nif: co === "a" ? "B00000011" : "B00000022", city: "Ciudad Ejemplo" }, ck), "crm.clients.create");
  ok(await ess.m(co, "crm.clients.create", { name: `Segundo cliente ${up}`, email: `segundo-${co}@lab.invalid` }, ck), "crm.clients.create 2");
  const lead = `Solicitud exclusiva ${up}`;
  ok(await ess.m(co, "crm.leads.create", { name: lead, email: `lead-${co}@lab.invalid` }, ck), "crm.leads.create");
  ok(await ess.m(co, "products.createCategory", { slug: "general", name: `Categoría ${up}` }, ck), "createCategory");
  ok(await ess.m(co, "products.createLocation", { slug: "local", name: `Local ${up}` }, ck), "createLocation");
  const [c] = await ess.sql(co, "SELECT id FROM categories LIMIT 1");
  const [l] = await ess.sql(co, "SELECT id FROM locations LIMIT 1");
  ok(await ess.m(co, "products.create", { slug: `producto-${co}`, title: `Producto exclusivo ${up}`, categoryId: c.id, locationId: l.id, basePrice: "24.20", taxRate: "21", productType: "own" }, ck), "products.create");
  // Volumen y casos límite sintéticos (textos largos, importes altos, varias filas, estados distintos). Sin datos reales.
  // Solo con LAB_VOLUMEN=true (entrada «datos_volumen»): por defecto se mide con los datos mínimos de siempre. Mejor esfuerzo: un fallo de un alta extra se avisa y se cuenta, pero no tumba la pila (los datos base de arriba sí son obligatorios).
  const extra = { ok: 0, fallos: [] as string[] };
  const volumen = process.env.LAB_VOLUMEN === "true";
  const tryM = async (proc: string, input: unknown) => { const r = await ess.m(co, proc, input, ck); if (r.status === 200) extra.ok++; else extra.fallos.push(`${proc}: ${r.status} ${r.text.slice(0, 120)}`); return r; };
  const largo = "Distribuciones Internacionales de Material Deportivo y Servicios Auxiliares de Alta Montaña del Valle Septentrional";
  for (let i = 1; volumen && i <= 14; i++) {
    await tryM("crm.clients.create", { name: i % 4 === 0 ? `${largo} ${up}${i}` : `Laboratorio cliente ${up}${String(i).padStart(2, "0")} Ñandú-Müller`, email: `lab-${co}${i}@lab.invalid`, company: i % 3 === 0 ? `${largo} S.L.U. ${up}` : `Empresa de laboratorio ${up}${i} SL`, nif: `B0000${co === "a" ? 1 : 2}${String(100 + i)}`, city: i % 2 ? "Ciudad Ejemplo" : "Villa del Valle Muy Largo de Nombre Inventado" });
  }
  for (let i = 1; volumen && i <= 12; i++) {
    await tryM("crm.leads.create", { name: i % 5 === 0 ? `Solicitud laboratorio ${up}${i}: ${largo}` : `Solicitud laboratorio ${up}${String(i).padStart(2, "0")}`, email: `lead-lab-${co}${i}@lab.invalid` });
  }
  const precios = ["0.00", "9.90", "149.00", "1250.50", "24999.99", "99999.99"];
  for (let i = 0; volumen && i < precios.length; i++) {
    await tryM("products.create", { slug: `producto-lab-${co}-${i + 1}`, title: i === 5 ? `${largo} — paquete integral de temporada completa ${up}` : `Producto de laboratorio ${up}${i + 1}`, categoryId: c.id, locationId: l.id, basePrice: precios[i], taxRate: i % 2 ? "10" : "21", productType: "own" });
  }
  console.log(`Datos sintéticos extra (${co}): ${extra.ok} altas correctas, ${extra.fallos.length} fallidas`);
  for (const f of extra.fallos.slice(0, 5)) console.log(`::warning title=Dato sintético extra no creado::${f}`);
  // Datos mínimos de las pantallas «sin datos» (LAB_DATOS_MINIMOS=true; solo empresa A). Mejor esfuerzo, ver visual-seed.mts
  if (co === "a" && process.env.LAB_DATOS_MINIMOS === "true") {
    const rep = await seedMinimos(ess, co, ck);
    console.log(`Datos mínimos [LAB] (${co}): ${rep.ok} altas correctas, ${rep.fallos.length} fallidas`);
    for (const f of rep.fallos.slice(0, 120)) console.log(`::warning title=Dato mínimo no creado::${f}`);
  }
  seeded[co] = { client, lead };
}
// Página del sitio en borrador (la publica el recorrido de Studio, desde la interfaz)
if (PERFIL !== "vacia") {
  const ck = await ess.login("a", "admin");
  const r = await ess.m("a", "cms.createSitePage", { title: "Página de laboratorio", slug: "lab-pagina", template: "landing", addToMenu: false }, ck);
  if (r.status !== 200) throw new Error(`createSitePage: ${r.status} ${r.text.slice(0, 300)}`);
  seeded.a.page = "lab-pagina";
  if (process.env.LAB_DATOS_MINIMOS === "true") { // idioma adicional con una traducción sembrada (pantalla /admin/cms/idiomas/:slug/:locale)
    for (const [proc, input] of [["cms.i18nAddLocale", { locale: "en" }], ["cms.savePageTranslation", { slug: "lab-pagina", locale: "en", title: "[LAB] Lab page", metaTitle: "[LAB] Lab page", metaDescription: "Laboratory data" }]] as const) {
      const rr = await ess.m("a", proc, input, ck);
      console.log(`[seed] ${rr.status === 200 ? "ok   " : "FALLA"} ${proc} ${rr.status} ${rr.status === 200 ? "" : rr.text.slice(0, 160)}`);
    }
  }
  void data;
}


// ── Sondas de API del perfil (evidencia licencia ↔ rol): solo escritura de laboratorio, se registran en stack.log ──────
// [sonda] proc → estado HTTP y mensaje: 403 con «licencia/capacidad» = restricción de LICENCIA; 403 «permiso/rol» = restricción de USUARIO.
const sonda = async (etiqueta: string, ck: string, proc: string, input: unknown, tipo: "m" | "q" = "m") => {
  const r = await (tipo === "m" ? ess.m("a", proc, input, ck) : ess.q("a", proc, input, ck));
  console.log(`[sonda:${etiqueta}] ${tipo === "m" ? "escribe" : "lee   "} ${proc} -> ${r.status} ${String(r.json?.error?.json?.message ?? r.text).replace(/\s+/g, " ").slice(0, 140)}`);
};
const SONDAS_LICENCIA: [string, unknown, "m" | "q"][] = [
  ["crm.clients.create", { name: "[LAB] sonda", email: "sonda@lab.invalid" }, "m"],          // Essential (crm-contacts)
  ["discounts.create", { code: "SONDA1", name: "[LAB] sonda", discountPercent: 5, maxUses: 1 }, "m"], // Essential (shop-coupons)
  ["tpv.createRegister", { name: "[LAB] sonda" }, "m"],                                     // Essential (bill-cash)
  ["tpv.createRegister", { name: "[LAB] sonda 2" }, "m"],                                   // cupo del plan: Essential = 1 caja activa (la segunda debe fallar)
  ["tpvAdvanced.setRule", { kind: "discount", enabled: true, threshold: 10 }, "m"],        // Connect (pos-advanced): NO contratada en Essential
  ["hotel.adminCreateRoomType", { slug: "sonda", name: "[LAB] sonda", basePrice: "90.00", maxAdults: 2, maxOccupancy: 2, totalUnits: 1, fiscalRegime: "general", productType: "own" }, "m"], // Net (hotel)
  ["accountingGeneral.createAccount", { code: "5720999", name: "[LAB] sonda" }, "m"],      // Business (accounting-general)
  ["hr.settings.update", { ssCompanyPercent: 31.4, defaultHolidayDays: 22, defaultWeeklyHours: 40, irpfDefaultPercent: 15 }, "m"], // people-hr
  ["multichannel.upsertChannel", { name: "[LAB] sonda", kind: "marketplace", provider: "generic", commissionPct: 1, commissionFixedCents: 0, settlementDays: 7 }, "m"], // multichannel
];
const SONDAS_ROL: [string, unknown, "m" | "q"][] = [
  ["crm.clients.create", { name: "[LAB] sonda", email: "sonda-rol@lab.invalid" }, "m"],
  ["config.updateSystemSetting", { key: "site_name", value: "sonda" }, "m"],
  ["integrations.save", { provider: "brevo_marketing", values: { apiKey: "xkeysib-sondafalsa000000000000000" } }, "m"],
  ["hr.employees.create", { fullName: "[LAB] sonda", dni: "00000002R", email: "sonda-hr@lab.invalid", contractType: "indefinido", contractStart: "2026-01-01", position: "x", department: "x", weeklyHours: 40, irpfPercent: 12, isActive: true }, "m"],
  ["financial.expenses.create", { date: "2026-12-01", concept: "[LAB] sonda", amount: "1.00" }, "m"],
];
if (PERFIL === "limitada") { const ck = await ess.login("a", "admin"); for (const [p, i, t] of SONDAS_LICENCIA) await sonda("limitada", ck, p, i, t); }
if (PERFIL === "rol-acotado") {
  const ckA = await ess.login("a", "admin"), ckU = await ess.login("a", "agente");
  for (const [p, i, t] of SONDAS_ROL) { await sonda("rol-admin", ckA, p, i, t); await sonda("rol-agente", ckU, p, i, t); }
}
// Marca propia y suspensión se aplican con la sesión de administrador vigente (cambiar la contraseña la invalida): por eso van antes del cambio de contraseña
if (PERFIL === "marca") {
  const ck = await ess.login("a", "admin");
  for (const [key, value] of Object.entries({ brand_primary_color: "#b4234a", brand_accent_color: "#0b7285", brand_location: "Valle de Ejemplo", brand_website_url: "https://marca-lab.invalid", brand_support_phone: "+34 900 000 000", site_name: "Marca Propia Laboratorio" })) {
    const r = await ess.m("a", "config.updateSystemSetting", { key, value }, ck);
    if (r.status !== 200) console.log(`::warning title=Marca propia no aplicada::${key}: ${r.status} ${r.text.slice(0, 120)}`);
  }
}
if (PERFIL === "suspendida") {
  // Estado «suspended» en el registro (como lo dejaría el operador): el acceso queda bloqueado según el producto
  await ess.registry.service.setStatus(ess.ids.a, "suspended", { type: "operator", id: "laboratorio" }, { reason: "Laboratorio: empresa suspendida" });
  ess.refreshTenant("a");
  // Sondas tras suspender: lectura (panel con sesión) y escritura, para distinguir lo que bloquea el producto de lo que es del laboratorio
  const ckS = await ess.login("a", "admin");
  await sonda("suspendida", ckS, "crm.clients.list", {}, "q");
  await sonda("suspendida", ckS, "crm.clients.create", { name: "[LAB] sonda", email: "sonda-susp@lab.invalid" }, "m");
  await sonda("suspendida", ckS, "tpv.createRegister", { name: "[LAB] sonda" }, "m");
}
// ── Contraseñas efímeras de los administradores (el arnés pone otras que no se exponen) ────────
for (const co of ["a", "b"] as const) {
  const hash = await bcrypt.hash(PW[co]!, 4);
  await ess.sql(co, "UPDATE users SET passwordHash = ?, inviteAccepted = 1 WHERE role = 'admin'", [hash]);
}
// ── Perfiles que alteran a la empresa A después de sembrarla ─────────────────────────────────────
let adminEmailA = adminEmail("a");
if (PERFIL === "rol-acotado") {
  // Rol acotado = usuario «agente» (rol heredado del producto con menos permisos que el administrador); entra con la contraseña efímera de A
  adminEmailA = `agente@${ess.ids.a}.example`;
  await ess.sql("a", "UPDATE users SET passwordHash = ?, inviteAccepted = 1 WHERE email = ?", [await bcrypt.hash(PW.a!, 4), adminEmailA]);
}
// ── Rutas dinámicas con instancias sembradas (las lee el plan con «@dinamicas» en el fichero de rutas) ──────────────
const dinamicas: string[] = [];
if (PERFIL !== "vacia") {
  const idDe = async (q: string) => { try { const r = await ess.sql("a", q); return r[0]?.id ?? r[0]?.n; } catch { return undefined; } };
  const add = (ruta: string, v: unknown) => { if (v !== undefined && v !== null && v !== "") dinamicas.push(ruta.replace(":x", String(v))); };
  add("/admin/crm/clientes/:x", await idDe("SELECT id FROM clients ORDER BY id LIMIT 1"));
  add("/admin/personal/empleados/:x", await idDe("SELECT id FROM monitors ORDER BY id LIMIT 1"));
  add("/admin/personal/remesas/:x", await idDe("SELECT id FROM hr_payroll_batches ORDER BY id LIMIT 1"));
  add("/admin/restaurant-net/sala/comanda/:x", await idDe("SELECT id FROM hospo_orders ORDER BY id LIMIT 1"));
  add("/admin/tienda/pedidos/:x", await idDe("SELECT merchant_order AS id FROM reservations WHERE channel = 'ONLINE_DIRECTO' ORDER BY id LIMIT 1"));
  add("/admin/cms/paginas/vista-previa/:x", seeded.a?.page);
  add("/admin/cms/idiomas/lab-pagina/:x", "en");
  const com = await idDe("SELECT id FROM communities ORDER BY id LIMIT 1");
  add("/admin/comunidades/:x", com);
  if (com !== undefined) dinamicas.push("/admin/comunidades/apartado/miembros=>/admin/comunidades/" + com + "/miembros"); // alias que el producto redirige a la comunidad
  if (com !== undefined) add("/admin/comunidades/" + com + "/:x", "miembros");
  add("/admin/fidelizacion/:x", "monederos");
  const ct = await idDe("SELECT id FROM esign_contracts ORDER BY id LIMIT 1") ?? await idDe("SELECT id FROM contracts ORDER BY id LIMIT 1");
  add("/admin/contratos/:x", ct);
  add("/admin/net/:x", "life");
}
// ── Origen único para el navegador ─────────────────────────────────────────────────────────────
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff", ".webp": "image/webp", ".map": "application/json" };
function serveFrom(dir: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const p = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let f = path.join(dir, path.normalize(p));
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
}
function forward(host: string, req: http.IncomingMessage, res: http.ServerResponse) {
  // Como la pasarela real: el Core ve el host técnico y el host público llega en X-Forwarded-Host (defensa CSRF por origen)
  const headers = { ...req.headers, host, "x-forwarded-host": String(req.headers.host ?? "") };
  const up = http.request({ host: "127.0.0.1", port: ess.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => void res.writeHead(502).end());
  req.pipe(up);
}
const byLabel = new Map([["a", ess.ids.a], ["b", ess.ids.b]]);
const server = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0];
  const tenant = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : null;
  if (!tenant || ![...byLabel.values()].includes(tenant)) return void res.writeHead(404).end();
  const co = tenant === ess.ids.a ? "a" : "b";
  if (/^\/(api|_corp|_support|uploads|trpc|sitemap|robots|file|files|invoice|order)/.test(req.url ?? "/")) return forward(ess.host(co), req, res);
  serveFrom(CORE_DIST, req, res);
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));

fs.mkdirSync(path.dirname(INFO), { recursive: true });
const info = {
  ready: true,
  perfil: PERFIL,
  learningEnforced: ["1", "true", "on"].includes((process.env.LEARNING_LICENSE_ENFORCED ?? "").trim().toLowerCase()),
  port: PORT,
  dinamicas,
  ...(supportLab ? { supportLab } : {}),
  companies: (["a", "b"] as const).map((co) => ({ co, tenantId: ess.ids[co], origin: `http://${ess.ids[co]}.localhost:${PORT}`, adminEmail: co === "a" ? adminEmailA : adminEmail(co), ...seeded[co] })),
};
fs.writeFileSync(INFO, JSON.stringify(info, null, 1));
console.log(JSON.stringify({ ready: true, port: PORT, companies: info.companies.map((c) => c.tenantId) }));

const stop = async () => {
  server.close();
  supportLabServer?.close();
  await ess.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
