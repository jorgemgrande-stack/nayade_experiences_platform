/**
 * Control del análisis antivirus de los adjuntos, de punta a punta con MySQL real: denegado por defecto aunque la empresa
 * esté en la lista, activación solo por superadmin con requisitos validados contra el servicio (simulado), cuarentena
 * intacta, desactivación inmediata, y servicio caído = no se puede activar. Datos ficticios; nada sale de la máquina.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startElephantStack, type ElephantStack, type Res } from "./elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]).toString("base64");
const U = "persona@ficticia.example";
const ok = (r: Res, status = 200) => {
  if (r.status !== status) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 400)}`);
  return r.json;
};

async function setup(label: string, antivirus: "up" | "down") {
  const s = await startElephantStack(URL_!, { label, perMinute: 100_000, support: true, attachmentAccess: true, antivirus });
  const companyId = ok(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name: "Empresa AV ficticia" } }), 201).company.id;
  const contactId = ok(await s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: s.adminToken, body: { name: "Admin", email: `admin-av-${s.run}@prueba.example` } }), 201).contact.id;
  const tenantId = `av-${antivirus}-${s.run}`;
  ok(await s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: s.adminToken, body: { tenantId, adminContactId: contactId } }), 201);
  s.tenants.push(tenantId);
  const crm = (m: string, p: string, body?: unknown, token?: string) => s.cp(m, p, { token: token ?? s.operatorTokens.support, body });
  const core = (m: string, p: string, body?: unknown) => s.cp(m, `/commerce${p}`, { token: s.adminToken, body });
  const avVersion = async () => (ok(await crm("GET", "/support/attachments/antivirus")) as { version: number }).version;
  const putAv = async (action: "activate" | "deactivate", token = s.operatorTokens.superadmin, extra: Record<string, unknown> = {}) =>
    crm("PUT", "/support/attachments/antivirus", { action, reason: "Prueba con servicio ficticio", expectedVersion: await avVersion(), confirm: true, ...extra }, token);
  const grant = async () => {
    const v = (ok(await crm("GET", "/support/attachments/access")) as { version: number }).version;
    return ok(await crm("PUT", "/support/attachments/access", { tenantId, enabled: true, reason: "Piloto con datos ficticios", expectedVersion: v }, s.operatorTokens.superadmin));
  };
  const ticket = async () => ok(await core("POST", `/tenants/${tenantId}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U }), 201).ticket.id as number;
  const upload = (id: number) => core("POST", `/tenants/${tenantId}/tickets/${id}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: PNG });
  return { s, tenantId, crm, core, putAv, grant, ticket, upload };
}

describe.skipIf(!URL_)("control antivirus de adjuntos (e2e MySQL) — servicio disponible", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    k = await setup("avup", "up");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("denegado por defecto: con la empresa en la lista pero sin activar el antivirus, nadie sube ni descarga; el estado muestra los requisitos reales", async () => {
    await k.grant();
    const t = await k.ticket();
    expect((await k.upload(t)).status).toBe(403);
    const st = ok(await k.crm("GET", "/support/attachments/antivirus"));
    expect(st.active).toBe(false);
    expect(st.canActivate).toBe(true);
    expect(st.requirements.map((r: { id: string; ok: boolean }) => [r.id, r.ok])).toEqual(expect.arrayContaining([["scanner_up", true], ["signatures_fresh", true], ["scanner_configured", true]]));
  });

  it("solo el superadmin activa; el resto, 403; sin confirmación explícita o con motivo corto, 400", async () => {
    for (const tok of [k.s.operatorTokens.admin, k.s.operatorTokens.sales, k.s.operatorTokens.support, k.s.adminToken]) expect((await k.putAv("activate", tok)).status).toBe(403);
    expect((await k.putAv("activate", k.s.operatorTokens.superadmin, { confirm: false })).status).toBe(400);
    expect((await k.putAv("activate", k.s.operatorTokens.superadmin, { reason: "corto" })).status).toBe(400);
    expect(ok(await k.crm("GET", "/support/attachments/antivirus")).active).toBe(false);
  });

  it("al activar queda auditado; la cuarentena sigue (el archivo no se descarga hasta salir limpio) y solo la empresa en la lista usa adjuntos", async () => {
    const out = ok(await k.putAv("activate"));
    expect(out.active).toBe(true);
    const [rows] = (await k.s.crmPool.query("SELECT version FROM crm_settings_history WHERE setting_key = 'support.attachments.antivirus'")) as unknown as [any[]];
    expect(rows.length).toBe(1);
    const t = await k.ticket();
    const up = await k.upload(t);
    expect(up.status).toBe(201);
    const aid = up.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    // recién subido: cuarentena (423) hasta que el análisis lo declare limpio
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}`)).status).toBe(423);
    let clean = false;
    for (let i = 0; i < 40 && !clean; i++) {
      clean = (await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}`)).status === 200;
      if (!clean) await new Promise((r) => setTimeout(r, 500));
    }
    expect(clean).toBe(true);
  }, 60_000);

  it("desactivar corta de inmediato subida y descarga de todas las empresas sin tocar la lista ni los archivos", async () => {
    const t = await k.ticket();
    expect(ok(await k.putAv("deactivate")).active).toBe(false);
    expect((await k.upload(t)).status).toBe(403);
    expect(ok(await k.crm("GET", "/support/attachments/access")).tenants).toEqual([expect.objectContaining({ tenantId: k.tenantId })]);
    // y se puede volver a activar con el servicio disponible
    expect(ok(await k.putAv("activate")).active).toBe(true);
  }, 60_000);
});

describe.skipIf(!URL_)("control antivirus de adjuntos (e2e MySQL) — servicio caído", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    k = await setup("avdown", "down");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("no se puede activar: 422 con el requisito que falla; nada se guarda y las empresas siguen sin adjuntos", async () => {
    await k.grant();
    const st = ok(await k.crm("GET", "/support/attachments/antivirus"));
    expect(st.canActivate).toBe(false);
    const r = await k.putAv("activate");
    expect(r.status).toBe(422);
    expect(r.json.failed).toEqual(expect.arrayContaining(["scanner_up", "signatures_fresh"]));
    const [rows] = (await k.s.crmPool.query("SELECT 1 FROM crm_settings WHERE setting_key = 'support.attachments.antivirus'")) as unknown as [any[]];
    expect(rows.length).toBe(0);
    const t = await k.ticket();
    expect((await k.upload(t)).status).toBe(403);
  }, 60_000);
});
