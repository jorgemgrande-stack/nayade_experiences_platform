/**
 * Control de adjuntos por empresa, de punta a punta con MySQL real (registro + CRM) y dos empresas ficticias:
 * denegación por defecto, alta/baja por la API autorizada (solo superadmin), separación entre empresas y entre el
 * panel de la empresa y el CRM, y revocación inmediata. Almacenamiento de archivos y antivirus: simulados en memoria.
 * Nada sale de la máquina ni usa datos reales.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startElephantStack, type ElephantStack, type Res } from "./elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]).toString("base64");

describe.skipIf(!URL_)("adjuntos por empresa (e2e MySQL)", () => {
  let s: ElephantStack;
  let A = "";
  let B = "";
  const U = "persona@ficticia.example";
  const ok = (r: Res, status = 200) => {
    if (r.status !== status) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 400)}`);
    return r.json;
  };
  const core = (m: string, p: string, body?: unknown) => s.cp(m, `/commerce${p}`, { token: s.adminToken, body }); // el Core de la empresa
  const crm = (m: string, p: string, body?: unknown, token?: string) => s.cp(m, p, { token: token ?? s.operatorTokens.support, body }); // el equipo
  const accessVersion = async () => (ok(await crm("GET", "/support/attachments/access")) as { version: number }).version;
  const toggle = async (tenantId: string, enabled: boolean, token = s.operatorTokens.superadmin) =>
    crm("PUT", "/support/attachments/access", { tenantId, enabled, reason: "Prueba con datos ficticios", expectedVersion: await accessVersion() }, token);
  const ticketOf = async (t: string) => ok(await core("POST", `/tenants/${t}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U }), 201).ticket.id as number;
  const upload = (t: string, id: number) => core("POST", `/tenants/${t}/tickets/${id}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: PNG });

  /** El antivirus simulado analiza cada ~0,8 s: hasta entonces el archivo está en cuarentena (423). */
  const waitClean = async (t: string, id: number, aid: number) => {
    for (let i = 0; i < 40; i++) {
      if ((await core("GET", `/tenants/${t}/tickets/${id}/attachments/${aid}`)).status === 200) return;
      await new Promise((r2) => setTimeout(r2, 500));
    }
    throw new Error("el archivo no salió de cuarentena");
  };

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "adjemp", perMinute: 100_000, support: true, attachmentAccess: true });
    const mk = async (name: string, id: string) => {
      const companyId = ok(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name } }), 201).company.id;
      const contactId = ok(await s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: s.adminToken, body: { name: "Admin", email: `admin-${id}-${s.run}@prueba.example` } }), 201).contact.id;
      const tenantId = `${id}-${s.run}`;
      ok(await s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: s.adminToken, body: { tenantId, adminContactId: contactId } }), 201);
      s.tenants.push(tenantId);
      return tenantId;
    };
    A = await mk("Empresa A ficticia", "adjunto-a");
    B = await mk("Empresa B ficticia", "adjunto-b");
  }, 300_000);
  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("denegación por defecto: sin alta, ni la empresa ni el equipo suben, listan ni descargan", async () => {
    const t = await ticketOf(A);
    expect((await upload(A, t)).status).toBe(403);
    expect((await core("GET", `/tenants/${A}/tickets/${t}/attachments`)).status).toBe(403);
    expect((await crm("POST", `/tickets/${t}/attachments`, { filename: "x.png", contentBase64: PNG })).status).toBe(403);
    expect((await crm("GET", `/tickets/${t}/attachments/1`)).status).toBe(403);
    expect((await core("POST", `/tenants/${A}/tickets/${t}/comments`, { text: "Solo texto", requestedBy: U })).status).toBe(201); // el soporte normal sigue
    expect(ok(await crm("GET", "/support/attachments/access")).tenants).toEqual([]);
  });

  it("solo el superadmin cambia el control; administrador, ventas y soporte no; el cambio queda en el CRM con historial", async () => {
    for (const tok of [s.operatorTokens.admin, s.operatorTokens.sales, s.operatorTokens.support, s.adminToken]) expect((await toggle(A, true, tok)).status).toBe(403);
    expect((await toggle("no-existe-zz", true)).status).toBe(404);
    expect((await toggle(A, true)).status).toBe(200);
    const [rows] = (await s.crmPool.query("SELECT version FROM crm_settings_history WHERE setting_key = 'support.attachments.tenants'")) as unknown as [any[]];
    expect(rows.length).toBe(1);
    expect(ok(await crm("GET", "/support/attachments/access")).tenants).toEqual([expect.objectContaining({ tenantId: A })]);
  });

  it("la empresa dada de alta usa adjuntos de punta a punta; la otra sigue denegada y no alcanza nada ajeno (panel y CRM)", async () => {
    const ta = await ticketOf(A);
    const tb = await ticketOf(B);
    s.support!.av.hold = true; // el veredicto no llega hasta soltarlo: la cuarentena no depende de la velocidad de la máquina
    const up = await upload(A, ta);
    expect(up.status).toBe(201);
    const aid = up.json.attachment.id as number;
    ok(await core("POST", `/tenants/${A}/tickets/${ta}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    expect((await core("GET", `/tenants/${A}/tickets/${ta}/attachments/${aid}`)).status).toBe(423); // cuarentena hasta el análisis
    s.support!.av.hold = false;
    await waitClean(A, ta, aid);
    expect((await core("GET", `/tenants/${A}/tickets/${ta}/attachments/${aid}`)).status).toBe(200);
    expect((await crm("GET", `/tickets/${ta}/attachments/${aid}`)).status).toBe(200);
    // empresa B (sin alta): ni sube, ni lista, ni descarga lo de A; su equipo tampoco sube en su ticket
    expect((await upload(B, tb)).status).toBe(403);
    expect((await core("GET", `/tenants/${B}/tickets/${ta}/attachments/${aid}`)).status).toBe(403);
    expect((await crm("POST", `/tickets/${tb}/attachments`, { filename: "x.png", contentBase64: PNG })).status).toBe(403);
    // aunque se diera de alta B, el ticket de A seguiría siendo inexistente para B
    expect((await toggle(B, true)).status).toBe(200);
    expect((await core("GET", `/tenants/${B}/tickets/${ta}/attachments/${aid}`)).status).toBe(404);
    expect((await upload(B, tb)).status).toBe(201);
    expect((await toggle(B, false)).status).toBe(200);
  }, 60_000);

  it("la baja es inmediata en panel y CRM, conserva el archivo y permite retirarlo; el alta lo recupera", async () => {
    const t = await ticketOf(A);
    const aid = (await upload(A, t)).json.attachment.id as number;
    ok(await core("POST", `/tenants/${A}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    await waitClean(A, t, aid);
    expect((await toggle(A, false)).status).toBe(200);
    expect((await core("GET", `/tenants/${A}/tickets/${t}/attachments/${aid}`)).status).toBe(403);
    expect((await upload(A, t)).status).toBe(403);
    expect((await crm("GET", `/tickets/${t}/attachments/${aid}`)).status).toBe(403);
    expect((await crm("POST", `/tickets/${t}/attachments/${aid}/withdraw`, { reason: "Retirada tras revocar" }, s.readerToken)).status).toBe(403); // sin permiso de escritura no retira
    expect((await crm("POST", `/tickets/${t}/attachments/${aid}/withdraw`, { reason: "Retirada tras revocar" })).status).toBe(200); // quien escribe sí, aunque la empresa esté revocada
    expect((await toggle(A, true)).status).toBe(200);
    expect((await core("GET", `/tenants/${A}/tickets/${t}/attachments/${aid}`)).status).toBe(410);
  }, 60_000);

  it("falla cerrado: un valor corrupto en el ajuste del CRM equivale a «ninguna empresa»", async () => {
    await s.crmPool.query("UPDATE crm_settings SET value_json = ? WHERE setting_key = 'support.attachments.tenants'", [JSON.stringify([{ tenantId: A }])]);
    const t = await ticketOf(A);
    expect((await upload(A, t)).status).toBe(403);
    expect(ok(await crm("GET", "/support/attachments/access")).tenants).toEqual([]);
  });
});
