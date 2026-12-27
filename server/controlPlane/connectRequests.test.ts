/**
 * Registro central de solicitudes de Elephant Connect: duplicados, aislamiento entre empresas, recorrido con evidencia por
 * origen, avisos al cliente (SOLO con transporte simulado: nada sale) y canal firmado. Datos ficticios.
 */
import { describe, it, expect } from "vitest";
import { ConnectRequestError, ConnectRequestService, MemoryConnectRequestStore } from "./connectRequests";
import { centralJourney } from "../../shared/connectRequests";
import { CONNECT_NOTICE_KINDS, connectNoticeText } from "../../shared/connectNotices";
import { renderConnectNotice } from "../notifications/connectNotices";
import { PARTNER_AREA_URL } from "../../shared/zadarmaSocios";

const OPERATOR = "big-elephant";
type Sent = { tenantId: string | null; key: string; to: string; subject: string; text: string };

function build(o: { noticesOn?: boolean } = {}) {
  const sent: Sent[] = [];
  let t = 1_000;
  const svc = new ConnectRequestService({
    store: new MemoryConnectRequestStore(),
    operatorTenant: () => OPERATOR,
    now: () => ++t,
    notices: { enabled: () => !!o.noticesOn, send: async (tenantId, key, _cat, to, c) => void sent.push({ tenantId, key, to, subject: c.subject, text: c.text ?? c.html }) },
    panelUrl: async () => "https://panel.example.test/admin/atencion-comercial/telefonia",
  });
  return { svc, sent };
}
const ask = (svc: ConnectRequestService, tenantId = "empresa-a", locale: "es" | "de" = "es") => svc.submit({ tenantId, service: "telephony", locale, name: "Ana Prueba", email: "ana@example.test" });

describe("solicitudes: duplicados y aislamiento entre empresas", () => {
  it("una empresa no tiene dos solicitudes abiertas del mismo servicio; otra empresa sí tiene la suya", async () => {
    const { svc } = build();
    const a = await ask(svc);
    const again = await ask(svc);
    expect(a.created).toBe(true);
    expect(again).toEqual({ id: a.id, status: "requested", created: false });
    const b = await ask(svc, "empresa-b");
    expect(b.created).toBe(true);
    expect(b.id).not.toBe(a.id);
    expect((await svc.list({ tenantId: "empresa-a" })).map((r) => r.tenantId)).toEqual(["empresa-a"]);
    expect((await svc.list({})).length).toBe(2);
  });

  it("cerrada una solicitud, la empresa puede abrir otra; una cerrada no se reabre", async () => {
    const { svc } = build();
    const a = await ask(svc);
    await svc.setStatus(a.id, "cancelled", "operator:1");
    await expect(svc.setStatus(a.id, "in_progress", "operator:1")).rejects.toMatchObject({ code: "conflict" });
    const next = await ask(svc);
    expect(next.created).toBe(true);
    expect(next.id).not.toBe(a.id);
  });

  it("rechaza empresas y servicios no válidos", async () => {
    const { svc } = build();
    await expect(svc.submit({ tenantId: "../x", service: "telephony", locale: "es", name: null, email: null })).rejects.toBeInstanceOf(ConnectRequestError);
    await expect(svc.submit({ tenantId: "empresa-a", service: "otro" as never, locale: "es", name: null, email: null })).rejects.toBeInstanceOf(ConnectRequestError);
  });
});

