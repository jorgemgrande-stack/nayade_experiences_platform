/**
 * Oportunidades de la recepcionista de la empresa operadora → CRM central: firma, envío, aislamiento entre empresas,
 * alta sin duplicados y recuperación de lo captado antes de existir el puente.
 */
import { describe, it, expect, vi } from "vitest";
import { signCapturedLead, verifyCapturedLead, deliverCapturedLead, centralLeadsTenant, type CapturedLead } from "./centralLeads/channel";
import { syncCentralLeads, toCapturedLead, type CentralLeadRow } from "./centralLeads/job";
import { CapturedRequestService } from "./crm/capturedRequests";
import { MemoryCrmStore } from "./crm/store";
import { CrmService } from "./crm/service";

const SECRET = "x".repeat(40);
const AT = Date.UTC(2026, 11, 31, 16, 40);

const captured = (over: Partial<CapturedLead> = {}): CapturedLead => ({
  tenantId: "big-elephant",
  leadId: 7,
  source: "recepcion_ia_voz",
  name: "Cliente Sintético",
  email: null,
  phone: "+34600000001",
  message: "[Recepcionista IA · llamada] Información: Solicitar presupuesto para Elephant Core",
  conversation: "Conversación de Reception AI #3 (llamada abc)",
  capturedAt: AT,
  ...over,
});

const row = (over: Partial<CentralLeadRow> = {}): CentralLeadRow => ({
  id: 7,
  name: "Cliente Sintético",
  email: "recepcion-1@sin-email.invalid",
  phone: "+34600000001",
  message: "Motivo",
  source: "recepcion_ia_voz",
  capturedAt: AT,
  conversationId: 3,
  externalRef: "abc",
  ...over,
});

function setup() {
  const store = new MemoryCrmStore();
  const crm = new CrmService({ store });
  const onCreated = vi.fn();
  return { store, crm, onCreated, service: new CapturedRequestService({ store, crm, onCreated, now: () => AT + 60_000 }) };
}

describe("Canal firmado", () => {
  it("ida y vuelta; no vale con otro secreto ni alterado", async () => {
    const token = await signCapturedLead(SECRET, captured());
    expect(await verifyCapturedLead(token, SECRET)).toMatchObject(captured());
    expect(await verifyCapturedLead(token, "y".repeat(40))).toBeNull();
    expect(await verifyCapturedLead(token.slice(0, -3) + "aaa", SECRET)).toBeNull();
  });

  it("solo se reintenta lo recuperable", async () => {
    const answer = (status: number) => deliverCapturedLead(captured(), { secret: SECRET, fetchImpl: (async () => ({ status })) as never });
    expect(await answer(201)).toBe("delivered");
    expect(await answer(200)).toBe("delivered");
    expect(await answer(422)).toBe("rejected");
    expect(await answer(500)).toBe("retry");
    expect(await answer(503)).toBe("unavailable");
    expect(await deliverCapturedLead(captured(), { secret: "" })).toBe("unavailable");
  });

  it("la empresa operadora es una sola y configurable", () => {
    expect(centralLeadsTenant({} as NodeJS.ProcessEnv)).toBe("big-elephant");
    expect(centralLeadsTenant({ CENTRAL_LEADS_TENANT: " Otra " } as never)).toBe("otra");
  });
});

