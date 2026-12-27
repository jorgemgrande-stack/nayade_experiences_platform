import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { PhoneDeskService, startOfLocalDay } from "./phoneDesk";
import { callEvent, HOLDER, makeKit } from "./testkit";

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, calls: new CallsService(k.deps), desk: new PhoneDeskService(k.deps) };
}
const DID = "34910000011";
const ev = (e: string, id: string, extra: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: "34600111222", called_did: DID, ...extra });

describe("puesto de trabajo: estados vacíos honestos", () => {
  it("sin ningún aviso recibido: «esperando el primer aviso», no «sin llamadas»", async () => {
    const { desk } = await kit();
    expect((await desk.overview()).sync.state).toBe("waiting_first_event");
    expect((await desk.history({})).sync.state).toBe("waiting_first_event");
  });
  it("con avisos pero filtro sin resultados: lo dice", async () => {
    const { desk, calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "a"));
    expect((await desk.history({ direction: "out" })).sync.state).toBe("no_results_for_filters");
  });
});

describe("puesto de trabajo: resumen y pendientes", () => {
  it("cuenta hoy: recibidas, perdidas, atendidas por Elea y pendientes; abrir el pendiente no lo resuelve", async () => {
    const { desk, calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "m1"));
    await calls.handle(ev("NOTIFY_END", "m1", { internal: "100", duration: 0, disposition: "no answer" }));
    await calls.handle(ev("NOTIFY_START", "h1"));
    await calls.handle(ev("NOTIFY_ANSWER", "h1", { internal: "101", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "h1", { internal: "101", duration: 30, disposition: "answered" }));
    await calls.handle(ev("NOTIFY_START", "e1"));
    await calls.handle(ev("NOTIFY_ANSWER", "e1", { internal: "103", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "e1", { internal: "103", duration: 60, disposition: "answered" }));
    const o = await desk.overview();
    expect(o.counts).toMatchObject({ received: 3, missed: 1, answeredByAi: 1, answered: 1, pendingCallbacks: 1 });
    expect(o.sync.state).toBe("ok");
    expect((await desk.pending()).map((c) => c.key)).toEqual(["m1"]);
    expect((await desk.pending()).map((c) => c.key)).toEqual(["m1"]);
    await desk.updateFollowup("m1", 7, { attempt: true });
    expect((await desk.pending())[0].followup).toMatchObject({ state: "pending", attempts: 1 });
    await desk.updateFollowup("m1", 7, { state: "resolved" });
    expect(await desk.pending()).toHaveLength(0);
    expect((await desk.pending("resolved"))[0].followup).toMatchObject({ resolvedBy: 7, autoResolved: false });
  });
  it("notas y filtro por resultado", async () => {
    const { desk, calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "n1"));
    await calls.handle(ev("NOTIFY_END", "n1", { internal: "100", duration: 0, disposition: "no answer" }));
    await desk.addNote("n1", 3, " Pidió presupuesto ");
    expect((await desk.notes("n1"))[0].body).toBe("Pidió presupuesto");
    await expect(desk.addNote("n1", 3, "  ")).rejects.toThrow();
    await expect(desk.addNote("nada", 3, "x")).rejects.toThrow();
    const h = await desk.history({ result: "missed" });
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].noteCount).toBe(1);
  });
  it("«hoy» respeta la zona y el cambio de horario", () => {
    // 30/03/2026 00:30 UTC en Madrid (CEST, +2) ya es 02:30 del 30/03: el día empieza a las 22:00 UTC del 29.
    expect(startOfLocalDay(new Date("2026-03-30T00:30:00Z"), "Europe/Madrid")).toBe("2026-03-29T22:00:00.000Z");
    // En invierno (+1): 25/12 empieza a las 23:00 UTC del 24.
    expect(startOfLocalDay(new Date("2026-12-25T09:00:00Z"), "Europe/Madrid")).toBe("2026-12-24T23:00:00.000Z");
  });
});

