import { describe, expect, it } from "vitest";
import { isDatePending } from "../shared/datePending";

const now = Date.UTC(2026, 11, 1);
const day = 86_400_000;
const ed = (status: string, startsAt: number, endsAt: number | null = null) => ({ status, startsAt, endsAt });

describe("isDatePending", () => {
  it("sin convocatorias no hay aviso", () => expect(isDatePending([], now)).toBe(false));
  it("solo canceladas: tampoco", () => expect(isDatePending([ed("cancelled", now + day)], now)).toBe(false));
  it("solo borradores: fecha pendiente", () => expect(isDatePending([ed("draft", now + day)], now)).toBe(true));
  it("una abierta y vigente: hay fecha", () => expect(isDatePending([ed("draft", now), ed("open", now + 10 * day)], now)).toBe(false));
  it("lista de espera o cerrada vigente: la fecha se ve", () => {
    expect(isDatePending([ed("waitlist", now + day)], now)).toBe(false);
    expect(isDatePending([ed("closed", now + day)], now)).toBe(false);
  });
  it("solo ediciones terminadas: vuelve a estar pendiente", () => expect(isDatePending([ed("open", now - 10 * day, now - 9 * day)], now)).toBe(true));
});
