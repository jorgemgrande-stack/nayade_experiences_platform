import { describe, expect, it } from "vitest";
import {
  TELEPHONY_METERS, TELEPHONY_METRICS, costBearer, countsAsCustomerBilled, countsInInternalOperatingCost, countsInPlatformCost,
  evaluateBudget, telephonyUsageRows, type TelephonyResource,
} from "../shared/telephonyMetering";

const RESOURCES: TelephonyResource[] = ["call_minutes", "calls", "sms", "numbers", "voice_ai_minutes", "elephant_ai_credits", "provider_api_calls"];

describe("contrato de medición de telefonía", () => {
  it("cada recurso está declarado una vez y sus métricas no se repiten entre recursos", () => {
    expect(TELEPHONY_METERS.map((m) => m.resource).sort()).toEqual([...RESOURCES].sort());
    const all = TELEPHONY_METERS.flatMap((m) => m.metrics);
    expect(new Set(all).size).toBe(all.length);
  });
  it("los nombres de métrica son los que emite el medidor real", async () => {
    const { TELEPHONY_METRICS: real } = await import("./zadarma/usageMeter");
    expect(real).toBe(TELEPHONY_METRICS);
    for (const v of Object.values(TELEPHONY_METRICS)) expect(v).toMatch(/^telephony\./);
  });
});

describe("quién soporta el coste (sin doble contabilidad)", () => {
  it("en una empresa cliente, lo del proveedor lo factura el proveedor y no cuenta como coste de la plataforma", () => {
    for (const r of ["call_minutes", "calls", "sms", "numbers", "voice_ai_minutes"] as const) {
      const b = costBearer(r, { internal: false });
      expect(b, r).toBe("customer_direct");
      expect(countsInPlatformCost(b)).toBe(false);
      expect(countsInInternalOperatingCost(b)).toBe(false);
    }
  });
  it("en Big Elephant (empresa interna) lo mismo es coste operativo interno, no de la plataforma", () => {
    for (const r of ["call_minutes", "sms", "numbers", "voice_ai_minutes"] as const) {
      const b = costBearer(r, { internal: true });
      expect(b, r).toBe("internal_operating");
      expect(countsInInternalOperatingCost(b)).toBe(true);
      expect(countsInPlatformCost(b)).toBe(false);
    }
  });
  it("la IA de la plataforma y las peticiones a la API son siempre de la plataforma", () => {
    for (const internal of [true, false]) for (const r of ["elephant_ai_credits", "provider_api_calls"] as const) expect(costBearer(r, { internal })).toBe("platform");
  });
  it("cada consumo cuenta en un único libro", () => {
    for (const r of RESOURCES) for (const internal of [true, false]) {
      const b = costBearer(r, { internal });
      expect([countsInPlatformCost(b), countsInInternalOperatingCost(b), countsAsCustomerBilled(b)].filter(Boolean)).toHaveLength(1);
    }
  });
});

describe("presupuestos y alertas", () => {
  it("sin límite no hay alerta; aviso al 80 %; superado al 100 %", () => {
    expect(evaluateBudget(500, null).state).toBe("none");
    expect(evaluateBudget(500, 0).state).toBe("none");
    expect(evaluateBudget(79, 100).state).toBe("ok");
    expect(evaluateBudget(80, 100).state).toBe("warning");
    expect(evaluateBudget(100, 100).state).toBe("exceeded");
    expect(evaluateBudget(150, 100).ratio).toBe(1.5);
    expect(evaluateBudget(50, 100, 0.5).state).toBe("warning");
  });
  it("sin datos del proveedor no se inventa nada", () => {
    expect(telephonyUsageRows(null, null).every((r) => r.value === null)).toBe(true);
    expect(telephonyUsageRows({ seconds: 125, inbound: 2, outbound: 1, missed: 1 }, 3)).toEqual([
      { resource: "call_minutes", value: 2 }, { resource: "calls", value: 4 }, { resource: "numbers", value: 3 },
    ]);
  });
});

describe("emisión al Resource Manager", () => {
  it("un pedido de numeración y una llamada atendida se emiten como cantidad, sin coste de plataforma", async () => {
    const { setMeterSink } = await import("./_core/metering");
    const { meterNumberOrdered, meterWebhook } = await import("./zadarma/usageMeter");
    const got: Array<{ metric: string; quantity: number }> = [];
    setMeterSink({ record: (e) => got.push({ metric: e.metric, quantity: e.quantity }) });
    try {
      meterNumberOrdered();
      meterWebhook({ event: "NOTIFY_END", disposition: "answered", duration: 120 }, "applied");
    } finally { setMeterSink(null); }
    expect(got).toContainEqual({ metric: TELEPHONY_METRICS.NUMBERS_ORDERED, quantity: 1 });
    expect(got).toContainEqual({ metric: TELEPHONY_METRICS.MINUTES_IN, quantity: 2 });
    expect(got.some((g) => /cost/.test(g.metric))).toBe(false);
  });
});

describe("ciclo de vida de la numeración y consumos sin duplicar", () => {
  it("separa solicitados, contratados, activos y cancelados", async () => {
    const { numberLifecycle } = await import("../shared/telephonyMetering");
    expect(["requested", "docs_pending", "reserved", "pending_activation", "active", "suspended", "failed", "released", "otro"].map(numberLifecycle)).toEqual([
      "requested", "contracted", "contracted", "contracted", "active", "contracted", "failed", "cancelled", "unknown",
    ]);
  });
  it("el coste recurrente solo se muestra si el proveedor lo acredita para todos los números de pago", async () => {
    const { summarizeNumbers } = await import("../shared/telephonyMetering");
    const ok = summarizeNumbers([{ status: "active", monthlyCostMinor: 300, currency: "EUR" }, { status: "reserved", monthlyCostMinor: 200, currency: "EUR" }, { status: "released" }, { status: "requested" }]);
    expect(ok).toMatchObject({ requested: 1, contracted: 1, active: 1, cancelled: 1, failed: 0, unknown: 0, recurring: { available: true, amountMinor: 500, currency: "EUR" } });
    const falta = summarizeNumbers([{ status: "active", monthlyCostMinor: 300, currency: "EUR" }, { status: "active" }]);
    expect(falta.recurring).toEqual({ available: false, amountMinor: null, currency: null });
    const mezcla = summarizeNumbers([{ status: "active", monthlyCostMinor: 1, currency: "EUR" }, { status: "active", monthlyCostMinor: 1, currency: "USD" }]);
    expect(mezcla.recurring.available).toBe(false);
    expect(summarizeNumbers([{ status: "released" }, { status: "requested" }]).recurring.available).toBe(false);
    expect(summarizeNumbers([]).recurring).toEqual({ available: false, amountMinor: null, currency: null });
  });
  it("cada llamada cuenta una vez por recurso y la línea y el asistente de voz no se suman", async () => {
    const { consumptionByResource } = await import("../shared/telephonyMetering");
    const r = consumptionByResource([
      { callId: "a", resource: "call_minutes", minutes: 4 },
      { callId: "a", resource: "call_minutes", minutes: 4 },
      { callId: "a", resource: "voice_ai_minutes", minutes: 3 },
      { callId: "b", resource: "call_minutes", minutes: 2 },
      { callId: "c", resource: "call_minutes", minutes: -1 },
    ]);
    expect(r).toEqual({ call_minutes: 6, voice_ai_minutes: 3 });
  });
});
