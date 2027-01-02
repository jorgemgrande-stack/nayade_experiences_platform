/**
 * Varias sedes (Business, multi-site) con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): dos
 * empresas nuevas desde la baseline y las migraciones de empresa (incluida la 0024) y del registro (incluida la 0017).
 * Las sedes viven en el registro y el Core llega a ellas por el canal real (commerceClient → HTTP → plano de control).
 * Essential sigue igual; con Business, cajas, sesiones y ventas del TPV llevan su sede, se filtran por sede, los usuarios
 * solo abren cajas de sus sedes y cada empresa solo ve lo suyo.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, isLicenseDenied, type EssentialApp } from "./essentialApp.testkit";
import { MysqlOrganizationStore, OrganizationService } from "./organization/service";
import { authenticate, hashToken } from "./controlPlane/auth";
import { createPanelSitesRouter } from "./commerce/panelSites";
import { commerceClientFromEnv } from "./commerceClient";
import { setSiteSourceForTests, siteSourceFromClient } from "./sitesDb";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const CAP = "multi-site";
const TOKEN = "token-del-core-de-prueba-sedes-0123456789";

describe.skipIf(!URL_)("Varias sedes (aplicación real, dos empresas nuevas)", () => {
  let ess: EssentialApp;
  let cp: http.Server;
  let adA: string;
  let agA: string;
  let adB: string;
  const realFetch = globalThis.fetch;
  const productId: Record<"a" | "b", number> = { a: 0, b: 0 };
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "sedes");
    // Plano de control: sedes del registro con los límites del plan (A: Business, 5 sedes; B: sin suscripción, Essential)
    const regPool = (ess.registry.store as { q: any }).q;
    const org = new OrganizationService({
      store: new MysqlOrganizationStore(regPool),
      subscriptions: {
        list: async () => [{ id: 1, tenantId: ess.ids.a, status: "active" }] as never,
        items: async () => [{ family: "core_plan", productKey: "business", effectiveFrom: 0, effectiveTo: null, quantity: 1 }] as never,
      },
      catalog: async () => ({ products: [{ key: "business", quotas: [{ metric: "sites", included: 5 }] }] }) as never,
    });
    const app = express();
    app.use(express.json());
    const router = express.Router();
    router.use(authenticate([{ id: "core-commerce", sha256: hashToken(TOKEN), scopes: ["commerce:purchase", "commerce:support"] }]));
    router.use("/commerce", createPanelSitesRouter({ org, tenantExists: async (t) => !!(await ess.registry.store.getTenant(t)) }));
    app.use("/cp/v1", router);
    cp = http.createServer(app);
    await new Promise<void>((r) => cp.listen(0, "127.0.0.1", r));
    const port = (cp.address() as AddressInfo).port;
    // La salida de red de la aplicación está bloqueada en pruebas: el canal usa el fetch real solo hacia este servidor
    setSiteSourceForTests(siteSourceFromClient(commerceClientFromEnv({ CP_COMMERCE_URL: `http://127.0.0.1:${port}`, CP_COMMERCE_TOKEN: TOKEN, NODE_ENV: "test" }, realFetch as never)));
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    adB = await ess.login("b", "admin");
    // Un producto vendible en caja en cada empresa (el equipo no puede cobrar conceptos libres)
    for (const [co, cookie] of [["a", adA], ["b", adB]] as const) {
      await ess.m(co, "products.createCategory", { slug: "general", name: "General" }, cookie);
      await ess.m(co, "products.createLocation", { slug: "local", name: "Local" }, cookie);
      const [c] = await ess.sql(co, "SELECT id FROM categories WHERE slug = 'general'");
      const [l] = await ess.sql(co, "SELECT id FROM locations LIMIT 1");
      await ess.m(co, "products.create", { slug: "servicio", title: "Servicio", categoryId: c.id, locationId: l.id, basePrice: "10.00", taxRate: "21" }, cookie);
      productId[co] = (await ess.sql(co, "SELECT id FROM experiences WHERE slug = 'servicio'"))[0].id;
      await ess.sql(co, "UPDATE experiences SET isPresentialSale = 1 WHERE id = ?", [productId[co]]);
    }
  }, 300_000);
  afterAll(async () => {
    setSiteSourceForTests(undefined);
    cp?.closeAllConnections();
    await new Promise<void>((r) => (cp ? cp.close(() => r()) : r()));
    await ess?.close();
  });

  const openAndSell = async (co: "a" | "b", cookie: string, registerId: number) => {
    const open = await ess.m(co, "tpv.openSession", { registerId, openingAmount: 50 }, cookie);
    expect(open.status).toBe(200);
    const sessionId = data(open).id;
    const sale = await ess.m(co, "tpv.createSale", {
      sessionId,
      items: [{ productType: "experience", productId: productId[co], productName: "Servicio", quantity: 1, unitPrice: 10 }],
      payments: [{ method: "cash", amount: 10 }],
    }, cookie);
    return { sessionId, sale };
  };

  it("Essential: una sola sede, sin añadir ni filtrar; la caja y sus ventas como siempre (sin sede)", async () => {
    const list = data(await ess.q("b", "sites.list", undefined, adB));
    expect(list).toMatchObject({ multiSite: false, canManage: false, limit: 1, used: 1, primarySiteId: "principal" });
    expect(list.sites).toHaveLength(1);
    expect(errCode(await ess.m("b", "sites.create", { name: "Segunda" }, adB))).toBe("FORBIDDEN");
    expect(errCode(await ess.q("b", "sites.userAssignments", undefined, adB))).toBe("FORBIDDEN");
    // Puede poner nombre y contacto a su sede principal
    expect(data(await ess.m("b", "sites.update", { siteId: "principal", name: "Tienda B", phone: "+34 900 111 222" }, adB)).sites[0]).toMatchObject({ name: "Tienda B", phone: "+34 900 111 222" });
    const reg = data(await ess.m("b", "tpv.createRegister", { name: "Caja B" }, adB));
    expect(reg.siteId).toBeNull();
    expect(errCode(await ess.m("b", "tpv.createRegister", { name: "Caja B2", siteId: "otra" }, adB))).toBe("FORBIDDEN");
    const { sessionId, sale } = await openAndSell("b", adB, reg.id);
    expect(sale.status).toBe(200);
    expect((await ess.sql("b", "SELECT site_id FROM tpv_sales WHERE sessionId = ?", [sessionId]))[0].site_id).toBeNull();
    // Flujo de caja del día: la venta cuenta una sola vez, no como cobro de caja y otra vez como cobro de su reserva
    const madridToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date());
    const flow = data(await ess.q("b", "dailyControl.getCashFlow", { date: madridToday }, adB));
    expect(flow.events.filter((e: any) => e.kind.startsWith("cobro_")).map((e: any) => e.kind)).toEqual(["cobro_tpv"]);
    expect(flow.kpis.cobrosEur).toBe(10);
    expect(errCode(await ess.q("b", "tpv.getBackoffice", { page: 1, limit: 20, siteId: "principal" }, adB))).toBe("FORBIDDEN");
    expect(errCode(await ess.q("b", "tpv.reports.summary", { dateFrom: "2026-01-01", dateTo: "2026-12-31", siteId: "principal" }, adB))).toBe("FORBIDDEN");
    // Sin filtro, todo como siempre
    expect(data(await ess.q("b", "tpv.getBackoffice", { page: 1, limit: 20 }, adB)).map((s: any) => s.id)).toContain(sessionId);
    const rows = await ess.sql("b", "SELECT COUNT(*) AS n FROM user_sites");
    expect(rows[0].n).toBe(0);
  });

  it("Business: sedes hasta el límite, cajas y ventas por sede, filtros e informes por sede y usuarios por sede", async () => {
    // Sin la capacidad, igual que Essential
    const denied = await ess.m("a", "sites.create", { name: "Norte" }, adA);
    expect(isLicenseDenied(denied, CAP) || errCode(denied) === "FORBIDDEN").toBe(true);
    await ess.setCapability("a", CAP, "active");
    const created = data(await ess.m("a", "sites.create", { name: "Norte", address: "Calle Norte 1" }, adA));
    expect(created.sites.map((s: any) => [s.siteId, s.isPrimary])).toEqual([["principal", true], ["norte", false]]);
    for (const n of ["Sur", "Este", "Oeste"]) expect((await ess.m("a", "sites.create", { name: n }, adA)).status).toBe(200);
    const sixth = await ess.m("a", "sites.create", { name: "Sexta" }, adA);
    expect(errCode(sixth)).toBe("BAD_REQUEST");
    expect(sixth.json.error.json.message).toMatch(/5 sede/);
    // Solo administración
    expect(errCode(await ess.m("a", "sites.create", { name: "Otra" }, agA))).toBe("FORBIDDEN");
    expect(errCode(await ess.m("a", "sites.archive", { siteId: "principal" }, adA))).toBe("CONFLICT");

    // Cajas: una en la principal (como siempre) y otra en Norte
    const central = data(await ess.m("a", "tpv.createRegister", { name: "Caja central" }, adA));
    const norte = data(await ess.m("a", "tpv.createRegister", { name: "Caja norte", siteId: "norte" }, adA));
    expect([central.siteId, norte.siteId]).toEqual([null, "norte"]);
    expect(errCode(await ess.m("a", "tpv.createRegister", { name: "Caja fantasma", siteId: "no-existe" }, adA))).toBe("BAD_REQUEST");

    // Usuario solo en Norte: ve y abre solo la caja de Norte
    const agId = await ess.userId("a", "agente");
    expect((await ess.m("a", "sites.setUserSites", { userId: agId, siteIds: ["norte"] }, adA)).status).toBe(200);
    expect(errCode(await ess.m("a", "sites.setUserSites", { userId: agId, siteIds: ["no-existe"] }, adA))).toBe("BAD_REQUEST");
    expect(data(await ess.q("a", "sites.userAssignments", undefined, adA))[agId]).toEqual(["norte"]);
    const visible = data(await ess.q("a", "tpv.getRegisterStatus", undefined, agA)).map((r: any) => r.id);
    expect(visible).toEqual([norte.id]);
    expect(errCode(await ess.m("a", "tpv.openSession", { registerId: central.id, openingAmount: 0 }, agA))).toBe("FORBIDDEN");

    // Ventas: cada una con la sede de su caja
    const n = await openAndSell("a", agA, norte.id);
    expect(n.sale.status).toBe(200);
    const c = await openAndSell("a", adA, central.id);
    expect(c.sale.status).toBe(200);
    expect((await ess.sql("a", "SELECT site_id FROM cash_sessions WHERE id = ?", [n.sessionId]))[0].site_id).toBe("norte");
    expect((await ess.sql("a", "SELECT site_id FROM tpv_sales WHERE sessionId = ?", [n.sessionId]))[0].site_id).toBe("norte");
    expect((await ess.sql("a", "SELECT site_id FROM tpv_sales WHERE sessionId = ?", [c.sessionId]))[0].site_id).toBeNull();

    // Mover la caja de sede no cambia las sesiones anteriores
    expect(data(await ess.m("a", "tpv.setRegisterSite", { registerId: norte.id, siteId: "sur" }, adA)).siteId).toBe("sur");
    expect((await ess.sql("a", "SELECT site_id FROM cash_sessions WHERE id = ?", [n.sessionId]))[0].site_id).toBe("norte");
    await ess.m("a", "tpv.setRegisterSite", { registerId: norte.id, siteId: "norte" }, adA);

    // Filtros: historial de cajas e informes por sede (la principal incluye lo que no tiene sede)
    const ids = async (siteId?: string) => data(await ess.q("a", "tpv.getBackoffice", { page: 1, limit: 50, ...(siteId ? { siteId } : {}) }, adA)).map((s: any) => s.id);
    expect(await ids("norte")).toEqual([n.sessionId]);
    expect(await ids("principal")).toEqual([c.sessionId]);
    expect((await ids()).sort()).toEqual([n.sessionId, c.sessionId].sort());
    expect(errCode(await ess.q("a", "tpv.getBackoffice", { page: 1, limit: 50, siteId: "no-existe" }, adA))).toBe("NOT_FOUND");
    const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const range = { dateFrom: day(-1), dateTo: day(1) };
    const tickets = async (siteId?: string) => data(await ess.q("a", "tpv.reports.summary", { ...range, ...(siteId ? { siteId } : {}) }, adA)).summary.tickets;
    expect([await tickets(), await tickets("norte"), await tickets("principal"), await tickets("sur")]).toEqual([2, 1, 1, 0]);
    // Cierres por la sede de su sesión
    await ess.m("a", "tpv.closeSession", { sessionId: n.sessionId, countedCash: 60 }, agA);
    const closures = async (siteId: string) => data(await ess.q("a", "tpv.reports.summary", { ...range, siteId }, adA)).closures.sessions.map((x: any) => x.sessionId);
    expect(await closures("norte")).toEqual([n.sessionId]);
    expect(await closures("principal")).toEqual([]);
    expect((await ess.q("a", "tpv.reports.exportCsv", { ...range, siteId: "norte", section: "dias" }, adA)).status).toBe(200);
    // Un agente con sede asignada no ve los informes (solo administración, como siempre)
    expect(errCode(await ess.q("a", "tpv.reports.summary", { ...range, siteId: "norte" }, agA))).toBe("FORBIDDEN");

    // Desactivar una sede: no se pueden asignar cajas a ella; reactivar
    expect((await ess.m("a", "sites.archive", { siteId: "oeste" }, adA)).status).toBe(200);
    expect(errCode(await ess.m("a", "tpv.setRegisterSite", { registerId: central.id, siteId: "oeste" }, adA))).toBe("BAD_REQUEST");
    expect((await ess.m("a", "sites.restore", { siteId: "oeste" }, adA)).status).toBe(200);
  });

  it("sedes asignadas: cada operación de caja se limita a las sedes del usuario; administración y quien trabaja en varias, como siempre", async () => {
    const agId = await ess.userId("a", "agente");
    const assign = async (siteIds: string[]) => expect((await ess.m("a", "sites.setUserSites", { userId: agId, siteIds }, adA)).status).toBe(200);
    const regs = await ess.sql("a", "SELECT id, name FROM cash_registers");
    const central = regs.find((r: any) => r.name === "Caja central")!.id;
    const norte = regs.find((r: any) => r.name === "Caja norte")!.id;
    const [open] = await ess.sql("a", "SELECT id FROM cash_sessions WHERE registerId = ? AND status_cs = 'open'", [central]);
    const sessionId = Number(open.id);
    const [sale] = await ess.sql("a", "SELECT id, ticketNumber, reservationId FROM tpv_sales WHERE sessionId = ?", [sessionId]);

    // Rol propio con administración del TPV y control diario, para comprobar que el permiso no salta la sede
    await ess.setCapability("a", "roles-custom", "active");
    await ess.setCapability("a", "pos-advanced", "active");
    const permissions = ["tpv.access", "tpv.sell", "tpv.open_close", "tpv.backoffice", "tpv.authorize", "accounting.daily_control"];
    const role = await ess.m("a", "customRoles.create", { name: "Encargado", baseRole: "agente", permissions }, adA);
    expect(role.status).toBe(200);
    const [stored] = await ess.sql("a", "SELECT id FROM custom_roles WHERE name = 'Encargado'");
    expect((await ess.m("a", "customRoles.assign", { userId: agId, roleId: Number(stored.id) }, adA)).status).toBe(200);
    await assign(["norte"]);

    const snapshot = async () => JSON.stringify([
      await ess.sql("a", "SELECT id, status_cs, openingAmount, countedCash FROM cash_sessions ORDER BY id"),
      await ess.sql("a", "SELECT id, status_ts FROM tpv_sales ORDER BY id"),
      await ess.sql("a", "SELECT id FROM cash_movements ORDER BY id"),
      await ess.sql("a", "SELECT id, isActive, site_id, cutoff_time FROM cash_registers ORDER BY id"),
    ]);
    const before = await snapshot();
    const line = { productType: "experience", productId: productId.a, productName: "Servicio", quantity: 1, unitPrice: 10 };
    const key = (n: string) => `sedes-prueba-${n}-0000000000`;
    const writes: Array<[string, unknown]> = [
      ["tpv.createSale", { sessionId, items: [line], payments: [{ method: "cash", amount: 10 }] }],
      ["tpv.addCashMovement", { sessionId, type: "in", amount: 5, reason: "prueba" }],
      ["tpv.closeSession", { sessionId, countedCash: 60 }],
      ["tpv.requestReturn", { saleId: sale.id, action: "cancel", reason: "motivo de prueba", idempotencyKey: key("dev") }],
      ["tpv.sendTicketEmail", { ticketNumber: sale.ticketNumber, email: "cliente@example.test" }],
      ["tpv.setRegisterActive", { registerId: central, active: false }],
      ["tpv.setRegisterSite", { registerId: central, siteId: "norte" }],
      ["tpv.setRegisterSite", { registerId: norte, siteId: "sur" }],
      ["tpv.createRegister", { name: "Caja ajena" }],
      ["tpv.setCutoffTime", { registerId: central, cutoff: "04:00" }],
      ["tpv.setCutoffTime", { cutoff: "04:00" }],
      ["tpv.addRegisterOperator", { registerId: central, userId: agId }],
      ["tpvAdvanced.startShift", { sessionId, openingCash: 50, idempotencyKey: key("turno") }],
      ["tpvAdvanced.requestAuthorization", { kind: "cash_out", sessionId, reason: "prueba", idempotencyKey: key("aut") }],
      ["tpvAdvanced.setRule", { kind: "cash_out", enabled: false, threshold: null }],
      ["dailyControl.cancelOperation", { type: "tpv", id: sale.id }],
      ["dailyControl.cancelOperation", { type: "reservation", id: sale.reservationId }],
    ];
    for (const [proc, input] of writes) expect([proc, errCode(await ess.m("a", proc, input, agA))]).toEqual([proc, "FORBIDDEN"]);
    const reads: Array<[string, unknown]> = [
      ["tpv.getActiveSession", { registerId: central }],
      ["tpv.getSessionSummary", { sessionId }],
      ["tpv.getSessionSales", { sessionId }],
      ["tpv.getSale", { saleId: sale.id }],
      ["tpvAdvanced.sessionDetail", { sessionId }],
      ["tpv.getBackoffice", { page: 1, limit: 50, siteId: "principal" }],
      ["tpv.reports.summary", { dateFrom: "2026-01-01", dateTo: "2026-12-31", siteId: "principal" }],
    ];
    for (const [proc, input] of reads) expect([proc, errCode(await ess.q("a", proc, input, agA))]).toEqual([proc, "FORBIDDEN"]);
    expect(await snapshot()).toBe(before);

    // Los listados solo traen lo de sus sedes
    const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const range = { dateFrom: day(-1), dateTo: day(1) };
    const get = async (proc: string, input?: unknown, cookie = agA) => {
      const r = await ess.q("a", proc, input, cookie);
      expect([proc, r.status]).toEqual([proc, 200]);
      return data(r);
    };
    const ids = (rows: any[]) => rows.map((r) => r.id ?? r.registerId);
    expect(ids(await get("tpv.getRegisters"))).toEqual([norte]);
    expect(ids(await get("tpv.listAllRegisters"))).toEqual([norte]);
    expect(ids(await get("tpv.reports.registers"))).toEqual([norte]);
    expect((await get("tpv.getBackoffice", { page: 1, limit: 50 })).map((x: any) => x.registerId)).toEqual([norte]);
    expect((await get("tpv.getBackofficeSalesByProduct", {})).reduce((a: number, x: any) => a + x.totalQty, 0)).toBe(1);
    expect((await get("tpv.reports.summary", range)).summary.tickets).toBe(1);
    expect(ids((await get("tpv.dailySummary", { day: day(0) })).registers).every((x: number) => x === norte)).toBe(true);
    // Supervisión e informes consolidados son de Enterprise
    await ess.setCapability("a", "audit-advanced", "active");
    expect((await get("tpv.supervision")).sites.map((x: any) => x.siteId)).toEqual(["norte"]);
    expect((await get("tpv.reports.consolidated", range)).sites.map((x: any) => x.siteId)).toEqual(["norte"]);
    await ess.setCapability("a", "audit-advanced", null);
    expect((await get("tpvAdvanced.audit", { from: range.dateFrom, to: range.dateTo })).events.filter((e: any) => e.sessionId === sessionId)).toEqual([]);
    expect((await get("tpvAdvanced.audit", { from: range.dateFrom, to: range.dateTo }, adA)).events.some((e: any) => e.sessionId === sessionId)).toBe(true);

    // Otra empresa: la sesión de A no vale en B
    expect(errCode(await ess.q("b", "tpv.getSale", { saleId: sale.id }, agA))).toBe("UNAUTHORIZED");
    expect(errCode(await ess.m("b", "tpv.addCashMovement", { sessionId, type: "in", amount: 5, reason: "prueba" }, adA))).toBe("UNAUTHORIZED");

    // Responsable de varias sedes: opera en las suyas
    await assign(["principal", "norte"]);
    await get("tpv.getSale", { saleId: sale.id });
    await get("tpv.getActiveSession", { registerId: central });
    expect((await ess.m("a", "tpv.addCashMovement", { sessionId, type: "in", amount: 5, reason: "prueba" }, agA)).status).toBe(200);
    // Caja abierta que cambia de sede: la sigue viendo (y manejando) quien trabaja en la sede de su sesión
    await assign(["principal"]);
    await ess.m("a", "tpv.setRegisterSite", { registerId: central, siteId: "sur" }, adA);
    expect(ids(await get("tpv.getRegisterStatus"))).toEqual([central]);
    await assign(["sur"]);
    expect(ids(await get("tpv.getRegisterStatus"))).toEqual([]);
    await ess.m("a", "tpv.setRegisterSite", { registerId: central, siteId: "principal" }, adA);
    await assign(["principal", "norte"]);
    // Lo que afecta a toda la empresa exige todas las sedes
    expect(errCode(await ess.m("a", "tpv.setCutoffTime", { cutoff: "00:00" }, agA))).toBe("FORBIDDEN");
    await assign(["principal", "norte", "sur", "este", "oeste"]);
    expect((await ess.m("a", "tpv.setCutoffTime", { cutoff: "00:00" }, agA)).status).toBe(200);
    // Administración, sin cambios
    expect((await ess.m("a", "tpv.addCashMovement", { sessionId, type: "in", amount: 5, reason: "prueba" }, adA)).status).toBe(200);
    expect(ids(await get("tpv.getRegisters", undefined, adA)).sort()).toEqual([central, norte].sort());
    await assign(["norte"]);
  });

  it("sedes asignadas: gestión, informes y gastos se limitan aunque el rol tenga permisos de administración", async () => {
    const agId = await ess.userId("a", "agente");
    await ess.setCapability("a", "roles-custom", "active");
    // Módulos con licencia: sin ella las comprobaciones de acceso no llegarían a ejecutarse
    for (const cap of ["travel-net", "tax-filings", "bill-cash", "bill-reports", "accounting-general", "shop-orders", "care-net"]) await ess.setCapability("a", cap, "active");
    const permissions = [
      "tpv.access", "tpv.sell", "tpv.open_close", "tpv.backoffice", "accounting.daily_control", "settings.manage",
      "crm.reservations.manage", "accounting.cash.view", "accounting.reports.view", "gestoria.view",
      "accounting.expenses.view", "accounting.expenses.manage",
    ];
    expect((await ess.m("a", "customRoles.create", { name: "Responsable de sede", baseRole: "agente", permissions }, adA)).status).toBe(200);
    const [role] = await ess.sql("a", "SELECT id FROM custom_roles WHERE name = 'Responsable de sede'");
    expect((await ess.m("a", "customRoles.assign", { userId: agId, roleId: Number(role.id) }, adA)).status).toBe(200);
    expect((await ess.m("a", "sites.setUserSites", { userId: agId, siteIds: ["norte"] }, adA)).status).toBe(200);

    // Una venta en la sede principal (ajena) y otra en Norte (propia), cada una con su cliente
    const regs = await ess.sql("a", "SELECT id, name FROM cash_registers");
    const central = regs.find((r: any) => r.name === "Caja central")!.id;
    const norte = regs.find((r: any) => r.name === "Caja norte")!.id;
    const sessionOf = async (registerId: number, cookie: string) => {
      const [open] = await ess.sql("a", "SELECT id FROM cash_sessions WHERE registerId = ? AND status_cs = 'open'", [registerId]);
      if (open) return Number(open.id);
      const r = await ess.m("a", "tpv.openSession", { registerId, openingAmount: 50 }, cookie);
      expect(r.status).toBe(200);
      return Number(data(r).id);
    };
    const sessions = { central: await sessionOf(central, adA), norte: await sessionOf(norte, agA) };
    const sell = async (sessionId: number, customerName: string, cookie: string) => {
      const r = await ess.m("a", "tpv.createSale", {
        sessionId, customerName,
        items: [{ productType: "experience", productId: productId.a, productName: "Servicio", quantity: 1, unitPrice: 10 }],
        payments: [{ method: "cash", amount: 10 }],
      }, cookie);
      expect(r.status).toBe(200);
      const [row] = await ess.sql("a", "SELECT reservationId FROM tpv_sales WHERE sessionId = ? ORDER BY id DESC LIMIT 1", [sessionId]);
      return Number(row.reservationId);
    };
    const AJENO = "Zutano Central";
    const foreign = await sell(sessions.central, AJENO, adA);
    const own = await sell(sessions.norte, "Fulano Norte", agA);

    // Listados y agregados: quien administra ve la venta central; quien trabaja en Norte, no
    const today = new Date().toISOString().slice(0, 10);
    const lists: Array<[string, unknown]> = [
      ["dailyControl.get", { date: today }],
      ["crm.reservations.list", {}],
      ["bookings.getAll", { limit: 100 }],
      ["cancellations.searchReservations", { query: "Zutano" }],
    ];
    for (const [proc, input] of lists) {
      const all = await ess.q("a", proc, input, adA);
      const mine = await ess.q("a", proc, input, agA);
      expect([proc, all.status, all.text.includes(AJENO)]).toEqual([proc, 200, true]);
      expect([proc, mine.status, mine.text.includes(AJENO)]).toEqual([proc, 200, false]);
    }
    expect((await ess.q("a", "crm.reservations.get", { id: own }, agA)).status).toBe(200);

    // Por identificador y en escrituras
    const [legacy] = await ess.sql("a", "SELECT id FROM bookings WHERE reservationId = ?", [foreign]);
    const snapshot = async () => JSON.stringify([
      await ess.sql("a", "SELECT * FROM reservations ORDER BY id"),
      await ess.sql("a", "SELECT id, status FROM bookings ORDER BY id"),
      await ess.sql("a", "SELECT id FROM cancellation_requests ORDER BY id"),
    ]);
    const before = await snapshot();
    const denied: Array<["q" | "m", string, unknown]> = [
      ["q", "crm.reservations.get", { id: foreign }],
      ["m", "crm.reservations.delete", { id: foreign }],
      ["m", "careNet.sendReminderNow", { reservationId: foreign }],
      ["m", "cancellations.cancelReservationDirect", { reservationId: foreign, reason: "otra", compensationType: "ninguna" }],
      ["m", "dailyControl.cancelOperation", { type: "reservation", id: foreign }],
      ...(legacy ? [["m", "bookings.updateStatus", { id: Number(legacy.id), status: "cancelado" }] as ["m", string, unknown]] : []),
    ];
    for (const [kind, proc, input] of denied) expect([proc, errCode(await ess[kind]("a", proc, input, agA))]).toEqual([proc, "FORBIDDEN"]);
    expect(await snapshot()).toBe(before);
    // El rechazo del recordatorio se debe a la sede: administración llega a la comprobación de la cita
    expect(errCode(await ess.m("a", "careNet.sendReminderNow", { reservationId: foreign }, adA))).not.toBe("FORBIDDEN");

    // Lo que suma toda la empresa exige trabajar en todas las sedes
    const company = ["cashRegister.listAccounts", "gestoria.executiveSummary", "financial.profitLoss.report", "financial.recurring.list"];
    for (const proc of company) {
      expect([proc, errCode(await ess.q("a", proc, {}, agA))]).toEqual([proc, "FORBIDDEN"]);
      expect([proc, errCode(await ess.q("a", proc, {}, adA)) === "FORBIDDEN"]).toEqual([proc, false]);
    }

    // Gastos: cada uno guarda su sede; se ven los de las sedes propias
    expect((await ess.m("a", "financial.costCenters.create", { name: "Centro prueba" }, adA)).status).toBe(200);
    expect((await ess.m("a", "financial.categories.create", { name: "Categoría prueba" }, adA)).status).toBe(200);
    const [cc] = await ess.sql("a", "SELECT id FROM cost_centers LIMIT 1");
    const [cat] = await ess.sql("a", "SELECT id FROM expense_categories LIMIT 1");
    const expense = (concept: string, siteId?: string) => ({ date: today, concept, amount: "5.00", categoryId: Number(cat.id), costCenterId: Number(cc.id), siteId });
    const siteOf = async (id: number) => (await ess.sql("a", "SELECT site_id FROM expenses WHERE id = ?", [id]))[0].site_id;
    const create = async (concept: string, cookie: string, siteId?: string) => Number(data(await ess.m("a", "financial.expenses.create", expense(concept, siteId), cookie)).id);
    // Quien trabaja en varias elige; quien trabaja en una la recibe sola
    expect(errCode(await ess.m("a", "financial.expenses.create", expense("Sin elegir"), adA))).toBe("BAD_REQUEST");
    expect(errCode(await ess.m("a", "financial.expenses.create", expense("Ajeno", "principal"), agA))).toBe("FORBIDDEN");
    const centralId = await create("Gasto central", adA, "principal");
    const adminNorteId = await create("Gasto de norte puesto por dirección", adA, "norte");
    const mineId = await create("Gasto propio", agA);
    expect([await siteOf(centralId), await siteOf(mineId)]).toEqual(["principal", "norte"]);
    // Un gasto anterior, sin sede
    const historicId = await create("Gasto anterior", adA, "principal");
    await ess.sql("a", "UPDATE expenses SET site_id = NULL WHERE id = ?", [historicId]);
    const withdraw = async (sessionId: number, reason: string, cookie: string) => {
      expect((await ess.m("a", "tpv.addCashMovement", { sessionId, type: "out", amount: 2, reason }, cookie)).status).toBe(200);
      // El gasto de la salida se registra después de responder
      for (let i = 0; i < 40; i++) {
        const [row] = await ess.sql("a", "SELECT id FROM expenses WHERE notes LIKE ?", [`%Motivo: ${reason}`]);
        if (row) return Number(row.id);
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`sin gasto para la salida ${reason}`);
    };
    const foreignOut = await withdraw(sessions.central, "salida central", adA);
    const ownOut = await withdraw(sessions.norte, "salida norte", agA);
    expect([await siteOf(foreignOut), await siteOf(ownOut)]).toEqual(["principal", "norte"]);

    const listed = async (cookie: string, filter = {}) => data(await ess.q("a", "financial.expenses.list", { pageSize: 100, ...filter }, cookie)).items.map((x: any) => Number(x.id));
    const ofNorte = (await ess.sql("a", "SELECT id FROM expenses WHERE site_id = 'norte'")).map((x: any) => Number(x.id)).sort();
    expect((await listed(agA)).sort()).toEqual(ofNorte);
    expect(ofNorte).toEqual(expect.arrayContaining([adminNorteId, mineId, ownOut]));
    expect(await listed(agA, { siteId: "principal" })).toEqual([]);
    expect(await listed(adA)).toEqual(expect.arrayContaining([centralId, adminNorteId, historicId, foreignOut, ownOut]));
    expect(data(await ess.q("a", "financial.expenses.filterSummary", {}, agA)).count).toBe(ofNorte.length);
    const hidden = [centralId, historicId, foreignOut];
    for (const id of hidden) {
      expect(errCode(await ess.q("a", "financial.expenses.getById", { id }, agA))).toBe("FORBIDDEN");
      expect(errCode(await ess.m("a", "financial.expenses.update", { id, ...expense("Cambiado") }, agA))).toBe("FORBIDDEN");
      expect(errCode(await ess.m("a", "financial.expenses.delete", { id }, agA))).toBe("FORBIDDEN");
    }
    expect((await ess.sql("a", "SELECT COUNT(*) AS n FROM expenses WHERE id IN (?, ?, ?)", hidden))[0].n).toBe(3);
    // No puede mover lo suyo a una sede ajena ni clasificar
    expect(errCode(await ess.m("a", "financial.expenses.update", { id: mineId, ...expense("Gasto propio", "principal") }, agA))).toBe("FORBIDDEN");
    expect(errCode(await ess.m("a", "financial.expenses.assignSite", { ids: [historicId], siteId: "norte" }, agA))).toBe("FORBIDDEN");
    expect(await siteOf(mineId)).toBe("norte");
    // Administración clasifica el anterior y pasa a verse en su sede
    expect((await ess.m("a", "financial.expenses.assignSite", { ids: [historicId], siteId: "norte" }, adA)).status).toBe(200);
    expect(await listed(agA)).toContain(historicId);
    const options = data(await ess.q("a", "financial.expenses.siteOptions", undefined, agA));
    expect([options.canClassify, options.sites.map((x: any) => x.siteId)]).toEqual([false, ["norte"]]);
    expect((await ess.m("a", "financial.expenses.delete", { id: mineId }, agA)).status).toBe(200);
    // Una empresa de una sola sede registra gastos como siempre, sin sede
    expect(data(await ess.q("b", "financial.expenses.siteOptions", undefined, adB)).multiSite).toBe(false);
    expect((await ess.m("b", "financial.costCenters.create", { name: "Centro B" }, adB)).status).toBe(200);
    expect((await ess.m("b", "financial.categories.create", { name: "Categoría B" }, adB)).status).toBe(200);
    const [ccB] = await ess.sql("b", "SELECT id FROM cost_centers LIMIT 1");
    const [catB] = await ess.sql("b", "SELECT id FROM expense_categories LIMIT 1");
    const single = await ess.m("b", "financial.expenses.create", { date: today, concept: "Gasto B", amount: "5.00", categoryId: Number(catB.id), costCenterId: Number(ccB.id) }, adB);
    expect(single.status).toBe(200);
    expect((await ess.sql("b", "SELECT site_id FROM expenses WHERE id = ?", [data(single).id]))[0].site_id).toBeNull();

    // Rol de administración adicional (instalaciones con roles RBAC): da el permiso de administración, no otra sede
    expect((await ess.m("a", "reav.create", { reservationId: foreign }, adA)).status).toBe(200);
    const [file] = await ess.sql("a", "SELECT id FROM reav_expedients WHERE reservationId = ? ORDER BY id DESC LIMIT 1", [foreign]);
    await ess.sql("a", "CREATE TABLE rbac_roles (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(64) NOT NULL, is_active TINYINT NOT NULL DEFAULT 1)");
    await ess.sql("a", "CREATE TABLE rbac_permissions (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(96) NOT NULL)");
    await ess.sql("a", "CREATE TABLE rbac_role_permissions (role_id INT NOT NULL, permission_id INT NOT NULL)");
    await ess.sql("a", "CREATE TABLE rbac_user_roles (user_id INT NOT NULL, role_id INT NOT NULL)");
    try {
      await ess.sql("a", "INSERT INTO rbac_roles (id, `key`) VALUES (1, 'admin')");
      for (const key of ["settings.manage", "crm.view", "hr.view", ...permissions.filter((x) => x !== "settings.manage")]) {
        await ess.sql("a", "INSERT INTO rbac_permissions (`key`) VALUES (?)", [key]);
      }
      await ess.sql("a", "INSERT INTO rbac_role_permissions SELECT 1, id FROM rbac_permissions");
      await ess.sql("a", "INSERT INTO rbac_user_roles VALUES (?, 1)", [agId]);

      const mine = await ess.q("a", "reav.list", {}, agA);
      expect(mine.status).toBe(200);
      expect(data(mine).map((x: any) => x.reservationId)).not.toContain(foreign);
      expect(data(await ess.q("a", "reav.list", {}, adA)).map((x: any) => x.reservationId)).toContain(foreign);
      for (const [kind, proc, input] of [
        ["q", "reav.get", { id: Number(file.id) }],
        ["m", "reav.recalculate", { id: Number(file.id) }],
        ["m", "reav.deleteExpedient", { id: Number(file.id) }],
        ["q", "accounting.getSummary", {}],
        ["q", "accountingGeneral.overview", {}],
      ] as Array<["q" | "m", string, unknown]>) {
        expect([proc, errCode(await ess[kind]("a", proc, input, agA))]).toEqual([proc, "FORBIDDEN"]);
      }
      expect((await ess.sql("a", "SELECT COUNT(*) AS n FROM reav_expedients WHERE id = ?", [file.id]))[0].n).toBe(1);
      // Con permiso de Personal tampoco suma gastos de toda la empresa; administración sí
      await ess.setCapability("a", "people-hr", "active");
      expect(errCode(await ess.q("a", "hr.fiscal.laborExpensesSummary", undefined, agA))).toBe("FORBIDDEN");
      expect((await ess.q("a", "hr.fiscal.laborExpensesSummary", undefined, adA)).status).toBe(200);
      // Con permiso de administración sigue entrando en lo de su sede
      const reservations = await ess.q("a", "reservations.getAll", {}, agA);
      expect([reservations.status, reservations.text.includes(AJENO)]).toEqual([200, false]);
    } finally {
      for (const t of ["rbac_user_roles", "rbac_role_permissions", "rbac_permissions", "rbac_roles"]) await ess.sql("a", `DROP TABLE ${t}`);
    }
  });

  it("aislamiento: la empresa B no ve las sedes, cajas ni ventas de A", async () => {
    const b = data(await ess.q("b", "sites.list", undefined, adB));
    expect(b.sites.map((s: any) => s.siteId)).toEqual(["principal"]);
    expect(errCode(await ess.m("b", "sites.update", { siteId: "norte", name: "Robada" }, adB))).toBe("FORBIDDEN");
    const regsB = await ess.sql("b", "SELECT name, site_id FROM cash_registers");
    expect(regsB.map((r: any) => r.name)).toEqual(["Caja B"]);
    expect((await ess.sql("b", "SELECT COUNT(*) AS n FROM tpv_sales WHERE site_id IS NOT NULL"))[0].n).toBe(0);
  });
});
