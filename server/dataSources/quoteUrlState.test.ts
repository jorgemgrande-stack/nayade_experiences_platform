/** CAP-09 — estado de la configuración en la URL: ida y vuelta, valores raros descartados, sin interpretar a medias. */
import { describe, expect, it } from "vitest";
import { parseQuoteState, serializeQuoteState } from "../../shared/studio/quoteUrlState";

describe("estado en la URL del cotizador", () => {
  it("ida y vuelta de plan, interval, items, users, sites y storageGb", () => {
    const input = { plan: "business", interval: "year" as const, items: [{ key: "connect-tax" }, { key: "hotel-net-pms", quantity: 3 }], users: 20, sites: 3, storageGb: 120 };
    const qs = serializeQuoteState(input);
    expect(qs).toBe("plan=business&interval=year&items=connect-tax%2Chotel-net-pms%3A3&users=20&sites=3&storageGb=120");
    expect(parseQuoteState(qs)).toEqual({ input, ignored: [] });
  });
  it("sin parámetros: Essential mensual (por defecto configurable)", () => {
    expect(parseQuoteState("").input).toEqual({ plan: "essential", interval: "month" });
    expect(parseQuoteState("", "business").input.plan).toBe("business");
  });
  it("valores raros se descartan y se anotan, nunca se interpretan", () => {
    const r = parseQuoteState("plan=../x&interval=weekly&items=a:0,b:1001,c:x,A,ok,ok:2&users=-1&sites=1.5&storageGb=abc");
    expect(r.input).toEqual({ plan: "essential", interval: "month", items: [{ key: "ok" }] });
    expect(r.ignored.sort()).toEqual(["interval", "items", "plan", "sites", "storageGb", "users"]);
    expect(parseQuoteState("users=100001&sites=0").input).toEqual({ plan: "essential", interval: "month" });
    expect(parseQuoteState("users=100000&sites=1000&storageGb=0").input).toMatchObject({ users: 100000, sites: 1000, storageGb: 0 });
  });
});
