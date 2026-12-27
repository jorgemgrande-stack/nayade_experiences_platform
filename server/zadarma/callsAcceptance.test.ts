import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";

/**
 * Aceptación automatizada de la consolidación (respuesta oficial de Zadarma): un NOTIFY_END por CADA extensión que sonó, todos con
 * el mismo pbx_call_id; la que contesta trae «answered» y las demás «cancel». Basta un «answered» para que la llamada sea atendida.
 * No se asume orden ni reintentos: cada caso se prueba también al revés.
 */
async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, calls: new CallsService(k.deps) };
}
const DID = "34910000011";
const ev = (e: string, id: string, extra: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: "34600111222", called_did: DID, ...extra });
const end = (id: string, internal: string | undefined, disposition: string, duration = 0) => ev("NOTIFY_END", id, { ...(internal ? { internal } : {}), duration, disposition });
const ring = (id: string, ...exts: string[]) => [ev("NOTIFY_START", id), ...exts.map((x) => ev("NOTIFY_INTERNAL", id, { internal: x }))];
const run = async (calls: CallsService, events: Array<Record<string, unknown>>) => { for (const e of events) await calls.handle(e); };

describe("aceptación: una llamada de empresa por pbx_call_id", () => {
  const answered101 = (id: string) => [ev("NOTIFY_ANSWER", id, { internal: "101", destination: DID }), end(id, "101", "answered", 40)];
  it.each([
    ["100 cancel y 101 answered", (id: string) => [...ring(id, "100", "101"), ...answered101(id), end(id, "100", "cancel")]],
    ["100 answered y 101 cancel", (id: string) => [...ring(id, "100", "101"), ev("NOTIFY_ANSWER", id, { internal: "100", destination: DID }), end(id, "100", "answered", 40), end(id, "101", "cancel")]],
    ["los mismos eventos al revés (cancel antes que answered)", (id: string) => [end(id, "100", "cancel"), ...answered101(id).reverse(), ...ring(id, "100", "101")]],
    ["eventos duplicados", (id: string) => { const a = [...ring(id, "100", "101"), ...answered101(id), end(id, "100", "cancel")]; return [...a, ...a]; }],
  ])("%s: una sola llamada, contestada, sin pérdida ni pendiente", async (_n, mk) => {
    const { calls, store } = await kit();
    await run(calls, mk("a1"));
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ disposition: "answered", missed: false, technicalFailure: false });
    expect(list[0].answeredBy).toMatch(/^10[01]$/);
    expect(await store.followups({ state: "pending" })).toHaveLength(0);
    // Intentos individuales conservados.
    expect(list[0].attempts.map((x) => x.extension).sort()).toEqual(expect.arrayContaining(["100", "101"]));
  });

  it("el consumo de una llamada con varios avisos de fin se cuenta UNA vez", async () => {
    const { calls } = await kit();
    await calls.handle(ev("NOTIFY_START", "m1"));
    const a = await calls.handleDetailed(end("m1", "100", "cancel"));
    const b = await calls.handleDetailed(end("m1", "101", "answered", 40));
    const c = await calls.handleDetailed(end("m1", "101", "answered", 40)); // duplicado
    const calls1 = [a, b, c].filter((r) => r.billable?.newCall).length;
    expect(calls1).toBe(1);
    expect([a, b, c].reduce((n, r) => n + (r.billable?.extraSeconds ?? 0), 0)).toBe(40);
    expect(c.outcome).toBe("duplicate");
  });

  it("respuesta retrasada: el cancel abre un pendiente automático que se cierra solo al llegar la respuesta", async () => {
    const { calls, store } = await kit();
    await run(calls, [ev("NOTIFY_START", "d1"), end("d1", "100", "cancel")]);
    expect((await store.followups({ state: "pending" })).map((f) => f.callKey)).toEqual(["d1"]);
    await run(calls, [...ring("d1", "101"), ...answered101("d1")]);
    const [f] = await store.followups({});
    expect(f).toMatchObject({ state: "resolved", autoResolved: true });
    expect((await calls.list({}))[0]).toMatchObject({ disposition: "answered", missed: false });
  });

  it("un seguimiento ya gestionado por una persona NO se cierra solo aunque conste contestada después", async () => {
    const { calls, store } = await kit();
    await run(calls, [ev("NOTIFY_START", "g1"), end("g1", "100", "cancel")]);
    await store.updateFollowup("g1", { assignedTo: 7 });
    await run(calls, [...ring("g1", "101"), ...answered101("g1")]);
    const [f] = await store.followups({});
    expect(f).toMatchObject({ state: "pending", assignedTo: 7, autoResolved: false });
  });

  it("un seguimiento con intentos de devolución tampoco se cierra solo", async () => {
    const { calls, store } = await kit();
    await run(calls, [ev("NOTIFY_START", "g2"), end("g2", "100", "cancel")]);
    await store.updateFollowup("g2", { addAttempt: true, by: 7 });
    await run(calls, answered101("g2"));
    expect((await store.followups({}))[0]).toMatchObject({ state: "pending" });
  });
});