describe("Envío desde la empresa", () => {
  it("las demás empresas no se leen ni se envían", async () => {
    const rows = vi.fn(async () => [row()]);
    const deliver = vi.fn(async () => "delivered" as const);
    await syncCentralLeads({ tenantId: "several", operator: "big-elephant", rows, deliver, done: new Set() });
    expect(rows).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("envía lo pendiente una vez y reintenta lo que falló", async () => {
    const done = new Set<number>();
    const deliver = vi.fn().mockResolvedValueOnce("unavailable").mockResolvedValue("delivered");
    const run = () => syncCentralLeads({ tenantId: "big-elephant", operator: "big-elephant", rows: async () => [row()], deliver, done });
    expect(await run()).toMatchObject({ delivered: 0, pending: 1 });
    expect(await run()).toMatchObject({ delivered: 1 });
    expect(await run()).toMatchObject({ delivered: 0 });
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it("una solicitud que falla no bloquea a las demás", async () => {
    const deliver = vi.fn(async (c: CapturedLead) => (c.leadId === 9 ? ("retry" as const) : ("delivered" as const)));
    const r = await syncCentralLeads({ tenantId: "big-elephant", operator: "big-elephant", rows: async () => [row({ id: 9 }), row({ id: 8 })], deliver, done: new Set() });
    expect(r).toMatchObject({ delivered: 1, pending: 1 });
  });

  it("no manda el correo inventado si hay teléfono", () => {
    expect(toCapturedLead("big-elephant", row())).toMatchObject({ email: null, phone: "+34600000001", conversation: "Conversación de Reception AI #3 (llamada abc)" });
    expect(toCapturedLead("big-elephant", row({ phone: null })).email).toBe("recepcion-1@sin-email.invalid");
  });
});

describe("Alta en el CRM central", () => {
  it("crea lead y solicitud con origen visible, datos y referencia; repetir no crea nada", async () => {
    const { store, service, onCreated } = setup();
    const a = await service.receive(captured());
    const b = await service.receive(captured());
    expect([a.outcome, b.outcome]).toEqual(["created", "replayed"]);
    const leads = await store.list("leads");
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: "Recepcionista IA · Teléfono", name: "Cliente Sintético", phone: "+34600000001", email: null, status: "new" });
    const requests = await store.list("leadRequests");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ type: "contact", status: "pending", sourcePage: "Recepcionista IA · Teléfono", createdAt: AT, marketingConsent: false });
    expect(requests[0].message).toContain("Elephant Core");
    expect(requests[0].message).toContain("Conversación de Reception AI #3");
    await new Promise((r) => setImmediate(r));
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("los datos dados llegan en el texto de la solicitud aunque el lead ya exista, sin cambiar su ficha", async () => {
    const { store, crm, service } = setup();
    await crm.createLead({ name: "Nombre del equipo", email: "equipo@cliente.example", phone: "600 000 001" }, "ana");
    const message = "[Recepcionista IA · llamada] Presupuesto: Precio · Datos de contacto: Ana Prueba, +34600000001, ana@ejemplo.es";
    await service.receive(toCapturedLead("big-elephant", row({ message, phone: "+34600000001", email: "ana@ejemplo.es", name: "Ana Prueba" })));
    const leads = await store.list("leads");
    expect(leads.map((l) => [l.name, l.email])).toEqual([["Nombre del equipo", "equipo@cliente.example"]]);
    expect((await store.list("leadRequests"))[0].message).toContain("Ana Prueba, +34600000001, ana@ejemplo.es");
  });

  it("dos envíos simultáneos de la misma captura no duplican", async () => {
    const { store, service } = setup();
    await Promise.all([service.receive(captured()), service.receive(captured())]);
    expect(await store.list("leads")).toHaveLength(1);
    expect(await store.list("leadRequests")).toHaveLength(1);
  });

  it("otra llamada del mismo teléfono se añade al lead abierto sin sobrescribirlo", async () => {
    const { store, crm, service } = setup();
    const lead = await crm.createLead({ name: "Nombre del equipo", phone: "600 000 001" }, "ana");
    await service.receive(captured({ email: "cliente@example.invalid" }));
    const leads = await store.list("leads");
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ id: lead.id, name: "Nombre del equipo", phone: "600 000 001", email: "cliente@example.invalid" });
    expect((await store.list("leadRequests"))[0].leadId).toBe(lead.id);
  });

  it("recuperar lo antiguo no envía avisos", async () => {
    const { service, onCreated } = setup();
    await service.receive(captured({ capturedAt: AT - 72 * 3_600_000 }));
    await new Promise((r) => setImmediate(r));
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("sin correo ni teléfono se rechaza sin dejar restos", async () => {
    const { store, service } = setup();
    await expect(service.receive(captured({ phone: null }))).rejects.toMatchObject({ code: "invalid_input" });
    expect(await store.list("leadRequests")).toHaveLength(0);
  });
});
