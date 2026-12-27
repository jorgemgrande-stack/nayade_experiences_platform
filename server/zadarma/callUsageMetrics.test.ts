/**
 * El registro persistido de llamadas es la fuente de verdad: los minutos y llamadas medidos en el Resource Manager (agregador
 * por empresa) coinciden con él tras aumentos, reducciones, avisos duplicados, resoluciones humanas y reinicio, con dos empresas
 * y datos ficticios. Solo cantidades informativas: nada de esto factura.
 */
import { afterEach, describe, expect, it } from "vitest";
import { MemoryUsageStore, UsageAggregator } from "../_core/erm/usage";
import { setMeterSink } from "../_core/metering";
import { runWithTenant } from "../_core/tenant";
import { CallUsageService } from "./callUsage";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";
import { meterWebhook, TELEPHONY_METRICS } from "./usageMeter";

afterEach(() => setMeterSink(null));
const FAR = Date.now() + 10 * 86_400_000;
const who = { id: 7, name: "Revisora de prueba" };

async function company(did: string) {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: `sim-${did}`, e164: `+${did}`, actor: 1 });
  return { did, calls: new CallsService(k.deps), usage: new CallUsageService(k.deps) };
}
type Co = Awaited<ReturnType<typeof company>>;
const inEnd = (co: Co, id: string, d: number) => callEvent("NOTIFY_END", id, { caller_id: "34600111222", called_did: co.did, duration: d, disposition: "answered", is_recorded: 0 });
const outEnd = (co: Co, id: string, d: number) => callEvent("NOTIFY_OUT_END", id, { internal: "100", destination: "34699000111", caller_id: co.did, duration: d, disposition: "answered" });
async function receive(co: Co, body: Record<string, unknown>, version?: number) {
  const d = await co.calls.handleDetailed(body, version === undefined ? {} : { providerVersion: version });
  meterWebhook(body, d.outcome, d.billable);
}
/** Lo medido en el agregador de esa empresa (minutos y llamadas por sentido). */
async function measured(store: MemoryUsageStore, tenant: string) {
  const rows = await store.list(tenant, 0, FAR);
  const sum = (m: string) => rows.filter((r) => r.metric === m).reduce((a, r) => a + r.quantity, 0);
  return { minIn: sum(TELEPHONY_METRICS.MINUTES_IN), minOut: sum(TELEPHONY_METRICS.MINUTES_OUT), callsIn: sum(TELEPHONY_METRICS.CALLS_IN), callsOut: sum(TELEPHONY_METRICS.CALLS_OUT) };
}
async function expectMatch(store: MemoryUsageStore, agg: UsageAggregator, tenant: string, co: Co) {
  await agg.flush();
  const f = await co.usage.figures();
  const m = await measured(store, tenant);
  expect(m.minIn).toBeCloseTo(f.inbound.seconds / 60, 6);
  expect(m.minOut).toBeCloseTo(f.outbound.seconds / 60, 6);
  expect(m.callsIn).toBe(f.inbound.calls);
  expect(m.callsOut).toBe(f.outbound.calls);
  return f;
}

