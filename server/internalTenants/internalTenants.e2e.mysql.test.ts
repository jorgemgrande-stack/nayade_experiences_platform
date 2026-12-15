/**
 * Mi Big Elephant, de punta a punta con la pila real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): plano de control,
 * alta real de la plataforma, panel de la empresa y proveedor de pagos de PRUEBAS. Entorno aislado, dominios `.example`,
 * ningún correo ni cobro reales.
 *
 * Recorrido de aceptación (primera demostración funcional): designar la empresa interna → Connect → activar Elephant Studio
 * → aparece en el menú → abrir el editor original con la sesión del plano de control → crear una página de prueba, guardar
 * borrador y previsualizar → desactivar → reactivar y comprobar que el contenido se conserva.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type mysql from "mysql2/promise";
import { startElephantStack, data, type ElephantStack, type Res } from "../elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Mi Big Elephant (e2e)", () => {
  let s: ElephantStack;
  let companyId = 0;
  let tenantId = "";
  let cookie = "";
  const op = (method: string, p: string, body?: unknown, token?: string) => s.cp(method, p, { token: token ?? s.operatorTokens.admin, body });
  const ok = (r: Res, status = 200) => {
    if (r.status !== status) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 600)}`);
    return r.json;
  };
  const count = async (pool: mysql.Pool, sql: string, params: unknown[] = []) => Number(((await pool.query<mysql.RowDataPacket[]>(sql, params))[0] as mysql.RowDataPacket[])[0].n);
  const item = async (key: string) => ((await op("GET", `/internal-tenants/${tenantId}/marketplace`)).json.items as any[]).find((i) => i.key === key);
  const menu = async () => ((await op("GET", `/internal-tenants/${tenantId}/navigation`)).json.modules as Array<{ id: string; href: string }>).map((m) => m.id);

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "mibe" });
    companyId = ok(await op("POST", "/crm/companies", { name: "Empresa propia de prueba" }, s.adminToken), 201).company.id;
    const contactId = ok(await op("POST", `/crm/companies/${companyId}/contacts`, { name: "Administración", email: `admin-${s.run}@propia.example` }, s.adminToken), 201).contact.id;
    tenantId = `propia-${s.run}`;
    // Alta real de la plataforma SIN plan ni prueba: sin licencias ni suscripción
    const r = await op("POST", `/crm/companies/${companyId}/onboard`, { tenantId, adminContactId: contactId }, s.adminToken);
    ok(r, 201);
    s.tenants.push(tenantId);
  }, 240_000);

  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("sin designar no hay nada: marketplace y navegación están cerrados", async () => {
    expect((await op("GET", `/internal-tenants/${tenantId}/marketplace`)).status).toBe(409);
    expect(ok(await op("GET", "/internal-tenants")).internal).toEqual([]);
  });

  it("designar es solo para un superadministrador con sesión: tokens de servicio y ventas, no", async () => {
    for (const token of [s.adminToken, s.readerToken, s.operatorTokens.sales, s.operatorTokens.support, s.operatorTokens.admin]) {
      expect((await op("PUT", `/internal-tenants/${tenantId}`, { reason: "Uso propio de la compañía", companyId }, token)).status, token.slice(0, 12)).toBe(403);
    }
    expect(ok(await op("GET", "/internal-tenants")).internal).toEqual([]);
  });

  it("designación (por el almacén, como haría la sesión de superadmin): nada se activa por defecto y no hay facturación", async () => {
    const { MysqlInternalTenantStore } = await import("./store");
    const store = new MysqlInternalTenantStore(s.regPool);
    expect(await store.designate({ tenantId, licenseClass: "corporate_internal", companyId, reason: "Uso propio de la compañía", actor: "operator:superadmin", at: Date.now() })).not.toBeNull();
    const list = ok(await op("GET", "/internal-tenants")).internal;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ tenantId, companyId });
    const m = ok(await op("GET", `/internal-tenants/${tenantId}/marketplace`));
    expect(m.items.length).toBeGreaterThan(10);
    expect(m.items.every((i: any) => i.states.license === "none" && !i.states.operational)).toBe(true);
    expect(await menu()).toEqual([]);
    expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_capabilities WHERE tenant_id = ?", [tenantId])).toBe(0);
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId])).toBe(0);
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM commercial_orders WHERE company_id = ?", [companyId])).toBe(0);
  });

  it("Elephant Connect: la oferta corporativa no incluye planes base y los planificados no se activan", async () => {
    const items = (await op("GET", `/internal-tenants/${tenantId}/marketplace`)).json.items as any[];
    expect(items.some((i) => i.family === "core_plan")).toBe(false);
    expect(items.find((i) => i.key === "connect-voice")?.blockers).toEqual([]);
    const planned = items.find((i) => i.states.technical === "planned");
    if (planned) {
      expect((await op("POST", `/internal-tenants/${tenantId}/marketplace/${planned.key}/activate`, { acknowledgeExternalCosts: true })).status).toBe(409);
    }
  });

  it("1-4. Activa Elephant Studio (plataforma base): licencia interna sin facturar, y aparece sola en el menú", async () => {
    expect(await item("internal-studio")).toMatchObject({ action: "activate" });
    expect(((await op("GET", `/internal-tenants/${tenantId}/marketplace`)).json.items as any[]).some((i) => i.family === "core_plan")).toBe(false);
    const r = ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, {}));
    expect(r.changed).toBe(true);
    expect(r.grant).toMatchObject({ productKey: "internal-studio", state: "active", endsAt: null });
    // Idempotente
    expect(ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, {})).changed).toBe(false);
    expect(await item("internal-studio")).toMatchObject({ action: "open", states: { license: "active", operational: true } });
    expect(await menu()).toContain("studio");
    // Solo las dos capacidades de Studio: ni CRM, ni tienda, ni facturación, ni otros productos opcionales
    const [caps] = await s.regPool.query<mysql.RowDataPacket[]>("SELECT capabilities FROM tenant_courtesy_grants WHERE tenant_id = ? AND status = 'active'", [tenantId]);
    expect(caps).toHaveLength(1);
    expect(JSON.parse(String(caps[0].capabilities)).sort()).toEqual(["cms-editor", "cms-pages-forms"]);
    // Sin checkout, pedido, factura, suscripción ni cobro
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId])).toBe(0);
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM commercial_orders WHERE company_id = ?", [companyId])).toBe(0);
    expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_capabilities WHERE tenant_id = ?", [tenantId])).toBe(0);
  });

  const SLUG = "pagina-de-prueba";
  const block = (t: string) => ({ id: "b1", type: "text", data: { title: t, html: `<p>${t}</p>`, align: "left" } });
  const tenantLogin = async () => {
    const email = `admin-${s.run}@propia.example`;
    const password = `clave-${crypto.randomBytes(9).toString("hex")}`;
    const c = await s.tenantConn(tenantId);
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(password, 10), email]);
    await c.end();
    const login = await s.app(tenantId, "POST", "/api/auth/login", { body: { email, password } });
    expect(login.status).toBe(200);
    cookie = login.cookie!;
  };

  it("5-8. Abre el editor original: crea una página de prueba, guarda el borrador y la previsualiza (sin publicar)", async () => {
    await tenantLogin();
    // Con solo Studio activo, el panel NO abre otros productos opcionales (Personal, p. ej.)
    expect((await s.q(tenantId, "hr.employees.list", {}, cookie)).status).toBe(403);
    const created = await s.m(tenantId, "cms.createSitePage", { title: "Página de prueba", slug: SLUG, template: "blank", addToMenu: false }, cookie);
    expect(created.status, created.raw.slice(0, 300)).toBe(200);
    const saved = await s.m(tenantId, "cms.savePageDraft", { slug: SLUG, blocks: [block("Borrador de Mi Big Elephant")] }, cookie);
    expect(saved.status, saved.raw.slice(0, 300)).toBe(200);
    const prev = data(await s.q(tenantId, "cms.pagePreview", { slug: SLUG }, cookie));
    expect(JSON.stringify(prev)).toContain("Borrador de Mi Big Elephant");
    // No es público: la web publicada no cambia
    const pub = await s.q(tenantId, "public.getTenantPage", { slug: SLUG });
    expect(data(pub) ?? null).toBeNull();
  });

  it("9. Desactiva: se retira la licencia y la entrada del menú; el editor deja de responder", async () => {
    const off = ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/deactivate`, { reason: "Prueba de desactivación" }));
    expect(off.dataKept).toBe(true);
    expect(await menu()).toEqual([]);
    expect(await item("internal-studio")).toMatchObject({ action: "reactivate", states: { license: "revoked" } });
    const blocked = await s.q(tenantId, "cms.pagePreview", { slug: SLUG }, cookie);
    expect([401, 403]).toContain(blocked.status);
  });

  it("10. Reactiva: vuelve el menú y el contenido anterior se conserva", async () => {
    const r = ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, {}));
    expect(r.changed).toBe(true);
    expect(await menu()).toContain("studio");
    const prev = data(await s.q(tenantId, "cms.pagePreview", { slug: SLUG }, cookie));
    expect(JSON.stringify(prev)).toContain("Borrador de Mi Big Elephant");
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId])).toBe(0);
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM commercial_orders WHERE company_id = ?", [companyId])).toBe(0);
  });

  it("conector independiente del plan base: Elephant People se activa y funciona sin Studio, y Studio sigue igual", async () => {
    const card = await item("connect-people");
    expect(card).toMatchObject({ action: "activate_pilot", dependencies: [], blockers: [] });
    // Retira Studio: el conector es independiente
    ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/deactivate`, { reason: "Prueba de independencia" }));
    ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-people/activate`, {}));
    const [caps] = await s.regPool.query<mysql.RowDataPacket[]>("SELECT product_key, capabilities FROM tenant_courtesy_grants WHERE tenant_id = ? AND status = 'active'", [tenantId]);
    expect(caps.map((c) => c.product_key)).toEqual(["connect-people"]);
    expect(JSON.parse(String(caps[0].capabilities))).toEqual(["people-hr"]);
    const hr = await s.q(tenantId, "hr.employees.list", {}, cookie);
    expect(hr.status, hr.raw.slice(0, 300)).toBe(200);
    // Y el editor sigue cerrado mientras no se active Studio
    expect([401, 403]).toContain((await s.q(tenantId, "cms.pagePreview", { slug: SLUG }, cookie)).status);
    // Se vuelve a dejar Studio activo para el resto de comprobaciones
    ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, {}));
    ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-people/deactivate`, { reason: "Fin de la prueba" }));
    expect((await s.q(tenantId, "hr.employees.list", {}, cookie)).status).toBe(403);
    expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId])).toBe(0);
  });

  it("las métricas comerciales no cambian: la empresa propia no es cliente ni entra en ingresos", async () => {
    const metrics = ok(await op("GET", "/revenue/metrics?days=30"));
    expect(metrics.mrrCents ?? 0).toBe(0);
    expect(metrics.payingCompanies ?? 0).toBe(0);
    const dash = ok(await op("GET", "/crm/dashboard"));
    expect(dash.metrics.customersWithPlatform).toBe(0);
  });
});
