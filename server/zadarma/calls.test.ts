import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  const n = new NumbersService(k.deps);
  await n.registerAccount(HOLDER);
  await n.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, calls: new CallsService(k.deps) };
}
const DID = "34910000011";

describe("historial lógico de llamadas", () => {
  it("entrante por varias extensiones: un solo registro con las extensiones en orden, contestada por la última", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_START", "in1", { caller_id: "34600111222", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_INTERNAL", "in1", { caller_id: "34600111222", called_did: DID, internal: "100" }));
    await calls.handle(callEvent("NOTIFY_INTERNAL", "in1", { caller_id: "34600111222", called_did: DID, internal: "101" }));
    await calls.handle(callEvent("NOTIFY_ANSWER", "in1", { caller_id: "34600111222", destination: DID, internal: "101" }));
    await calls.handle(callEvent("NOTIFY_END", "in1", { caller_id: "34600111222", called_did: DID, internal: "101", duration: 42, disposition: "answered", is_recorded: 0 }));
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ direction: "in", state: "ended", extensions: ["100", "101"], durationSeconds: 42, disposition: "answered", missed: false });
  });
  it("avisos repetidos y fuera de orden no duplican ni retroceden", async () => {
    const { calls } = await kit();
    const end = callEvent("NOTIFY_END", "in2", { caller_id: "34600111222", called_did: DID, duration: 0, disposition: "no answer" });
    expect(await calls.handle(end)).toBe("applied");
    expect(await calls.handle(end)).toBe("duplicate");
    await calls.handle(callEvent("NOTIFY_START", "in2", { caller_id: "34600111222", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_ANSWER", "in2", { caller_id: "34600111222", destination: DID }));
    const [c] = await calls.list({});
    expect(c.state).toBe("ended");
    expect(c.direction).toBe("in");
    expect(c.from).toBe("34600111222");
    expect((await calls.list({})).length).toBe(1);
  });
  it("llamada perdida: entrante terminada sin contestar; aparece en el filtro de perdidas", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_START", "m1", { caller_id: "34600000001", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_END", "m1", { caller_id: "34600000001", called_did: DID, duration: 0, disposition: "no answer" }));
    await calls.handle(callEvent("NOTIFY_START", "ok1", { caller_id: "34600000002", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_END", "ok1", { caller_id: "34600000002", called_did: DID, duration: 10, disposition: "answered" }));
    expect((await calls.list({ missedOnly: true })).map((c) => c.key)).toEqual(["m1"]);
  });
  it("saliente: dirección y extensión; el aviso de respuesta llegado antes del inicio no deja la dirección mal", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_ANSWER", "o1", { caller_id: "100", destination: "34699000111", internal: "100" }));
    await calls.handle(callEvent("NOTIFY_OUT_START", "o1", { internal: "100", destination: "34699000111" }));
    await calls.handle(callEvent("NOTIFY_OUT_END", "o1", { internal: "100", destination: "34699000111", caller_id: DID, duration: 30, disposition: "answered" }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ direction: "out", state: "ended", to: "34699000111", durationSeconds: 30 });
  });
  it("la grabación llega después de colgar y se enlaza a la misma llamada", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_START", "r1", { caller_id: "34600000003", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_END", "r1", { caller_id: "34600000003", called_did: DID, duration: 60, disposition: "answered", is_recorded: 0 }));
    await expect(calls.recording("r1")).rejects.toThrow(/todavía no está lista/);
    await calls.handle(callEvent("NOTIFY_RECORD", "r1", { call_id_with_rec: "rec-9" }));
    expect((await calls.list({}))[0].hasRecording).toBe(true);
    expect((await calls.recording("r1")).links[0]).toContain("r1");
    await expect(calls.recording("otra-empresa")).rejects.toThrow(/no encontrada/);
  });
  it("ignora avisos de números que no son de la empresa y asocia el contacto cuando existe", async () => {
    const { calls, contacts } = await kit();
    expect(await calls.handle(callEvent("NOTIFY_START", "x1", { caller_id: "34600000009", called_did: "34999999999" }))).toBe("foreign");
    contacts.set("34600000004", { ref: "client:7", name: "Ana" });
    await calls.handle(callEvent("NOTIFY_START", "c1", { caller_id: "34600000004", called_did: DID }));
    expect((await calls.list({}))[0].contactRef).toBe("client:7");
  });
  it("llamada saliente real cerrada en modo live; en simulado se prepara", async () => {
    const live = makeKit({ mode: "live" });
    await expect(new CallsService(live.deps).place("100", "+34699000111")).rejects.toThrow(/cerradas/);
    const { calls } = await kit();
    await expect(calls.place("100", "+34699000111")).resolves.toBeTruthy();
    await expect(calls.place("100", "abc")).rejects.toThrow(/no válido/);
  });
});
