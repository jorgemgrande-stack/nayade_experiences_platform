/**
 * Escenario telefónico definido, con avisos simulados (sin llamadas reales):
 *   entra la llamada → suenan 100 y 101 a la vez (20 s) → si nadie contesta pasa a la 103 (Elea, hasta 60 s) → registro unificado →
 *   identificación de quién atendió → seguimiento comercial cuando corresponde.
 * Incluye los fallos: Vapi no disponible, rechazo por autenticación, sin respuesta, desvío fallido, avisos duplicados y desordenados.
 */
import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { PhoneDeskService } from "./phoneDesk";
import { callEvent, HOLDER, makeKit } from "./testkit";

const DID = "34910000011";
const ev = (e: string, id: string, extra: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: "34600111222", called_did: DID, ...extra });
const end = (id: string, ext: string, disposition: string, duration = 0) => ev("NOTIFY_END", id, { internal: ext, disposition, duration });
const ring = (id: string, ...exts: string[]) => [ev("NOTIFY_START", id), ...exts.map((e) => ev("NOTIFY_INTERNAL", id, { internal: e }))];

async function kit(linked: string[] = []) {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  const desk = new PhoneDeskService({ ...k.deps, aiLinkedCalls: async (keys) => new Set(keys.filter((x) => linked.includes(x))) });
  return { calls: new CallsService(k.deps), desk, store: k.deps.store };
}
const only = async (desk: PhoneDeskService) => { const h = await desk.history({}); return { rows: h.rows, one: h.rows[0] }; };

describe("escenario: 100+101 → 103 (Elea)", () => {
  it("nadie en las dos primeras extensiones y Elea atiende: UN registro, atendida por Elea, sin pendiente de perdida", async () => {
    const { calls, desk, store } = await kit();
    for (const e of [...ring("s1", "100", "101"), end("s1", "100", "no answer"), end("s1", "101", "no answer"), ev("NOTIFY_INTERNAL", "s1", { internal: "103" }), ev("NOTIFY_ANSWER", "s1", { internal: "103", destination: DID }), end("s1", "103", "answered", 75)]) await calls.handle(e);
    const { rows, one } = await only(desk);
    expect(rows).toHaveLength(1);
    expect(one).toMatchObject({ key: "s1", answeredBy: "103", disposition: "answered", missed: false, result: "ai" });
    expect(one.extensions).toEqual(["100", "101", "103"]);
    expect(one.attendance).toMatchObject({ kind: "ai", extension: "103", confirmation: "extension_only", ringedExtensions: ["100", "101", "103"] });
    expect(await store.followups({ state: "pending" })).toHaveLength(0);
    // La llamada cuenta una sola vez y solo los segundos contestados
    const u = await store.callUsage("s1");
    expect(u).toMatchObject({ callKey: "s1", seconds: 75 });
  });

  it("con vínculo firme de Reception AI, la identificación pasa a «confirmada»", async () => {
    const { calls, desk } = await kit(["s2"]);
    for (const e of [...ring("s2", "100", "101", "103"), ev("NOTIFY_ANSWER", "s2", { internal: "103", destination: DID }), end("s2", "103", "answered", 40)]) await calls.handle(e);
    expect((await only(desk)).one.attendance.confirmation).toBe("vapi_linked");
  });

  it("una persona contesta dentro de los 20 s: la 103 no interviene y no consta como IA", async () => {
    const { calls, desk } = await kit(["s3"]);
    for (const e of [...ring("s3", "100", "101"), ev("NOTIFY_ANSWER", "s3", { internal: "101", destination: DID }), end("s3", "101", "answered", 30), end("s3", "100", "cancel")]) await calls.handle(e);
    const { one } = await only(desk);
    expect(one).toMatchObject({ answeredBy: "101", result: "answered" });
    expect(one.attendance).toMatchObject({ kind: "human", extension: "101", confirmation: "provider" });
  });

  it("desordenados y duplicados: el fin de la 100 llega después de que contestó la 103, y todo se repite", async () => {
    const { calls, desk } = await kit();
    const seq = [ev("NOTIFY_ANSWER", "s4", { internal: "103", destination: DID }), end("s4", "100", "no answer"), ...ring("s4", "100", "101", "103"), end("s4", "103", "answered", 20), end("s4", "101", "no answer")];
    for (const e of [...seq, ...seq]) await calls.handle(e);
    const { rows, one } = await only(desk);
    expect(rows).toHaveLength(1);
    expect(one).toMatchObject({ answeredBy: "103", disposition: "answered", missed: false });
  });
});

