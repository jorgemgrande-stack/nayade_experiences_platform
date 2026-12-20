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

async function setup(label: string, antivirus: "up" | "down" | "unconfigured") {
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
    k.s.support!.av.hold = true; // veredicto retenido: la cuarentena no depende de la velocidad de la máquina
    const up = await k.upload(t);
    expect(up.status).toBe(201);
    const aid = up.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    // recién subido: cuarentena (423) hasta que el análisis lo declare limpio
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}`)).status).toBe(423);
    k.s.support!.av.hold = false;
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

/** Segunda empresa ficticia en el mismo stack (aislamiento). */
async function secondTenant(k: Awaited<ReturnType<typeof setup>>, id: string) {
  const companyId = ok(await k.s.cp("POST", "/crm/companies", { token: k.s.adminToken, body: { name: `Empresa ${id} ficticia` } }), 201).company.id;
  const contactId = ok(await k.s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: k.s.adminToken, body: { name: "Admin", email: `admin-${id}-${k.s.run}@prueba.example` } }), 201).contact.id;
  const tenantId = `${id}-${k.s.run}`;
  ok(await k.s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: k.s.adminToken, body: { tenantId, adminContactId: contactId } }), 201);
  k.s.tenants.push(tenantId);
  return tenantId;
}

describe.skipIf(!URL_)("modo temporal «sin analizar» (e2e MySQL) — sin servicio antivirus", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  let B = "";
  const putMode = async (action: "allow_unscanned" | "disallow_unscanned", token = k.s.operatorTokens.superadmin, extra: Record<string, unknown> = {}) => {
    const v = (ok(await k.crm("GET", "/support/attachments/antivirus")) as { unscanned: { version: number } }).unscanned.version;
    return k.crm("PUT", "/support/attachments/antivirus", { action, reason: "Decisión expresa de Dirección", expectedVersion: v, confirm: true, ...extra }, token);
  };
  const attach = async (tenant: string, t: number, internal = false) => {
    // una nota interna la sube el EQUIPO (CRM); un mensaje de la empresa, la empresa
    const up = internal ? await k.crm("POST", `/tickets/${t}/attachments`, { filename: "ficticio.png", contentBase64: PNG }) : await k.core("POST", `/tenants/${tenant}/tickets/${t}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: PNG });
    expect(up.status).toBe(201);
    const aid = up.json.attachment.id as number;
    if (internal) ok(await k.crm("POST", `/tickets/${t}/comments`, { text: "Nota interna", internal: true, attachmentIds: [aid] }), 201);
    else ok(await k.core("POST", `/tenants/${tenant}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    return aid;
  };
  beforeAll(async () => {
    k = await setup("avmode", "unconfigured");
    B = await secondTenant(k, "av-b");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("sin habilitar el modo y sin antivirus no hay adjuntos aunque la empresa esté en la lista; el estado lo explica", async () => {
    await k.grant();
    const t = await k.ticket();
    expect((await k.upload(t)).status).toBe(403);
    const st = ok(await k.crm("GET", "/support/attachments/antivirus"));
    expect(st.mode).toBe("off");
    expect(st.canActivate).toBe(false);
    expect(st.unscanned).toMatchObject({ allowed: false, available: true });
  });

  it("solo el superadmin habilita el modo; el resto 403; sin confirmación o con motivo corto 400; imposible activar el análisis sin servicio", async () => {
    for (const tok of [k.s.operatorTokens.admin, k.s.operatorTokens.sales, k.s.operatorTokens.support, k.s.adminToken]) expect((await putMode("allow_unscanned", tok)).status).toBe(403);
    expect((await putMode("allow_unscanned", k.s.operatorTokens.superadmin, { confirm: false })).status).toBe(400);
    expect((await putMode("allow_unscanned", k.s.operatorTokens.superadmin, { reason: "corto" })).status).toBe(400);
    expect((await k.putAv("activate")).status).toBe(422);
    expect(ok(await k.crm("GET", "/support/attachments/antivirus")).mode).toBe("off");
  });

  it("habilitado: sube y descarga «Sin analizar» con aviso, sin marcarlo limpio; auditado; validación de contenido, notas internas y aislamiento intactos", async () => {
    const out = ok(await putMode("allow_unscanned"));
    expect(out.mode).toBe("unscanned");
    expect(out.unscanned.expiresAt).toBeGreaterThan(Date.now() + 29 * 24 * 3600_000);
    const [hist] = (await k.s.crmPool.query("SELECT 1 FROM crm_settings_history WHERE setting_key = 'support.attachments.scan_mode'")) as unknown as [any[]];
    expect(hist.length).toBe(1);

    // validación de contenido: un ejecutable o un tipo no admitido sigue rechazado
    const bad = await k.core("POST", `/tenants/${k.tenantId}/tickets/${await k.ticket()}/attachments`, { requestedBy: U, filename: "virus.exe", contentBase64: Buffer.from("MZ\x90\x00fake").toString("base64") });
    expect(bad.status).toBe(415);

    const t = await k.ticket();
    const aid = await attach(k.tenantId, t);
    // identificado como «Sin analizar» en la vista de la empresa y en la del equipo (nunca limpio)
    expect((ok(await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments`)).attachments as any[]).find((a) => a.id === aid).scan).toBe("unscanned");
    expect((ok(await k.crm("GET", `/tickets/${t}/attachments`)).attachments as any[]).find((a) => a.id === aid).scanStatus).toBe("unscanned");
    // descarga: sin aceptar el aviso, no
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}`)).status).toBe(428);
    expect((await k.crm("GET", `/tickets/${t}/attachments/${aid}`)).status).toBe(428);
    // aceptando el aviso: descarga forzada, marcada sin analizar
    for (const r of [await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}?ack=unscanned`), await k.crm("GET", `/tickets/${t}/attachments/${aid}?ack=unscanned`)]) {
      expect(r.status).toBe(200);
      expect(r.headers["x-scan-status"]).toBe("unscanned");
      expect(String(r.headers["content-disposition"])).toMatch(/^attachment;/);
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
    }
    // adjunto de una NOTA INTERNA: la empresa no lo ve ni lo descarga aunque acepte el aviso; el equipo sí
    const ti = await k.ticket();
    const iid = await attach(k.tenantId, ti, true);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ti}/attachments/${iid}?ack=unscanned`)).status).toBe(404);
    expect((await k.crm("GET", `/tickets/${ti}/attachments/${iid}?ack=unscanned`)).status).toBe(200);
    // aislamiento: la otra empresa (sin alta) no sube; con alta tampoco alcanza lo de la primera, ni por su ticket ni por el ajeno
    const tb = ok(await k.core("POST", `/tenants/${B}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U }), 201).ticket.id as number;
    expect((await k.core("POST", `/tenants/${B}/tickets/${tb}/attachments`, { requestedBy: U, filename: "x.png", contentBase64: PNG })).status).toBe(403);
    expect((await k.core("GET", `/tenants/${B}/tickets/${t}/attachments/${aid}?ack=unscanned`)).status).toBeGreaterThanOrEqual(403);
    const v = (ok(await k.crm("GET", "/support/attachments/access")) as { version: number }).version;
    ok(await k.crm("PUT", "/support/attachments/access", { tenantId: B, enabled: true, reason: "Prueba de aislamiento", expectedVersion: v }, k.s.operatorTokens.superadmin));
    expect((await k.core("GET", `/tenants/${B}/tickets/${t}/attachments/${aid}?ack=unscanned`)).status).toBe(404);
    const bid = await attach(B, tb);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${bid}?ack=unscanned`)).status).toBe(404);
  }, 120_000);

  it("retirada y reversión: el equipo retira lo sin analizar; cerrar el modo corta subida y descarga de inmediato y lo subido se conserva sin analizar", async () => {
    const t = await k.ticket();
    const aid = await attach(k.tenantId, t);
    const w = await k.crm("POST", `/tickets/${t}/attachments/${aid}/withdraw`, { reason: "Retirada de prueba" });
    expect(w.status).toBe(200);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}?ack=unscanned`)).status).toBe(410);
    const keep = await attach(k.tenantId, t);
    expect(ok(await putMode("disallow_unscanned")).mode).toBe("off");
    expect((await k.upload(t)).status).toBe(403);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${keep}?ack=unscanned`)).status).toBe(403);
    const [rows] = (await k.s.crmPool.query("SELECT 1 FROM crm_settings WHERE setting_key = 'support.attachments.tenants'")) as unknown as [any[]];
    expect(rows.length).toBe(1);
    expect(ok(await putMode("allow_unscanned")).mode).toBe("unscanned"); // se puede volver a habilitar
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${keep}?ack=unscanned`)).status).toBe(200);
  }, 120_000);

  it("falla cerrado: un ajuste del modo corrupto o caducado equivale a «no permitido»", async () => {
    await k.s.crmPool.query("UPDATE crm_settings SET value_json = ? WHERE setting_key = 'support.attachments.scan_mode'", [JSON.stringify({ mode: "unscanned_allowed", by: "x", at: 1, reason: "r", expiresAt: Date.now() - 1000 })]);
    const t = await k.ticket();
    expect((await k.upload(t)).status).toBe(403);
    await k.s.crmPool.query("UPDATE crm_settings SET value_json = ? WHERE setting_key = 'support.attachments.scan_mode'", [JSON.stringify({ mode: "unscanned_allowed" })]);
    expect((await k.upload(t)).status).toBe(403);
    expect(ok(await k.crm("GET", "/support/attachments/antivirus")).mode).toBe("off");
  }, 60_000);
});

