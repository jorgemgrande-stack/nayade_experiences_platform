/**
 * «Asignar plan o complemento» sin cargo, de punta a punta: API del plano de control, alta real de la plataforma,
 * panel de la empresa y transición a pago con el proveedor de pagos de PRUEBAS (nunca un cobro real).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type mysql from "mysql2/promise";
import { startElephantStack, data, DAY, type ElephantStack, type Res } from "./elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("concesiones sin cargo (e2e)", () => {
  let s: ElephantStack;
  let companyId = 0;
  let contactId = 0;
  let tenantId = "";
  let cookie = "";
  const ids: Record<string, number> = {};

  const op = (method: string, p: string, body?: unknown, token?: string) => s.cp(method, p, { token: token ?? s.operatorTokens.admin, body });
  const ok = (r: Res, status = 200) => {
    if (r.status !== status) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 500)}`);
    return r.json;
  };
  const overview = async () => {
    const r = await s.q(tenantId, "subscription.overview", undefined, cookie);
    if (r.status !== 200) throw new Error(r.raw.slice(0, 400));
    return data(r);
  };
  const cap = async (id: string) => ((await overview()).capabilities as Array<{ id: string; status: string }>).find((c) => c.id === id)?.status ?? null;
  const write = (name: string) => s.m(tenantId, "crm.clients.create", { name, email: `${name.toLowerCase().replace(/\W+/g, "-")}@demo.example` }, cookie);
  const preview = async (productKey: string, quantity?: number) => ok(await op("POST", `/courtesy/companies/${companyId}/preview`, { productKey, quantity, endsAt: null }));
  const context = async () => ok(await op("GET", `/courtesy/companies/${companyId}`));
  const count = async (pool: mysql.Pool, sql: string, params: unknown[] = []) => Number(((await pool.query<mysql.RowDataPacket[]>(sql, params))[0] as mysql.RowDataPacket[])[0].n);
  const subscriptions = () => count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId]);
  const orders = () => count(s.crmPool, "SELECT COUNT(*) AS n FROM commercial_orders WHERE company_id = ?", [companyId]);

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "cort" });
    const c = ok(await op("POST", "/crm/companies", { name: "Elephant Full equipment" }, s.adminToken), 201);
    companyId = c.company.id;
    const k = ok(await op("POST", `/crm/companies/${companyId}/contacts`, { name: "Administradora Piloto", email: `admin-${s.run}@piloto.example` }, s.adminToken), 201);
    contactId = k.contact.id;
  }, 180_000);

  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("permisos en servidor: ni ventas ni un token de servicio pueden conceder", async () => {
    const body = { productKey: "business", endsAt: null, reason: "Piloto interno", platform: { tenantId: `piloto-${s.run}`, adminContactId: contactId } };
    expect((await op("POST", `/courtesy/companies/${companyId}/grants`, body, s.operatorTokens.sales)).status).toBe(403);
    expect((await op("POST", `/courtesy/companies/${companyId}/grants`, body, s.adminToken)).status).toBe(403);
    expect((await op("POST", `/courtesy/companies/${companyId}/grants`, body, s.readerToken)).status).toBe(403);
    expect((await context()).grants).toEqual([]);
    expect((await context()).company.tenantId).toBeNull();
  });

  const profit = async () => ok(await op("GET", `/resources/profitability?days=30&tenant=${tenantId}`)).tenants[0];

  it("vista previa antes de confirmar: sin plataforma solo se puede conceder un plan", async () => {
    const ctx = await context();
    expect(ctx.platform).toMatchObject({ available: true, suggestedTenantId: "elephant-full-equipment" });
    expect(ctx.products.map((p: { key: string }) => p.key)).toEqual(expect.arrayContaining(["essential", "business", "connect-academy", "connect-whatsapp-ai", "addon-storage-10gb"]));
    const plan = await preview("essential");
    expect(plan).toMatchObject({ needsPlatform: true, blockers: [] });
    expect(plan.limits).toEqual(expect.arrayContaining([expect.objectContaining({ metric: "users", to: 3 }), expect.objectContaining({ metric: "storage_gb", to: 5 })]));
    expect(plan.capabilities.length).toBeGreaterThanOrEqual(29);
    expect((await preview("connect-academy")).blockers.join(" ")).toContain("plan base");
  });

  it("concede un plan base con fecha de fin: crea la plataforma y no genera suscripción, pedido ni pago", async () => {
    tenantId = `piloto-${s.run}`;
    const r = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "essential", endsAt: s.clock.now + 30 * DAY, reason: "Piloto interno", platform: { tenantId, adminContactId: contactId } }));
    s.tenants.push(tenantId);
    ids.plan = r.grant.id;
    expect(r.grant).toMatchObject({ productKey: "essential", state: "active", setupPending: false });
    expect(r.platform.domain).toContain(tenantId);
    expect(await subscriptions()).toBe(0);
    expect(await orders()).toBe(0);
    // Nada en las licencias ni límites contratados: la concesión vive aparte
    expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_capabilities WHERE tenant_id = ?", [tenantId])).toBe(0);
    expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_entitlement_limits WHERE tenant_id = ?", [tenantId])).toBe(0);
  }, 120_000);

  it("el panel de la empresa tiene acceso efectivo y muestra «sin cargo» con la fecha de fin", async () => {
    const email = `admin-${s.run}@piloto.example`;
    const password = `clave-${crypto.randomBytes(9).toString("hex")}`;
    const c = await s.tenantConn(tenantId);
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(password, 10), email]);
    await c.end();
    const login = await s.app(tenantId, "POST", "/api/auth/login", { body: { email, password } });
    expect(login.status).toBe(200);
    cookie = login.cookie!;
    const ov = await overview();
    expect(ov.plan).toMatchObject({ key: "essential" });
    expect(ov.courtesy).toEqual([{ productName: expect.stringContaining("Essential"), endsAt: expect.any(Number), setupPending: false }]);
    expect((await write("Cliente Uno")).status).toBe(200);
  });

  it("Academy con la misma herramienta: acceso y 10 GB propios", async () => {
    expect(await cap("learning")).toBeNull();
    const p = await preview("connect-academy");
    expect(p.blockers).toEqual([]);
    expect(p.quotas).toEqual([expect.objectContaining({ metric: "learning_storage_gb", included: 10 })]);
    ids.academy = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-academy", endsAt: null, reason: "Formación del piloto" })).grant.id;
    expect(await cap("learning")).toBe("active");
    expect((await overview()).courtesy).toHaveLength(2);
    // Repetirla no duplica nada
    expect((await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-academy", endsAt: null, reason: "Formación del piloto" })).status).toBe(409);
  });

  it("las fichas leen lo mismo que la empresa: módulos, cuotas y origen incluyen lo concedido", async () => {
    const modules = ok(await op("GET", `/tenants/${tenantId}/modules`)).modules as Array<{ id: string; state: string; viaCapability?: boolean }>;
    expect(modules.find((m) => m.id === "learning")).toMatchObject({ state: "active", viaCapability: true });
    const policy = JSON.stringify(ok(await op("GET", `/tenants/${tenantId}/quotas/policy`)));
    expect(policy).toContain('"learning_storage_gb"');
    const origins = ok(await op("GET", `/tenants/${tenantId}/access-origins`));
    expect(origins.plans).toEqual([expect.objectContaining({ key: "essential", origin: "courtesy" })]);
    expect(origins.modules.learning).toEqual(["courtesy"]);
    expect(origins.modules.commerce).toEqual(["base"]);
    expect(origins.extensions).toEqual([expect.objectContaining({ key: "connect-academy", origin: "courtesy", status: "active" })]);
    expect(origins.courtesyLimits).toEqual(expect.arrayContaining(["users", "storage_gb", "learning_storage_gb"]));
    expect(origins.products.learning).toBe("connect-academy");
    // Los módulos Net se asignan con su producto completo, el mismo que ofrece el flujo de asignación
    expect(origins.products).toMatchObject({ hotel: "hotel-net-complete", spa: "care-net-complete", restaurants: "restaurant-net-complete" });
    const assignable = ((await context()).products as Array<{ key: string }>).map((p) => p.key);
    for (const key of Object.values(origins.products as Record<string, string>)) expect(assignable).toContain(key);
    // Rentabilidad: el plan concedido se identifica y no genera cuota
    const row = await profit();
    expect(row.plan).toMatchObject({ id: "essential", origin: "courtesy", fee: { contractedNetCents: 0 } });
    // El diagnóstico no cuenta como contratado ni lo incluido en la base ni lo concedido
    const technical = ok(await op("GET", `/tenants/${tenantId}/modules/technical`)).modules as Array<{ contracted: boolean }>;
    expect(technical.filter((m) => m.contracted)).toEqual([]);
  });

  it("un conector queda «concedido» hasta marcarlo «operativo»", async () => {
    const p = await preview("connect-whatsapp-ai");
    expect(p.product.needsSetup).toBe(true);
    const g = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-whatsapp-ai", endsAt: null, reason: "Piloto de WhatsApp" })).grant;
    ids.connector = g.id;
    expect(g.setupPending).toBe(true);
    const capId = g.capabilities[0];
    expect(await cap(capId)).toBe("pending_setup");
    ok(await op("POST", `/courtesy/grants/${g.id}/operational`));
    expect(await cap(capId)).toBe("active");
  });

  it("una ampliación de cuota suma sobre el plan concedido", async () => {
    const p = await preview("addon-storage-10gb", 2);
    expect(p.limits).toEqual([expect.objectContaining({ metric: "storage_gb", from: 5, to: 25 })]);
    ids.storage = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "addon-storage-10gb", quantity: 2, endsAt: null, reason: "Más espacio para el piloto" })).grant.id;
    expect((await preview("addon-storage-10gb")).blockers.join(" ")).toContain("concesión vigente");
  });

  it("al vencer pierde el acceso, conserva los datos; ampliar la vigencia lo recupera", async () => {
    const start = s.clock.now;
    s.clock.now = start + 31 * DAY;
    expect((await write("Cliente Vencido")).status).toBe(403);
    const grants = (await context()).grants as Array<{ id: number; state: string }>;
    expect(grants.find((g) => g.id === ids.plan)?.state).toBe("expired");
    // Vencida: la ficha deja de mostrar plan
    expect(ok(await op("GET", `/tenants/${tenantId}/access-origins`)).plans).toEqual([]);
    expect((await profit()).plan).toBeNull();
    const ext = ok(await op("POST", `/courtesy/grants/${ids.plan}/extend`, { endsAt: null, reason: "Se mantiene el piloto" }));
    expect(ext.grant).toMatchObject({ state: "active", endsAt: null });
    expect((await write("Cliente Dos")).status).toBe(200);
    const c = await s.tenantConn(tenantId);
    const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT name FROM clients ORDER BY id");
    await c.end();
    expect(rows.map((r) => r.name)).toEqual(["Cliente Uno", "Cliente Dos"]);
  });

  it("retirar una cortesía quita solo ese acceso", async () => {
    ok(await op("POST", `/courtesy/grants/${ids.academy}/revoke`, { reason: "Fin de la formación" }));
    expect(["cancelled", null]).toContain(await cap("learning"));
    expect((await write("Cliente Tres")).status).toBe(200);
    expect((await op("POST", `/courtesy/grants/${ids.academy}/revoke`, { reason: "Otra vez" })).status).toBe(409);
    // Se puede volver a conceder
    ids.academy = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-academy", endsAt: null, reason: "Vuelve la formación" })).grant.id;
  });

  it("transición a pago: la concesión del mismo producto se sustituye sin duplicar licencias ni cuotas", async () => {
    // Complemento que sí está a la venta en el catálogo de pruebas
    ids.people = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-people", endsAt: null, reason: "Equipo del piloto" })).grant.id;
    const created = ok(await op("POST", "/orders", { idempotencyKey: crypto.randomBytes(12).toString("hex"), companyId, request: { plan: "essential", interval: "month", items: [{ key: "connect-people" }], storageGb: 25 } }, s.adminToken), 201);
    const orderId = created.order.id;
    // Preparar y aceptar la oferta no toca las cortesías
    expect(((await context()).grants as Array<{ id: number; state: string }>).find((g) => g.id === ids.plan)?.state).toBe("active");
    ok(await op("POST", `/orders/${orderId}/accept`, { signatureRef: `piloto-${s.run}`, approvalReason: "Aceptación de prueba" }, s.adminToken), 202);
    expect(((await context()).grants as Array<{ id: number; state: string }>).find((g) => g.id === ids.plan)?.state).toBe("active");
    const pay = ok(await op("POST", `/orders/${orderId}/payments`, undefined, s.adminToken), 201).payment;
    const body = JSON.stringify({ id: `evt_${crypto.randomBytes(6).toString("hex")}`, type: "payment.succeeded", paymentKey: pay.idempotencyKey, providerRef: pay.providerRef, amountCents: pay.amountCents, currency: pay.currency, livemode: false });
    ok(await s.request(s.cpPort, "POST", "/cp/v1/payments/test/webhook", { raw: body, headers: { "content-type": "application/json", "x-test-signature": s.signPayment(body) } }));
    const order = ok(await op("GET", `/orders/${orderId}`, undefined, s.adminToken)).order;
    expect({ state: order.state, lastError: order.lastError }).toEqual({ state: "active", lastError: null });

    // La sustitución llega con el aviso de «pedido activo», que se procesa después de responder al webhook
    const read = async () => Object.fromEntries(((await context()).grants as Array<{ id: number; state: string }>).map((g) => [g.id, g.state]));
    let states = await read();
    for (let i = 0; i < 50 && [ids.plan, ids.people, ids.storage].some((id) => states[id] !== "superseded"); i++) {
      await new Promise((r) => setTimeout(r, 100));
      states = await read();
    }
    expect(states[ids.plan]).toBe("superseded");
    expect(states[ids.people]).toBe("superseded");
    expect(states[ids.storage]).toBe("superseded");
    // Academy y el conector no se han comprado: siguen concedidos
    expect(states[ids.academy]).toBe("active");
    expect(states[ids.connector]).toBe("active");
    // Sin duplicar el cupo: 25 GB contratados, no 45
    const [limit] = await s.regPool.query<mysql.RowDataPacket[]>("SELECT limit_value, source FROM tenant_entitlement_limits WHERE tenant_id = ? AND metric = 'storage_gb'", [tenantId]);
    expect(Number(limit[0].limit_value)).toBe(25);
    expect(String(limit[0].source)).toMatch(/^subscription:/);
    expect((await preview("addon-storage-10gb")).limits).toEqual([expect.objectContaining({ from: 25, to: 35 })]);
    expect(await cap("learning")).toBe("active");
    expect((await overview()).courtesy).toHaveLength(2);
    expect((await write("Cliente Cuatro")).status).toBe(200);
    // La ficha distingue lo pagado de lo que sigue concedido
    const origins = ok(await op("GET", `/tenants/${tenantId}/access-origins`));
    expect(origins.plans).toEqual([expect.objectContaining({ key: "essential", origin: "purchased", reference: expect.any(String) })]);
    const row = await profit();
    expect(row.plan).toMatchObject({ id: "essential", origin: "purchased" });
    expect(row.plan.fee.contractedNetCents).toBeGreaterThan(0);
    expect(row.plan.fee.catalogNetCents).toBeGreaterThan(0);
    expect(origins.extensions).toEqual(expect.arrayContaining([expect.objectContaining({ key: "connect-people", origin: "purchased" }), expect.objectContaining({ key: "connect-academy", origin: "courtesy" })]));
  }, 120_000);

  it("acceso previo: conceder y retirar encima de lo pagado no lo altera", async () => {
    const paid = async () => ((await s.regPool.query<mysql.RowDataPacket[]>("SELECT capability_id, status, source FROM tenant_capabilities WHERE tenant_id = ? ORDER BY capability_id", [tenantId]))[0] as mysql.RowDataPacket[]).map((r) => `${r.capability_id}:${r.status}:${r.source}`);
    const before = await paid();
    const p = await preview("connect-people");
    expect(p.warnings.join(" ")).toContain("ya tiene todo este acceso");
    const g = ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey: "connect-people", endsAt: null, reason: "Comprobación sobre lo pagado" })).grant;
    ok(await op("POST", `/courtesy/grants/${g.id}/revoke`, { reason: "Fin de la comprobación" }));
    expect(await paid()).toEqual(before);
    expect(await cap("people-hr")).toBe("active");
    // Retirar Academy (concedida) no toca lo pagado
    ok(await op("POST", `/courtesy/grants/${ids.academy}/revoke`, { reason: "Fin de la formación" }));
    expect(await paid()).toEqual(before);
    expect((await write("Cliente Cinco")).status).toBe(200);
  });

  it("cada cambio queda registrado con operador, producto y vigencia", async () => {
    const ev = ok(await op("GET", `/courtesy/grants/${ids.plan}/events`)).events as Array<{ action: string; actor: string }>;
    expect(ev.map((e) => e.action).reverse()).toEqual(["granted", "extended", "superseded"]);
    expect(ev.at(-1)!.actor).toBe("operator:op-admin");
    const company = ok(await op("GET", `/crm/companies/${companyId}`, undefined, s.adminToken));
    const timeline = JSON.stringify(company.timeline);
    for (const text of ["Concesión sin cargo", "retirada", "sustituida por el pago", "marcada como operativa"]) expect(timeline).toContain(text);
    expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_events WHERE tenant_id = ? AND action LIKE 'courtesy.%'", [tenantId])).toBeGreaterThanOrEqual(8);
  });
});