describe("recorrido: API frente a confirmación manual", () => {
  it("los pasos de API no se pueden dar por hechos a mano y los manuales dejan quién y cuándo", async () => {
    const { svc } = build();
    const { id } = await ask(svc);
    await expect(svc.confirmStep(id, "recharge", "operator", "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(svc.confirmStep(id, "registration", "client", "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(svc.confirmStep(id, "number_registered", "client", "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    // Antes de que nadie lo confirme, los pasos de API aparecen como verificables por API y sin dato
    expect((await svc.detail(id)).steps.find((s) => s.id === "confirmation")).toMatchObject({ verification: "api", manualAllowed: false, known: false, state: "todo" });
    const v = await svc.confirmStep(id, "number_order", "client", "operator:2");
    const step = v.steps.find((s) => s.id === "number_order")!;
    expect(step).toMatchObject({ state: "done", evidence: "client", verification: "client", manualAllowed: true });
    await expect(svc.confirmStep(id, "number_order", "client", "operator:2")).rejects.toMatchObject({ code: "conflict" });
  });

  it("los hechos de la API mandan sobre lo anotado, y «no se pudo comprobar» nunca borra lo conocido", async () => {
    const { svc } = build();
    const { id } = await ask(svc);
    expect(await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: OPERATOR, facts: { registrationFiled: true, confirmed: true, funded: true } })).toBe(true);
    await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: OPERATOR, facts: { confirmed: null, funded: null } });
    const v = await svc.detail(id);
    expect(v.request.apiFacts).toMatchObject({ registrationFiled: true, confirmed: true, funded: true });
    expect(v.steps.filter((s) => s.state === "done").map((s) => [s.id, s.evidence])).toEqual([["request", "client"], ["registration", "api"], ["confirmation", "api"], ["recharge", "api"]]);
    expect(v.steps.find((s) => s.state === "current")?.id).toBe("number_order");
    await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: OPERATOR, facts: { funded: false } });
    expect((await svc.detail(id)).request.apiFacts.funded).toBe(false);
  });

  it("solo la empresa operadora comunica datos del proveedor y solo de empresas con solicitud abierta", async () => {
    const { svc } = build();
    const a = await ask(svc);
    await expect(svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: "empresa-b", facts: { confirmed: true } })).rejects.toMatchObject({ code: "forbidden" });
    expect(await svc.syncApi({ tenantId: "empresa-sin-solicitud", service: "telephony", by: OPERATOR, facts: { confirmed: true } })).toBe(false);
    expect((await svc.detail(a.id)).request.apiFacts).toEqual({});
  });

  it("cada empresa solo comunica lo que ve en su propia numeración, nunca datos del proveedor ni los de otra", async () => {
    const { svc } = build();
    const a = await ask(svc, "empresa-a");
    const b = await ask(svc, "empresa-b");
    expect(await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: "empresa-a", facts: { numberOrdered: true, numberActive: true } })).toBe(true);
    await expect(svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: "empresa-a", facts: { confirmed: true } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.syncApi({ tenantId: "empresa-b", service: "telephony", by: "empresa-a", facts: { numberActive: true } })).rejects.toMatchObject({ code: "forbidden" });
    expect((await svc.detail(a.id)).request.apiFacts).toEqual({ numberOrdered: true, numberActive: true });
    expect((await svc.detail(b.id)).request.apiFacts).toEqual({});
  });

  it("lo que nadie sabe queda sin dato; las comisiones constan como no disponibles y con acceso al área oficial", async () => {
    const { svc } = build();
    const { id } = await ask(svc);
    const v = await svc.detail(id);
    expect(v.steps.slice(1).every((s) => s.state !== "done" && s.evidence === null)).toBe(true);
    expect(v.commissions).toMatchObject({ available: false, officialAreaUrl: PARTNER_AREA_URL });
    expect(JSON.stringify(v)).not.toMatch(/commissionAmount|amountMinor|"commission":\s*\d/);
  });

  it("el recorrido puro distingue origen y deducciones", () => {
    const steps = centralJourney({ numberActive: true }, { registration: { by: "operator", at: 1, actor: "operator:1" } });
    const byId = Object.fromEntries(steps.map((s) => [s.id, s]));
    expect(byId.number_registered).toMatchObject({ state: "done", evidence: "api" });
    expect(byId.activation).toMatchObject({ state: "done", evidence: "api" });
    expect(byId.registration).toMatchObject({ state: "done", evidence: "operator" });
    // Deducido: la API vio el número activo, así que la cuenta estaba confirmada aunque nadie lo leyera
    expect(byId.confirmation).toMatchObject({ state: "done", known: true, evidence: null });
  });
});