describe.skipIf(!URL_)("modo «sin analizar» → antivirus activado (e2e MySQL) — transición y caídas", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    k = await setup("avtrans", "up");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("al activar el análisis el modo se apaga, lo «sin analizar» vuelve a cuarentena y solo se abre cuando sale limpio; una caída del antivirus nunca reabre el modo", async () => {
    await k.grant();
    const v0 = (ok(await k.crm("GET", "/support/attachments/antivirus")) as { unscanned: { version: number } }).unscanned.version;
    ok(await k.crm("PUT", "/support/attachments/antivirus", { action: "allow_unscanned", reason: "Decisión expresa de Dirección", expectedVersion: v0, confirm: true }, k.s.operatorTokens.superadmin));
    const t = await k.ticket();
    const up = await k.upload(t);
    expect(up.status).toBe(201);
    const aid = up.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] }), 201);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}?ack=unscanned`)).status).toBe(200);

    k.s.support!.av.down = true; // el análisis real no estará disponible tras activarlo
    const out = ok(await k.putAv("activate"));
    expect(out.mode).toBe("scan");
    expect(out.unscanned.allowed).toBe(false);
    // vuelve a cuarentena y, con el antivirus caído, NO se abre aunque se acepte el aviso
    for (let i = 0; i < 3; i++) {
      const r = await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${aid}?ack=unscanned`);
      expect(r.status).toBe(423);
      await new Promise((r2) => setTimeout(r2, 400));
    }
    // un archivo nuevo con el antivirus caído nace en cuarentena (no «sin analizar»)
    const t2 = await k.ticket();
    const up2 = await k.upload(t2);
    expect(up2.status).toBe(201);
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${t2}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [up2.json.attachment.id] }), 201);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t2}/attachments/${up2.json.attachment.id}?ack=unscanned`)).status).toBe(423);
    // no se puede volver a habilitar el modo mientras el análisis esté activado
    const v1 = (ok(await k.crm("GET", "/support/attachments/antivirus")) as { unscanned: { version: number } }).unscanned.version;
    expect((await k.crm("PUT", "/support/attachments/antivirus", { action: "allow_unscanned", reason: "Intento tras la caída", expectedVersion: v1, confirm: true }, k.s.operatorTokens.superadmin)).status).toBe(400);
    // el archivo antes «sin analizar» está ahora en la cola del análisis (nunca limpio ni «sin analizar»)
    const st = (await k.crm("GET", `/tickets/${t}/attachments`)).json.attachments.find((a: { id: number }) => a.id === aid).scanStatus;
    expect(["pending", "failed"]).toContain(st);
    k.s.support!.av.down = false;
  }, 120_000);
});

describe.skipIf(!URL_)("alcance «todas las empresas» (e2e MySQL) — dos empresas ficticias sin altas individuales", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  let B = "";
  const V = async (p: string) => (ok(await k.crm("GET", p)) as { version: number }).version;
  const putMode = async (action: "allow_unscanned" | "disallow_unscanned") =>
    k.crm("PUT", "/support/attachments/antivirus", { action, reason: "Decisión expresa de Dirección", expectedVersion: (ok(await k.crm("GET", "/support/attachments/antivirus")) as { unscanned: { version: number } }).unscanned.version, confirm: true }, k.s.operatorTokens.superadmin);
  const putScope = async (action: "enable_all" | "disable_all" | "deny" | "undeny", tenantId?: string, token = k.s.operatorTokens.superadmin, extra: Record<string, unknown> = {}) =>
    k.crm("PUT", "/support/attachments/scope", { action, tenantId, reason: "Habilitación general temporal de Dirección", expectedVersion: await V("/support/attachments/scope"), confirm: true, ...extra }, token);
  const up = (tenant: string, t: number) => k.core("POST", `/tenants/${tenant}/tickets/${t}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: PNG });
  const tk = async (tenant: string) => ok(await k.core("POST", `/tenants/${tenant}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U }), 201).ticket.id as number;
  const send = async (tenant: string, t: number) => {
    const r = await up(tenant, t);
    expect(r.status).toBe(201);
    const id = r.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${tenant}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [id] }), 201);
    return id;
  };
  beforeAll(async () => {
    k = await setup("avscope", "unconfigured");
    B = await secondTenant(k, "av-scope-b");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("apagado por defecto y la puerta global manda: «todas» sin modo sin análisis ni antivirus no abre nada", async () => {
    const st = ok(await k.crm("GET", "/support/attachments/scope"));
    expect(st).toMatchObject({ mode: "listed", allActive: false, denied: [] });
    ok(await putScope("enable_all"));
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(403);
    expect((await up(B, await tk(B))).status).toBe(403);
  });

  it("solo el superadmin cambia el alcance; sin confirmación, con motivo corto o con campos extra, 400", async () => {
    for (const tok of [k.s.operatorTokens.admin, k.s.operatorTokens.sales, k.s.operatorTokens.support, k.s.adminToken]) expect((await putScope("disable_all", undefined, tok)).status).toBe(403);
    expect((await putScope("disable_all", undefined, undefined, { confirm: false })).status).toBe(400);
    expect((await putScope("disable_all", undefined, undefined, { reason: "corto" })).status).toBe(400);
    expect((await putScope("disable_all", undefined, undefined, { otro: 1 })).status).toBe(400);
    expect((await putScope("deny", undefined)).status).toBe(400);
    expect(ok(await k.crm("GET", "/support/attachments/scope")).allActive).toBe(true);
  });

  it("todas las empresas suben y descargan sin altas individuales; archivos «Sin analizar» con aviso; aislamiento intacto", async () => {
    ok(await putMode("allow_unscanned"));
    const ta = await tk(k.tenantId);
    const tb = await tk(B);
    const a = await send(k.tenantId, ta);
    const b = await send(B, tb);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ta}/attachments/${a}`)).status).toBe(428);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ta}/attachments/${a}?ack=unscanned`)).status).toBe(200);
    expect((await k.core("GET", `/tenants/${B}/tickets/${tb}/attachments/${b}?ack=unscanned`)).status).toBe(200);
    // acceso directo cruzado: nunca
    expect((await k.core("GET", `/tenants/${B}/tickets/${ta}/attachments/${a}?ack=unscanned`)).status).toBe(404);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${tb}/attachments/${b}?ack=unscanned`)).status).toBe(404);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ta}/attachments/${b}?ack=unscanned`)).status).toBe(404);
    // el tipo no admitido sigue rechazado
    expect((await k.core("POST", `/tenants/${B}/tickets/${tb}/attachments`, { requestedBy: U, filename: "virus.exe", contentBase64: Buffer.from("MZ\x90\x00fake").toString("base64") })).status).toBe(415);
  }, 120_000);

  it("la denegación expresa corta a una empresa y solo a ella; quitarla la restituye; la auditoría queda", async () => {
    const tb = await tk(B);
    const ta = await tk(k.tenantId);
    const b = await send(B, tb);
    ok(await putScope("deny", B));
    expect((await up(B, tb)).status).toBe(403);
    expect((await k.core("GET", `/tenants/${B}/tickets/${tb}/attachments/${b}?ack=unscanned`)).status).toBe(403);
    expect((await up(k.tenantId, ta)).status).toBe(201);
    // una alta individual no levanta la denegación
    const v = await V("/support/attachments/access");
    ok(await k.crm("PUT", "/support/attachments/access", { tenantId: B, enabled: true, reason: "Alta que no debe levantar la exclusión", expectedVersion: v }, k.s.operatorTokens.superadmin));
    expect((await up(B, tb)).status).toBe(403);
    ok(await putScope("undeny", B));
    expect((await up(B, tb)).status).toBe(201);
    const [h] = (await k.s.crmPool.query("SELECT 1 FROM crm_settings_history WHERE setting_key = 'support.attachments.scope'")) as unknown as [any[]];
    expect(h.length).toBe(3); // activar «todas», excluir B, quitar la exclusión
  }, 120_000);

  it("revertir «todas» corta de inmediato a las que no tienen alta; la que sí la tiene sigue; conserva lo subido", async () => {
    ok(await putScope("disable_all"));
    const ta = await tk(k.tenantId);
    expect((await up(k.tenantId, ta)).status).toBe(403); // sin alta
    expect((await up(B, await tk(B))).status).toBe(201); // con alta individual
    expect(ok(await k.crm("GET", "/support/attachments/scope")).allActive).toBe(false);
  }, 60_000);

  it("falla cerrado: ajuste de alcance corrupto o caducado equivale a «no» para todas, también para las dadas de alta", async () => {
    ok(await putScope("enable_all"));
    await k.s.crmPool.query("UPDATE crm_settings SET value_json = ? WHERE setting_key = 'support.attachments.scope'", [JSON.stringify({ mode: "all", by: "x", at: 1, reason: "r", expiresAt: Date.now() - 1000, denied: [] })]);
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(403);
    await k.s.crmPool.query("UPDATE crm_settings SET value_json = ? WHERE setting_key = 'support.attachments.scope'", [JSON.stringify({ mode: "all" })]);
    expect((await up(B, await tk(B))).status).toBe(403);
    const st = ok(await k.crm("GET", "/support/attachments/scope"));
    expect(st.allActive).toBe(false);
  }, 60_000);
});

describe.skipIf(!URL_)("alcance «General con revisión» (e2e MySQL) — permanente, con ClamAV obligatorio", () => {
  let k: Awaited<ReturnType<typeof setup>>;
  let B = "";
  const V = async (p: string) => (ok(await k.crm("GET", p)) as { version: number }).version;
  const putScope = async (action: "enable_standing" | "confirm_review" | "disable_all" | "deny" | "undeny", tenantId?: string, token = k.s.operatorTokens.superadmin) =>
    k.crm("PUT", "/support/attachments/scope", { action, tenantId, reason: "General con revisión decidido por Dirección", expectedVersion: await V("/support/attachments/scope"), confirm: true }, token);
  const up = (tenant: string, t: number) => k.core("POST", `/tenants/${tenant}/tickets/${t}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: PNG });
  const tk = async (tenant: string) => ok(await k.core("POST", `/tenants/${tenant}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U }), 201).ticket.id as number;
  beforeAll(async () => {
    k = await setup("avstand", "up");
    B = await secondTenant(k, "av-stand-b");
  }, 300_000);
  afterAll(async () => {
    await k?.s.close();
  }, 120_000);

  it("sin el análisis activado no se concede el alcance general", async () => {
    expect((await putScope("enable_standing")).status).toBe(400);
    expect((await k.crm("GET", "/support/attachments/scope")).json).toMatchObject({ standing: false, allActive: false });
  });

  it("con ClamAV activo: todas las empresas usan adjuntos sin altas, sin caducidad, con revisión a 90 días y la auditoría queda", async () => {
    ok(await k.putAv("activate"));
    const st = ok(await putScope("enable_standing"));
    expect(st).toMatchObject({ mode: "standing", standing: true, allActive: true, expiresAt: null, reviewOverdue: false });
    expect(st.reviewDueAt - Date.now()).toBeGreaterThan(89 * 24 * 3600_000);
    k.s.support!.av.hold = true;
    const ta = await tk(k.tenantId);
    const tb = await tk(B);
    const ua = await up(k.tenantId, ta);
    const ub = await up(B, tb);
    expect(ua.status).toBe(201);
    expect(ub.status).toBe(201);
    const a = ua.json.attachment.id as number;
    const b = ub.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${ta}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [a] }), 201);
    // cuarentena intacta: sin veredicto no se descarga; aislamiento entre empresas intacto
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ta}/attachments/${a}`)).status).toBe(423);
    expect((await k.core("GET", `/tenants/${B}/tickets/${ta}/attachments/${a}`)).status).toBe(404);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${ta}/attachments/${b}`)).status).toBe(404);
    const [h] = (await k.s.crmPool.query("SELECT 1 FROM crm_settings_history WHERE setting_key = 'support.attachments.scope'")) as unknown as [any[]];
    expect(h.length).toBe(1);
  }, 120_000);

  it("la revisión vencida NO corta el servicio; confirmarla mueve el vencimiento; solo el superadmin", async () => {
    await k.s.crmPool.query("UPDATE crm_settings SET value_json = JSON_SET(value_json, '$.reviewDueAt', ?) WHERE setting_key = 'support.attachments.scope'", [Date.now() - 24 * 3600_000]);
    const st = ok(await k.crm("GET", "/support/attachments/scope"));
    expect(st).toMatchObject({ standing: true, reviewOverdue: true, allActive: true });
    expect((await up(B, await tk(B))).status).toBe(201); // sigue funcionando
    for (const tok of [k.s.operatorTokens.admin, k.s.operatorTokens.support, k.s.adminToken]) expect((await putScope("confirm_review", undefined, tok)).status).toBe(403);
    const rev = ok(await putScope("confirm_review"));
    expect(rev.reviewOverdue).toBe(false);
    expect(rev.reviewDueAt - Date.now()).toBeGreaterThan(89 * 24 * 3600_000);
  }, 60_000);

  it("denegación individual y revocación inmediata siguen mandando", async () => {
    ok(await putScope("deny", B));
    expect((await up(B, await tk(B))).status).toBe(403);
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(201);
    ok(await putScope("undeny", B));
    expect((await up(B, await tk(B))).status).toBe(201);
    ok(await putScope("disable_all"));
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(403);
    expect(ok(await k.crm("GET", "/support/attachments/scope"))).toMatchObject({ mode: "listed", standing: false, allActive: false, reviewDueAt: null });
  }, 60_000);

  it("ClamAV obligatorio: desactivar el análisis detiene el alcance general sin borrar el ajuste; al reactivar vuelve", async () => {
    ok(await putScope("enable_standing"));
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(201);
    ok(await k.putAv("deactivate"));
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(403);
    expect(ok(await k.crm("GET", "/support/attachments/scope"))).toMatchObject({ standing: true, allActive: false });
    ok(await k.putAv("activate"));
    expect((await up(k.tenantId, await tk(k.tenantId))).status).toBe(201);
  }, 60_000);

  it("ante la caída del servicio antivirus los archivos siguen en cuarentena y el alcance general no entrega nada sin analizar", async () => {
    k.s.support!.av.hold = false;
    k.s.support!.av.down = true;
    const t = await tk(k.tenantId);
    const r = await up(k.tenantId, t);
    expect(r.status).toBe(201);
    const id = r.json.attachment.id as number;
    ok(await k.core("POST", `/tenants/${k.tenantId}/tickets/${t}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [id] }), 201);
    await new Promise((res) => setTimeout(res, 2500));
    const g = await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${id}`);
    expect([423, 409]).toContain(g.status);
    expect((await k.core("GET", `/tenants/${k.tenantId}/tickets/${t}/attachments/${id}?ack=unscanned`)).status).not.toBe(200);
    k.s.support!.av.down = false;
  }, 60_000);
});
