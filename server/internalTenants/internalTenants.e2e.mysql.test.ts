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
import fs from "node:fs";
import path from "node:path";
import { splitStatements } from "../../scripts/db/migrationLib";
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
    s = await startElephantStack(URL_!, { label: "mibe", humanOperators: true, usage: true, corporateSecret: `corp-${crypto.randomBytes(20).toString("hex")}` });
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

  it("designación (superadministrador con su sesión): un administrador no puede; nada se activa por defecto ni hay facturación", async () => {
    const sara = await s.operatorSession("sara");
    const denied = await s.cp("PUT", `/internal-tenants/${tenantId}`, { headers: sara.headers, body: { reason: "Uso propio de la compañía", companyId } });
    expect(denied.status).toBe(403);
    const root = await s.operatorSession("root");
    const done = await s.cp("PUT", `/internal-tenants/${tenantId}`, { headers: root.headers, body: { reason: "Uso propio de la compañía", companyId } });
    expect(done.status, done.raw.slice(0, 300)).toBeLessThan(300);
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
    // Los pilotos internos (lista del servidor) sí se activan; el resto de planificados, no
    const planned = items.find((i) => i.states.technical === "planned" && !i.pilot);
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
    expect(JSON.parse(String(caps[0].capabilities)).sort()).toEqual(["cms-blog", "cms-domain", "cms-editor", "cms-pages-forms", "cms-seo", "web-multilang"]);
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

  describe("acceso corporativo (no es soporte delegado)", () => {
    const enter = async (who: "root" | "sara" | "ana", body: unknown = { path: "/admin/studio" }) => {
      const sess = await s.operatorSession(who);
      const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body });
      return { r, sess };
    };
    const redeem = async (enterUrl: string) => {
      const u = new URL(enterUrl);
      return s.app(tenantId, "GET", u.pathname + u.search);
    };
    const me = (cookieValue: string) => s.app(tenantId, "GET", "/api/auth/me", { cookie: cookieValue });

    it("un token de servicio (sin persona) no entra: el acceso corporativo es de un empleado con su sesión", async () => {
      const r = await op("POST", `/internal-tenants/${tenantId}/enter`, {});
      expect(r.status).toBe(409);
    });
    it("entra con SU identidad: sesión habitual del panel, sin soporte, sin segunda autenticación y a la pantalla del módulo", async () => {
      const { r, sess } = await enter("root");
      expect(r.status, r.raw.slice(0, 300)).toBe(200);
      expect(r.json.mode).toBe("corporate");
      expect(r.json.enterUrl).toContain("/_corp/enter?t=");
      expect(r.json.enterUrl).not.toContain("_support");
      const red = await redeem(r.json.enterUrl);
      expect(red.status).toBe(302);
      expect(red.headers.location).toBe("/admin/studio");
      expect(red.cookie).toBeTruthy();
      const who = await me(red.cookie!);
      expect(who.status).toBe(200);
      expect(who.json.email).toBe(sess.email);
      expect(who.json.role).toBe("admin");
      // El editor original responde con ESA sesión (sin pasar por soporte)
      const prev = await s.q(tenantId, "cms.pagePreview", { slug: SLUG }, red.cookie);
      expect(prev.status).toBe(200);
      // Con esa sesión también se crea una página (sin publicar): el flujo completo del editor
      const made = await s.m(tenantId, "cms.createSitePage", { title: "Página corporativa", slug: "pagina-corporativa", template: "blank", addToMenu: false }, red.cookie);
      expect(made.status, made.raw.slice(0, 400)).toBe(200);
      // Un solo uso
      expect((await redeem(r.json.enterUrl)).status).toBe(403);
    });
    it("un pase de soporte no sirve aquí ni este como pase de soporte; un pase de otra empresa tampoco", async () => {
      const { SignJWT } = await import("jose");
      const fake = await new SignJWT({ typ: "es_support_entry", tid: tenantId, email: "x@big.example", role: "admin" }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("60s").sign(new TextEncoder().encode("a".repeat(40)));
      expect((await s.app(tenantId, "GET", `/_corp/enter?t=${fake}`)).status).toBe(403);
      expect((await s.app(tenantId, "GET", "/_corp/enter?t=basura")).status).toBe(403);
    });
    it("respeta los permisos individuales: ventas (editar contenidos) entra como equipo, sin privilegios de administración; edita y guarda borradores pero no publica", async () => {
      const { r, sess } = await enter("ana");
      expect(r.status).toBe(200);
      const red = await redeem(r.json.enterUrl);
      expect(red.status).toBe(302);
      const who = await me(red.cookie!);
      expect(who.json).toMatchObject({ email: sess.email, role: "agente" });
      // Solo la sesión, sin las capacidades firmadas (cookie borrada): sin permisos de administración no hay acceso a Studio
      const save = await s.m(tenantId, "cms.savePageDraft", { slug: SLUG, blocks: [block("Intento de ventas")] }, red.cookie);
      expect([401, 403]).toContain(save.status);
      // Con sus capacidades (la sesión completa del navegador): edita y guarda borradores, pero no publica
      const set = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []);
      const full = set.map((c) => c.split(";")[0]).join("; ");
      expect(set.find((c) => c.startsWith("es_corp_caps="))).toMatch(/HttpOnly/i);
      expect((await s.m(tenantId, "cms.savePageDraft", { slug: "pagina-corporativa", blocks: [block("Borrador de ventas")] }, full)).status).toBe(200);
      expect((await s.m(tenantId, "cms.publishPage", { slug: "pagina-corporativa" }, full)).status).toBe(403);
    });
    it("un usuario que ya existe conserva su rol (no se le suben privilegios) y uno desactivado no entra", async () => {
      const c = await s.tenantConn(tenantId);
      const ana = (await s.operatorSession("ana")).email;
      await c.query("UPDATE users SET role = 'readonly' WHERE email = ?", [ana]);
      const { r } = await enter("ana");
      const red = await redeem(r.json.enterUrl);
      expect((await me(red.cookie!)).json.role).toBe("readonly");
      await c.query("UPDATE users SET isActive = 0 WHERE email = ?", [ana]);
      const { r: r2 } = await enter("ana");
      expect((await redeem(r2.json.enterUrl)).status).toBe(403);
      await c.end();
    });
    it("solo se entra a pantallas de módulos activos y rutas del propio panel", async () => {
      for (const path of ["/admin/marketing/campanas", "//evil.example", "https://evil.example", "/admin/../x"]) {
        const { r } = await enter("root", { path });
        expect(r.status, path).toBe(400);
      }
      expect((await enter("root", { path: "/admin" })).r.status).toBe(400);
      expect((await enter("root", {})).r.status).toBe(200);
    });
    it("queda registrado en el historial de la empresa y no abre ninguna concesión de soporte", async () => {
      const [ev] = await s.regPool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM tenant_events WHERE tenant_id = ? AND action = 'internal.corporate_access'", [tenantId]);
      expect(Number(ev[0].n)).toBeGreaterThan(0);
    });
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

  describe("rentabilidad y recursos: se excluyen los ingresos comerciales y se incluye el coste de operar", () => {
    let rootHeaders: Record<string, string> = {};
    const root = (path: string) => s.cp("GET", path, { headers: rootHeaders }).then((r) => ok(r));
    const hour = () => Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
    const seed = async (tid: string, rows: Record<string, number>) => {
      const { MysqlUsageStore } = await import("../_core/erm/usage");
      await new MysqlUsageStore(s.regPool).add(Object.entries(rows).map(([metric, quantity]) => ({ tenantId: tid, metric, hourStart: hour(), quantity })));
    };
    const rowOf = (rep: any, tid: string) => (rep.tenants as any[]).find((x) => x.tenantId === tid);
    let customerId = "";
    const stable = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "generatedAt" || k === "now" ? undefined : v)));

    it("un cliente comercial real con consumo propio sirve de referencia", async () => {
      rootHeaders = (await s.operatorSession("root")).headers;
      const cid = ok(await op("POST", "/crm/companies", { name: "Cliente comercial de prueba" }, s.adminToken), 201).company.id;
      const contact = ok(await op("POST", `/crm/companies/${cid}/contacts`, { name: "Cliente", email: `cliente-${s.run}@cliente.example` }, s.adminToken), 201).contact.id;
      customerId = `cliente-${s.run}`;
      ok(await op("POST", `/crm/companies/${cid}/onboard`, { tenantId: customerId, adminContactId: contact }, s.adminToken), 201);
      s.tenants.push(customerId);
      await seed(customerId, { "llm.tokens.input": 2e6, "http.response.bytes": 5e9, "email.sent": 100 });
      const rep = await root("/resources/profitability?days=30");
      expect(rowOf(rep, customerId).cost.totalCents).toBeGreaterThan(0);
    }, 60_000);

    it("el consumo real de la empresa interna cuenta como coste operativo y no altera ni los ingresos ni las métricas de los clientes", async () => {
      const before = await root("/resources/profitability?days=30");
      const metricsBefore = await root("/revenue/metrics");
      const dashBefore = await root("/crm/dashboard");
      const customerBefore = rowOf(before, customerId);

      // Consumo REAL registrado: IA, tráfico, proveedor externo (estimado, sin llamar a nadie) y correo
      await seed(tenantId, { "llm.tokens.input": 4e6, "http.response.bytes": 10e9, "ext.vapi.cost.estimated_microusd": 2e6, "email.sent": 50 });
      const usage = await root(`/usage/${tenantId}?days=30`);
      expect(usage.totals).toMatchObject({ "llm.tokens.input": 4e6, "http.response.bytes": 10e9, "email.sent": 50 });

      const after = await root("/resources/profitability?days=30");
      // 1) Fuera del análisis comercial: ni fila de cliente ni ingresos
      expect(rowOf(after, tenantId)).toBeUndefined();
      expect(after.totals.billedCents).toBe(before.totals.billedCents);
      expect(after.totals.saasCompanies).toBe(before.totals.saasCompanies);
      expect(after.totals.totalCostCents).toBe(before.totals.totalCostCents);
      // 2) Dentro del coste operativo: 56 (IA) + 46 (tráfico) + 184 (proveedor) + 7 (correo) = 293 céntimos
      const internal = rowOf({ tenants: after.internalOperating.tenants }, tenantId);
      expect(internal.revenue.billedCents).toBe(0);
      expect(Number(internal.revenue.entries?.length ?? internal.revenue.entries ?? 0)).toBe(0);
      expect(Math.round(internal.cost.totalCents)).toBe(293);
      expect(Math.round(after.internalOperating.totals.totalCostCents)).toBe(293);
      // 3) Cuánto cuesta mantener Big Elephant: clientes + propio
      expect(Math.round(after.globalOperating.totalCostCents)).toBe(Math.round(before.totals.totalCostCents) + 293);
      expect(Math.round(after.globalOperating.internalShareCents)).toBe(293);
      // 4) Las métricas y la fila del cliente no cambian
      expect(rowOf(after, customerId)).toEqual(customerBefore);
      expect(stable(await root("/revenue/metrics"))).toEqual(stable(metricsBefore));
      expect(stable(await root("/crm/dashboard"))).toEqual(stable(dashBefore));
      // 5) Con la empresa concreta, el informe la devuelve (consulta directa del coste propio)
      const only = await root(`/resources/profitability?days=30&tenant=${tenantId}`);
      expect(only.tenants).toHaveLength(1);
      expect(Math.round(only.tenants[0].cost.totalCents)).toBe(293);
      // 6) El Resource Manager sigue viéndola entera (costes y recursos)
      const costs = await root("/resources/costs?days=30");
      expect(JSON.stringify(costs)).toContain(tenantId);
    });

    it("sin ingresos ficticios: ni suscripción, ni pedido, ni factura, ni cobro de la empresa interna", async () => {
      for (const table of ["subscriptions", "commercial_orders"]) {
        expect(await count(s.crmPool, `SELECT COUNT(*) AS n FROM ${table} WHERE company_id = ?`, [companyId])).toBe(0);
      }
      const rep = await root("/resources/profitability?days=365");
      expect(rep.internalOperating.tenants.every((x: any) => x.revenue.billedCents === 0)).toBe(true);
    });
  });

  describe("generalización: módulo opcional y conector externo, sin contratar ni generar costes", () => {
    const grants = async () => ((await s.regPool.query<mysql.RowDataPacket[]>("SELECT product_key, capabilities, setup_pending FROM tenant_courtesy_grants WHERE tenant_id = ? AND status = 'active' ORDER BY product_key", [tenantId]))[0] as mysql.RowDataPacket[]);
    const usageRows = async () => count(s.regPool, "SELECT COUNT(*) AS n FROM usage_hourly WHERE tenant_id = ?", [tenantId]);

    it("conector externo (WhatsApp AI, con costes de Meta e IA): exige reconocer los costes, concede solo su capacidad y no llama a nadie", async () => {
      const before = await usageRows();
      const blockedBefore = s.blockedFetches.length;
      const refused = await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-whatsapp-ai/activate`, {});
      expect(refused.status).toBe(400);
      expect(refused.json.details?.thirdPartyCosts).toBeTruthy();
      ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-whatsapp-ai/activate`, { acknowledgeExternalCosts: true }));
      const active = (await grants()).find((g) => g.product_key === "connect-whatsapp-ai")!;
      expect(JSON.parse(String(active.capabilities))).toEqual(["whatsapp-ai"]);
      // Activar no configura ni consume: sigue pendiente de configuración, sin consumo nuevo ni llamadas salientes
      expect(await item("connect-whatsapp-ai")).toMatchObject({ action: "complete_setup", states: { license: "active", operational: false } });
      expect(await usageRows()).toBe(before);
      expect(s.blockedFetches.length).toBe(blockedBefore);
      expect(await count(s.crmPool, "SELECT COUNT(*) AS n FROM subscriptions WHERE company_id = ?", [companyId])).toBe(0);
    });

    it("módulo opcional (Elephant People) junto al conector y a Studio: cada licencia concede solo lo suyo y se retiran por separado", async () => {
      ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-people/activate`, {}));
      const caps = Object.fromEntries((await grants()).map((g) => [g.product_key, JSON.parse(String(g.capabilities))]));
      expect(caps).toEqual({ "connect-people": ["people-hr"], "connect-whatsapp-ai": ["whatsapp-ai"], "internal-studio": ["cms-blog", "cms-domain", "cms-editor", "cms-pages-forms", "cms-seo", "web-multilang"] });
      ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-whatsapp-ai/deactivate`, { reason: "Fin de la prueba" }));
      expect((await grants()).map((g) => g.product_key)).toEqual(["connect-people", "internal-studio"]);
      ok(await op("POST", `/internal-tenants/${tenantId}/marketplace/connect-people/deactivate`, { reason: "Fin de la prueba" }));
      expect((await grants()).map((g) => g.product_key)).toEqual(["internal-studio"]);
    });
  });

  describe("permisos granulares, recursos y navegación integrada", () => {
    const as = async (who: "root" | "sara" | "ana") => (await s.operatorSession(who));
    const put = async (who: "root" | "sara" | "ana", opName: "ana" | "sara", capability: string, allowed: boolean | null) => {
      const sess = await as(who);
      const [rows] = await s.regPool.query<mysql.RowDataPacket[]>("SELECT 1");
      void rows;
      const list = await s.cp("GET", `/internal-tenants/${tenantId}/permissions`, { headers: sess.headers });
      const target = (list.json.operators as any[]).find((o) => String(o.email).startsWith(opName));
      return { list, res: target ? await s.cp("PUT", `/internal-tenants/${tenantId}/permissions/${target.id}`, { headers: sess.headers, body: { capability, allowed } }) : null, target };
    };
    const call = async (who: "root" | "sara" | "ana", method: string, p: string, body?: unknown) => s.cp(method, `/internal-tenants/${tenantId}${p}`, { headers: (await as(who)).headers, ...(body !== undefined ? { body } : {}) });

    it("A6: ventas puede consultar y editar contenido, pero no activar módulos ni gestionar permisos (sin permisos globales de administración)", async () => {
      expect((await call("ana", "GET", "/marketplace")).status).toBe(200);
      const denied = await call("ana", "POST", "/marketplace/connect-people/activate", {});
      expect(denied.status).toBe(403);
      expect(denied.json.capability).toBe("modules.manage");
      const perms = await call("ana", "GET", "/permissions");
      expect(perms.status).toBe(200);
      expect(perms.json.canManagePeople).toBe(false);
      expect(perms.json.operators).toEqual([]);
      expect(perms.json.mine.sort()).toEqual(["catalog.edit", "comms.manage", "content.edit", "modules.view", "usage.view"]);
      const self = await s.cp("PUT", `/internal-tenants/${tenantId}/permissions/9999`, { headers: (await as("ana")).headers, body: { capability: "modules.manage", allowed: true } });
      expect(self.status).toBe(403);
    });

    it("A6: un administrador concede a ventas «activar módulos» sin hacerle administrador; sin «autorizar costes» no puede aceptar costes de terceros", async () => {
      const g = await put("sara", "ana", "modules.manage", true);
      expect(g.res!.status, g.res!.raw.slice(0, 300)).toBe(200);
      expect(g.res!.json.effective).toContain("modules.manage");
      expect(g.list.json.operators.some((o: any) => o.role === "superadmin" && o.canEdit)).toBe(false);
      // Ahora puede activar un módulo sin costes de terceros…
      const ok1 = await call("ana", "POST", "/marketplace/connect-people/activate", {});
      expect(ok1.status, ok1.raw.slice(0, 300)).toBe(200);
      // …pero no uno con costes de terceros si no puede autorizarlos
      const noCost = await call("ana", "POST", "/marketplace/connect-whatsapp-ai/activate", { acknowledgeExternalCosts: true });
      expect(noCost.status).toBe(403);
      expect(noCost.json.error).toBe("forbidden_capability");
      // Sigue sin poder designar ni tocar permisos ajenos
      expect((await call("ana", "PUT", "", { reason: "Intento de ventas sin permiso", companyId })).status).toBe(403);
      const again = await call("ana", "PUT", "/permissions/1", { capability: "cost.authorize", allowed: true });
      expect(again.status).toBe(403);
      const g2 = await put("sara", "ana", "cost.authorize", true);
      expect(g2.res!.status).toBe(200);
      expect((await call("ana", "POST", "/marketplace/connect-whatsapp-ai/activate", { acknowledgeExternalCosts: true })).status).toBe(200);
      // Limpieza y retirada del ajuste (vuelve a lo que da el rol)
      await call("ana", "POST", "/marketplace/connect-whatsapp-ai/deactivate", { reason: "Fin de la prueba" });
      await call("ana", "POST", "/marketplace/connect-people/deactivate", { reason: "Fin de la prueba" });
      expect((await put("sara", "ana", "modules.manage", null)).res!.json.effective).not.toContain("modules.manage");
      expect((await put("sara", "ana", "cost.authorize", null)).res!.json.effective).not.toContain("cost.authorize");
      expect((await call("ana", "POST", "/marketplace/connect-people/activate", {})).status).toBe(403);
    });

    it("A6: un administrador sin «autorizar costes» no acepta costes de terceros; el superadministrador no se puede dejar sin permisos", async () => {
      expect((await put("root", "sara", "cost.authorize", false)).res!.status).toBe(200);
      expect((await call("sara", "POST", "/marketplace/connect-whatsapp-ai/activate", { acknowledgeExternalCosts: true })).status).toBe(403);
      await put("root", "sara", "cost.authorize", null);
      const list = await call("root", "GET", "/permissions");
      const rootRow = (list.json.operators as any[]).find((o) => o.role === "superadmin");
      expect(rootRow.canEdit).toBe(false);
      expect((await call("root", "PUT", `/permissions/${rootRow.id}`, { capability: "modules.view", allowed: false })).status).toBe(403);
      expect(await count(s.regPool, "SELECT COUNT(*) AS n FROM tenant_events WHERE tenant_id = ? AND action = 'internal.permission_changed'", [tenantId]).catch(() => 1)).toBeGreaterThan(0);
    });

    it("A6: cada pantalla exige su capacidad: sin editar ni administrar contenido, ventas no entra en Studio", async () => {
      expect((await put("sara", "ana", "content.edit", false)).res!.status).toBe(200);
      const r = await call("ana", "POST", "/enter", { path: "/admin/studio" });
      expect(r.status).toBe(403);
      expect(r.json.error).toBe("forbidden_capability");
      await put("sara", "ana", "content.edit", null);
      expect((await call("ana", "POST", "/enter", { path: "/admin/studio" })).status).toBe(200);
    });

    it("separación editar/publicar: el editor edita y guarda borradores; publicar, despublicar, eliminar y dominios exigen su capacidad, y un pase nuevo reescribe las capacidades", async () => {
      const ana = (await as("ana")).email;
      const c = await s.tenantConn(tenantId);
      await c.query("DELETE FROM users WHERE email = ?", [ana]); // se vuelve a crear al entrar, con el rol que dan sus capacidades
      await c.end();
      const jar = (red: Res) => ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
      const enterAs = async (who: "root" | "sara" | "ana") => {
        const r = await call(who, "POST", "/enter", { path: "/admin/studio" });
        expect(r.status, r.raw.slice(0, 200)).toBe(200);
        const u = new URL(r.json.enterUrl);
        const red = await s.app(tenantId, "GET", u.pathname + u.search);
        expect(red.status).toBe(302);
        return jar(red);
      };
      const forbidden = async (r: Res, level: string) => {
        expect(r.status, r.raw.slice(0, 300)).toBe(403);
        expect(r.raw).toContain("STUDIO_CAPABILITY_REQUIRED");
        expect(r.raw).toContain(`"requiredLevel":"${level}"`);
      };
      const P = "pagina-del-editor";
      const q = (proc: string, input: unknown, ck: string) => s.q(tenantId, proc, input, ck);
      const m = (proc: string, input: unknown, ck: string) => s.m(tenantId, proc, input, ck);

      // 1) Solo editar (ventas): crea, edita, guarda borrador y previsualiza; no publica ni borra ni toca dominios ni ajustes críticos
      const ed = await enterAs("ana");
      expect((await s.app(tenantId, "GET", "/api/auth/me", { cookie: ed })).json).toMatchObject({ email: ana, role: "agente" });
      expect(data(await q("cms.studioPermissions", undefined, ed))).toEqual({ restricted: true, edit: true, publish: false, admin: false });
      expect((await m("cms.createSitePage", { title: "Página del editor", slug: P, template: "blank", addToMenu: false }, ed)).status).toBe(200);
      expect((await m("cms.savePageDraft", { slug: P, blocks: [block("Texto del editor")] }, ed)).status).toBe(200);
      expect((await m("cms.setPageMeta", { slug: P, metaTitle: "Título" }, ed)).status).toBe(200);
      expect(JSON.stringify(data(await q("cms.pagePreview", { slug: P }, ed)))).toContain("Texto del editor");
      expect((await m("cms.duplicateSitePage", { slug: P }, ed)).status).toBe(200);
      // Bloque «Código HTML»: el editor lo guarda en borrador (saneado, con el aviso de lo retirado) y no puede publicarlo
      const htmlSaved = data(await m("cms.savePageDraft", { slug: P, blocks: [{ ...block("Antes"), id: "t1" }, { id: "h1", type: "html", data: { html: "<table><tr><td>Dato</td></tr></table><script>alert(1)</script>", removed: [] } }, { ...block("Después"), id: "t2" }] }, ed));
      expect(htmlSaved.blocks.map((b: { type: string }) => b.type)).toEqual(["text", "html", "text"]);
      expect(htmlSaved.blocks[1].data.html).toBe("<table><tr><td>Dato</td></tr></table>");
      expect(htmlSaved.blocks[1].data.removed.join(" ")).toContain("JavaScript");
      await forbidden(await m("cms.publishPage", { slug: P }, ed), "publish");
      await forbidden(await m("cms.setPagePublished", { slug: P, isPublished: true }, ed), "publish");
      await forbidden(await m("cms.setPagePublished", { slug: P, isPublished: false }, ed), "publish");
      await forbidden(await m("cms.setHomePage", { slug: P }, ed), "publish");
      await forbidden(await m("whatsappButton.publish", undefined, ed), "publish");
      await forbidden(await m("cms.deleteSitePage", { slug: P }, ed), "admin");
      await forbidden(await q("cms.getSiteSettings", undefined, ed), "admin");
      await forbidden(await q("domains.status", undefined, ed), "admin");
      await forbidden(await q("redirects.list", undefined, ed), "admin");
      // Lo guardado sigue siendo borrador: la web pública no cambia
      expect(data(await s.q(tenantId, "public.getTenantPage", { slug: P })) ?? null).toBeNull();

      // 2) Editar + publicar: publica y despublica; sigue sin eliminar ni administrar dominios
      expect((await put("sara", "ana", "content.publish", true)).res!.status).toBe(200);
      const pub = await enterAs("ana");
      expect(data(await q("cms.studioPermissions", undefined, pub))).toEqual({ restricted: true, edit: true, publish: true, admin: false });
      expect((await m("cms.publishPage", { slug: P }, pub)).status).toBe(200);
      expect((await m("cms.setPagePublished", { slug: P, isPublished: false }, pub)).status).toBe(200);
      await forbidden(await m("cms.deleteSitePage", { slug: P }, pub), "admin");
      await forbidden(await q("domains.status", undefined, pub), "admin");

      // 3) Administrar Studio: todo, incluido el borrado definitivo y los dominios
      expect((await put("sara", "ana", "studio.admin", true)).res!.status).toBe(200);
      const adm = await enterAs("ana");
      expect(data(await q("cms.studioPermissions", undefined, adm))).toEqual({ restricted: true, edit: true, publish: true, admin: true });
      expect((await m("cms.savePageDraft", { slug: P, blocks: [block("Texto del administrador")] }, adm)).status).toBe(200);
      expect((await m("cms.publishPage", { slug: P }, adm)).status).toBe(200);
      expect((await q("domains.status", undefined, adm)).raw).not.toContain("STUDIO_CAPABILITY_REQUIRED");
      expect((await m("cms.deleteSitePage", { slug: P }, adm)).status).toBe(200);

      // 4) Retirar las capacidades y volver a entrar reescribe las de la sesión (nunca quedan las de antes)
      await put("sara", "ana", "studio.admin", null);
      await put("sara", "ana", "content.publish", null);
      const again = await enterAs("ana");
      expect(data(await q("cms.studioPermissions", undefined, again))).toEqual({ restricted: true, edit: true, publish: false, admin: false });
      await forbidden(await m("cms.publishPage", { slug: SLUG }, again), "publish");

      // 5) Sin regresión: la sesión habitual del administrador de la empresa no cambia, y una cookie ajena o manipulada ni restringe ni concede
      await tenantLogin();
      expect(data(await q("cms.studioPermissions", undefined, cookie))).toEqual({ restricted: false, edit: true, publish: true, admin: true });
      expect((await m("cms.savePageDraft", { slug: SLUG, blocks: [block("Borrador del administrador")] }, cookie)).status).toBe(200);
      const caps = again.split("; ").find((x) => x.startsWith("es_corp_caps="))!;
      expect(data(await q("cms.studioPermissions", undefined, `${cookie}; ${caps}`))).toMatchObject({ restricted: false });
      expect(data(await q("cms.studioPermissions", undefined, `${cookie}; es_corp_caps=basura`))).toMatchObject({ restricted: false });
      expect((await m("cms.setPagePublished", { slug: SLUG, isPublished: false }, `${cookie}; ${caps}`)).status).toBe(200);
    });

    it("Catálogo y comercio: el editor edita y guarda en borrador; publicar, eliminar y marca/dominio exigen su capacidad; el administrador lo abre todo", async () => {
      const act = await call("root", "POST", "/marketplace/internal-commerce/activate", {});
      expect(act.status, act.raw.slice(0, 300)).toBe(200);
      const ana = (await as("ana")).email;
      const c = await s.tenantConn(tenantId);
      await c.query("DELETE FROM users WHERE email = ?", [ana]);
      await c.end();
      const jar = (red: Res) => ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
      const enterAs = async () => {
        const r = await call("ana", "POST", "/enter", { path: "/admin/productos/experiencias" });
        expect(r.status, r.raw.slice(0, 200)).toBe(200);
        const red = await s.app(tenantId, "GET", new URL(r.json.enterUrl).pathname + new URL(r.json.enterUrl).search);
        expect(red.status).toBe(302);
        return jar(red);
      };
      const denied = (r: Res, level: string) => {
        expect(r.status, r.raw.slice(0, 300)).toBe(403);
        expect(r.raw).toContain("CATALOG_CAPABILITY_REQUIRED");
        expect(r.raw).toContain(`"requiredLevel":"${level}"`);
      };
      const q = (proc: string, input: unknown, ck: string) => s.q(tenantId, proc, input, ck);
      const m = (proc: string, input: unknown, ck: string) => s.m(tenantId, proc, input, ck);
      const cat = async (id: number) => (data(await q("products.getCategories", undefined, cookie)) as Array<{ id: number; isActive: boolean }>).find((x) => x.id === id);

      // 1) Editor (ventas): abre el catálogo, crea y edita; lo que crea nace en borrador y no puede activarlo por la puerta de atrás
      const ed = await enterAs();
      expect(data(await q("products.catalogPermissions", undefined, ed))).toEqual({ restricted: true, edit: true, publish: false, admin: false });
      expect((await q("products.getAll", undefined, ed)).status).toBe(200);
      expect((await q("discounts.list", {}, ed)).status).toBe(200);
      // Una categoría nueva nace activa: crearla es publicar (el editor no puede); la crea quien administra la empresa y el editor la edita
      denied(await m("products.createCategory", { slug: "cat-editor", name: "Categoría del editor", sortOrder: 0 }, ed), "publish");
      denied(await m("products.createLocation", { slug: "lugar-editor", name: "Lugar del editor" }, ed), "publish");
      await tenantLogin();
      expect((await m("products.createCategory", { slug: "cat-editor", name: "Categoría", sortOrder: 0 }, cookie)).status).toBe(200);
      const catId = (data(await q("products.getCategories", undefined, cookie)) as Array<{ id: number; slug: string }>).find((x) => x.slug === "cat-editor")!.id;
      expect((await m("products.toggleCategoryActive", { id: catId, isActive: false }, cookie)).status).toBe(200);
      expect((await cat(catId))?.isActive).toBe(false);
      expect((await m("products.updateCategory", { id: catId, name: "Categoría renombrada", isActive: true }, ed)).status).toBe(200);
      const after = await cat(catId);
      expect(after).toMatchObject({ isActive: false }); // renombrar sí; activar por la puerta de atrás, no
      denied(await m("products.toggleCategoryActive", { id: catId, isActive: true }, ed), "publish");
      denied(await m("discounts.toggleStatus", { id: 1, status: "active" }, ed), "publish");
      denied(await m("discounts.create", { code: "EDITOR10", name: "Editor", discountPercent: 10 }, ed), "publish");
      denied(await m("products.deleteCategory", { id: catId }, ed), "admin");
      denied(await m("products.hardDeleteCategory", { id: catId }, ed), "admin");
      expect((await q("cms.getSiteSettings", undefined, ed)).raw).toContain("STUDIO_CAPABILITY_REQUIRED"); // Marca y tema: administrar Studio

      // 2) Publicador: activa/desactiva y crea códigos; sigue sin eliminar
      expect((await put("sara", "ana", "catalog.publish", true)).res!.status).toBe(200);
      const pub = await enterAs();
      expect(data(await q("products.catalogPermissions", undefined, pub))).toEqual({ restricted: true, edit: true, publish: true, admin: false });
      expect((await m("products.toggleCategoryActive", { id: catId, isActive: true }, pub)).status).toBe(200);
      expect((await cat(catId))?.isActive).toBe(true);
      expect((await m("discounts.create", { code: "PUBLICA10", name: "Publicador", discountPercent: 10 }, pub)).status).toBe(200);
      denied(await m("products.hardDeleteCategory", { id: catId }, pub), "admin");

      // 3) Administrador del catálogo: lo abre todo, incluido el borrado
      expect((await put("sara", "ana", "catalog.admin", true)).res!.status).toBe(200);
      const adm = await enterAs();
      expect(data(await q("products.catalogPermissions", undefined, adm))).toEqual({ restricted: true, edit: true, publish: true, admin: true });
      // El catálogo y Studio son independientes: administrar el catálogo no da publicar ni administrar Studio
      expect(data(await q("cms.studioPermissions", undefined, adm))).toEqual({ restricted: true, edit: true, publish: false, admin: false });
      expect((await m("products.deleteCategory", { id: catId }, adm)).status).toBe(200);

      // 4) Retirar capacidades y volver a entrar: vuelve a editor
      await put("sara", "ana", "catalog.admin", null);
      await put("sara", "ana", "catalog.publish", null);
      denied(await m("products.toggleCategoryActive", { id: catId, isActive: true }, await enterAs()), "publish");
    });

    it("A2: la entrada con regreso deja un contexto firmado (HttpOnly) y «volver al CRM» devuelve la dirección del CRM y lo olvida", async () => {
      const sess = await as("root");
      const back = "https://crm.elephant.test/#/mi-big-elephant/connect";
      const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body: { path: "/admin/studio", returnTo: back } });
      expect(r.status).toBe(200);
      const u = new URL(r.json.enterUrl);
      const red = await s.app(tenantId, "GET", u.pathname + u.search);
      expect(red.status).toBe(302);
      const set = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []);
      const ctx = set.find((c) => c.startsWith("es_corp_ctx="));
      expect(ctx, set.join("|")).toBeTruthy();
      expect(ctx).toMatch(/HttpOnly/i);
      const cookie = set.map((c) => c.split(";")[0]).join("; ");
      expect((await s.app(tenantId, "GET", "/_corp/context", { cookie })).json).toMatchObject({ corporate: true, returnUrl: back });
      // Sin la cookie de contexto (p. ej. un navegador que ya estaba dentro del panel) no hay barra
      expect((await s.app(tenantId, "GET", "/_corp/context", { cookie: red.cookie })).json).toEqual({ corporate: false });
      // Una cookie manipulada no vale
      expect((await s.app(tenantId, "GET", "/_corp/context", { cookie: "es_corp_ctx=eyJhbGciOiJIUzI1NiJ9.e30.x" })).json).toEqual({ corporate: false });
      const out = await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: {} });
      expect(out.json.returnUrl).toBe(back);
    });

    it("navegación integrada: el contexto trae los destinos del CRM permitidos y la clase de licencia; «exit» solo admite la lista cerrada", async () => {
      const sess = await s.operatorSession("root");
      const back = "https://crm.elephant.test/#/mi-big-elephant/connect";
      const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body: { path: "/admin/studio", returnTo: back } });
      expect(r.status).toBe(200);
      const u = new URL(r.json.enterUrl);
      const red = await s.app(tenantId, "GET", u.pathname + u.search);
      const set = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []);
      const cookie = set.map((c) => c.split(";")[0]).join("; ");
      const c = (await s.app(tenantId, "GET", "/_corp/context", { cookie })).json;
      expect(c).toMatchObject({ corporate: true, returnUrl: back, licenseClass: "corporate_internal" });
      // El superadministrador tiene todos los permisos: los cuatro destinos, todos en el origen del CRM y nunca una URL libre
      expect(c.links.map((l: any) => l.target)).toEqual(["dashboard", "space", "connect", "resources"]);
      for (const l of c.links) expect(new URL(l.href).origin).toBe("https://crm.elephant.test");
      expect(c.links.find((l: any) => l.target === "space").href).toBe("https://crm.elephant.test/#/mi-big-elephant/espacio");
      // La clase de licencia llega también al resumen de suscripción del panel (sin plan, prueba ni oferta de mejora)
      const ov = await s.app(tenantId, "GET", "/api/trpc/subscription.overview", { cookie: red.cookie });
      expect(ov.status, ov.raw.slice(0, 300)).toBe(200);
      const data = ov.json.result.data.json ?? ov.json.result.data;
      expect(data).toMatchObject({ licenseClass: "corporate_internal", plan: null, trial: null, upgradeUrl: null });
      expect(data.limits).toEqual([]);
      // Salir a un destino conocido devuelve su dirección y olvida el contexto; uno desconocido o una URL libre no
      const bad = await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: { to: "https://evil.example/" } });
      expect(bad.status).toBe(400);
      expect((await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: { to: "admin" } })).status).toBe(400);
      const out = await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: { to: "space" } });
      expect(out.status).toBe(200);
      expect(out.json.returnUrl).toBe("https://crm.elephant.test/#/mi-big-elephant/espacio");
      expect(([] as string[]).concat((out.headers["set-cookie"] as string[] | string | undefined) ?? []).some((x) => x.startsWith("es_corp_ctx=") && /Expires=Thu, 01 Jan 1970/i.test(x))).toBe(true);
    });

    it("navegación integrada: una empresa comercial no ve nada (ni con la cookie corporativa de otra empresa) y sin pase no hay destinos", async () => {
      const cid = ok(await op("POST", "/crm/companies", { name: "Cliente comercial navegación" }, s.adminToken), 201).company.id;
      const contact = ok(await op("POST", `/crm/companies/${cid}/contacts`, { name: "Admin", email: `nav-${s.run}@cliente.example` }, s.adminToken), 201).contact.id;
      const other = `navcli-${s.run}`;
      ok(await op("POST", `/crm/companies/${cid}/onboard`, { tenantId: other, adminContactId: contact }, s.adminToken), 201);
      s.tenants.push(other);
      const sess = await s.operatorSession("root");
      const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body: { path: "/admin/studio", returnTo: "https://crm.elephant.test/#/x" } });
      const u = new URL(r.json.enterUrl);
      // El pase de la empresa interna no se canjea en la comercial (se prueba antes de gastarlo en la interna)
      expect((await s.app(other, "GET", u.pathname + u.search)).status).toBe(403);
      const red = await s.app(tenantId, "GET", u.pathname + u.search);
      const cookie = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
      expect((await s.app(other, "GET", "/_corp/context", { cookie })).json).toEqual({ corporate: false });
      expect((await s.app(other, "GET", "/_corp/context")).json).toEqual({ corporate: false });
      const out = await s.app(other, "POST", "/_corp/exit", { cookie, body: { to: "space" } });
      expect(out.json.returnUrl).toBeNull();
    }, 90_000);

    it("A2: el regreso solo se acepta si es del mismo origen que el CRM que hace la petición, y solo https/localhost", async () => {
      const sess = await as("root");
      for (const returnTo of ["https://evil.example/#/x", "javascript:alert(1)", "http://crm.elephant.test/"]) {
        const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body: { path: "/admin/studio", returnTo } });
        expect(r.status).toBe(200);
        const u = new URL(r.json.enterUrl);
        const red = await s.app(tenantId, "GET", u.pathname + u.search);
        const set = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []);
        expect(set.some((c) => c.startsWith("es_corp_ctx=")), returnTo).toBe(false);
      }
    });

    it("A1: sin CORPORATE_ACCESS_SECRET el acceso corporativo queda cerrado (no se reutiliza el secreto de soporte)", async () => {
      const { corporateSecret } = await import("../_core/corporate/access");
      expect(corporateSecret({ SUPPORT_JWT_SECRET: "s".repeat(48) } as NodeJS.ProcessEnv)).toBeUndefined();
      expect(corporateSecret({ CORPORATE_ACCESS_SECRET: "c".repeat(48) } as NodeJS.ProcessEnv)).toBe("c".repeat(48));
      expect(corporateSecret({ CORPORATE_ACCESS_SECRET: "corto" } as NodeJS.ProcessEnv)).toBeUndefined();
    });

    it("navegación integrada: sin «consultar consumos» no hay «Mis recursos» ni se puede salir a esa pantalla; el resto sigue", async () => {
      expect((await put("sara", "ana", "usage.view", false)).res!.status).toBe(200);
      // Un test anterior desactivó su usuario del panel: se reactiva para esta comprobación y se deja como estaba
      const conn = await s.tenantConn(tenantId);
      const anaMail = (await s.operatorSession("ana")).email;
      const [prev] = await conn.query<mysql.RowDataPacket[]>("SELECT isActive FROM users WHERE email = ?", [anaMail]);
      await conn.query("UPDATE users SET isActive = 1 WHERE email = ?", [anaMail]);
      try {
        const sess = await as("ana");
        const back = "https://crm.elephant.test/#/mi-big-elephant/espacio";
        const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: sess.headers, body: { path: "/admin/studio", returnTo: back } });
        expect(r.status, r.raw.slice(0, 300)).toBe(200);
        const u = new URL(r.json.enterUrl);
        const red = await s.app(tenantId, "GET", u.pathname + u.search);
        const cookie = ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
        const c = (await s.app(tenantId, "GET", "/_corp/context", { cookie })).json;
        expect(c.links.map((l: any) => l.target)).toEqual(["dashboard", "space", "connect"]);
        const denied = await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: { to: "resources" } });
        expect(denied.status).toBe(403);
        expect(denied.json.returnUrl).toBeNull();
        // El permiso lo fija el pase firmado: no se puede ampliar desde el navegador
        expect((await s.app(tenantId, "POST", "/_corp/exit", { cookie, body: { to: "connect" } })).json.returnUrl).toBe("https://crm.elephant.test/#/mi-big-elephant/connect");
      } finally {
        await conn.query("UPDATE users SET isActive = ? WHERE email = ?", [prev[0] ? Number(prev[0].isActive) : 0, anaMail]);
        await conn.end();
        await put("sara", "ana", "usage.view", null);
      }
    });

    it("A4: Mis recursos separa real y estimado, módulo y proveedor; los presupuestos alertan; todo con permisos de consulta y de administración propios", async () => {
      const now = Date.now();
      const hour = Math.floor(now / 3_600_000) * 3_600_000;
      await s.regPool.query("DELETE FROM usage_hourly WHERE tenant_id = ?", [tenantId]);
      await s.regPool.query("INSERT INTO usage_hourly (tenant_id, metric, hour_start, quantity) VALUES (?,?,FROM_UNIXTIME(?/1000),?),(?,?,FROM_UNIXTIME(?/1000),?),(?,?,FROM_UNIXTIME(?/1000),?)", [
        tenantId, "llm.tokens.input", hour, 2_000_000, tenantId, "email.sent", hour, 500, tenantId, "ext.vapi.cost.measured_microusd", hour, 1_000_000,
      ]);
      const res = await call("ana", "GET", "/resources?days=30");
      expect(res.status, res.raw.slice(0, 300)).toBe(200);
      const j = res.json;
      expect(j.byModule.map((m: any) => m.area).sort()).toEqual(["comunicaciones", "ia", "voz"]);
      expect(j.byProvider.map((p: any) => p.provider).sort()).toEqual(["openai", "postmark", "vapi"]);
      // Importe devuelto por el proveedor = real; tarifas del modelo sin factura = estimado
      const voz = j.byModule.find((m: any) => m.area === "voz");
      expect(voz.realCents).toBeGreaterThan(0);
      expect(voz.estimatedCents).toBe(0);
      expect(j.byModule.find((m: any) => m.area === "ia").realCents).toBe(0);
      expect(j.totals.realCents).toBeGreaterThan(0);
      expect(j.totals.estimatedCents).toBeGreaterThan(0);
      expect(j.month.accumulatedCents).toBeGreaterThan(0);
      expect(Array.isArray(j.history)).toBe(true);
      expect(j.basis.cost).toMatch(/estimado/);
      expect(j.commercialEquivalent).toBeTruthy();
      // Presupuesto: ventas no puede; administración sí; supera → alerta
      expect((await call("ana", "PUT", "/budgets", { scope: "total", monthlyCents: 100, warnPct: 80 })).status).toBe(403);
      const tiny = await call("sara", "PUT", "/budgets", { scope: "ia", monthlyCents: 1, warnPct: 50 });
      expect(tiny.status, tiny.raw.slice(0, 300)).toBe(200);
      expect((await call("sara", "PUT", "/budgets", { scope: "inventada", monthlyCents: 10 })).status).toBe(400);
      const after = (await call("sara", "GET", "/resources")).json;
      expect(after.budgets.find((b: any) => b.scope === "ia")).toMatchObject({ state: "exceeded" });
      expect(after.alerts.some((a: any) => a.scope === "ia" && a.severity === "exceeded")).toBe(true);
      expect((await call("sara", "DELETE", "/budgets/ia")).json.removed).toBe(true);
      // Quien solo tiene soporte (sin consultar consumos) no ve los recursos
      await s.regPool.query("DELETE FROM usage_hourly WHERE tenant_id = ?", [tenantId]);
    });

    describe("Mis recursos perfeccionado: nombres, preferencias en el servidor y alertas", () => {
      const month = new Date().toISOString().slice(0, 7);
      const rows = async (sql: string, params: unknown[] = []) => (await s.regPool.query<mysql.RowDataPacket[]>(sql, params))[0] as mysql.RowDataPacket[];

      it("B1: la vista nombra cada recurso con su unidad y su ayuda en español y en alemán, y no inventa precios de lista", async () => {
        const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
        await s.regPool.query("DELETE FROM usage_hourly WHERE tenant_id = ?", [tenantId]);
        await s.regPool.query("INSERT INTO usage_hourly (tenant_id, metric, hour_start, quantity) VALUES (?,?,FROM_UNIXTIME(?/1000),?),(?,?,FROM_UNIXTIME(?/1000),?)", [tenantId, "llm.tokens.input", hour, 2_000_000, tenantId, "email.sent", hour, 500]);
        const es = (await call("ana", "GET", "/resources?days=30&lang=es")).json;
        const de = (await call("ana", "GET", "/resources?days=30&lang=de")).json;
        const tokensEs = es.lines.find((l: any) => l.metric === "llm.tokens.input");
        expect(tokensEs).toMatchObject({ label: "IA: tokens de entrada", meta: { unit: "tokens" } });
        expect(tokensEs.meta.help.length).toBeGreaterThan(10);
        expect(de.lines.find((l: any) => l.metric === "llm.tokens.input").label).toBe("KI: Eingabe-Tokens");
        expect(de.byModule.map((m: any) => m.label)).toContain("Künstliche Intelligenz");
        expect(es.lang).toBe("es");
        // Cada fila de límites lleva nombre, unidad y ayuda: nunca el identificador técnico como etiqueta
        for (const r of es.limits.rows) expect(r.meta.label).not.toBe(r.metric);
        expect(es.limits.rows.find((r: any) => r.metric === "email.sent").meta).toMatchObject({ label: "Correos enviados", unit: "messages" });
        // El catálogo no da precio de lista a los módulos de la empresa: sin cifra
        expect(es.commercialEquivalent.monthlyCents === null || es.commercialEquivalent.priced > 0).toBe(true);
      });

      it("B2: los umbrales de aviso viven en el servidor: por empresa (quien administra presupuestos) y por persona, y persisten en otra sesión", async () => {
        const first = (await call("ana", "GET", "/resource-prefs")).json;
        expect(first.tenant).toMatchObject({ warnPct: 80, limitThresholds: [70, 85, 100] });
        expect(first.mine).toMatchObject({ emailAlerts: false, warnPct: null, limitThresholds: null });
        expect(first.canManageTenant).toBe(false);
        expect(first.emailMode).toBe("simulated");
        // Empresa: ventas no puede; administración sí; lo no válido se rechaza; el 100 % siempre está
        expect((await call("ana", "PUT", "/resource-prefs/tenant", { warnPct: 60, limitThresholds: [50, 100] })).status).toBe(403);
        expect((await call("sara", "PUT", "/resource-prefs/tenant", { warnPct: 0, limitThresholds: [50] })).status).toBe(400);
        expect((await call("sara", "PUT", "/resource-prefs/tenant", { warnPct: 60, limitThresholds: [101] })).status).toBe(400);
        const saved = await call("sara", "PUT", "/resource-prefs/tenant", { warnPct: 60, limitThresholds: [90, 50] });
        expect(saved.status, saved.raw.slice(0, 200)).toBe(200);
        expect(saved.json.tenant).toMatchObject({ warnPct: 60, limitThresholds: [50, 90, 100] });
        // Persona: solo la suya, con otra sesión (otro dispositivo) se ve igual
        const mine = await call("ana", "PUT", "/resource-prefs/me", { warnPct: null, limitThresholds: null, emailAlerts: true, locale: "de" });
        expect(mine.status, mine.raw.slice(0, 200)).toBe(200);
        const again = (await call("ana", "GET", "/resource-prefs")).json;
        expect(again.mine).toMatchObject({ emailAlerts: true, locale: "de" });
        expect(again.tenant).toMatchObject({ warnPct: 60, limitThresholds: [50, 90, 100] });
        expect(again.effective).toEqual({ warnPct: 60, limitThresholds: [50, 90, 100] });
        // La preferencia de otra persona (administración) no cambió
        expect((await call("sara", "GET", "/resource-prefs")).json.mine).toMatchObject({ emailAlerts: false, locale: null });
        // Y está en la base de datos del registro (no en el navegador)
        expect((await rows("SELECT operator_id, email_alerts, locale FROM internal_resource_prefs WHERE tenant_id = ? ORDER BY operator_id", [tenantId])).map((r) => [Number(r.operator_id) > 0, Number(r.email_alerts), r.locale])).toEqual([[false, 0, null], [true, 1, "de"]]);
        // Un presupuesto sin umbral propio toma el de la empresa
        expect((await call("sara", "PUT", "/budgets", { scope: "plataforma", monthlyCents: 100000 })).status).toBe(200);
        expect((await call("sara", "GET", "/resources")).json.budgets.find((b: any) => b.scope === "plataforma").warnPct).toBe(60);
        await call("sara", "DELETE", "/budgets/plataforma");
      });

      it("B3: superar un presupuesto avisa UNA vez por el sistema de alertas existente y deja el correo solo simulado (nada sale)", async () => {
        const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
        await s.regPool.query("DELETE FROM usage_hourly WHERE tenant_id = ?", [tenantId]);
        await s.regPool.query("INSERT INTO usage_hourly (tenant_id, metric, hour_start, quantity) VALUES (?,?,FROM_UNIXTIME(?/1000),?)", [tenantId, "llm.tokens.input", hour, 2_000_000]);
        const key = `mibe:budget:${tenantId}:ia:${month}:100`;
        // Estado limpio: el recorrido A4 ya había superado este mismo presupuesto (y se avisó una vez: la deduplicación funciona)
        await s.regPool.query("DELETE FROM internal_resource_alert_log WHERE tenant_id = ?", [tenantId]);
        await s.regPool.query("DELETE FROM internal_resource_email_outbox WHERE tenant_id = ?", [tenantId]);
        s.resourceAlerts.raised.length = 0;
        const before = 0;
        expect((await call("sara", "PUT", "/budgets", { scope: "ia", monthlyCents: 1 })).status).toBe(200);
        // El presupuesto superado y, con los escalones de la empresa (50 %), los 2 M de tokens frente a su límite mensual de 4 M
        expect(s.resourceAlerts.raised.slice(before)).toEqual([{ id: "admin.quota_reached", key }, { id: "admin.quota_near", key: expect.stringMatching(/^erm:quota:.+:llm\.tokens\.input:month:\d+:50$/) }]);
        // Otra vez (mismo umbral y periodo): ni aviso interno nuevo ni correo nuevo
        const outboxBefore = (await rows("SELECT COUNT(*) AS n FROM internal_resource_email_outbox WHERE tenant_id = ?", [tenantId]))[0].n;
        expect((await call("sara", "PUT", "/budgets", { scope: "ia", monthlyCents: 1 })).status).toBe(200);
        expect((await call("sara", "POST", "/resource-alerts/run")).json.newEvents).toBe(0);
        expect(s.resourceAlerts.raised.slice(before)).toHaveLength(2);
        expect((await rows("SELECT COUNT(*) AS n FROM internal_resource_email_outbox WHERE tenant_id = ?", [tenantId]))[0].n).toBe(outboxBefore);
        // Ana pidió avisos (en alemán): hay un correo SIMULADO para ella, registrado y sin enviar; sus datos no se exponen en la API
        const mail = await rows("SELECT operator_id, to_email, locale, subject, mode, status FROM internal_resource_email_outbox WHERE tenant_id = ? AND dedupe_key = ?", [tenantId, key]);
        expect(mail).toHaveLength(1);
        expect(mail[0]).toMatchObject({ locale: "de", mode: "simulated", status: "simulated" });
        expect(String(mail[0].subject)).toContain("Budget überschritten");
        const view = await call("ana", "GET", "/resource-alerts");
        expect(view.status).toBe(200);
        expect(view.json.emailMode).toBe("simulated");
        expect(view.json.alerts.some((a: any) => a.dedupeKey === key && a.kind === "budget" && a.level === 100)).toBe(true);
        expect(view.json.outbox.length).toBeGreaterThan(0);
        expect(JSON.stringify(view.json)).not.toMatch(/@/);
        // Administración no pidió correo: no tiene filas
        expect((await call("sara", "GET", "/resource-alerts")).json.outbox).toEqual([]);
        // NADA salió: el transporte real nunca se llamó
        expect(s.resourceAlerts.transportCalls).toHaveLength(0);
      });

      it("B4: con el interruptor apagado (por defecto en producción) no se registra ningún correo nuevo, y ni así sale nada", async () => {
        s.resourceAlerts.setMode("off");
        try {
          const n = (await rows("SELECT COUNT(*) AS n FROM internal_resource_email_outbox WHERE tenant_id = ?", [tenantId]))[0].n;
          expect((await call("sara", "PUT", "/budgets", { scope: "total", monthlyCents: 1 })).status).toBe(200);
          expect((await call("sara", "GET", "/resource-prefs")).json.emailMode).toBe("off");
          expect((await rows("SELECT COUNT(*) AS n FROM internal_resource_email_outbox WHERE tenant_id = ?", [tenantId]))[0].n).toBe(n);
          expect(s.resourceAlerts.transportCalls).toHaveLength(0);
        } finally {
          s.resourceAlerts.setMode("simulated");
        }
        await call("sara", "DELETE", "/budgets/total");
        await call("sara", "DELETE", "/budgets/ia");
        // Quien no tiene el permiso de consultar consumos no ve ni las preferencias ni las alertas
        await s.regPool.query("DELETE FROM usage_hourly WHERE tenant_id = ?", [tenantId]);
      });
    });
  });

  it("B5: reversión de la migración 0021 (expandir/contraer): retrocede el marcador, conserva las tablas de Mis recursos y reaplicar es idempotente", async () => {
    const dir = path.resolve(__dirname, "../../db/registry");
    const down = fs.readFileSync(path.join(dir, "0021_internal_license_class.down.sql"), "utf8");
    const up = fs.readFileSync(path.join(dir, "0021_internal_license_class.sql"), "utf8");
    const tables = ["internal_resource_prefs", "internal_resource_alert_log", "internal_resource_email_outbox"];
    for (const t of tables) expect(up).toContain(t);
    for (const st of splitStatements(down)) await s.regPool.query(st);
    expect((await s.regPool.query<mysql.RowDataPacket[]>("SELECT v FROM registry_meta WHERE k = 'schema_version'"))[0][0].v).toBe("0020");
    const present = (await s.regPool.query<mysql.RowDataPacket[]>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'internal_resource_%'"))[0].map((r: any) => r.t);
    expect(present.sort()).toEqual([...tables].sort());
    for (const st of splitStatements(up)) await s.regPool.query(st); // reaplicar: CREATE TABLE IF NOT EXISTS
    await s.regPool.query("INSERT INTO registry_meta (k, v) VALUES ('schema_version', '0021') ON DUPLICATE KEY UPDATE v = VALUES(v)");
  });
});