describe("aviso de llamada entrante por avisos oficiales", () => {
  const T = { call_start: "2026-12-12 10:59:30" }; // hora de Madrid = 09:59:30Z, 30 s antes del «ahora» de las pruebas
  it("suena a mi extensión: aparece; contestada o terminada: desaparece; sin extensión: nada", async () => {
    const { desk, calls, store } = await kit();
    await store.savePbxConfig({ webPhone: { enabled: true, extension: "100", userExtensions: { "5": "101" } } }, null);
    await calls.handle(ev("NOTIFY_START", "r1", T));
    await calls.handle(ev("NOTIFY_INTERNAL", "r1", { ...T, internal: "101" }));
    const mine = await desk.incoming(5);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ key: "r1", from: "34600111222", extension: "101", ringingFor: 30 });
    expect(await desk.incoming(7)).toHaveLength(0); // sin extensión propia: usa la general 100, a la que no suena
    await calls.handle(ev("NOTIFY_ANSWER", "r1", { ...T, internal: "100", destination: DID }));
    expect(await desk.incoming(5)).toHaveLength(0); // contestada en otro sitio
  });
  it("una llamada que lleva más de 90 s sonando sin noticias no deja el aviso colgado", async () => {
    const { desk, calls, store } = await kit();
    await store.savePbxConfig({ webPhone: { enabled: true, extension: "100", userExtensions: {} } }, null);
    await calls.handle(ev("NOTIFY_INTERNAL", "r2", { call_start: "2026-12-12 10:57:00", internal: "100" }));
    expect(await desk.incoming(1)).toHaveLength(0);
  });
});

describe("equipo y extensiones", () => {
  it("asigna personas, marca la mía, cuenta lo atendido hoy y nunca expone credenciales", async () => {
    const { desk, calls, store } = await kit();
    await store.savePbxConfig({ extensions: [{ number: "100", name: "Jorge" }, { number: "101", name: "iPhone" }, { number: "103", name: "Elea" }], webPhone: { enabled: true, extension: "100", userExtensions: { "5": "101" }, sipPassword: "SECRETO" } }, null);
    const T = { call_start: "2026-12-12 10:30:00" };
    await calls.handle(ev("NOTIFY_START", "t1", T));
    await calls.handle(ev("NOTIFY_ANSWER", "t1", { ...T, internal: "101", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "t1", { ...T, internal: "101", duration: 20, disposition: "answered" }));
    const t = await desk.team(5, [{ id: 5, name: "Ana" }]);
    expect(t.extensions.map((e) => e.number)).toEqual(["100", "101", "103"]);
    const e101 = t.extensions.find((e) => e.number === "101")!;
    expect(e101).toMatchObject({ mine: true, answeredToday: 1, people: [{ id: 5, name: "Ana" }], presence: "unknown", kind: "human" });
    expect(t.extensions.find((e) => e.number === "103")!.kind).toBe("ai");
    expect(JSON.stringify(t)).not.toContain("SECRETO");
  });
});

describe("primeros pasos y capacidades", () => {
  it("empresa recién conectada: pasos pendientes; con todo hecho, completo", async () => {
    const { desk, calls, store } = await kit();
    const s0 = await desk.setup();
    expect(s0.complete).toBe(false);
    expect(s0.steps.find((s) => s.id === "number")!.done).toBe(true);
    expect(s0.steps.find((s) => s.id === "testCall")!.done).toBe(false);
    await store.savePbxConfig({ extensions: [{ number: "100", name: "A" }], groups: [{ members: ["100"] }], webPhone: { enabled: true, extension: "100", userExtensions: {} } }, null);
    await calls.handle(ev("NOTIFY_START", "p1"));
    expect((await desk.setup()).complete).toBe(true);
  });
  it("las operaciones sin confirmar con el proveedor no se ofrecen", async () => {
    const { desk } = await kit();
    const o = await desk.overview();
    expect(o.capabilities.transferAttended).toBe("unverified");
    expect(o.capabilities.hold).not.toBe("yes");
    expect(o.capabilities.hangup).toBe("yes");
  });
});
