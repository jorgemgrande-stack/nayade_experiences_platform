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
const FROM = "34600111222";
const ev = (e: string, id: string, extra: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: FROM, called_did: DID, ...extra });

describe("llamada de empresa consolidada: contestada prevalece", () => {
  it("100 no contesta, 101 contesta: una llamada, contestada, nunca perdida", async () => {
    const { calls, store } = await kit();
    await calls.handle(ev("NOTIFY_START", "c1"));
    await calls.handle(ev("NOTIFY_INTERNAL", "c1", { internal: "100" }));
    await calls.handle(ev("NOTIFY_INTERNAL", "c1", { internal: "101" }));
    await calls.handle(ev("NOTIFY_ANSWER", "c1", { internal: "101", destination: DID }));
    // La extensión que no contestó termina DESPUÉS con «no answer» y duración 0: no puede degradar el resultado.
    await calls.handle(ev("NOTIFY_END", "c1", { internal: "100", duration: 0, disposition: "no answer" }));
    await calls.handle(ev("NOTIFY_END", "c1", { internal: "101", duration: 37, disposition: "answered" }));
    await calls.handle(ev("NOTIFY_END", "c1", { internal: "100", duration: 0, disposition: "cancel" }));
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ disposition: "answered", durationSeconds: 37, answeredBy: "101", missed: false });
    expect(list[0].attempts).toEqual(expect.arrayContaining([{ extension: "100", outcome: "no answer" }, { extension: "101", outcome: "answered" }]));
    expect(await store.followups({})).toHaveLength(0);
  });
  it("el fin sin respuesta llega antes que la respuesta: al llegar la respuesta se corrige y el pendiente se cierra solo", async () => {
    const { calls, store } = await kit();
    await calls.handle(ev("NOTIFY_END", "c2", { internal: "100", duration: 0, disposition: "no answer" }));
    expect((await store.followups({ state: "pending" })).map((f) => f.callKey)).toEqual(["c2"]);
    await calls.handle(ev("NOTIFY_ANSWER", "c2", { internal: "101", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "c2", { internal: "101", duration: 12, disposition: "answered" }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ disposition: "answered", missed: false, answeredBy: "101" });
    const [f] = await store.followups({});
    expect(f).toMatchObject({ state: "resolved", autoResolved: true });
  });
  it("nadie contesta: perdida con un solo pendiente, idempotente ante avisos repetidos", async () => {
    const { calls, store } = await kit();
    const end = ev("NOTIFY_END", "c3", { internal: "100", duration: 0, disposition: "no answer" });
    await calls.handle(ev("NOTIFY_START", "c3"));
    await calls.handle(end);
    await calls.handle(end);
    await calls.handle(ev("NOTIFY_END", "c3", { internal: "101", duration: 0, disposition: "busy" }));
    const [c] = await calls.list({});
    expect(c.missed).toBe(true);
    expect(await store.followups({})).toHaveLength(1);
  });
  it("contestada por Elea (103) consta como contestada y no perdida", async () => {
    const { calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "c4"));
    await calls.handle(ev("NOTIFY_ANSWER", "c4", { internal: "103", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "c4", { internal: "103", duration: 90, disposition: "answered" }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ answeredBy: "103", missed: false, durationSeconds: 90 });
  });
  it("dos llamadas simultáneas del mismo número son registros distintos (por pbx_call_id)", async () => {
    const { calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "s1"));
    await calls.handle(ev("NOTIFY_START", "s2"));
    await calls.handle(ev("NOTIFY_END", "s1", { internal: "100", duration: 5, disposition: "answered" }));
    await calls.handle(ev("NOTIFY_END", "s2", { internal: "100", duration: 0, disposition: "no answer" }));
    const list = await calls.list({});
    expect(list).toHaveLength(2);
    expect(list.find((c) => c.key === "s1")!.missed).toBe(false);
    expect(list.find((c) => c.key === "s2")!.missed).toBe(true);
  });
  it("llamada entre extensiones: interna, nunca perdida ni pendiente", async () => {
    const { calls, store } = await kit();
    await calls.handle(callEvent("NOTIFY_START", "i1", { caller_id: "100", destination: "101" }));
    await calls.handle(callEvent("NOTIFY_END", "i1", { caller_id: "100", internal: "101", duration: 0, disposition: "no answer" }));
    const [c] = await calls.list({});
    expect(c.direction).toBe("internal");
    expect(c.missed).toBe(false);
    expect(await store.followups({})).toHaveLength(0);
  });
  it("eventStats distingue «no llega nada» de «no hay llamadas»", async () => {
    const { calls, store } = await kit();
    expect((await store.eventStats()).total).toBe(0);
    await calls.handle(ev("NOTIFY_START", "e1"));
    expect((await store.eventStats()).total).toBe(1);
  });
});

describe("llamadas internas no se miden", () => {
  it("una llamada entre extensiones no genera observación de consumo", async () => {
    const { calls, store } = await kit();
    await calls.handle(callEvent("NOTIFY_START", "i2", { caller_id: "100", destination: "101" }));
    await calls.handle(callEvent("NOTIFY_END", "i2", { caller_id: "100", internal: "101", duration: 30, disposition: "answered" }));
    expect((await store.call("i2"))!.direction).toBe("internal");
    expect([...(store as unknown as { usage: Map<string, unknown> }).usage.keys()]).not.toContain("i2");
  });
});

describe("llamada entre extensiones: interna, no externa", () => {
  it("101 llama a 100 y contesta: una sola llamada interna, sin consumo de telefonía externa", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_OUT_START", "i1", { internal: "101", caller_id: "101", destination: "100" }));
    await calls.handle(callEvent("NOTIFY_ANSWER", "i1", { internal: "100", caller_id: "101", destination: "100" }));
    const r = await calls.handleDetailed(callEvent("NOTIFY_OUT_END", "i1", { internal: "101", caller_id: "101", destination: "100", duration: 7, disposition: "answered" }));
    expect(r.billable).toBeNull();
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ direction: "internal", from: "101", to: "100", disposition: "answered", answeredBy: "100" });
  });
  it("101 cuelga antes de que conteste la 100: interna cancelada, nunca pendiente de devolver", async () => {
    const { calls, store } = await kit();
    await calls.handle(callEvent("NOTIFY_OUT_START", "i2", { internal: "101", caller_id: "101", destination: "100" }));
    await calls.handle(callEvent("NOTIFY_OUT_END", "i2", { internal: "101", caller_id: "101", destination: "100", duration: 0, disposition: "cancel" }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ direction: "internal", disposition: "cancel", missed: false });
    expect(await store.followups({})).toHaveLength(0);
  });
  it("una saliente a un número externo sigue siendo saliente", async () => {
    const { calls } = await kit();
    await calls.handle(callEvent("NOTIFY_OUT_START", "o9", { internal: "100", caller_id: "100", destination: "34699000111" }));
    const [c] = await calls.list({});
    expect(c.direction).toBe("out");
  });
});
