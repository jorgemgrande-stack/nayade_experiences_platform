import { describe, expect, it } from "vitest";
import { decideUsage, resolveUsage, type UsageState } from "../../shared/zadarmaCallUsage";
import { CallUsageService } from "./callUsage";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";

const DID = "34910000011";
const ok = (seconds: number, version: number | null = null): UsageState => ({ seconds, version, status: "ok", conflictSeconds: null, conflictVersion: null });

describe("decisión de consumo de una llamada (pura)", () => {
  it("primera observación: cuenta la llamada y sus segundos", () => {
    expect(decideUsage(null, { seconds: 60, version: null })).toMatchObject({ outcome: "first", deltaSeconds: 60, deltaCalls: 1 });
  });
  it("misma cifra: confirmación, no cambia nada (con o sin versión)", () => {
    expect(decideUsage(ok(60), { seconds: 60, version: null })).toMatchObject({ outcome: "same", deltaSeconds: 0, deltaCalls: 0 });
    expect(decideUsage(ok(60, 1), { seconds: 60, version: 2 })).toMatchObject({ outcome: "same", deltaSeconds: 0, next: { version: 2 } });
  });
  it("corrección al alza y a la baja solo con versión posterior fiable", () => {
    expect(decideUsage(ok(60, 1), { seconds: 90, version: 2 })).toMatchObject({ outcome: "raised", deltaSeconds: 30, next: { seconds: 90, version: 2, status: "ok" } });
    expect(decideUsage(ok(90, 2), { seconds: 45, version: 3 })).toMatchObject({ outcome: "lowered", deltaSeconds: -45, deltaCalls: 0 });
  });
  it("versión anterior a la vigente: se ignora; misma versión con otra cifra: conflicto", () => {
    expect(decideUsage(ok(90, 3), { seconds: 10, version: 2 })).toMatchObject({ outcome: "stale", deltaSeconds: 0, next: { seconds: 90 } });
    expect(decideUsage(ok(90, 3), { seconds: 10, version: 3 })).toMatchObject({ outcome: "conflict", deltaSeconds: 0, next: { seconds: 90, status: "conflict", conflictSeconds: 10, conflictVersion: 3 } });
  });
  it("sin orden fiable (falta la versión en algún lado) y cifra distinta: conflicto, el consumo no cambia ni al alza ni a la baja", () => {
    for (const [cur, obs] of [[ok(60), { seconds: 120, version: null }], [ok(120), { seconds: 60, version: null }], [ok(60, 1), { seconds: 120, version: null }], [ok(60), { seconds: 120, version: 5 }]] as const) {
      const d = decideUsage(cur, obs);
      expect(d.outcome).toBe("conflict");
      expect(d.deltaSeconds).toBe(0);
      expect(d.next.seconds).toBe(cur.seconds);
      expect(d.next.conflictSeconds).toBe(obs.seconds);
    }
  });
  it("un conflicto abierto lo cierra una versión posterior a todas las vistas; una antigua se ignora", () => {
    const open = decideUsage(ok(60, 4), { seconds: 90, version: 4 }).next;
    expect(open.status).toBe("conflict");
    expect(decideUsage(open, { seconds: 70, version: 4 })).toMatchObject({ outcome: "stale" });
    expect(decideUsage(open, { seconds: 70, version: 5 })).toMatchObject({ outcome: "resolved", deltaSeconds: 10, next: { seconds: 70, version: 5, status: "ok", conflictSeconds: null } });
  });
  it("la revisión humana: conservar la cifra vigente o adoptar la candidata", () => {
    const open = decideUsage(ok(60), { seconds: 120, version: null }).next;
    expect(resolveUsage(open, "accepted")).toMatchObject({ outcome: "resolved", deltaSeconds: 0, next: { seconds: 60, status: "ok" } });
    expect(resolveUsage(open, "candidate")).toMatchObject({ outcome: "resolved", deltaSeconds: 60, next: { seconds: 120, status: "ok" } });
    expect(resolveUsage(ok(60), "candidate")).toMatchObject({ outcome: "same", deltaSeconds: 0 });
  });
  it("datos raros se normalizan: segundos negativos o no numéricos valen 0 y una versión inválida es «sin versión»", () => {
    expect(decideUsage(null, { seconds: -5, version: -1 }).next).toMatchObject({ seconds: 0, version: null });
    expect(decideUsage(null, { seconds: Number.NaN, version: Number.NaN }).next).toMatchObject({ seconds: 0, version: null });
  });
});

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { k, calls: new CallsService(k.deps), usage: new CallUsageService(k.deps) };
}
const end = (id: string, duration: number, extra: Record<string, unknown> = {}) => callEvent("NOTIFY_END", id, { caller_id: "34600111222", called_did: DID, duration, disposition: "answered", is_recorded: 0, ...extra });

