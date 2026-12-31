import { describe, expect, it, vi } from "vitest";

const numbers = vi.fn();
vi.mock("./zadarma/store", () => ({ TenantDbZadarmaStore: class { numbers = numbers; } }));
import { callerNumber, ownNumbersOrNull } from "./voiceOwnNumbers";

describe("número del cliente: cerrado ante fallos", () => {
  it("sin telefonía instalada no hay números propios; si la consulta falla, no se guarda ningún número", async () => {
    numbers.mockResolvedValueOnce([{ e164: "+34910000000" }]);
    const own = await ownNumbersOrNull();
    expect(callerNumber("+34 910 000 000", own)).toBeNull();
    expect(callerNumber("+34600111222", own)).toBe("+34600111222");
    numbers.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "ZadarmaNotInstalled" }));
    expect(await ownNumbersOrNull()).toEqual([]);
    numbers.mockRejectedValueOnce(new Error("base caída"));
    expect(await ownNumbersOrNull()).toBeNull();
    expect(callerNumber("+34600111222", null)).toBeNull();
  });
});
