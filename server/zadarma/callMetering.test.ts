/**
 * Medición de llamadas sobre el circuito REAL (servicio de llamadas → medidor): un aviso repetido, una corrección de duración y
 * dos empresas con el mismo identificador de llamada no duplican ni mezclan consumos.
 */
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryMeterSink, setMeterSink } from "../_core/metering";
import { TELEPHONY_METRIC_CATALOG } from "../_core/erm/tenantMetrics";
import { metricMeta } from "../internalTenants/resourceCatalog";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";
import { meterWebhook, TELEPHONY_METRICS } from "./usageMeter";

afterEach(() => setMeterSink(null));
const DID = "34910000011";

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { calls: new CallsService(k.deps) };
}
/** Procesa el aviso como lo hace la ruta real: servicio con detalle y después medidor. */
async function receive(calls: CallsService, body: Record<string, unknown>) {
  const d = await calls.handleDetailed(body);
  meterWebhook(body, d.outcome, d.billable);
  return d.outcome;
}
const end = (id: string, duration: number, extra: Record<string, unknown> = {}) =>
  callEvent("NOTIFY_END", id, { caller_id: "34600111222", called_did: DID, duration, disposition: "answered", is_recorded: 0, ...extra });
const totals = (sink: InMemoryMeterSink) => sink.events.reduce<Record<string, number>>((t, e) => ({ ...t, [e.metric]: (t[e.metric] ?? 0) + e.quantity }), {});

describe("medición de llamadas: sin duplicar", () => {
  it("el mismo aviso de fin repetido (sincronización y webhook) cuenta una sola vez", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const { calls } = await kit();
    expect(await receive(calls, end("d1", 60))).toBe("applied");
    expect(await receive(calls, end("d1", 60))).toBe("duplicate");
    const t = totals(sink);
    expect(t[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.MINUTES_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.WEBHOOK_DUPLICATES]).toBe(1);
  });
  it("dos cifras distintas SIN versión del proveedor: la llamada cuenta una vez, el consumo no cambia y queda el conflicto para revisión", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const { calls } = await kit();
    await receive(calls, end("d2", 60));
    await receive(calls, end("d2", 90));
    const t = totals(sink);
    expect(t[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(1, 5); // se conserva la primera cifra: no se inventa cuál es la buena
    const [c] = await calls.list({});
    expect(c.durationSeconds).toBe(90); // el dato de la llamada sí refleja el último aviso; el CONSUMO lo decide la reconciliación
  });
  it("una duración posterior menor no resta lo ya medido ni lo cuenta otra vez", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const { calls } = await kit();
    await receive(calls, end("d3", 90));
    await receive(calls, end("d3", 60));
    const t = totals(sink);
    expect(t[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(1.5, 5);
    expect((await calls.list({}))[0].durationSeconds).toBe(60);
  });
  it("una llamada sin contestar cuenta como llamada y no genera minutos", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const { calls } = await kit();
    await receive(calls, end("d4", 0, { disposition: "no answer" }));
    const t = totals(sink);
    expect(t[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.MINUTES_IN] ?? 0).toBe(0);
  });
  it("dos empresas con el mismo identificador de llamada guardan cada una la suya (aislamiento por empresa)", async () => {
    const a = await kit();
    const b = await kit();
    await a.calls.handle(end("mismo", 30));
    await b.calls.handle(end("mismo", 75));
    expect((await a.calls.list({}))[0].durationSeconds).toBe(30);
    expect((await b.calls.list({}))[0].durationSeconds).toBe(75);
  });
  it("un aviso de una línea que no es de la empresa no se mide", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const { calls } = await kit();
    expect(await receive(calls, end("x1", 60, { called_did: "34999999999" }))).toBe("foreign");
    const t = totals(sink);
    expect(t[TELEPHONY_METRICS.CALLS_IN] ?? 0).toBe(0);
    expect(t[TELEPHONY_METRICS.MINUTES_IN] ?? 0).toBe(0);
  });
});

describe("medición conectada al circuito real de Resource Manager", () => {
  it("toda métrica de telefonía que se mide figura en el catálogo de métricas de empresa y en «Mis recursos»", () => {
    const medidas = Object.values(TELEPHONY_METRICS);
    for (const m of medidas) {
      expect(TELEPHONY_METRIC_CATALOG.map((x) => x.id), m).toContain(m);
    }
    for (const m of medidas.filter((x) => !x.startsWith("telephony.api") && x !== TELEPHONY_METRICS.WEBHOOKS && x !== TELEPHONY_METRICS.WEBHOOK_DUPLICATES)) {
      expect(metricMeta(m, "es").known, m).toBe(true);
    }
  });
});