describe("escenario: fallos", () => {
  const FAILS: Array<[string, string]> = [
    ["Vapi no disponible (el destino SIP no responde)", "failed"],
    ["rechazo de autenticación en el destino (401)", "failed"],
    ["la 103 no contesta", "no answer"],
    ["la 103 comunica", "busy"],
  ];
  for (const [name, disposition] of FAILS) {
    it(`${name}: desvío fallido, UNA perdida con pendiente, sin atribuir nada a la IA`, async () => {
      const { calls, desk, store } = await kit(["f1"]);
      for (const e of [...ring("f1", "100", "101"), end("f1", "100", "no answer"), end("f1", "101", "no answer"), ev("NOTIFY_INTERNAL", "f1", { internal: "103" }), end("f1", "103", disposition)]) await calls.handle(e);
      const { rows, one } = await only(desk);
      expect(rows).toHaveLength(1);
      expect(one).toMatchObject({ answeredBy: null, missed: true, result: "missed" });
      expect(one.attendance).toMatchObject({ kind: "forward_failed", extension: "103", confirmation: "provider", detail: disposition });
      expect((await store.followups({ state: "pending" })).map((f) => [f.callKey, f.reason])).toEqual([["f1", "missed"]]);
      // Una conversación de IA vinculada a otra llamada no convierte esta en atendida por IA
      expect(one.attendance.kind).not.toBe("ai");
    });
  }

  it("el cliente cuelga antes de que conteste nadie: cancelada, y sigue siendo una llamada a revisar", async () => {
    const { calls, desk, store } = await kit();
    for (const e of [...ring("c1", "100", "101"), end("c1", "100", "cancel"), end("c1", "101", "cancel")]) await calls.handle(e);
    expect((await only(desk)).one.attendance.kind).toBe("cancelled");
    expect((await store.followups({ state: "pending" })).map((f) => f.callKey)).toEqual(["c1"]);
  });

  it("una perdida se cierra sola si luego consta que contestó alguien (aviso tardío), y la identificación lo refleja", async () => {
    const { calls, desk, store } = await kit();
    for (const e of [...ring("l1", "100", "101"), end("l1", "100", "no answer")]) await calls.handle(e);
    expect((await store.followups({ state: "pending" })).map((f) => f.callKey)).toEqual(["l1"]);
    for (const e of [ev("NOTIFY_ANSWER", "l1", { internal: "101", destination: DID }), end("l1", "101", "answered", 15)]) await calls.handle(e);
    expect(await store.followups({ state: "pending" })).toHaveLength(0);
    expect((await only(desk)).one.attendance).toMatchObject({ kind: "human", extension: "101" });
  });

  it("aislamiento: una llamada a un número que no es de la empresa no entra en el historial", async () => {
    const { calls, desk } = await kit();
    for (const e of [callEvent("NOTIFY_START", "x1", { caller_id: "34600111222", called_did: "34999999999" }), callEvent("NOTIFY_END", "x1", { caller_id: "34600111222", called_did: "34999999999", internal: "103", disposition: "answered", duration: 10 })]) await calls.handle(e);
    expect((await desk.history({})).rows).toHaveLength(0);
  });
});

describe("escenario: concurrencia, seguimiento y datos expuestos", () => {
  it("los avisos de la misma llamada llegan A LA VEZ y en cualquier orden: un registro, un consumo, mismo resultado", async () => {
    const { calls, desk, store } = await kit();
    const seq = [...ring("q1", "100", "101", "103"), ev("NOTIFY_ANSWER", "q1", { internal: "103", destination: DID }), end("q1", "100", "no answer"), end("q1", "101", "no answer"), end("q1", "103", "answered", 33)];
    await Promise.all([...seq, ...seq].reverse().map((e) => calls.handle(e)));
    const { rows, one } = await only(desk);
    expect(rows).toHaveLength(1);
    expect(one.attendance).toMatchObject({ kind: "ai", extension: "103" });
    expect(await store.callUsage("q1")).toMatchObject({ seconds: 33 });
    expect(await store.followups({ state: "pending" })).toHaveLength(0);
  });

  it("el pendiente «ai» se abre una sola vez aunque se pida a la vez, y no pisa el de otra llamada", async () => {
    const { calls, store } = await kit();
    for (const id of ["a1", "a2"]) for (const e of [...ring(id, "103"), ev("NOTIFY_ANSWER", id, { internal: "103", destination: DID }), end(id, "103", "answered", 20)]) await calls.handle(e);
    await Promise.all([1, 2, 3, 4].map(() => store.ensureFollowup("a1", "ai")));
    const f = await store.followups({ state: "pending" });
    expect(f.map((x) => [x.callKey, x.reason])).toEqual([["a1", "ai"]]);
  });

  it("el historial no expone credenciales ni el destino de Vapi: solo extensión, nombre y motivo", async () => {
    const { calls, desk } = await kit();
    for (const e of [...ring("z1", "100", "103"), ev("NOTIFY_ANSWER", "z1", { internal: "103", destination: DID }), end("z1", "103", "answered", 12)]) await calls.handle(e);
    const dump = JSON.stringify((await desk.history({})).rows);
    expect(dump).not.toMatch(/sip\.vapi\.ai|password|secret|authPassword|credentialId/i);
    expect(Object.keys((await only(desk)).one.attendance).sort()).toEqual(["confirmation", "detail", "extension", "extensionName", "kind", "ringedExtensions"]);
  });
});
