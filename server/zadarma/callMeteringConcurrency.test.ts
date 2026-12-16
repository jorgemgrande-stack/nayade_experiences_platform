import { afterEach, describe, expect, it } from "vitest";
import { InMemoryMeterSink, setMeterSink } from "../_core/metering";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { callEvent, HOLDER, makeKit } from "./testkit";
import { meterWebhook, TELEPHONY_METRICS } from "./usageMeter";

afterEach(() => setMeterSink(null));
const DID = "34910000011";

describe("medición de llamadas: avisos simultáneos", () => {
  it("seis avisos de fin idénticos a la vez cuentan la llamada una sola vez", async () => {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
    const calls = new CallsService(k.deps);
    const body = callEvent("NOTIFY_END", "conc1", { caller_id: "34600111222", called_did: DID, duration: 60, disposition: "answered", is_recorded: 0 });
    const results = await Promise.all(Array.from({ length: 6 }, async () => {
      const d = await calls.handleDetailed(body);
      meterWebhook(body, d.outcome, d.billable);
      return d.outcome;
    }));
    expect(results.filter((r) => r === "applied")).toHaveLength(1);
    const t = sink.events.reduce<Record<string, number>>((a, e) => ({ ...a, [e.metric]: (a[e.metric] ?? 0) + e.quantity }), {});
    expect(t[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(t[TELEPHONY_METRICS.MINUTES_IN]).toBe(1);
  });
});