describe("consumo de llamadas sobre el almacén (en memoria)", () => {
  it("el consumo se escribe con la llamada: una caída entre ambas lo deshace todo y el reintento queda registrado una sola vez", async () => {
    const { k, calls, usage } = await kit();
    k.store.failNextUsage = true;
    await expect(calls.handleDetailed(end("c1", 60))).rejects.toThrow();
    expect(await k.store.call("c1")).toBeNull(); // ni la llamada ni la huella quedaron
    expect(await k.store.callUsage("c1")).toBeNull();
    expect((await calls.handleDetailed(end("c1", 60))).outcome).toBe("applied"); // el reintento del proveedor se aplica
    expect((await calls.handleDetailed(end("c1", 60))).outcome).toBe("duplicate");
    expect((await usage.report()).totals).toMatchObject({ calls: 1, seconds: 60, openConflicts: 0 });
    expect(await usage.history("c1")).toHaveLength(1);
  });
  it("duplicados exactos y avisos simultáneos: una llamada, una cifra, un solo apunte en el historial", async () => {
    const { calls, usage } = await kit();
    await Promise.all(Array.from({ length: 6 }, () => calls.handleDetailed(end("c2", 60))));
    expect((await usage.report()).totals).toMatchObject({ calls: 1, seconds: 60 });
    expect((await usage.history("c2")).map((h) => h.outcome)).toEqual(["first"]);
  });
  it("correcciones con versión fiable: al alza, a la baja y una versión antigua que llega tarde se ignora, todo en el historial", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("c3", 60), { providerVersion: 1 });
    await calls.handleDetailed(end("c3", 120), { providerVersion: 2 });
    expect((await usage.report()).totals.seconds).toBe(120);
    await calls.handleDetailed(end("c3", 45), { providerVersion: 3 });
    expect((await usage.report()).totals.seconds).toBe(45);
    await calls.handleDetailed(end("c3", 999), { providerVersion: 2 }); // llega tarde: ya hay una posterior
    const t = (await usage.report()).totals;
    expect(t).toMatchObject({ calls: 1, seconds: 45, openConflicts: 0 });
    expect((await usage.history("c3")).map((h) => [h.outcome, h.deltaSeconds])).toEqual([["first", 60], ["raised", 60], ["lowered", -75], ["stale", 0]]);
    expect((await usage.reconcile()).integrity).toEqual([]);
  });
  it("eventos desordenados: el fin antes que el inicio, y un inicio posterior, no cambian el consumo", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("c4", 90));
    await calls.handleDetailed(callEvent("NOTIFY_START", "c4", { caller_id: "34600111222", called_did: DID }));
    await calls.handleDetailed(callEvent("NOTIFY_ANSWER", "c4", { caller_id: "34600111222", destination: DID }));
    expect((await usage.report()).totals).toMatchObject({ calls: 1, seconds: 90 });
  });
  it("sin orden fiable: dos cifras distintas dejan un conflicto abierto con ambas, sin inventar el consumo", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("c5", 60));
    const second = await calls.handleDetailed(end("c5", 120));
    expect(second.billable).toEqual({ newCall: false, extraSeconds: 0 });
    const r = await usage.report();
    expect(r.totals).toMatchObject({ calls: 1, seconds: 60, openConflicts: 1, conflictCalls: ["c5"] });
    expect(r.conflicts).toEqual([{ callKey: "c5", acceptedSeconds: 60, candidateSeconds: 120, acceptedVersion: null, candidateVersion: null }]);
  });
  it("la revisión cierra el conflicto con quién decidió; una versión fiable posterior también lo cierra", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("c6", 60));
    await calls.handleDetailed(end("c6", 120));
    const [view] = await usage.conflicts();
    await usage.resolve({ callKey: "c6", choose: "candidate", reason: "Confirmado con el extracto del proveedor", expectedRevision: view.revision, by: { id: 7, name: "Ana Ficticia" } });
    expect((await usage.report()).totals).toMatchObject({ seconds: 120, openConflicts: 0 });
    const h = await usage.history("c6");
    expect(h.at(-1)).toMatchObject({ source: "review", actor: 7, actorName: "Ana Ficticia", reason: "Confirmado con el extracto del proveedor", outcome: "resolved", deltaSeconds: 60 });
    await calls.handleDetailed(end("c7", 30));
    await calls.handleDetailed(end("c7", 50));
    await calls.handleDetailed(end("c7", 40), { providerVersion: 9 });
    expect((await usage.report()).totals).toMatchObject({ seconds: 160, openConflicts: 0 });
    await expect(usage.resolve({ callKey: "nope", choose: "accepted", reason: "motivo suficiente", expectedRevision: 0, by: { id: 1, name: null } })).rejects.toMatchObject({ code: "not_found" });
  });
  it("llamada no contestada: cuenta la llamada con 0 segundos", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("c8", 0, { disposition: "no answer" }));
    expect((await usage.report()).totals).toMatchObject({ calls: 1, seconds: 0 });
  });
  it("aislamiento: el mismo identificador de llamada en dos empresas son dos consumos independientes", async () => {
    const a = await kit();
    const b = await kit();
    await a.calls.handleDetailed(end("same", 60));
    await b.calls.handleDetailed(end("same", 600));
    expect((await a.usage.report()).totals.seconds).toBe(60);
    expect((await b.usage.report()).totals.seconds).toBe(600);
  });
  it("reconciliación: rellena lo anterior, es idempotente, detecta una cifra manipulada y solo informa de la deriva del contador", async () => {
    const { k, calls, usage } = await kit();
    // Llamadas guardadas antes de existir el registro de consumo (solo la fila de la llamada)
    await k.store.applyCall("old1", "in", { state: "ended", durationSeconds: 75, disposition: "answered" });
    await k.store.applyCall("old2", "in", { state: "ended", durationSeconds: 20, disposition: "no answer" });
    await calls.handleDetailed(end("new1", 60));
    const first = await usage.reconcile({ counter: { calls: 4, seconds: 200 } });
    expect(first.backfilled).toBe(2);
    expect(first.totals).toMatchObject({ calls: 3, seconds: 135 });
    expect(first.drift).toEqual({ calls: 1, seconds: 65 });
    expect(first.integrity).toEqual([]);
    const second = await usage.reconcile();
    expect(second.backfilled).toBe(0);
    expect(second.totals).toEqual(first.totals);
    // Manipulación: la cifra vigente deja de coincidir con su historial
    k.store.usage.get("new1")!.seconds = 999;
    expect((await usage.reconcile()).integrity).toEqual([{ callKey: "new1", rowSeconds: 999, logSeconds: 60, callsLogged: 1 }]);
  });
  it("el periodo se calcula desde el registro: [from, to) por fecha de la llamada", async () => {
    const { k, usage } = await kit();
    for (const [key, at] of [["p1", "2026-12-10T10:00:00.000Z"], ["p2", "2026-12-20T10:00:00.000Z"]] as const) {
      await k.store.processCallEvent(`h-${key}`, key, "in", { state: "ended", startedAt: at, durationSeconds: 30, disposition: "answered" }, { seconds: 30, version: null });
    }
    expect((await usage.report({ from: "2026-12-01T00:00:00.000Z", to: "2026-12-15T00:00:00.000Z" })).totals).toMatchObject({ calls: 1, seconds: 30 });
    expect((await usage.report({ from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" })).totals).toMatchObject({ calls: 2, seconds: 60 });
  });
});

describe("revisión de discrepancias (la que ejecuta la interfaz)", () => {
  const who = { id: 3, name: "Marta Ficticia" };
  async function conflict() {
    const k = await kit();
    await k.calls.handleDetailed(end("r1", 60));
    await k.calls.handleDetailed(end("r1", 125));
    const [v] = await k.usage.conflicts();
    return { ...k, v };
  }
  it("muestra las dos lecturas con su procedencia y el rastro de la llamada", async () => {
    const { v } = await conflict();
    expect(v).toMatchObject({ callKey: "r1", accepted: { seconds: 60, source: "webhook" }, candidate: { seconds: 125, source: "webhook" } });
    expect(v.accepted.noticeRef).toMatch(/^[0-9a-f]{10}$/);
    expect(v.candidate.noticeRef).toMatch(/^[0-9a-f]{10}$/);
    expect(v.accepted.noticeRef).not.toBe(v.candidate.noticeRef);
    expect(v.history.map((h) => h.outcome)).toEqual(["first", "conflict"]);
  });
  it("el motivo es obligatorio (sin él no se resuelve ni se toca el consumo)", async () => {
    const { usage, v } = await conflict();
    for (const reason of ["", "   ", "corto"]) {
      await expect(usage.resolve({ callKey: "r1", choose: "candidate", reason, expectedRevision: v.revision, by: who })).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(usage.resolve({ callKey: "r1", choose: "candidate", reason: "x".repeat(501), expectedRevision: v.revision, by: who })).rejects.toMatchObject({ code: "invalid_input" });
    expect((await usage.report()).totals).toMatchObject({ seconds: 60, openConflicts: 1 });
  });
  it("al resolver queda el rastro: quién, motivo, decisión, antes y después; y la lista de conflictos se vacía", async () => {
    const { usage, v } = await conflict();
    await usage.resolve({ callKey: "r1", choose: "candidate", reason: "  El extracto del proveedor confirma 125 s  ", expectedRevision: v.revision, by: who });
    expect(await usage.conflicts()).toEqual([]);
    const [r] = await usage.reviews();
    expect(r).toMatchObject({ callKey: "r1", actor: 3, actorName: "Marta Ficticia", reason: "El extracto del proveedor confirma 125 s", outcome: "resolved", seconds: 125, deltaSeconds: 65, source: "review" });
    expect((await usage.report()).totals).toMatchObject({ seconds: 125, openConflicts: 0 });
  });
  it("conservar la cifra vigente también exige motivo y deja rastro sin cambiar el consumo", async () => {
    const { usage, v } = await conflict();
    await usage.resolve({ callKey: "r1", choose: "accepted", reason: "La segunda lectura era un reintento erróneo", expectedRevision: v.revision, by: who });
    expect((await usage.report()).totals).toMatchObject({ seconds: 60, openConflicts: 0 });
    expect((await usage.reviews())[0]).toMatchObject({ deltaSeconds: 0, seconds: 60 });
  });
  it("doble resolución: la segunda recibe «ya resuelto» y no se escribe nada más", async () => {
    const { usage, v } = await conflict();
    const req = (choose: "accepted" | "candidate") => usage.resolve({ callKey: "r1", choose, reason: "motivo de la decisión", expectedRevision: v.revision, by: who });
    const r = await Promise.allSettled([req("candidate"), req("accepted")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: { code: "conflict" } });
    expect(await usage.reviews()).toHaveLength(1);
  });
  it("si el conflicto cambió mientras se revisaba (otra lectura distinta), la resolución con la vista antigua se rechaza", async () => {
    const { calls, usage, v } = await conflict();
    await calls.handleDetailed(end("r1", 300)); // llega una tercera lectura: el conflicto es otro
    await expect(usage.resolve({ callKey: "r1", choose: "candidate", reason: "motivo de la decisión", expectedRevision: v.revision, by: who })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("cambió") });
    const [now] = await usage.conflicts();
    expect(now.candidate.seconds).toBe(300);
    expect(now.revision).toBeGreaterThan(v.revision);
    await usage.resolve({ callKey: "r1", choose: "candidate", reason: "motivo de la decisión", expectedRevision: now.revision, by: who });
    expect((await usage.report()).totals.seconds).toBe(300);
  });
  it("una llamada sin conflicto no se puede «resolver»", async () => {
    const { calls, usage } = await kit();
    await calls.handleDetailed(end("ok1", 40));
    await expect(usage.resolve({ callKey: "ok1", choose: "candidate", reason: "motivo de la decisión", expectedRevision: 0, by: who })).rejects.toMatchObject({ code: "conflict" });
  });
  it("aislamiento: los conflictos y las resoluciones de una empresa no se ven ni se pueden resolver desde otra", async () => {
    const a = await conflict();
    const b = await kit();
    expect(await b.usage.conflicts()).toEqual([]);
    await expect(b.usage.resolve({ callKey: "r1", choose: "candidate", reason: "motivo de la decisión", expectedRevision: a.v.revision, by: who })).rejects.toMatchObject({ code: "not_found" });
    expect((await a.usage.conflicts())).toHaveLength(1);
  });
});
