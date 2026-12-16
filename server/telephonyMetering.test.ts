import { describe, expect, it } from "vitest";
import { TELEPHONY_METERS, telephonyUsageRows } from "../shared/telephonyMetering";

describe("contrato de medición de telefonía", () => {
  it("ninguna magnitud se aplica todavía como cuota y el proveedor factura el consumo de llamadas", () => {
    expect(TELEPHONY_METERS.every((m) => m.enforced === false)).toBe(true);
    expect(TELEPHONY_METERS.find((m) => m.metric === "telephony.call_minutes")?.billedBy).toBe("provider");
    expect(new Set(TELEPHONY_METERS.map((m) => m.metric)).size).toBe(TELEPHONY_METERS.length);
  });
  it("sin datos del proveedor no se inventa nada", () => {
    expect(telephonyUsageRows(null, null).every((r) => r.value === null)).toBe(true);
    expect(telephonyUsageRows({ seconds: 125, inbound: 2, outbound: 1, missed: 1 }, 3)).toEqual([
      { metric: "telephony.call_minutes", value: 2 }, { metric: "telephony.calls", value: 4 }, { metric: "telephony.numbers_active", value: 3 },
    ]);
  });
});
