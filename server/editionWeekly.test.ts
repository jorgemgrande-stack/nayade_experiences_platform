import { describe, expect, it } from "vitest";
import { localToUtcMs } from "../shared/editions";
import { hmOf } from "../shared/editionRetime";
import { labelPrefix, planWeeklyEditions, weeklyLabel } from "../shared/editionWeekly";

const D = { weekday: 1, startTime: "08:00", durationMinutes: 30, timezone: "Europe/Berlin" };
const NOW = Date.parse("2026-12-19T10:00:00Z");
const at = (d: string, hm: string) => localToUtcMs(`${d}T${hm}`, "Europe/Berlin") as number;

describe("planWeeklyEditions · fechas nuevas con el horario habitual", () => {
  it("crea los lunes siguientes a la hora habitual, con nombre y horario en el formato de siempre", () => {
    const p = planWeeklyEditions([], D, 3, "2027-05-31", "MORNING IMPULSE", NOW);
    expect(p.items.map((i) => i.day)).toEqual(["2027-05-31", "2027-06-07", "2027-06-14"]);
    expect(p.items[0].label).toBe("MORNING IMPULSE · 31.05.2027 · 08:00");
    expect(p.items[0].scheduleNote).toBe("08:00–08:30 (30 min)");
    expect(p.items[0].endsAt - p.items[0].startsAt).toBe(30 * 60_000);
  });
  it("si la fecha de inicio no es lunes, avanza al lunes; conserva las 08:00 locales tras el cambio de hora", () => {
    const p = planWeeklyEditions([], D, 2, "2027-03-23", "X", NOW);
    expect(p.items.map((i) => i.day)).toEqual(["2027-03-29", "2027-04-05"]);
    expect(p.items.map((i) => hmOf(i.startsAt, "Europe/Berlin"))).toEqual(["08:00", "08:00"]);
    expect(new Date(p.items[0].startsAt).toISOString()).toContain("T06:00"); // ya en horario de verano
  });
  it("salta los días con convocatoria (aunque tengan otra hora) y no cuenta las canceladas", () => {
    const ex = [{ startsAt: at("2027-06-07", "09:15"), status: "open" as const }, { startsAt: at("2027-06-14", "08:00"), status: "cancelled" as const }];
    const p = planWeeklyEditions(ex, D, 2, "2027-06-07", "X", NOW);
    expect(p.skippedDays).toEqual(["2027-06-07"]);
    expect(p.items.map((i) => i.day)).toEqual(["2027-06-14", "2027-06-21"]);
  });
  it("nunca propone fechas pasadas ni configuraciones inválidas", () => {
    expect(planWeeklyEditions([], D, 1, "2026-12-14", "X", NOW).items[0].day).toBe("2026-12-21");
    expect(planWeeklyEditions([], { ...D, startTime: "8:00" }, 2, "2027-01-04", "X", NOW).items).toEqual([]);
    expect(planWeeklyEditions([], D, 0, "2027-01-04", "X", NOW).items).toEqual([]);
    expect(planWeeklyEditions([], D, 53, "2027-01-04", "X", NOW).items).toEqual([]);
  });
  it("helpers de nombre", () => {
    expect(labelPrefix("MORNING IMPULSE · 04.01.2027 · 07:30")).toBe("MORNING IMPULSE");
    expect(weeklyLabel("A", "2027-01-04", "07:30")).toBe("A · 04.01.2027 · 07:30");
  });
});
