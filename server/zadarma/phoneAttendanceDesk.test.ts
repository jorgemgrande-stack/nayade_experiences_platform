/**
 * Identificación humano/IA en el historial telefónico, con avisos de la centralita simulados (sin llamadas reales).
 * Cubre el escenario: suenan 100 y 101 → sin respuesta → derivación a la 103 (Elea) → respuesta o fallo.
 */
import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { PhoneDeskService } from "./phoneDesk";
import { callEvent, HOLDER, makeKit } from "./testkit";

const DID = "34910000011";
const ev = (e: string, id: string, extra: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: "34600111222", called_did: DID, ...extra });

async function kit(aiLinked?: (keys: string[]) => Promise<Set<string>>) {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  const deps = { ...k.deps, aiLinkedCalls: aiLinked };
  return { calls: new CallsService(k.deps), desk: new PhoneDeskService(deps), k };
}
const att = async (desk: PhoneDeskService, key: string) => (await desk.history({})).rows.find((r) => r.key === key)!.attendance;

describe("historial: quién atendió", () => {
  it("persona: suenan 100 y 101, contesta la 101", async () => {
    const { desk, calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "h1"));
    await calls.handle(ev("NOTIFY_INTERNAL", "h1", { internal: "100" }));
    await calls.handle(ev("NOTIFY_INTERNAL", "h1", { internal: "101" }));
    await calls.handle(ev("NOTIFY_ANSWER", "h1", { internal: "101", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "h1", { internal: "101", duration: 30, disposition: "answered" }));
    expect(await att(desk, "h1")).toMatchObject({ kind: "human", extension: "101", confirmation: "provider" });
  });

  it("Elea sin vínculo: consta la extensión 103, NO se afirma conversación de IA", async () => {
    const { desk, calls } = await kit(async () => new Set());
    await calls.handle(ev("NOTIFY_START", "e1"));
    await calls.handle(ev("NOTIFY_ANSWER", "e1", { internal: "103", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "e1", { internal: "103", duration: 60, disposition: "answered" }));
    expect(await att(desk, "e1")).toMatchObject({ kind: "ai", extension: "103", confirmation: "extension_only" });
  });

  it("Elea con vínculo firme: confirmada; el vínculo de OTRA llamada no cuenta", async () => {
    const { desk, calls } = await kit(async (keys) => new Set(keys.filter((x) => x === "e2")));
    for (const id of ["e2", "e3"]) {
      await calls.handle(ev("NOTIFY_START", id));
      await calls.handle(ev("NOTIFY_ANSWER", id, { internal: "103", destination: DID }));
      await calls.handle(ev("NOTIFY_END", id, { internal: "103", duration: 40, disposition: "answered" }));
    }
    expect((await att(desk, "e2")).confirmation).toBe("vapi_linked");
    expect((await att(desk, "e3")).confirmation).toBe("extension_only");
  });

  it("si Reception AI falla o no existe, el historial sigue y no se afirma nada de más", async () => {
    const boom = await kit(async () => { throw new Error("db caída"); });
    await boom.calls.handle(ev("NOTIFY_START", "e4"));
    await boom.calls.handle(ev("NOTIFY_ANSWER", "e4", { internal: "103", destination: DID }));
    await boom.calls.handle(ev("NOTIFY_END", "e4", { internal: "103", duration: 10, disposition: "answered" }));
    expect(await att(boom.desk, "e4")).toMatchObject({ kind: "ai", confirmation: "extension_only" });
    const none = await kit(undefined);
    await none.calls.handle(ev("NOTIFY_START", "e5"));
    await none.calls.handle(ev("NOTIFY_ANSWER", "e5", { internal: "103", destination: DID }));
    await none.calls.handle(ev("NOTIFY_END", "e5", { internal: "103", duration: 10, disposition: "answered" }));
    expect((await att(none.desk, "e5")).confirmation).toBe("extension_only");
  });

  it("perdida, cancelada, rechazada y desvío fallido se distinguen", async () => {
    const { desk, calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "m1"));
    await calls.handle(ev("NOTIFY_END", "m1", { internal: "100", duration: 0, disposition: "no answer" }));
    await calls.handle(ev("NOTIFY_START", "c1"));
    await calls.handle(ev("NOTIFY_END", "c1", { internal: "100", duration: 0, disposition: "cancel" }));
    await calls.handle(ev("NOTIFY_START", "r1"));
    await calls.handle(ev("NOTIFY_END", "r1", { internal: "100", duration: 0, disposition: "busy" }));
    await calls.handle(ev("NOTIFY_START", "f1"));
    await calls.handle(ev("NOTIFY_INTERNAL", "f1", { internal: "100" }));
    await calls.handle(ev("NOTIFY_INTERNAL", "f1", { internal: "101" }));
    await calls.handle(ev("NOTIFY_INTERNAL", "f1", { internal: "103" }));
    await calls.handle(ev("NOTIFY_END", "f1", { internal: "103", duration: 0, disposition: "no answer" }));
    expect((await att(desk, "m1")).kind).toBe("missed");
    expect((await att(desk, "c1")).kind).toBe("cancelled");
    expect((await att(desk, "r1")).kind).toBe("rejected");
    expect(await att(desk, "f1")).toMatchObject({ kind: "forward_failed", extension: "103", ringedExtensions: ["100", "101", "103"] });
  });

  it("la atribución no depende de la hora ni del número: dos llamadas del mismo número siguen cada una su propia evidencia", async () => {
    const { desk, calls } = await kit(async () => new Set());
    await calls.handle(ev("NOTIFY_START", "p1"));
    await calls.handle(ev("NOTIFY_ANSWER", "p1", { internal: "100", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "p1", { internal: "100", duration: 20, disposition: "answered" }));
    await calls.handle(ev("NOTIFY_START", "p2"));
    await calls.handle(ev("NOTIFY_ANSWER", "p2", { internal: "103", destination: DID }));
    await calls.handle(ev("NOTIFY_END", "p2", { internal: "103", duration: 20, disposition: "answered" }));
    expect((await att(desk, "p1")).kind).toBe("human");
    expect((await att(desk, "p2")).kind).toBe("ai");
  });
});
