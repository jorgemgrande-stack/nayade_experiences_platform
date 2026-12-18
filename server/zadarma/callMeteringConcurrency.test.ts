import { afterEach, describe, expect, it } from "vitest";
import { InMemoryMeterSink, setMeterSink } from "../_core/metering";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import type { MemoryZadarmaStore } from "./store";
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

  async function kit() {
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
    const calls = new CallsService(k.deps);
    const receive = async (body: Record<string, unknown>) => {
      const d = await calls.handleDetailed(body);
      meterWebhook(body, d.outcome, d.billable);
      return d.outcome;
    };
    const totals = () => sink.events.reduce<Record<string, number>>((a, e) => ({ ...a, [e.metric]: (a[e.metric] ?? 0) + e.quantity }), {});
    return { k, calls, receive, totals };
  }
  const end = (id: string, duration: number) => callEvent("NOTIFY_END", id, { caller_id: "34600111222", called_did: DID, duration, disposition: "answered", is_recorded: 0 });

  it("dos avisos simultáneos de 60 y 120 segundos sin versión: una sola llamada, se conserva la cifra que entró primero y el resto queda en conflicto", async () => {
    for (const order of [[60, 120], [120, 60]]) {
      const { k, receive, totals } = await kit();
      await Promise.all(order.map((d) => receive(end("conc2", d))));
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
      const accepted = totals()[TELEPHONY_METRICS.MINUTES_IN];
      expect([1, 2].some((m) => Math.abs(accepted - m) < 1e-5)).toBe(true); // 60 o 120 s según quién entró primero, nunca la suma ni un invento
      const u = await k.store.callUsage("conc2");
      expect(u?.status).toBe("conflict");
      expect(u?.seconds).toBe(Math.round(accepted * 60));
    }
  });
  it("avisos fuera de orden (fin, inicio, contestada, inicio repetido) miden la llamada una sola vez", async () => {
    const { receive, totals, calls } = await kit();
    await receive(end("ord1", 90));
    await receive(callEvent("NOTIFY_START", "ord1", { caller_id: "34600111222", called_did: DID }));
    await receive(callEvent("NOTIFY_ANSWER", "ord1", { caller_id: "34600111222", destination: DID }));
    await receive(callEvent("NOTIFY_START", "ord1", { caller_id: "34600111222", called_did: DID }));
    expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(1.5, 5);
    expect((await calls.list({}))[0]).toMatchObject({ state: "ended", durationSeconds: 90 });
  });
  it("si falla el guardado no se mide nada, y el reintento mide una sola vez", async () => {
    const { k, receive, totals } = await kit();
    (k.deps.store as MemoryZadarmaStore).failNextEffect = true;
    await expect(receive(end("int1", 60))).rejects.toThrow();
    expect(totals()[TELEPHONY_METRICS.CALLS_IN] ?? 0).toBe(0);
    expect(await receive(end("int1", 60))).toBe("applied");
    expect(await receive(end("int1", 60))).toBe("duplicate");
    expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
    expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(1, 5);
  });
});
