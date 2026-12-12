import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { SmsService } from "./sms";
import { HOLDER, makeKit } from "./testkit";

async function kit(o: Parameters<typeof makeKit>[0] = {}) {
  const k = makeKit(o);
  k.sim.scenario.registration = "created";
  const n = new NumbersService(k.deps);
  await n.registerAccount(HOLDER);
  // móvil con SMS entrantes y fijo solo de voz
  k.sim.scenario.orderOutcome = "active";
  await n.orderNumber({ directionId: "3003", numberId: "sim-34600000031", e164: "+34600000031", actor: 1, receiveSms: true, documentsGroupId: "g1" });
  await n.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, n, sms: new SmsService(k.deps) };
}

describe("Elephant SMS", () => {
  it("solo ofrece como remitente los números con envío de SMS; la bandeja existe solo con recepción", async () => {
    const { sms } = await kit();
    expect((await sms.senders()).map((s) => s.value)).toEqual(["+34600000031"]);
    expect(await sms.inboxAvailable()).toMatchObject({ available: true, numbers: ["+34600000031"] });
  });
  it("un número solo de voz no da bandeja de entrada", async () => {
    const k = makeKit();
    k.sim.scenario.registration = "created";
    const n = new NumbersService(k.deps);
    await n.registerAccount(HOLDER);
    await n.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
    const r = await new SmsService(k.deps).inboxAvailable();
    expect(r.available).toBe(false);
    expect(r.reason).toMatch(/móviles/);
  });
  it("«aceptado» queda en sent (nunca «entregado»); el destino denegado queda failed con su motivo", async () => {
    const { sms, sim } = await kit();
    sim.scenario.smsDenied.add("34699000999");
    await sms.send({ sender: "+34600000031", recipients: ["+34699000111", "+34 699 000 999", "+34699000111"], text: "Hola", actor: 1 });
    const h = await sms.history({});
    expect(h.map((m) => [m.recipient, m.status]).sort()).toEqual([["+34699000111", "sent"], ["+34699000999", "failed"]]);
    expect(h.find((m) => m.status === "failed")!.error).toMatch(/Destino/);
    expect(h.some((m) => m.status === ("delivered" as never))).toBe(false);
  });
  it("valida remitente, destinatarios y longitud; el modo live cerrado no envía", async () => {
    const { sms } = await kit();
    await expect(sms.send({ sender: "+34910000011", recipients: ["+34699000111"], text: "x", actor: 1 })).rejects.toThrow(/remitente/);
    await expect(sms.send({ sender: "+34600000031", recipients: ["123"], text: "x", actor: 1 })).rejects.toThrow(/no es válido/);
    await expect(sms.send({ sender: "+34600000031", recipients: ["+34699000111"], text: "x".repeat(1601), actor: 1 })).rejects.toThrow(/1600/);
    const live = await kit({ mode: "live", realActionsOpen: true });
    live.flags.open = false;
    await expect(live.sms.send({ sender: "+34600000031", recipients: ["+34699000111"], text: "x", actor: 1 })).rejects.toThrow(/cerrado/);
  });
  it("SMS entrante: se guarda una vez aunque el aviso se repita; el destinado a otro número se ignora", async () => {
    const { sms } = await kit();
    const body = { event: "SMS", result: { caller_id: "34699000111", caller_did: "34600000031", text: "Hola" } };
    expect(await sms.handleInbound(body)).toBe("applied");
    expect(await sms.handleInbound(body)).toBe("duplicate");
    expect(await sms.handleInbound({ event: "SMS", result: { caller_id: "1", caller_did: "34910000011", text: "x" } })).toBe("foreign");
    expect(await sms.handleInbound({ event: "SMS", result: { caller_id: "1", caller_did: "9999", text: "x" } })).toBe("foreign");
    expect((await sms.history({ direction: "in" })).map((m) => m.body)).toEqual(["Hola"]);
  });
  it("plantillas: se guardan, se actualizan por nombre y se borran", async () => {
    const { sms } = await kit();
    await sms.saveTemplate("Recordatorio", "Te esperamos mañana");
    await sms.saveTemplate("Recordatorio", "Te esperamos hoy");
    expect(await sms.templates()).toMatchObject([{ name: "Recordatorio", body: "Te esperamos hoy" }]);
    await sms.deleteTemplate((await sms.templates())[0].id);
    expect(await sms.templates()).toHaveLength(0);
    await expect(sms.saveTemplate("", "x")).rejects.toThrow();
  });
});
