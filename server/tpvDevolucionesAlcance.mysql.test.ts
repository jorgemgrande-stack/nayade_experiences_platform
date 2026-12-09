/**
 * Devoluciones y anulaciones del TPV: quién las ve y quién las resuelve (aplicación real sobre MySQL, opt-in con
 * REGISTRY_TEST_DATABASE_URL). Además del permiso hace falta acceso vigente a la caja (operadores y sede), como en las
 * autorizaciones especiales. Datos ficticios; cobros solo en efectivo simulado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { startEssentialApp, data, errCode, type EssentialApp, type Res } from "./essentialApp.testkit";
import { _resetTpvSeedMarkerCache } from "./tpvSeedMarker";
import { basePermissions } from "../shared/customRoles";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const key = (s: string) => `k-${s}-${Math.random().toString(36).slice(2, 10)}`;

describe.skipIf(!URL_)("TPV: alcance de devoluciones y anulaciones", () => {
  let ess: EssentialApp;
  let adm = "", operator = "", authorizer = "";
  let operatorId = 0, authorizerId = 0, productId = 0;
  const restricted = { register: 0, session: 0 };
  const shared = { register: 0, session: 0 };

  const ok = (r: Res) => {
    if (r.status !== 200) throw new Error(`${r.status} ${r.text.slice(0, 300)}`);
    return data(r);
  };
  const denied = (r: Res, message: RegExp) => {
    expect(errCode(r)).toBe("FORBIDDEN");
    expect(r.json.error.json.message).toMatch(message);
  };
  const NOT_ASSIGNED = /operadores asignados y no estás entre ellos/;

  const sell = async (sessionId: number) =>
    ok(await ess.m("b", "tpv.createSale", {
      sessionId,
      items: [{ productType: "experience", productId, productName: "Servicio", quantity: 1, unitPrice: 20 }],
      payments: [{ method: "cash", amount: 20 }],
      idempotencyKey: key("venta"),
    }, operator)).sale.id as number;
  const requestInput = (saleId: number, action = "refund") => ({ saleId, action, reason: "El cliente lo devuelve", idempotencyKey: key("dev") });
  const ask = async (sessionId: number, action?: string) => ok(await ess.m("b", "tpv.requestReturn", requestInput(await sell(sessionId), action), operator)) as { id: number; saleId: number };
  const decide = (id: number, approve: boolean, cookie: string) => ess.m("b", "tpv.decideReturn", { id, approve }, cookie);
  const listed = async (cookie: string) => ok(await ess.q("b", "tpv.listReturnRequests", { status: "pending" }, cookie)).requests as any[];
  const view = async (id: number, cookie: string) => (await listed(cookie)).find((r) => r.id === id) ?? null;
  /** Todo lo que una denegación no puede tocar: solicitud, venta, movimientos de caja, correcciones y sesión */
  const snapshot = async (r: { id: number; saleId: number }, sessionId: number) => ({
    request: await ess.sql("b", "SELECT * FROM tpv_return_requests WHERE id = ?", [r.id]),
    sale: await ess.sql("b", "SELECT * FROM tpv_sales WHERE id = ?", [r.saleId]),
    payments: await ess.sql("b", "SELECT * FROM tpv_sale_payments WHERE saleId = ?", [r.saleId]),
    movements: await ess.sql("b", "SELECT * FROM cash_movements ORDER BY id"),
    corrections: await ess.sql("b", "SELECT * FROM tpv_session_corrections ORDER BY id"),
    session: await ess.sql("b", "SELECT * FROM cash_sessions WHERE id = ?", [sessionId]),
  });
  const saleStatus = async (saleId: number) => (await ess.sql("b", "SELECT status_ts AS st FROM tpv_sales WHERE id = ?", [saleId]))[0].st;
  const assign = (userId: number) => ess.m("b", "tpv.addRegisterOperator", { registerId: restricted.register, userId }, adm);
  const unassign = (userId: number) => ess.m("b", "tpv.removeRegisterOperator", { registerId: restricted.register, userId }, adm);

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "tpvdev");
    adm = await ess.login("b", "admin");
    operator = await ess.login("b", "agente");
    operatorId = await ess.userId("b", "agente");
    authorizerId = await ess.userId("b", "controler");
    const reg = mysql.createPool({ uri: process.env.REGISTRY_DATABASE_URL!, connectionLimit: 1 });
    try {
      await reg.query("INSERT INTO registry_meta (k, v) VALUES ('tpv_acquired_rights_seed', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify({ at: Date.now(), version: "tpv-2026-11-10/1", granted: 0 })]);
    } finally {
      await reg.end();
    }
    _resetTpvSeedMarkerCache();
    for (const cap of ["reports-advanced", "roles-custom", "multi-site"]) await ess.setCapability("b", cap, "active");
    // Quien autoriza: rol propio con «Autorizar operaciones especiales», sin administración del TPV
    await ess.sql("b", "UPDATE users SET role = 'agente' WHERE id = ?", [authorizerId]);
    const role = ok(await ess.m("b", "customRoles.create", { name: "Encargado de turno", baseRole: "agente", permissions: [...basePermissions("agente"), "tpv.authorize"] }, adm));
    ok(await ess.m("b", "customRoles.assign", { userId: authorizerId, roleId: role.id }, adm));
    authorizer = await ess.login("b", "controler");

    ok(await ess.m("b", "products.createCategory", { slug: "servicios", name: "Servicios" }, adm));
    ok(await ess.m("b", "products.createLocation", { slug: "local", name: "Local" }, adm));
    const [c] = await ess.sql("b", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("b", "SELECT id FROM locations LIMIT 1");
    ok(await ess.m("b", "products.create", { slug: "servicio", title: "Servicio", categoryId: c.id, locationId: l.id, basePrice: "20.00", taxRate: "21" }, adm));
    productId = (await ess.sql("b", "SELECT id FROM experiences WHERE slug = 'servicio'"))[0].id;
    await ess.sql("b", "UPDATE experiences SET isPresentialSale = 1 WHERE id = ?", [productId]);

    restricted.register = ok(await ess.m("b", "tpv.createRegister", { name: "Restringida" }, adm)).id;
    shared.register = ok(await ess.m("b", "tpv.createRegister", { name: "Compartida" }, adm)).id;
    ok(await assign(operatorId));
    ok(await assign(authorizerId));
    for (const box of [restricted, shared]) box.session = ok(await ess.m("b", "tpv.openSession", { registerId: box.register, openingAmount: 100, idempotencyKey: key("ab") }, operator)).id;
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("operador asignado sin permiso: ve la suya con el motivo y no la resuelve", async () => {
    const r = await ask(restricted.session);
    const before = await snapshot(r, restricted.session);
    denied(await decide(r.id, true, operator), /No puedes autorizar/);
    denied(await decide(r.id, false, operator), /No puedes autorizar/);
    expect(await snapshot(r, restricted.session)).toEqual(before);
    expect(await view(r.id, operator)).toMatchObject({ canDecide: false, blockedReason: "Pendiente de que la autorice un supervisor." });
    // Asignado y con permiso: la ve y la rechaza
    expect(await view(r.id, authorizer)).toMatchObject({ canDecide: true, blockedReason: null });
    expect(ok(await decide(r.id, false, authorizer)).status).toBe("rejected");
    expect(await saleStatus(r.saleId)).toBe("paid");
  });

  it("asignación retirada con la solicitud pendiente: ni la ve ni la resuelve, y nada cambia", async () => {
    const r = await ask(restricted.session);
    ok(await unassign(authorizerId));
    const before = await snapshot(r, restricted.session);
    denied(await decide(r.id, true, authorizer), NOT_ASSIGNED);
    denied(await decide(r.id, false, authorizer), NOT_ASSIGNED);
    expect(await view(r.id, authorizer)).toBeNull();
    // Tampoco puede pedir una nueva sobre esa caja
    denied(await ess.m("b", "tpv.requestReturn", requestInput(await sell(restricted.session)), authorizer), NOT_ASSIGNED);
    const after = await snapshot(r, restricted.session);
    expect([after.request, after.sale, after.payments, after.movements, after.corrections]).toEqual([before.request, before.sale, before.payments, before.movements, before.corrections]);
    // Al volver a asignarlo la resuelve; si después se le retira, tampoco puede repetir la ejecución
    ok(await assign(authorizerId));
    expect(ok(await decide(r.id, true, authorizer)).status).toBe("approved");
    expect(await saleStatus(r.saleId)).toBe("refunded");
    ok(await unassign(authorizerId));
    denied(await decide(r.id, true, authorizer), NOT_ASSIGNED);
  });

  it("excepción administrativa: la administración del TPV resuelve sin estar asignada", async () => {
    const r = await ask(restricted.session, "cancel");
    expect(await view(r.id, adm)).toMatchObject({ canDecide: true });
    expect(ok(await decide(r.id, true, adm)).status).toBe("approved");
    expect(await saleStatus(r.saleId)).toBe("cancelled");
  });

  it("caja compartida: basta el permiso", async () => {
    const r = await ask(shared.session);
    expect(await view(r.id, authorizer)).toMatchObject({ canDecide: true });
    expect(ok(await decide(r.id, true, authorizer)).status).toBe("approved");
    expect(await saleStatus(r.saleId)).toBe("refunded");
  });

  it("varias sedes: quien trabaja en otra sede no la ve ni la resuelve", async () => {
    const r = await ask(shared.session);
    // Asignación directa a otra sede (sin plano de control en la prueba): las cajas siguen en la principal
    await ess.sql("b", "INSERT INTO user_sites (user_id, site_id, created_at) VALUES (?, 'norte', 0)", [authorizerId]);
    const before = await snapshot(r, shared.session);
    denied(await decide(r.id, true, authorizer), /sede en la que no trabajas/);
    expect(await view(r.id, authorizer)).toBeNull();
    expect(await snapshot(r, shared.session)).toEqual(before);
    await ess.sql("b", "DELETE FROM user_sites WHERE user_id = ?", [authorizerId]);
    expect(ok(await decide(r.id, false, authorizer)).status).toBe("rejected");
  });
});