describe("incidencias, acciones, responsable e historial", () => {
  it("anota, resuelve y deja historial; no admite textos vacíos ni demasiado largos", async () => {
    const { svc } = build();
    const { id } = await ask(svc);
    await svc.assign(id, "Vera Ventas", "operator:1");
    await svc.addItem(id, "incident", "El correo de Zadarma no llegó", "operator:1");
    const v = await svc.addItem(id, "action", "Llamar al cliente", "operator:1");
    expect(v.items.map((i) => [i.kind, i.resolved])).toEqual([["incident", false], ["action", false]]);
    await expect(svc.addItem(id, "action", "   ", "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(svc.addItem(id, "action", "x".repeat(501), "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    const r = await svc.resolveItem(id, v.items[0].id, "operator:1");
    expect(r.items[0].resolved).toBe(true);
    await expect(svc.resolveItem(id, v.items[0].id, "operator:1")).rejects.toMatchObject({ code: "not_found" });
    expect(r.request.assignee).toBe("Vera Ventas");
    expect(r.events.map((e) => e.action)).toEqual(expect.arrayContaining(["requested", "assignee", "item_added", "item_resolved"]));
    expect((await svc.list({}))[0].openItems).toBe(1);
  });

  it("no se puede tocar una solicitud de otra empresa por un identificador que no existe", async () => {
    const { svc } = build();
    await expect(svc.detail(999)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("avisos al cliente (transporte simulado: no sale nada real)", () => {
  it("con el interruptor apagado no se envía nada y el aviso queda pendiente", async () => {
    const { svc, sent } = build({ noticesOn: false });
    const { id } = await ask(svc);
    const v = await svc.confirmStep(id, "registration", "operator", "operator:1");
    expect(sent).toEqual([]);
    expect(v.events.some((e) => e.action === "notice_pending" && e.detail.kind === "registered")).toBe(true);
  });

  it("encendido: registro tramitado, instrucciones y siguientes pasos salen una sola vez, en el idioma de la solicitud", async () => {
    const { svc, sent } = build({ noticesOn: true });
    const es = await ask(svc, "empresa-a", "es");
    const de = await ask(svc, "empresa-b", "de");
    await svc.confirmStep(es.id, "registration", "operator", "operator:1");
    await svc.setStatus(es.id, "waiting_client", "operator:1");
    await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: OPERATOR, facts: { registrationFiled: true, numberActive: true } });
    await svc.confirmStep(de.id, "registration", "operator", "operator:1");
    expect(sent.map((s) => s.key)).toEqual([`connect:${es.id}:registered`, `connect:${es.id}:activation_instructions`, `connect:${es.id}:next_steps`, `connect:${de.id}:registered`]);
    expect(sent[0].subject).toBe(connectNoticeText("registered", "es").subject);
    expect(sent[3].subject).toBe(connectNoticeText("registered", "de").subject);
    // No se mezclan destinatarios ni empresas
    expect(new Set(sent.map((s) => s.tenantId))).toEqual(new Set(["empresa-a", "empresa-b"]));
    // Repetir hechos ya comunicados no reenvía nada
    await svc.syncApi({ tenantId: "empresa-a", service: "telephony", by: OPERATOR, facts: { registrationFiled: true, numberActive: true } });
    expect(sent.length).toBe(4);
  });

  it("un aviso pendiente se envía a mano una vez, y solo si estaba pendiente", async () => {
    let on = false;
    const sent: string[] = [];
    const svc = new ConnectRequestService({
      store: new MemoryConnectRequestStore(), operatorTenant: () => OPERATOR,
      notices: { enabled: () => on, send: async (_t, key) => void sent.push(key) },
    });
    const { id } = await ask(svc);
    await svc.confirmStep(id, "registration", "operator", "operator:1");
    await expect(svc.sendPendingNotice(id, "next_steps", "operator:1")).rejects.toMatchObject({ code: "not_found" });
    on = true;
    await svc.sendPendingNotice(id, "registered", "operator:1");
    expect(sent).toEqual([`connect:${id}:registered`]);
    await expect(svc.sendPendingNotice(id, "registered", "operator:1")).rejects.toMatchObject({ code: "conflict" });
  });

  it("sin destinatario no se envía y un fallo del transporte no rompe la gestión", async () => {
    const svc = new ConnectRequestService({ store: new MemoryConnectRequestStore(), operatorTenant: () => OPERATOR, notices: { enabled: () => true, send: async () => { throw new Error("transporte caído"); } } });
    const sinCorreo = await svc.submit({ tenantId: "empresa-a", service: "telephony", locale: "es", name: null, email: null });
    expect((await svc.confirmStep(sinCorreo.id, "registration", "operator", "operator:1")).events.some((e) => e.action === "notice_no_recipient")).toBe(true);
    const conCorreo = await ask(svc, "empresa-b");
    const v = await svc.confirmStep(conCorreo.id, "registration", "operator", "operator:1");
    expect(v.events.some((e) => e.action === "notice_failed")).toBe(true);
    expect(v.steps.find((s) => s.id === "registration")?.state).toBe("done");
  });

  it("los textos existen en español y alemán, sin marcas sueltas, y el correo se compone sin enviar", () => {
    for (const kind of CONNECT_NOTICE_KINDS) {
      for (const locale of ["es", "de"] as const) {
        const c = renderConnectNotice(kind, locale, { name: "Ana", panelUrl: "https://panel.example.test/admin" });
        expect(c.subject).toBe(connectNoticeText(kind, locale).subject);
        expect(c.html).not.toMatch(/undefined|\[object|\{\{/);
        expect(c.html).toContain("Ana");
      }
    }
    // Alemán y español son distintos y el aviso de instrucciones deja claro quién pide y paga el número
    expect(connectNoticeText("activation_instructions", "de").title).not.toBe(connectNoticeText("activation_instructions", "es").title);
    expect(JSON.stringify(connectNoticeText("activation_instructions", "es"))).toMatch(/usuario final/);
    expect(JSON.stringify(connectNoticeText("activation_instructions", "de"))).toMatch(/Endkunde/);
    // Sin importes ni comisiones en los textos
    expect(JSON.stringify([connectNoticeText("registered", "es"), connectNoticeText("next_steps", "de")])).not.toMatch(/€|EUR|comisi|Provision/);
  });
});
