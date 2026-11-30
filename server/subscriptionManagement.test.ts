/**
 * Gestión de la suscripción por la propia empresa: solicitudes de baja y de cambio de plan (gestión asistida) con acuse y
 * estado, independientes entre sí, aisladas por empresa y sin tocar nada de la suscripción; y la presentación del bloque
 * «Gestionar suscripción» (acceso por rol, enlaces profundos, textos es/de y reglas de la cabecera).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { assistedRequestsAvailable, listManagementRequests, receiveManagementRequest, type ManagementRequestBody } from "./commerce/subscriptionRequests";
import { MANAGEMENT_ORIGIN } from "../shared/subscriptionManagement";
import { SUPPORT_POLICY_NAMES } from "./_core/support/policy";

const NOW = Date.UTC(2026, 10, 30, 12);

async function setup() {
  const store = new MemoryCrmStore();
  const crm = new CrmService({ store, now: () => NOW });
  for (const [name, tenantId] of [["Quantum Soulrise (sintética)", "t-quantum"], ["Otra Empresa", "t-otra"]] as const) {
    const c = await crm.createCompany({ name, legalName: `${name} SL` }, "operator:test");
    await store.update("companies", c.id, { tenantId });
  }
  const context = async () => ({ planName: "Elephant Core Business", included: ["Elephant Core Business", "Formación", "Conector WhatsApp"], fee: "54,45 EUR al mes con impuestos", customTerms: true });
  return { store, crm, d: { enabled: () => true, crm, store, context, now: () => NOW } };
}

const body = (over: Partial<ManagementRequestBody> = {}): ManagementRequestBody => ({ kind: "cancel", requester: { name: "Indira (sintética)", email: "indira@quantum.example", userId: "1" }, ...over });

describe("solicitudes de gestión de la suscripción (baja y cambio de plan asistidos)", () => {
  it("la solicitud de baja crea una oportunidad con origen propio, acuse (OP-n) y estado «recibida»; no es una baja programada ni toca contratos", async () => {
    const t = await setup();
    const r = await receiveManagementRequest(t.d, "t-quantum", body({ message: "Cerramos el negocio" }));
    expect(r).toMatchObject({ outcome: "created", related: null, request: { kind: "cancel", status: "received" } });
    expect(r.request.reference).toMatch(/^OP-\d+$/);
    const [opp] = await t.store.list("opportunities", {}, {});
    expect(opp.title).toBe(`${MANAGEMENT_ORIGIN}: Baja de la suscripción`);
    expect(opp.stage).toBe("prospecting");
    const notes = (await t.store.list("activities", { entityType: "opportunity", entityId: opp.id }, {})).map((a) => a.summary).join("\n");
    expect(notes).toMatch(/Baja de la suscripción solicitada desde/);
    expect(notes).toMatch(/Indira \(sintética\) <indira@quantum\.example> \(usuario 1\)/);
    expect(notes).toMatch(/Contrato: condiciones personalizadas/);
    expect(notes).toMatch(/Cerramos el negocio/);
    expect(await t.store.list("contracts", {}, {})).toHaveLength(0);
  });

  it("el cambio de plan lleva el plan y los módulos actuales para que la propuesta diga qué se añade, sustituye y conserva", async () => {
    const t = await setup();
    const r = await receiveManagementRequest(t.d, "t-quantum", body({ kind: "plan_change", message: "Queremos quitar Formación y añadir Hotel" }));
    expect(r.request).toMatchObject({ kind: "plan_change", status: "received" });
    const [opp] = await t.store.list("opportunities", {}, {});
    expect(opp.title).toBe(`${MANAGEMENT_ORIGIN}: Cambio de plan`);
    const notes = (await t.store.list("activities", { entityType: "opportunity", entityId: opp.id }, {})).map((a) => a.summary).join("\n");
    expect(notes).toMatch(/Plan actual: Elephant Core Business · cuota 54,45 EUR al mes con impuestos/);
    expect(notes).toMatch(/Incluye hoy: Elephant Core Business, Formación, Conector WhatsApp/);
    expect(notes).toMatch(/qué se AÑADE, qué se SUSTITUYE y qué se CONSERVA/);
    expect(notes).toMatch(/Queremos quitar Formación y añadir Hotel/);
  });

  it("doble clic y reintento: una sola oportunidad abierta por tipo; cerrada la anterior, la nueva abre otra", async () => {
    const t = await setup();
    const a = await receiveManagementRequest(t.d, "t-quantum", body());
    const [b, c] = await Promise.all([receiveManagementRequest(t.d, "t-quantum", body()), receiveManagementRequest(t.d, "t-quantum", body({ message: "Otra vez" }))]);
    expect([b.outcome, c.outcome]).toEqual(["duplicate", "duplicate"]);
    expect(b.request.reference).toBe(a.request.reference);
    expect(await t.store.list("opportunities", {}, {})).toHaveLength(1);
    const [opp] = await t.store.list("opportunities", {}, {});
    await t.store.update("opportunities", opp.id, { stage: "lost" });
    const again = await receiveManagementRequest(t.d, "t-quantum", body());
    expect(again.outcome).toBe("created");
    expect(again.request.reference).not.toBe(a.request.reference);
    expect(await t.store.list("opportunities", {}, {})).toHaveLength(2);
  });

  it("baja y cambio de plan se tramitan de forma independiente, con aviso explícito cuando coexisten (en ambas direcciones y en la ficha)", async () => {
    const t = await setup();
    const change = await receiveManagementRequest(t.d, "t-quantum", body({ kind: "plan_change" }));
    expect(change.related).toBeNull();
    const cancel = await receiveManagementRequest(t.d, "t-quantum", body({ kind: "cancel" }));
    expect(cancel.outcome).toBe("created");
    expect(cancel.related).toMatchObject({ kind: "plan_change", reference: change.request.reference });
    expect(cancel.request.reference).not.toBe(change.request.reference);
    const opps = await t.store.list("opportunities", {}, {});
    const cancelOpp = opps.find((o) => o.title.endsWith("Baja de la suscripción"))!;
    const changeOpp = opps.find((o) => o.title.endsWith("Cambio de plan"))!;
    const notesOf = async (id: number) => (await t.store.list("activities", { entityType: "opportunity", entityId: id }, {})).map((a) => a.summary).join("\n");
    expect(await notesOf(cancelOpp.id)).toMatch(new RegExp(`hay una solicitud de cambio de plan abierta \\(${change.request.reference}\\)`));
    // El aviso cruzado queda también en la solicitud que ya estaba abierta
    expect(await notesOf(changeOpp.id)).toMatch(new RegExp(`Nueva solicitud de baja de la suscripción \\(${cancel.request.reference}\\).*de forma independiente`));
    // Y al revés: un cambio nuevo con la baja abierta lo dice
    const t2 = await setup();
    await receiveManagementRequest(t2.d, "t-quantum", body({ kind: "cancel" }));
    const second = await receiveManagementRequest(t2.d, "t-quantum", body({ kind: "plan_change" }));
    expect(second.related).toMatchObject({ kind: "cancel" });
  });

  it("aislamiento: cada empresa solo ve y reutiliza sus propias solicitudes; una empresa sin ficha recibe un error claro", async () => {
    const t = await setup();
    const q = await receiveManagementRequest(t.d, "t-quantum", body());
    const o = await receiveManagementRequest(t.d, "t-otra", body());
    expect(o.outcome).toBe("created");
    expect(o.request.reference).not.toBe(q.request.reference);
    expect((await listManagementRequests(t.d, "t-quantum")).map((r) => r.reference)).toEqual([q.request.reference]);
    expect((await listManagementRequests(t.d, "t-otra")).map((r) => r.reference)).toEqual([o.request.reference]);
    expect(await listManagementRequests(t.d, "t-fantasma")).toEqual([]);
    await expect(receiveManagementRequest(t.d, "t-fantasma", body())).rejects.toMatchObject({ status: 404 });
  });

  it("el estado visible sigue al del embudo (recibida → en trámite → completada/cerrada) y no se mezcla con las solicitudes de plan", async () => {
    const t = await setup();
    const r = await receiveManagementRequest(t.d, "t-quantum", body());
    const [opp] = await t.store.list("opportunities", {}, {});
    for (const [stage, status] of [["contacted", "in_progress"], ["won", "completed"], ["lost", "closed"]] as const) {
      await t.store.update("opportunities", opp.id, { stage });
      expect((await listManagementRequests(t.d, "t-quantum"))[0]).toMatchObject({ reference: r.request.reference, status });
    }
    // Una oportunidad de las solicitudes de plan («Suscripción — Elephant Core») no entra en esta lista
    const company = (await t.store.list("companies", {}, {})).find((c) => c.tenantId === "t-quantum")!;
    await t.crm.createOpportunity({ companyId: company.id, title: "Suscripción — Elephant Core: Ampliación de Enterprise", planId: "enterprise" }, "panel:suscripcion");
    expect(await listManagementRequests(t.d, "t-quantum")).toHaveLength(1);
  });
});

describe("solicitudes asistidas: control propio, piloto por empresa e idempotencia", () => {
  it("con el control apagado (por defecto) la API rechaza escribir (503) y no crea nada; leer sigue indicando que no está disponible", async () => {
    const t = await setup();
    const off = { ...t.d, enabled: () => false };
    await expect(receiveManagementRequest(off, "t-quantum", body())).rejects.toMatchObject({ status: 503, code: "disabled" });
    expect(await t.store.list("opportunities", {}, {})).toHaveLength(0);
    expect(await assistedRequestsAvailable(off, "t-quantum")).toBe(false);
  });

  it("piloto: solo las empresas permitidas pueden crear; el resto recibe 503 aunque el control esté activo", async () => {
    const t = await setup();
    const d = { ...t.d, allowed: async (tenant: string) => tenant === "t-quantum" };
    expect((await receiveManagementRequest(d, "t-quantum", body())).outcome).toBe("created");
    await expect(receiveManagementRequest(d, "t-otra", body())).rejects.toMatchObject({ status: 503 });
    expect(await assistedRequestsAvailable(d, "t-otra")).toBe(false);
    expect(await t.store.list("opportunities", {}, {})).toHaveLength(1);
  });

  it("doble clic y reintentos en paralelo: una sola oportunidad por empresa y tipo mientras haya una abierta", async () => {
    const t = await setup();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => receiveManagementRequest(t.d, "t-quantum", body())));
    expect(rs.filter((r) => r.outcome === "created")).toHaveLength(1);
    expect(new Set(rs.map((r) => r.request.reference)).size).toBe(1);
    expect(await t.store.list("opportunities", {}, {})).toHaveLength(1);
  });
});

describe("bloque «Gestionar suscripción»: presentación, permisos y enlaces", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const sub = read("client/src/pages/admin/subscription/SubscriptionPage.tsx");
  const bc = read("client/src/pages/admin/subscription/BillingCenter.tsx");
  const hero = read("client/src/pages/admin/subscription/BillingCenterHero.tsx");
  const manage = read("client/src/pages/admin/subscription/ManageSubscription.tsx");
  const self = read("client/src/pages/admin/subscription/SelfServiceSection.tsx");
  const router = read("server/routers/subscriptionRouter.ts");

  it("la cabecera enlaza a #gestionar y el bloque va justo después de «Plan y condiciones» y antes del historial de pagos", () => {
    expect(hero).toMatch(/href="#gestionar"/);
    const iCond = bc.indexOf('id="condiciones"');
    const iManage = bc.indexOf('id="gestionar"');
    const iPay = bc.indexOf('id="pagos"');
    expect(iCond).toBeGreaterThan(0);
    expect(iManage).toBeGreaterThan(iCond);
    expect(iPay).toBeGreaterThan(iManage);
  });

  it("los enlaces profundos siguen valiendo: #sub-cancel apunta a la tarjeta de baja del bloque y la página lo resuelve", () => {
    expect(self).toMatch(/id="sub-cancel"/);
    expect(sub).toMatch(/#sub-cancel/);
    expect(sub).toMatch(/#gestionar/);
    // Con el centro de gestión, baja y cambio de plan ya no se repiten en la pestaña de facturación
    expect(sub).toMatch(/\{!managed && <CancellationSection \/>\}/);
  });

  it("la baja solo la pide la persona propietaria y el cambio de plan la administración (también en el servidor)", () => {
    expect(router).toMatch(/input\.kind === "cancel" && !\(await isCompanyOwnerUser\(ctx\.user\)\)/);
    expect(router).toMatch(/Solo la administración de la empresa puede solicitar cambios en la suscripción/);
    expect(router).toMatch(/cancel: protectedProcedure[\s\S]*?isCompanyOwnerUser\(ctx\.user\)/);
    expect(self).toMatch(/owner === false/);
    expect(manage).toMatch(/access\.data && !access\.data\.admin/);
  });

  it("acciones visibles y separadas, con textos localizados (nada de literales sueltos en el bloque)", () => {
    expect(manage).toMatch(/subscription\.manage\.change\.title/);
    expect(self).toMatch(/subscription\.manage\.cancel\.title/);
    for (const literal of ["Dar de baja la suscripción", "Cambiar de plan", "Solicitar baja", "Mantener mi suscripción"]) {
      expect(manage.includes(`>${literal}<`)).toBe(false);
      expect(self.includes(`>${literal}<`)).toBe(false);
    }
  });

  it("la solicitud de gestión no puede pedirla el soporte delegado en nombre de la persona", () => {
    expect(SUPPORT_POLICY_NAMES.forbidden).toContain("subscription.manageRequest");
  });
});

describe("permanencia mínima estructurada del contrato (migración 0053)", () => {
  const sql = readFileSync(new URL("../db/crm/migrations/0053_contract_minimum_term.sql", import.meta.url), "utf8");
  const down = readFileSync(new URL("../db/crm/migrations/0053_contract_minimum_term.down.sql", import.meta.url), "utf8");

  it("la migración es aditiva: solo ADD COLUMN nullables con default NULL, sin UPDATE ni borrados; la reversión solo quita esas columnas", () => {
    const stmts = sql.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
    expect(stmts).toHaveLength(1);
    expect(stmts[0]).toMatch(/^ALTER TABLE crm_contracts\s+ADD COLUMN/);
    expect(stmts[0]).not.toMatch(/\bNOT NULL\b|\bUPDATE\b|\bDROP\b|\bDELETE\b|MODIFY|CHANGE/i);
    expect((stmts[0].match(/ADD COLUMN/g) ?? []).length).toBe(4);
    expect(down.replace(/--.*$/gm, "")).toMatch(/DROP COLUMN minimum_term_validated_by[\s\S]*DROP COLUMN minimum_term;/);
  });

  it("un contrato existente queda «no informada» (null) y la valida una persona con quién y cuándo; no se acepta una fecha sin tipo ni un tipo sin fecha", async () => {
    const store = new MemoryCrmStore();
    const crm = new CrmService({ store, now: () => NOW });
    const c = await crm.createCompany({ name: "Empresa ficticia" }, "operator:test");
    const k = await crm.createContract({ companyId: c.id }, "operator:test");
    expect(k.minimumTerm ?? null).toBeNull();
    await expect(crm.setMinimumTerm(k.id, { kind: "until_date" }, "operator:ana")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(crm.setMinimumTerm(k.id, { kind: "none", until: NOW }, "operator:ana")).rejects.toMatchObject({ code: "invalid_input" });
    const ok = await crm.setMinimumTerm(k.id, { kind: "none" }, "operator:ana");
    expect(ok).toMatchObject({ minimumTerm: "none", minimumTermUntil: null, minimumTermValidatedAt: NOW, minimumTermValidatedBy: "operator:ana" });
    const dated = await crm.setMinimumTerm(k.id, { kind: "until_date", until: NOW + 90 * 86_400_000 }, "operator:ana");
    expect(dated).toMatchObject({ minimumTerm: "until_date", minimumTermUntil: NOW + 90 * 86_400_000 });
    const back = await crm.setMinimumTerm(k.id, { kind: null }, "operator:ana");
    expect(back).toMatchObject({ minimumTerm: null, minimumTermValidatedAt: null });
    const notes = (await store.list("activities", { entityType: "contract", entityId: k.id }, {})).map((a) => a.summary).join("\n");
    expect(notes).toMatch(/Permanencia mínima validada: sin permanencia mínima/);
    expect(notes).toMatch(/permanencia hasta/);
  });
});
