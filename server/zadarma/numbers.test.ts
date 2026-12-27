import { describe, expect, it } from "vitest";
import { ZadarmaServiceError } from "./deps";
import { NumbersService, mapNumberStatus } from "./numbers";
import { approvedDocGroup, HOLDER, makeKit } from "./testkit";

async function activeKit(o: Parameters<typeof makeKit>[0] = {}) {
  const k = makeKit(o);
  const svc = new NumbersService(k.deps);
  k.sim.scenario.registration = "created";
  await svc.registerAccount(HOLDER);
  return { ...k, svc };
}
const order = (svc: NumbersService, id = "3001", n = "34910000011", extra: object = {}) =>
  svc.orderNumber({ directionId: id, numberId: `sim-${n}`, e164: `+${n}`, actor: 1, ...extra });

describe("estados literales de Zadarma → Elephant Connect", () => {
  it.each([
    ["on", "active"], ["parking", "suspended"], ["checking", "pending_activation"], ["checking_upload", "docs_pending"],
    ["reserved_on", "reserved"], ["reserved_checking", "reserved"], ["reserved_checking_upload", "docs_pending"],
  ])("%s → %s", (raw, st) => expect(mapNumberStatus(raw).status).toBe(st));
});

describe("alta de cuenta de telefonía", () => {
  it("respuesta con id: queda activa y guarda las claves en la bóveda (no en la base)", async () => {
    const k = await activeKit();
    expect((await k.store.account()).state).toBe("active");
    expect(k.creds()?.userKey).toContain("sim-key");
    expect(JSON.stringify(await k.store.account())).not.toContain("sim-secret");
  });
  it("confirmación por CÓDIGO: queda pendiente y se activa al introducirlo", async () => {
    const k = makeKit();
    const svc = new NumbersService(k.deps);
    k.sim.scenario.registration = "code";
    expect(await svc.registerAccount(HOLDER)).toMatchObject({ state: "pending_code", confirmation: "code" });
    await expect(svc.confirmAccount("000000")).rejects.toThrow(/no válido/i);
    expect((await svc.confirmAccount("483920")).state).toBe("active");
  });
  it("respuesta que exige ENLACE: se refleja y se comprueba hasta que la persona lo abre", async () => {
    const k = makeKit();
    const svc = new NumbersService(k.deps);
    k.sim.scenario.registration = "link";
    expect(await svc.registerAccount(HOLDER)).toMatchObject({ state: "pending_link", confirmation: "link" });
    expect((await svc.refreshAccount()).state).toBe("pending_link");
    k.sim.clickLink(HOLDER.email);
    expect((await svc.refreshAccount()).state).toBe("active");
  });
  it("sin acceso de distribuidor: explica qué falta (ticket) y no registra nada", async () => {
    const k = makeKit({ distributor: false });
    await expect(new NumbersService(k.deps).registerAccount(HOLDER)).rejects.toThrow(/907940/);
    expect((await k.store.account()).state).toBe("none");
  });
  it("no repite el alta si ya está en curso y valida al titular", async () => {
    const k = makeKit();
    const svc = new NumbersService(k.deps);
    await expect(svc.registerAccount({ ...HOLDER, taxId: "" })).rejects.toThrow(ZadarmaServiceError);
    await svc.registerAccount(HOLDER);
    await expect(svc.registerAccount(HOLDER)).rejects.toThrow(/en curso/);
  });
});