describe("aceptación: llamadas realmente perdidas y fallos técnicos", () => {
  it("100 y 101 sin respuesta: perdida comercial con un único pendiente", async () => {
    const { calls, store } = await kit();
    await run(calls, [...ring("p1", "100", "101"), end("p1", "100", "no answer"), end("p1", "101", "no answer"), end("p1", "101", "no answer")]);
    expect((await calls.list({}))[0]).toMatchObject({ missed: true, technicalFailure: false });
    expect(await store.followups({})).toHaveLength(1);
  });
  it("el cliente abandona antes de ser atendido (sin ninguna extensión que conteste): perdida", async () => {
    const { calls, store } = await kit();
    await run(calls, [ev("NOTIFY_START", "p2"), end("p2", undefined, "cancel")]);
    expect((await calls.list({}))[0]).toMatchObject({ missed: true });
    expect(await store.followups({})).toHaveLength(1);
  });
  it("extensiones ocupadas: perdida comercial", async () => {
    const { calls } = await kit();
    await run(calls, [...ring("p3", "100", "101"), end("p3", "100", "busy"), end("p3", "101", "busy")]);
    expect((await calls.list({}))[0]).toMatchObject({ missed: true });
  });
  it.each(["no money", "no limit", "no day limit", "line limit", "unallocated number"])("fallo de cuenta/línea «%s»: no es llamada comercial perdida, ni pendiente", async (disp) => {
    const { calls, store } = await kit();
    await run(calls, [ev("NOTIFY_START", "t1"), end("t1", undefined, disp)]);
    expect((await calls.list({}))[0]).toMatchObject({ missed: false, technicalFailure: true });
    expect(await store.followups({})).toHaveLength(0);
  });
  it("«failed» sin más información se trata como perdida (no se oculta un cliente por duda del proveedor)", async () => {
    const { calls } = await kit();
    await run(calls, [ev("NOTIFY_START", "t2"), end("t2", "100", "failed")]);
    expect((await calls.list({}))[0]).toMatchObject({ missed: true, technicalFailure: false });
  });
  it("100 y 101 sin respuesta y 103 (Elea) atiende: atendida, sin pérdida", async () => {
    const { calls, store } = await kit();
    await run(calls, [...ring("e1", "100", "101"), end("e1", "100", "no answer"), end("e1", "101", "no answer"),
      ev("NOTIFY_INTERNAL", "e1", { internal: "103" }), ev("NOTIFY_ANSWER", "e1", { internal: "103", destination: DID }), end("e1", "103", "answered", 80)]);
    const [c] = await calls.list({});
    expect(c).toMatchObject({ answeredBy: "103", disposition: "answered", missed: false });
    expect((await store.followups({ state: "pending" }))).toHaveLength(0);
  });
});

describe("aceptación: internas y salientes WebRTC", () => {
  it("llamada interna 101→100: interna, sin consumo ni pérdida", async () => {
    const { calls, store } = await kit();
    const base = { internal: "101", caller_id: "101", destination: "100" };
    await calls.handle(callEvent("NOTIFY_OUT_START", "w0", base));
    const r = await calls.handleDetailed(callEvent("NOTIFY_OUT_END", "w0", { ...base, duration: 0, disposition: "cancel" }));
    expect(r.billable).toBeNull();
    expect((await calls.list({}))[0]).toMatchObject({ direction: "internal", missed: false });
    expect(await store.followups({})).toHaveLength(0);
  });
  it("saliente WebRTC desde 100 a un externo: una llamada saliente que consume, nunca pendiente de devolver", async () => {
    const { calls, store } = await kit();
    const base = { internal: "100", caller_id: "100", destination: "34699000111" };
    await calls.handle(callEvent("NOTIFY_OUT_START", "w1", base));
    const r = await calls.handleDetailed(callEvent("NOTIFY_OUT_END", "w1", { ...base, duration: 25, disposition: "answered" }));
    expect(r.billable).toMatchObject({ newCall: true, extraSeconds: 25 });
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ direction: "out", disposition: "answered", missed: false });
    expect(await store.followups({})).toHaveLength(0);
  });
  it("saliente WebRTC sin respuesta: no genera pendiente (no es una llamada perdida de empresa)", async () => {
    const { calls, store } = await kit();
    const base = { internal: "100", caller_id: "100", destination: "34699000111" };
    await calls.handle(callEvent("NOTIFY_OUT_START", "w2", base));
    await calls.handle(callEvent("NOTIFY_OUT_END", "w2", { ...base, duration: 0, disposition: "no answer" }));
    expect((await calls.list({}))[0]).toMatchObject({ direction: "out", missed: false });
    expect(await store.followups({})).toHaveLength(0);
  });
});

describe("webhook: el camino crítico no depende de un CRM lento", () => {
  it("una búsqueda de contacto que no responde no bloquea ni pierde el aviso: se persiste sin contacto", async () => {
    const k = await kit();
    const slow = new CallsService({ ...k.deps, contactLookup: () => new Promise(() => undefined) } as never);
    const t0 = Date.now();
    const out = await slow.handle(ev("NOTIFY_START", "cr1"));
    expect(out).toBe("applied");
    expect(Date.now() - t0).toBeLessThan(2000);
    const [c] = await k.calls.list({});
    expect(c.key).toBe("cr1");
    expect(c.contactRef ?? null).toBeNull();
  });
  it("el aviso de fin de la misma llamada asocia el contacto cuando el CRM ya responde", async () => {
    const k = await kit();
    const slow = new CallsService({ ...k.deps, contactLookup: () => new Promise(() => undefined) } as never);
    await slow.handle(ev("NOTIFY_START", "cr2"));
    const fast = new CallsService({ ...k.deps, contactLookup: async () => ({ ref: "c-1", name: "Cliente" }) } as never);
    await fast.handle(end("cr2", "100", "answered", 9));
    expect((await k.calls.list({}))[0].contactRef).toBe("c-1");
  });
});