describe("minutos medidos = registro persistido (por empresa)", () => {
  it("aumentos, reducciones con versión fiable, duplicados, avisos antiguos y conflictos resueltos en ambos sentidos, con dos empresas", async () => {
    const store = new MemoryUsageStore();
    const agg = new UsageAggregator(store);
    setMeterSink(agg);
    const A = await company("34910000011");
    const B = await company("34910000012");
    const inA = <T,>(f: () => Promise<T>) => runWithTenant("co-a", f);
    const inB = <T,>(f: () => Promise<T>) => runWithTenant("co-b", f);

    // Empresa A: entrante 60 → sube a 90 (v2) → baja a 70 (v3); duplicado y aviso antiguo; saliente 30
    await inA(() => receive(A, inEnd(A, "a1", 60), 1));
    await inA(() => receive(A, inEnd(A, "a1", 90), 2));
    await inA(() => receive(A, inEnd(A, "a1", 70), 3));
    await inA(() => receive(A, inEnd(A, "a1", 70), 3)); // duplicado exacto
    await inA(() => receive(A, inEnd(A, "a1", 200), 2)); // versión anterior: se ignora
    await inA(() => receive(A, outEnd(A, "a2", 30)));
    // Empresa B con los MISMOS identificadores de llamada: nunca se mezcla con A
    await inB(() => receive(B, inEnd(B, "a1", 300), 1));
    const fa = await inA(() => expectMatch(store, agg, "co-a", A));
    await inB(() => expectMatch(store, agg, "co-b", B));
    expect(fa.inbound.seconds).toBe(70); // la reducción se refleja en lo medido: ya no queda diferencia
    expect(fa.outbound.seconds).toBe(30);

    // Conflictos sin versión: 60 vs 125 (se adopta la mayor, +65 s) y 100 vs 40 (se adopta la menor, −60 s)
    await inA(() => receive(A, inEnd(A, "c1", 60)));
    await inA(() => receive(A, inEnd(A, "c1", 125)));
    await inA(() => receive(A, outEnd(A, "c2", 100)));
    await inA(() => receive(A, outEnd(A, "c2", 40)));
    await inA(() => expectMatch(store, agg, "co-a", A)); // con el conflicto abierto el consumo no cambia en ninguno de los dos lados
    const open = await inA(() => A.usage.conflicts());
    expect(open.map((c) => c.callKey).sort()).toEqual(["c1", "c2"]);
    for (const c of open) await inA(() => A.usage.resolve({ callKey: c.callKey, choose: "candidate", reason: "Confirmado con el extracto de prueba", expectedRevision: c.revision, by: who }));
    const fa2 = await inA(() => expectMatch(store, agg, "co-a", A));
    expect(fa2.inbound.seconds).toBe(70 + 125); // +65 s sobre lo medido
    expect(fa2.outbound.seconds).toBe(30 + 40); // −60 s sobre lo medido
    // Una segunda resolución (doble clic o dos personas) no vuelve a mover nada
    await expect(inA(() => A.usage.resolve({ callKey: "c1", choose: "candidate", reason: "Segundo intento duplicado", expectedRevision: open[0].revision, by: who }))).rejects.toMatchObject({ code: "conflict" });
    await inA(() => expectMatch(store, agg, "co-a", A));
    // B no se movió
    const fb = await inB(() => expectMatch(store, agg, "co-b", B));
    expect(fb.inbound.seconds).toBe(300);
    // La auditoría se conserva: quién, motivo y efecto de cada resolución
    const trail = await inA(() => A.usage.reviews());
    expect(trail.map((r) => r.deltaSeconds).sort((x, y) => x - y)).toEqual([-60, 65]);
    expect(trail.every((r) => r.actorName === who.name && /extracto/.test(r.reason ?? ""))).toBe(true);
    expect(await inB(() => B.usage.reviews())).toHaveLength(0);
  });

  it("reinicio: tras volcar y arrancar un agregador y un servicio nuevos, lo medido y el registro siguen coincidiendo", async () => {
    const store = new MemoryUsageStore();
    const agg = new UsageAggregator(store);
    setMeterSink(agg);
    const A = await company("34910000011");
    const inA = <T,>(f: () => Promise<T>) => runWithTenant("co-a", f);
    await inA(() => receive(A, inEnd(A, "r1", 60)));
    await inA(() => receive(A, inEnd(A, "r1", 125)));
    const [c] = await inA(() => A.usage.conflicts());
    await inA(() => A.usage.resolve({ callKey: "r1", choose: "candidate", reason: "Confirmado con el extracto", expectedRevision: c.revision, by: who }));
    await agg.flush();
    // «Reinicio»: nuevo agregador sobre el mismo almacén (sin nada pendiente) y servicio nuevo sobre el mismo registro
    const agg2 = new UsageAggregator(store);
    setMeterSink(agg2);
    const A2 = { ...A, usage: new CallUsageService({ store: (A.usage as unknown as { d: { store: never } }).d.store }) } as Co;
    const f = await inA(() => expectMatch(store, agg2, "co-a", A2));
    expect(f.inbound.seconds).toBe(125);
    expect(f.calls).toBe(1);
  });

  it("por periodo: las cifras salen del registro por fecha de la llamada", async () => {
    const A = await company("34910000011");
    const inA = <T,>(f: () => Promise<T>) => runWithTenant("co-a", f);
    setMeterSink(null);
    await inA(() => receive(A, inEnd(A, "p1", 60)));
    const all = await inA(() => A.usage.figures());
    const future = await inA(() => A.usage.figures({ from: new Date(Date.now() + 86_400_000).toISOString() }));
    expect(all.calls).toBe(1);
    expect(future.calls).toBe(0);
  });
});
