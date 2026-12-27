import { describe, expect, it } from "vitest";
import { localToUtcMs } from "../shared/editions";
import { dayOf, hmOf, normalizeTimeText, planRetime, reconcileSlots, retimeText, type RetimeEdition } from "../shared/editionRetime";

const TZ = "Europe/Berlin";
const at = (d: string, hm: string, tz = TZ) => localToUtcMs(`${d}T${hm}`, tz) as number;
const NOW = Date.parse("2026-12-19T10:00:00Z");

function mi(d: string, hm = "07:30", over: Partial<RetimeEdition> = {}): RetimeEdition {
  const s = at(d, hm);
  const [y, m, day] = d.split("-");
  const end = hmOf(s + 30 * 60_000, TZ);
  return { id: 0, label: `MORNING IMPULSE · ${day}.${m}.${y} · ${hm}`, scheduleNote: `${hm}–${end} (30 min)`, startsAt: s, endsAt: s + 30 * 60_000, timezone: TZ, status: "open", sessionCount: 0, ...over };
}

describe("retimeText", () => {
  it("cambia solo las formas que escribe el sistema", () => {
    expect(retimeText("MORNING IMPULSE · 28.12.2026 · 07:30", { start: "07:30", end: "08:00" }, { start: "08:00", end: "08:30" })).toBe("MORNING IMPULSE · 28.12.2026 · 08:00");
    expect(retimeText("07:30–08:00 (30 min)", { start: "07:30", end: "08:00" }, { start: "08:00", end: "08:30" })).toBe("08:00–08:30 (30 min)");
    expect(retimeText("Llegad a las 07:30 con la cámara lista", { start: "07:30", end: "08:00" }, { start: "08:00", end: "08:30" })).toBe("Llegad a las 07:30 con la cámara lista");
  });
});

describe("planRetime · cambiar la hora de varias convocatorias", () => {
  it("cambia solo la hora, conserva fecha y duración y actualiza los textos de hora", () => {
    const eds = [mi("2026-12-28"), mi("2027-01-04")].map((e, i) => ({ ...e, id: i + 1 }));
    const p = planRetime(eds, "08:00", NOW);
    expect(p.map((x) => x.skip)).toEqual([null, null]);
    expect(p.map((x) => `${dayOf(x.newStartsAt!, TZ)} ${hmOf(x.newStartsAt!, TZ)}-${hmOf(x.newEndsAt!, TZ)}`)).toEqual(["2026-12-28 08:00-08:30", "2027-01-04 08:00-08:30"]);
    expect(p[0].durationMin).toBe(30);
    expect(p[0].newLabel).toBe("MORNING IMPULSE · 28.12.2026 · 08:00");
    expect(p[0].newScheduleNote).toBe("08:00–08:30 (30 min)");
  });
  it("conserva una duración distinta de 30 minutos", () => {
    const e = { ...mi("2027-02-01"), id: 1, endsAt: at("2027-02-01", "08:15") };
    const [p] = planRetime([e], "09:00", NOW);
    expect(p.newEndsAt! - p.newStartsAt!).toBe(45 * 60_000);
  });
  it("omite pasadas, canceladas, con sesiones internas y las que ya están a esa hora", () => {
    const eds = [
      { ...mi("2026-12-14"), id: 1 },
      { ...mi("2026-12-28", "07:30", { status: "cancelled" }), id: 2 },
      { ...mi("2027-01-04", "07:30", { sessionCount: 3 }), id: 3 },
      { ...mi("2027-01-11", "08:00"), id: 4 },
      { ...mi("2027-01-18"), id: 5 },
    ];
    expect(planRetime(eds, "08:00", NOW).map((x) => x.skip)).toEqual(["past", "cancelled", "sessions", "same", null]);
  });
  it("una hora de HOY que ya pasó no manda la convocatoria al pasado", () => {
    const e = { ...mi("2026-12-19", "18:00"), id: 1 };
    expect(planRetime([e], "10:00", NOW)[0].skip).toBe("past");
  });
  it("hora inválida: no cambia nada", () => {
    expect(planRetime([{ ...mi("2027-01-04"), id: 1 }], "25:00", NOW)[0].skip).toBe("invalid");
  });
  it("la hora local se conserva al cruzar el cambio de hora (28/03/2027 y 31/10/2027): 08:00 locales, distinto UTC", () => {
    const eds = [mi("2027-03-22"), mi("2027-03-29"), mi("2027-10-25"), mi("2027-11-01")].map((e, i) => ({ ...e, id: i + 1 }));
    const p = planRetime(eds, "08:00", NOW);
    expect(p.map((x) => hmOf(x.newStartsAt!, TZ))).toEqual(["08:00", "08:00", "08:00", "08:00"]);
    expect(new Date(p[0].newStartsAt!).toISOString()).toContain("T07:00"); // invierno UTC+1
    expect(new Date(p[1].newStartsAt!).toISOString()).toContain("T06:00"); // verano UTC+2
    expect(new Date(p[2].newStartsAt!).toISOString()).toContain("T06:00");
    expect(new Date(p[3].newStartsAt!).toISOString()).toContain("T07:00");
  });
  it("no modifica el resto de datos de la convocatoria (el plan solo propone inicio, fin y textos de hora)", () => {
    const [p] = planRetime([{ ...mi("2027-01-04"), id: 9 }], "08:00", NOW);
    expect(Object.keys(p).sort()).toEqual(["durationMin", "id", "label", "newEndsAt", "newHm", "newLabel", "newScheduleNote", "newStartsAt", "oldEndsAt", "oldHm", "oldStartsAt", "repair", "skip", "timezone"]);
  });
});