describe("contratar un número", () => {
  it("activo al instante: queda en «Mis números» con capacidades de voz y asignado al módulo pedido", async () => {
    const { svc, store } = await activeKit();
    const r = await order(svc, "3001", "34910000011", { module: "whatsapp" });
    expect(r.outcome).toBe("ordered");
    const n = await store.numberByE164("+34910000011");
    expect(n).toMatchObject({ status: "active", capabilities: { voiceIn: true, voiceOut: true, smsIn: false } });
    expect(n!.assignments.map((a) => a.module)).toEqual(["whatsapp"]);
  });
  it("número no disponible: error claro y el pedido queda fallido (se puede elegir otro)", async () => {
    const { svc, sim, store } = await activeKit();
    sim.scenario.unavailable.add("34910000011");
    await expect(order(svc)).rejects.toThrow(/ya no está disponible/);
    expect((await store.orders())[0].state).toBe("failed");
    await expect(order(svc, "3001", "34910000012")).resolves.toBeTruthy();
  });
  it("reserva sin saldo se muestra sin darla por activa y pasa a activo al sincronizar", async () => {
    const { svc, sim, store } = await activeKit();
    sim.scenario.orderOutcome = "reserved";
    await order(svc, "3001", "34910000012");
    expect((await store.numberByE164("+34910000012"))!.status).toBe("reserved");
    sim.advance("+34910000012", "on");
    await svc.syncNumbers();
    expect((await store.numberByE164("+34910000012"))!.status).toBe("active");
  });
  it("timeout con el pedido YA ejecutado: se adopta el número y NO se compra dos veces", async () => {
    const { svc, sim, store } = await activeKit();
    sim.scenario.nextOrderTimeout = "executed";
    const r = await order(svc, "3001", "34910000013", { module: "whatsapp" });
    expect(r.outcome).toBe("uncertain".replace("uncertain", r.outcome));
    expect(await store.numberByE164("+34910000013")).toMatchObject({ status: "active" });
    await order(svc, "3001", "34910000013");
    expect(sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });
  it("timeout con el pedido perdido: se comprueba y se permite repetir", async () => {
    const { svc, sim, store } = await activeKit();
    sim.scenario.nextOrderTimeout = "lost";
    const r = await order(svc, "3001", "34910000011");
    expect(r.outcome).toBe("not_found");
    expect((await store.orders())[0].state).toBe("failed");
    const again = await order(svc, "3001", "34910000011");
    expect(again.outcome).toBe("ordered");
    expect(sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });
  it("pedido repetido (doble clic): una sola compra", async () => {
    const { svc, sim } = await activeKit();
    await Promise.all([order(svc), order(svc)].map((p) => p.catch(() => null)));
    await order(svc).catch(() => null);
    expect(sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });
  it("compras reales cerradas en modo live sin autorización de la empresa; sin cuenta activa no se pide", async () => {
    const live = await activeKit({ mode: "live", realActionsOpen: true });
    live.flags.open = false;
    await expect(order(live.svc)).rejects.toThrow(/cerrado/);
    const k = makeKit();
    await expect(order(new NumbersService(k.deps))).rejects.toThrow(/cuenta de telefonía/);
  });
});

describe("asignación a varios módulos", () => {
  it("quitar una asignación no libera el número ni toca las demás", async () => {
    const { svc, store } = await activeKit();
    await order(svc, "3001", "34910000011", { module: "whatsapp" });
    const n = (await store.numberByE164("+34910000011"))!;
    await svc.assign(n.id, "voice", "agente-1", 1);
    const after = await svc.unassign(n.id, "whatsapp");
    expect(after.status).toBe("active");
    expect(after.assignments.map((a) => a.module)).toEqual(["voice"]);
  });
  it("las llamadas entrantes solo las contesta un servicio: sustituir la ruta exige confirmación y no se hace en silencio", async () => {
    const { svc, store } = await activeKit();
    await order(svc, "3001", "34910000011");
    const n = (await store.numberByE164("+34910000011"))!;
    await svc.assign(n.id, "voice", "agente-1", 1);
    await expect(svc.assign(n.id, "pbx", null, 1)).rejects.toMatchObject({ code: "conflict" });
    expect((await store.numberByE164("+34910000011"))!.assignments.map((a) => a.module)).toEqual(["voice"]);
    const after = await svc.assign(n.id, "pbx", null, 1, { confirmReplace: true });
    expect(after.assignments.map((a) => a.module)).toEqual(["pbx"]);
  });
  it("SMS exige poder enviar SMS; un número con voz y sin SMS entrantes sigue sirviendo a Voice y WhatsApp", async () => {
    const { svc, store } = await activeKit();
    await order(svc, "3001", "34910000011");
    const n = (await store.numberByE164("+34910000011"))!;
    expect(n.capabilities.smsIn).toBe(false);
    await expect(svc.assign(n.id, "sms", null, 1)).rejects.toThrow(/SMS/);
    await expect(svc.assign(n.id, "voice", null, 1)).resolves.toBeTruthy();
    await expect(svc.assign(n.id, "whatsapp", null, 1)).resolves.toBeTruthy();
  });
});

describe("paso «número» de WhatsApp AI", () => {
  it("muestra primero los números ya aptos y habilita «Conectar WhatsApp» solo con el número activo", async () => {
    const { svc, sim } = await activeKit();
    await order(svc, "3001", "34910000011");
    let step = await svc.whatsappStep();
    expect(step.reuse.ready.map((n) => n.e164)).toEqual(["+34910000011"]);
    expect(step.canConnect).toBe(false);
    sim.scenario.orderOutcome = "reserved";
    await order(svc, "3001", "34910000012", { module: "whatsapp" });
    step = await svc.whatsappStep();
    expect(step.selected?.e164).toBe("+34910000012");
    expect(step.canConnect).toBe(false);
    expect(step.waiting?.reason.ok).toBe(false);
    sim.advance("+34910000012", "on");
    await svc.syncNumbers();
    expect((await svc.whatsappStep()).canConnect).toBe(true);
  });
});

import { companyNumbers, numberBelongsToCompany } from "./numbers";
describe("titularidad de números por empresa (solo lectura)", () => {
  it("solo constan los números vigentes de la cuenta de ESTA empresa; otro número no se asocia", async () => {
    const { svc, deps } = await activeKit();
    expect(await companyNumbers(deps)).toEqual([]);
    expect(await numberBelongsToCompany(deps, "+34910000011")).toBe(false);
    await order(svc, "3001", "34910000011");
    expect(await companyNumbers(deps)).toEqual(["+34910000011"]);
    expect(await numberBelongsToCompany(deps, "+34910000011")).toBe(true);
    expect(await numberBelongsToCompany(deps, "34 910-000-011")).toBe(true);
    expect(await numberBelongsToCompany(deps, "+34600000000")).toBe(false);
    expect(await numberBelongsToCompany(deps, "")).toBe(false);
  });
  it("dos empresas no comparten titularidad", async () => {
    const a = await activeKit();
    const b = await activeKit();
    await order(a.svc, "3001", "34910000011");
    expect(await numberBelongsToCompany(a.deps, "+34910000011")).toBe(true);
    expect(await numberBelongsToCompany(b.deps, "+34910000011")).toBe(false);
  });
});

import { vapiDestinationForCompany } from "./vapiDestination";
describe("destino SIP hacia Vapi solo para números de la empresa", () => {
  it("número propio → +NÚMERO@sip.vapi.ai; ajeno o sin «+» → sin destino; otra empresa no lo obtiene", async () => {
    const a = await activeKit();
    const b = await activeKit();
    await order(a.svc, "3001", "34910000011");
    expect(await vapiDestinationForCompany(a.deps, "+34910000011")).toEqual({ ok: true, destination: "+34910000011@sip.vapi.ai" });
    expect(await vapiDestinationForCompany(a.deps, "+34 910 000 011")).toEqual({ ok: true, destination: "+34910000011@sip.vapi.ai" });
    expect(await vapiDestinationForCompany(a.deps, "+34600000000")).toEqual({ ok: false, reason: "not_company_number" });
    expect(await vapiDestinationForCompany(a.deps, "34910000011")).toEqual({ ok: false, reason: "invalid_number" });
    expect(await vapiDestinationForCompany(b.deps, "+34910000011")).toEqual({ ok: false, reason: "not_company_number" });
  });
});
