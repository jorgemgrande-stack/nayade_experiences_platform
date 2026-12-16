import { describe, expect, it } from "vitest";
import { HttpZadarmaClient, ZadarmaError, type ZadarmaFetch } from "./client";
import { ProviderGuard } from "./protection";

const credentials = { userKey: "clave", userSecret: "secreto" };
function setup(answer: (path: string, n: number) => { status?: number; body?: unknown } | Error = () => ({})) {
  const sent: string[] = [];
  const clock = { t: Date.UTC(2026, 11, 15) };
  const fetch: ZadarmaFetch = async (url, init) => {
    const path = new URL(url).pathname;
    sent.push(`${init.method} ${path}`);
    const a = answer(path, sent.length);
    if (a instanceof Error) throw a;
    return { status: a.status ?? 200, text: async () => JSON.stringify(a.body ?? { status: "success", balance: 5, currency: "EUR", info: [], stats: [] }) };
  };
  const guard = new ProviderGuard({ now: () => clock.t, sleep: async () => {}, limits: { perMinute: 100, statisticsPerMinute: 3 } });
  return { sent, clock, guard, api: new HttpZadarmaClient({ credentials, fetch, guard }) };
}

describe("límites del proveedor", () => {
  it("100 por minuto y cuenta: la 101 no se envía; pasado el minuto vuelve a salir", async () => {
    const s = setup();
    for (let i = 0; i < 100; i++) await s.api.balance();
    await expect(s.api.balance()).rejects.toMatchObject({ kind: "rate_limit", message: expect.stringContaining("60 s") });
    expect(s.sent).toHaveLength(100);
    s.clock.t += 60_001;
    await expect(s.api.balance()).resolves.toBeTruthy();
  });
  it("estadísticas: 3 por minuto; las repetidas salen de la caché", async () => {
    const s = setup();
    const at = (d: number) => new Date(Date.UTC(2026, 11, d));
    await s.api.statistics(at(1), at(2)); // dos peticiones
    await s.api.statistics(at(1), at(2));
    expect(s.sent).toHaveLength(2);
    await expect(s.api.statistics(at(3), at(4))).rejects.toMatchObject({ kind: "rate_limit" });
    expect(s.sent).toHaveLength(3);
  });
});

describe("agrupación y reintentos", () => {
  it("lecturas idénticas simultáneas: una sola petición", async () => {
    const s = setup();
    await Promise.all([s.api.listNumbers(), s.api.listNumbers(), s.api.listNumbers()]);
    expect(s.sent).toHaveLength(1);
    await s.api.listNumbers();
    expect(s.sent).toHaveLength(2);
  });
  it("lectura con 503: hasta dos reintentos", async () => {
    const s = setup((_p, n) => (n < 3 ? { status: 503 } : {}));
    await expect(s.api.balance()).resolves.toEqual({ balance: 5, currency: "EUR" });
    expect(s.sent).toHaveLength(3);
  });
  it.each([401, 429, 400])("error %i: no se repite", async (status) => {
    const s = setup(() => ({ status }));
    await expect(s.api.balance()).rejects.toBeInstanceOf(ZadarmaError);
    expect(s.sent).toHaveLength(1);
  });
  it("pedidos, recargas, SMS y llamadas se envían UNA vez aunque fallen", async () => {
    const s = setup(() => ({ status: 503 }));
    const ops = [
      () => s.api.orderNumber({ numberId: "1", directionId: "2" }),
      () => s.api.topupUser("1", 5, "EUR"),
      () => s.api.sendSms(["+34600000000"], "x"),
      () => s.api.callback("100", "+34600000000"),
    ];
    for (const op of ops) await expect(op()).rejects.toMatchObject({ kind: "unavailable" });
    expect(s.sent).toHaveLength(4);
  });
});

describe("formas del proveedor", () => {
  it("tarifa y estadísticas de centralita con el coste de las generales", async () => {
    const s = setup((path) => {
      if (path === "/v1/tariff/") return { body: { status: "success", info: { tariff_name: "Estándar", cost: 0, currency: "USD" } } };
      if (path === "/v1/statistics/") return { body: { status: "success", stats: [{ id: "a", callstart: "2026-12-01 10:00:00", to: "34600000000", billcost: 0.4, currency: "USD" }] } };
      return { body: { status: "success", stats: [{ call_id: "c", callstart: "2026-12-01 10:00:00", clid: "100", destination: "34600000000", seconds: 61, disposition: "no answer" }] } };
    });
    expect(await s.api.tariff()).toEqual({ name: "Estándar", monthlyFee: 0, currency: "USD", activeUntil: null });
    expect(await s.api.statistics(new Date("2026-12-01"), new Date("2026-12-02"))).toEqual([
      { id: "c", startedAt: "2026-12-01T10:00:00.000Z", direction: "out", seconds: 61, cost: 0.4, currency: "USD", disposition: "missed", from: "100", to: "34600000000" },
    ]);
  });
});

describe("límites configurables", () => {
  it("los predeterminados son los de la cuenta propia y el entorno los cambia", async () => {
    const { DEFAULT_PROVIDER_LIMITS, providerLimitsFromEnv } = await import("./protection");
    expect(DEFAULT_PROVIDER_LIMITS).toEqual({ perMinute: 100, statisticsPerMinute: 10 });
    expect(providerLimitsFromEnv({})).toEqual({ perMinute: 100, statisticsPerMinute: 10 });
    expect(providerLimitsFromEnv({ ZADARMA_RATE_PER_MINUTE: "50", ZADARMA_STATS_PER_MINUTE: "3" })).toEqual({ perMinute: 50, statisticsPerMinute: 3 });
    // Valores no válidos: se ignoran
    expect(providerLimitsFromEnv({ ZADARMA_RATE_PER_MINUTE: "0", ZADARMA_STATS_PER_MINUTE: "abc" })).toEqual({ perMinute: 100, statisticsPerMinute: 10 });
    expect(providerLimitsFromEnv({ ZADARMA_RATE_PER_MINUTE: "1.5", ZADARMA_STATS_PER_MINUTE: "-2" })).toEqual({ perMinute: 100, statisticsPerMinute: 10 });
  });
  it("sin indicar límites, el guarda usa los del entorno", async () => {
    const { ProviderGuard } = await import("./protection");
    const g = new ProviderGuard({ sleep: async () => {} });
    const exec = async () => "ok";
    for (let i = 0; i < 10; i++) await g.run({ account: "x", method: "POST", path: "/v1/x/", params: { i } }, exec);
    await expect(g.run({ account: "x", method: "GET", path: "/v1/statistics/", params: { n: 1 } }, exec)).resolves.toBe("ok");
  });
});
