/**
 * Mi Big Elephant: el rol «agente» que da el acceso corporativo al crear al empleado SIGUE a sus permisos (revocación y
 * reentrada), sin tocar roles propios, y los empleados corporativos no entran en los selectores ni en los avisos de Soporte.
 * Opt-in (REGISTRY_TEST_DATABASE_URL). Entorno aislado, dominios `.example`, correo simulado en memoria.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { startElephantStack, data, type ElephantStack, type Res } from "../elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const TEAM_MAIL = "equipo-pruebas@example.com";

describe.skipIf(!URL_)("Mi Big Elephant: rol corporativo vigente y avisos de Soporte (e2e)", () => {
  let s: ElephantStack;
  let corp = "";
  let other = "";
  const ok = (r: Res, st = 200) => {
    if (r.status !== st) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 400)}`);
    return r.json;
  };
  const op = (m: string, p: string, body?: unknown, token?: string) => s.cp(m, p, { token: token ?? s.operatorTokens.admin, body });
  const sessions = new Map<string, Awaited<ReturnType<ElephantStack["operatorSession"]>>>();
  const as = async (who: "root" | "sara" | "ana") => {
    if (!sessions.has(who)) sessions.set(who, await s.operatorSession(who));
    return sessions.get(who)!;
  };
  const call = async (who: "root" | "sara" | "ana", m: string, p: string, body?: unknown) => s.cp(m, `/internal-tenants/${corp}${p}`, { headers: (await as(who)).headers, ...(body !== undefined ? { body } : {}) });
  const jar = (red: Res) => ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
  const enter = async (who: "root" | "sara" | "ana", body: unknown = { path: "/admin/studio" }) => {
    const r = await call(who, "POST", "/enter", body);
    if (r.status !== 200) return { r, red: null as Res | null, full: "" };
    const u = new URL(r.json.enterUrl);
    const red = await s.app(corp, "GET", u.pathname + u.search);
    return { r, red, full: jar(red) };
  };
  const sql = async (t: string, q: string, p: unknown[] = []) => {
    const c = await s.tenantConn(t);
    try {
      return (await c.query(q, p))[0] as any[];
    } finally {
      await c.end();
    }
  };
  const roleOf = async (who: "ana" | "sara" | "root") => (await sql(corp, "SELECT role FROM users WHERE email = ?", [(await as(who)).email]))[0]?.role as string | undefined;
  const put = async (cap: string, allowed: boolean | null) => {
    const list = await call("sara", "GET", "/permissions");
    const target = (list.json.operators as any[]).find((o) => String(o.email).startsWith("ana"));
    return ok(await s.cp("PUT", `/internal-tenants/${corp}/permissions/${target.id}`, { headers: (await as("sara")).headers, body: { capability: cap, allowed } }));
  };
  const ALL_CAPS = ["content.edit", "content.publish", "catalog.edit", "catalog.publish", "catalog.admin", "comms.manage", "connectors.configure", "studio.admin"];
  const reset = async () => {
    for (const c of ALL_CAPS) await put(c, null);
    await sql(corp, "DELETE FROM users WHERE email LIKE 'ana-%'");
  };
  const enableTasks = async () => {
    const { MysqlCapabilityStore } = await import("../_core/capabilities/store");
    const { getCapabilityAccess } = await import("../_core/capabilities/access");
    for (const t of [corp, other]) await new MysqlCapabilityStore(s.regPool).apply(t, [{ capabilityId: "crm-tasks", siteId: "", status: "active", validUntil: null, source: "trial:prueba" }], { actor: "operator:prueba", reason: "prueba", now: Date.now() });
    for (const t of [corp, other]) getCapabilityAccess().invalidate(t);
  };

  beforeAll(async () => {
    process.env.QA_OPS_RECIPIENT = TEAM_MAIL;
    s = await startElephantStack(URL_!, { label: "agente", perMinute: 100_000, humanOperators: true, usage: true, support: true, corporateSecret: `corp-${crypto.randomBytes(20).toString("hex")}` });
    const mk = async (name: string, id: string) => {
      const companyId = ok(await op("POST", "/crm/companies", { name }, s.adminToken), 201).company.id;
      const contactId = ok(await op("POST", `/crm/companies/${companyId}/contacts`, { name: "Admin", email: `admin-${id}-${s.run}@prueba.example` }, s.adminToken), 201).contact.id;
      const tenantId = `${id}-${s.run}`;
      ok(await op("POST", `/crm/companies/${companyId}/onboard`, { tenantId, adminContactId: contactId }, s.adminToken), 201);
      s.tenants.push(tenantId);
      return { companyId, tenantId };
    };
    const a = await mk("Empresa propia", "propia");
    const b = await mk("Cliente B", "clienteb");
    corp = a.tenantId;
    other = b.tenantId;
    ok(await s.cp("PUT", `/internal-tenants/${corp}`, { headers: (await as("root")).headers, body: { reason: "Uso propio de la compañía", companyId: a.companyId } }));
    ok(await op("POST", `/internal-tenants/${corp}/marketplace/internal-studio/activate`, {}));
    ok(await op("POST", `/internal-tenants/${corp}/marketplace/internal-commerce/activate`, {}));
    await enableTasks();
  }, 300_000);
  afterAll(async () => {
    delete process.env.QA_OPS_RECIPIENT;
    await s?.close();
  }, 120_000);

  const assignees = async (cookie: string) => {
    const r = await s.q(corp, "crmTasks.assignees", undefined, cookie);
    if (r.status !== 200) throw new Error(`assignees HTTP ${r.status} ${r.raw.slice(0, 300)}`);
    return (data(r) ?? []).map((x: any) => x.name as string);
  };

  it("revocar todos los permisos y volver a entrar: el rol automático baja a solo lectura y sale del selector de tareas (con tareas habilitadas)", async () => {
    await reset();
    const first = await enter("ana", { path: "/admin/productos/experiencias" });
    expect(first.red?.status).toBe(302);
    expect(await roleOf("ana")).toBe("agente");
    const root = await enter("root");
    const withAna = await assignees(root.full);
    expect(withAna).toContain("Ana Ventas");
    for (const c of ALL_CAPS) await put(c, false);
    expect((await enter("ana", { path: "/admin/studio" })).r.status).toBe(403);
    expect((await enter("ana", {})).red?.status).toBe(302); // entra a Inicio, pero ya sin permisos
    expect(await roleOf("ana")).toBe("readonly");
    expect(await assignees((await enter("root")).full)).not.toContain("Ana Ventas");
    // No se ha ampliado nada: el resto del equipo sigue igual
    await enter("sara");
    expect(await roleOf("sara")).toBe("admin");
    expect(await roleOf("root")).toBe("admin");
  }, 120_000);

  it("permisos independientes: Catálogo y Studio no se heredan; el rol es «agente» mientras quede alguno de edición y vuelve a subir al devolverlos", async () => {
    await reset();
    await enter("ana", { path: "/admin/productos/experiencias" });
    expect(await roleOf("ana")).toBe("agente");
    // Solo contenido (sin catálogo): sigue siendo equipo
    for (const c of ["catalog.edit", "catalog.publish", "catalog.admin"]) await put(c, false);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("agente");
    // Solo catálogo (sin contenido): sigue siendo equipo
    for (const c of ["catalog.edit"]) await put(c, null);
    for (const c of ["content.edit", "content.publish"]) await put(c, false);
    expect((await enter("ana", { path: "/admin/studio" })).r.status).toBe(403);
    await enter("ana", { path: "/admin/productos/experiencias" });
    expect(await roleOf("ana")).toBe("agente");
    // Sin nada: solo lectura
    for (const c of ALL_CAPS) await put(c, false);
    await enter("ana", {});
    expect(await roleOf("ana")).toBe("readonly");
    // Reentrada con permisos devueltos: vuelve a «equipo» (no queda bloqueada en solo lectura)
    await put("catalog.edit", null);
    const back = await enter("ana", { path: "/admin/productos/experiencias" });
    expect(back.red?.status).toBe(302);
    expect(await roleOf("ana")).toBe("agente");
    // Administrar Studio da administrador del panel, y al retirarlo no se conserva
    await put("studio.admin", true);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("admin");
    await put("studio.admin", false);
    await enter("ana", { path: "/admin/productos/experiencias" });
    expect(await roleOf("ana")).toBe("agente");
  }, 120_000);

  it("roles propios intactos: una persona dada de alta por otra vía (o con rol de cliente) conserva el suyo y un usuario desactivado sigue desactivado", async () => {
    await reset();
    const email = (await as("ana")).email;
    // Alta propia (no creada por el acceso corporativo): rol de administrador asignado por el equipo de la empresa
    await sql(corp, "INSERT INTO users (openId, email, name, role, loginMethod, isActive, inviteAccepted, passwordHash) VALUES (?, ?, 'Ana propia', 'admin', 'local', 1, 1, ?)", [`local:${crypto.randomUUID()}`, email, await bcrypt.hash("x-clave-larga-1234", 10)]);
    for (const c of ALL_CAPS) await put(c, false);
    await enter("ana", {});
    expect(await roleOf("ana")).toBe("admin");
    // Fila automática con rol «user» (no es un rol que asigne el acceso): no se toca
    await sql(corp, "UPDATE users SET openId = ?, loginMethod = 'corporate', role = 'user' WHERE email = ?", [`corp:${crypto.randomUUID()}`, email]);
    await put("content.edit", null);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("user");
    // Fila anterior a la marca (método «corporate» sin rol): procedencia ambigua → conserva su rol, suba o baje lo que den los permisos
    await sql(corp, "UPDATE users SET role = 'readonly', loginMethod = 'corporate' WHERE email = ?", [email]);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("readonly"); // tiene permisos de contenido: no se sube
    await sql(corp, "UPDATE users SET role = 'admin', loginMethod = 'corporate' WHERE email = ?", [email]);
    for (const c of ALL_CAPS) await put(c, false);
    await enter("ana", {});
    expect(await roleOf("ana")).toBe("admin"); // un rol propio legítimo (p. ej. dado a mano) no se pierde
    expect((await sql(corp, "SELECT loginMethod FROM users WHERE email = ?", [email]))[0].loginMethod).toBe("corporate"); // sigue sin marca
    // Fila antigua cuyo rol ya coincide con lo que dan sus permisos: adopta la marca (sin cambiar el rol) y desde entonces sigue a los permisos
    await sql(corp, "UPDATE users SET role = 'readonly', loginMethod = 'corporate' WHERE email = ?", [email]);
    await enter("ana", {});
    expect((await sql(corp, "SELECT loginMethod FROM users WHERE email = ?", [email]))[0].loginMethod).toBe("corporate:readonly");
    await put("content.edit", null);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("agente");
    for (const c of ALL_CAPS) await put(c, false);
    await enter("ana", {});
    expect(await roleOf("ana")).toBe("readonly");
    await put("content.edit", null);
    await enter("ana", { path: "/admin/studio" });
    // Rol cambiado a mano sobre una fila marcada: se respeta en los dos sentidos
    await sql(corp, "UPDATE users SET role = 'readonly' WHERE email = ?", [email]);
    await enter("ana", { path: "/admin/studio" });
    expect(await roleOf("ana")).toBe("readonly");
    await sql(corp, "UPDATE users SET role = 'admin' WHERE email = ?", [email]);
    for (const c of ALL_CAPS) await put(c, false);
    await enter("ana", {});
    expect(await roleOf("ana")).toBe("admin");
    // Desactivado: no entra y no se reactiva
    await put("content.edit", null);
    await sql(corp, "UPDATE users SET role = 'agente', isActive = 0 WHERE email = ?", [email]);
    const off = await enter("ana", { path: "/admin/studio" });
    expect(off.red?.status).toBe(403);
    expect((await sql(corp, "SELECT isActive FROM users WHERE email = ?", [email]))[0].isActive).toBe(0);
    await reset();
  }, 120_000);

  it("selectores y avisos de Soporte: los empleados corporativos no aparecen y no reciben correo; la respuesta del cliente avisa al equipo (correo simulado)", async () => {
    await reset();
    await enter("ana", { path: "/admin/productos/experiencias" });
    const agentEmails = [(await as("ana")).email, (await as("sara")).email, (await as("root")).email];
    const centrals = JSON.stringify([(await op("GET", "/crm/assignees")).json, (await op("GET", "/tickets/assignees/directory")).json]);
    for (const e of agentEmails) expect(centrals).not.toContain(e);
    const sent = s.support!.provider.sent;
    const from = sent.length;
    // Flujo del cliente: la empresa abre desde su panel, el equipo responde y la empresa contesta
    const created = ok(await op("POST", `/commerce/tenants/${corp}/tickets`, { title: "No cargan las facturas", description: "Detalle de la incidencia de prueba", requestedBy: `lucia-${s.run}@example.com` }, s.adminToken), 201);
    const id = created.ticket.id;
    ok(await op("POST", `/tickets/${id}/comments`, { text: "Lo revisamos" }), 201);
    ok(await op("POST", `/commerce/tenants/${corp}/tickets/${id}/comments`, { text: "Sigue igual", requestedBy: `lucia-${s.run}@example.com` }, s.adminToken), 201);
    const mails = sent.slice(from).map((m) => ({ to: String(m.to).toLowerCase(), subject: m.subject }));
    // El equipo recibe el aviso de «respuesta del cliente»; la empresa solo sus avisos de ticket; ningún empleado corporativo
    expect(mails.some((m) => m.to === TEAM_MAIL && /Respuesta del cliente en T-/.test(m.subject))).toBe(true);
    expect(mails.filter((m) => agentEmails.includes(m.to))).toEqual([]);
    expect(mails.filter((m) => m.to === `lucia-${s.run}@example.com`).every((m) => !/Respuesta del cliente/.test(m.subject))).toBe(true);
    // Un segundo mensaje sin respuesta del equipo no repite el aviso
    const n1 = mails.filter((m) => /Respuesta del cliente/.test(m.subject)).length;
    ok(await op("POST", `/commerce/tenants/${corp}/tickets/${id}/comments`, { text: "Otra vez", requestedBy: `lucia-${s.run}@example.com` }, s.adminToken), 201);
    expect(sent.slice(from).filter((m) => /Respuesta del cliente/.test(m.subject)).length).toBe(n1);
    // Con el servicio de alertas administrativas montado (circuito real), la misma respuesta sale como alerta interna y no como aviso antiguo
    const { AdminAlertService } = await import("../adminAlerts/service");
    const { MemoryAdminAlertStore } = await import("../adminAlerts/store");
    const { MemorySettingsStore } = await import("../crm/leadNotices");
    const mailer = s.support!.mailer;
    const alerts = new AdminAlertService({ store: new MemoryAdminAlertStore(), settings: new MemorySettingsStore(), mailer, envRecipients: mailer.opsRecipients, crmUrl: "https://admin.example", now: () => Date.now() });
    mailer.setAdminAlerts(alerts);
    try {
      const mark = sent.length;
      const c2 = ok(await op("POST", `/commerce/tenants/${other}/tickets`, { title: "Otro incidente", description: "Detalle de la incidencia de prueba", requestedBy: `pablo-${s.run}@example.com` }, s.adminToken), 201);
      ok(await op("POST", `/tickets/${c2.ticket.id}/comments`, { text: "En ello" }), 201);
      ok(await op("POST", `/commerce/tenants/${other}/tickets/${c2.ticket.id}/comments`, { text: "Sigue sin ir", requestedBy: `pablo-${s.run}@example.com` }, s.adminToken), 201);
      const m2 = sent.slice(mark).map((m) => ({ to: String(m.to).toLowerCase(), subject: m.subject }));
      expect(m2.some((m) => m.to === TEAM_MAIL)).toBe(true);
      expect(m2.filter((m) => agentEmails.includes(m.to))).toEqual([]);
    } finally {
      mailer.setAdminAlerts(null);
    }
  }, 120_000);
});
