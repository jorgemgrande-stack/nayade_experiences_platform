import { afterEach, describe, expect, it } from "vitest";
import { ESTIMATED_COST_MODEL, variableCost } from "../_core/erm/costs";
import { METRIC_CATALOG, TELEPHONY_METRIC_CATALOG, tenantMetrics } from "../_core/erm/tenantMetrics";
import { InMemoryMeterSink, setMeterSink } from "../_core/metering";
import { ProviderGuard, guardApi } from "./protection";
import { SimulatedZadarmaClient } from "./simulated";
import { meterWebhook, TELEPHONY_METRICS } from "./usageMeter";

afterEach(() => setMeterSink(null));
const totals = (sink: InMemoryMeterSink) => sink.events.reduce<Record<string, number>>((t, e) => ({ ...t, [e.metric]: (t[e.metric] ?? 0) + e.quantity }), {});

async function sample() {
  const sink = new InMemoryMeterSink();
  setMeterSink(sink);
  const sim = new SimulatedZadarmaClient();
  sim.scenario.transientFailures = 1;
  const api = guardApi(sim, "c", new ProviderGuard({ sleep: async () => {} }));
  await api.listNumbers();
  await api.sendSms(["+34600123456"], "texto privado");
  meterWebhook({ event: "NOTIFY_END", duration: "90", disposition: "answered", caller_id: "34600123456" }, "applied");
  meterWebhook({ event: "NOTIFY_OUT_END", duration: "30", disposition: "answered" }, "applied");
  meterWebhook({ event: "NOTIFY_END", duration: "90", disposition: "answered" }, "duplicate");
  meterWebhook({ event: "SMS" }, "applied");
  return sink;
}

describe("consumo de telefonía en el Resource Manager", () => {
  it("cuenta peticiones, errores, reintentos, avisos, llamadas, minutos y SMS, sin números ni contenido", async () => {
    const sink = await sample();
    expect(totals(sink)).toMatchObject({
      "ext.zadarma.calls": 3, "ext.zadarma.errors": 1, [TELEPHONY_METRICS.RETRIES]: 1, [TELEPHONY_METRICS.WEBHOOKS]: 4, [TELEPHONY_METRICS.WEBHOOK_DUPLICATES]: 1,
      [TELEPHONY_METRICS.CALLS_IN]: 1, [TELEPHONY_METRICS.CALLS_OUT]: 1, [TELEPHONY_METRICS.MINUTES_IN]: 1.5, [TELEPHONY_METRICS.MINUTES_OUT]: 0.5, [TELEPHONY_METRICS.SMS_IN]: 1, [TELEPHONY_METRICS.SMS_OUT]: 1,
    });
    expect(JSON.stringify(sink.events)).not.toMatch(/600123456|texto privado/);
  });
  it("lo que la empresa paga a Zadarma no es coste de la plataforma", async () => {
    const t = totals(await sample());
    expect(Object.keys(t).filter((m) => m.includes("cost"))).toEqual([]);
    expect(variableCost(ESTIMATED_COST_MODEL, t).cents).toBe(0);
  });
  it("las métricas solo aparecen a las empresas que han usado la telefonía", async () => {
    const usage = (metric: string) => ({ list: async () => [{ metric, hourStart: Date.now() - 3_600_000, quantity: 2 }] });
    const sin = await tenantMetrics({ usage: usage("http.request") }, "t", Date.now(), 30);
    expect(sin.metrics.some((m) => m.id.startsWith("telephony."))).toBe(false);
    const con = await tenantMetrics({ usage: usage("telephony.sms.out") }, "t", Date.now(), 30);
    expect(con.metrics.find((m) => m.id === "telephony.sms.out")?.value).toBe(2);
    expect(con.metrics).toHaveLength(sin.metrics.length + TELEPHONY_METRIC_CATALOG.length);
    expect(TELEPHONY_METRIC_CATALOG.some((m) => METRIC_CATALOG.some((x) => x.id === m.id))).toBe(false);
  });
  it("un fallo al medir no rompe la petición", async () => {
    setMeterSink({ record() { throw new Error("sin almacén"); } });
    const api = guardApi(new SimulatedZadarmaClient(), "c", new ProviderGuard());
    await expect(api.balance()).resolves.toBeTruthy();
  });
});