describe("reconcileSlots · la copia de fechas de un bono vendido sigue al calendario", () => {
  const slot = (d: string, hm: string, n: number) => {
    const s = at(d, hm);
    return { n, startsOn: d, startTime: hm, startsAt: s, endsAt: s + 30 * 60_000 };
  };
  const bono = [slot("2026-12-14", "07:30", 1), slot("2026-12-21", "07:30", 2), slot("2026-12-28", "07:30", 3), slot("2027-01-04", "07:30", 4)];
  const cal = (...x: Array<[string, string, "open" | "cancelled"?]>) => x.map(([d, hm, st]) => ({ startsAt: at(d, hm), endsAt: at(d, hm) + 30 * 60_000, status: st ?? ("open" as const) }));

  it("caso real: el 21/12 pasa de 07:30 a 08:00 → solo esa sesión cambia; la pasada (14/12) no se toca", () => {
    const r = reconcileSlots(bono, cal(["2026-12-14", "07:30"], ["2026-12-21", "08:00"], ["2026-12-28", "07:30"], ["2027-01-04", "07:30"]), TZ, NOW);
    expect(r.changed).toBe(1);
    expect(r.slots.map((s) => s.startTime)).toEqual(["07:30", "08:00", "07:30", "07:30"]);
    expect(r.slots[1].startsAt).toBe(at("2026-12-21", "08:00"));
    expect(r.slots[1].endsAt - r.slots[1].startsAt).toBe(30 * 60_000);
    expect(r.slots[0]).toBe(bono[0]);
  });
  it("es idempotente y no toca nada si ya coincide", () => {
    const c = cal(["2026-12-21", "08:00"], ["2026-12-28", "07:30"], ["2027-01-04", "07:30"]);
    const once = reconcileSlots(bono, c, TZ, NOW).slots;
    expect(reconcileSlots(once, c, TZ, NOW).changed).toBe(0);
  });
  it("sin convocatoria abierta ese día, o ambigua (dos a horas distintas), se deja como está", () => {
    expect(reconcileSlots(bono, cal(["2026-12-21", "08:00", "cancelled"]), TZ, NOW).changed).toBe(0);
    expect(reconcileSlots(bono, cal(["2026-12-21", "08:00"], ["2026-12-21", "09:00"]), TZ, NOW).changed).toBe(0);
  });
});

describe("reparación · convocatoria ya a la hora pedida pero con textos de hora desfasados (caso 21/12)", () => {
  it("normalizeTimeText solo reescribe el horario entero y el sufijo del nombre", () => {
    const a = { start: "08:00", end: "08:30" };
    expect(normalizeTimeText("07:30–08:00 (30 min)", a)).toBe("08:00–08:30 (30 min)");
    expect(normalizeTimeText("MORNING IMPULSE · 21.12.2026 · 07:30", a)).toBe("MORNING IMPULSE · 21.12.2026 · 08:00");
    expect(normalizeTimeText("Pausa de 10:00-10:15 en medio", a)).toBe("Pausa de 10:00-10:15 en medio");
    expect(normalizeTimeText("08:00–08:30 (30 min)", a)).toBe("08:00–08:30 (30 min)");
  });
  it("planRetime la marca como reparación (no «same») y no cambia fecha ni hora", () => {
    const e = { ...mi("2026-12-21", "08:00"), id: 127, scheduleNote: "07:30–08:00 (30 min)" };
    const [p] = planRetime([e], "08:00", NOW);
    expect(p.skip).toBeNull();
    expect(p.repair).toBe(true);
    expect(p.newStartsAt).toBe(e.startsAt);
    expect(p.newEndsAt).toBe(e.endsAt);
    expect(p.newScheduleNote).toBe("08:00–08:30 (30 min)");
    expect(p.newLabel).toBe(e.label);
  });
  it("si los textos ya son correctos sigue siendo «same»", () => {
    expect(planRetime([{ ...mi("2026-12-21", "08:00"), id: 1 }], "08:00", NOW)[0].skip).toBe("same");
  });
});
