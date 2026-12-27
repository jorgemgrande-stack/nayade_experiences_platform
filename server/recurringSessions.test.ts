/** Sesiones recurrentes de compra permanente: cálculo de fechas (zona horaria, DST, margen), validación y avisos. */
import { describe, expect, it } from "vitest";
import {
  buildRecurringNotice, buildZoomAccessNotice, isoWeekdayOf, isSafeZoomUrl, MORNING_IMPULSE_DEFAULTS, recurringLang, upcomingSessions, validateSchedule,
  type RecurringSchedule,
} from "../shared/recurringSessions";
import { utcMsToLocal } from "../shared/editions";
import { sameStartTime } from "../shared/recurringSessions";
import { invoiceLinesFor } from "./shopOrdersDb";
import { chargedInvoiceAmounts } from "./invoiceCalc";

const MI: RecurringSchedule = { ...MORNING_IMPULSE_DEFAULTS };
const utc = (s: string) => Date.parse(s);
const local = (ms: number, tz = MI.timezone) => utcMsToLocal(ms, tz);

describe("validateSchedule", () => {
  it("los valores de Morning Impulse son válidos", () => expect(validateSchedule(MI)).toEqual([]));
  it("detecta cada campo erróneo", () => {
    expect(validateSchedule({ ...MI, weekday: 0 })).toEqual(["weekday"]);
    expect(validateSchedule({ ...MI, weekday: 8 })).toEqual(["weekday"]);
    expect(validateSchedule({ ...MI, startTime: "7:30" })).toEqual(["startTime"]);
    expect(validateSchedule({ ...MI, startTime: "24:00" })).toEqual(["startTime"]);
    expect(validateSchedule({ ...MI, timezone: "Mars/Olympus" })).toEqual(["timezone"]);
    expect(validateSchedule({ ...MI, durationMinutes: 0 })).toEqual(["durationMinutes"]);
    expect(validateSchedule({ ...MI, sessionsCount: 0 })).toEqual(["sessionsCount"]);
    expect(validateSchedule({ ...MI, sessionsCount: 53 })).toEqual(["sessionsCount"]);
    expect(validateSchedule({ ...MI, leadMinutes: -1 })).toEqual(["leadMinutes"]);
  });
  it("una configuración no válida lanza al calcular", () => expect(() => upcomingSessions(0, { ...MI, timezone: "x" })).toThrow(/timezone/));
});

describe("upcomingSessions · lunes 07:30 Europe/Madrid, 4 sesiones", () => {
  it("compra entre semana: los 4 próximos lunes a las 07:30 locales (CET, UTC+1)", () => {
    const s = upcomingSessions(utc("2026-11-25T12:00:00Z"), MI); // miércoles
    expect(s.map((x) => x.startsOn)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(s[0].startsAt).toBe(utc("2026-11-30T06:30:00Z"));
    expect(s.map((x) => x.n)).toEqual([1, 2, 3, 4]);
    expect(s.every((x) => x.endsAt - x.startsAt === 30 * 60_000)).toBe(true);
    expect(s.every((x) => isoWeekdayOf(x.startsOn) === 1 && local(x.startsAt).endsWith("T07:30"))).toBe(true);
  });
  it("incorporación semanal: comprar otro día cambia la primera sesión, no la hora", () => {
    expect(upcomingSessions(utc("2026-12-01T09:00:00Z"), MI)[0].startsOn).toBe("2026-12-07"); // martes
    expect(upcomingSessions(utc("2026-12-06T09:00:00Z"), MI)[0].startsOn).toBe("2026-12-07"); // domingo
  });
  it("el mismo lunes: con margen suficiente entra esa mañana; sin margen, la semana siguiente", () => {
    expect(upcomingSessions(utc("2026-11-30T05:00:00Z"), MI)[0].startsOn).toBe("2026-11-30"); // 06:00 local, faltan 90 min
    expect(upcomingSessions(utc("2026-11-30T05:30:00Z"), MI)[0].startsOn).toBe("2026-11-30"); // faltan 60 min exactos: entra
    expect(upcomingSessions(utc("2026-11-30T05:31:00Z"), MI)[0].startsOn).toBe("2026-12-07"); // faltan 59 min
    expect(upcomingSessions(utc("2026-11-30T12:00:00Z"), MI)[0].startsOn).toBe("2026-12-07"); // ya pasó
  });
  it("el día lo marca la zona de la oferta, no UTC: domingo 23:30Z ya es lunes 00:30 en Madrid", () => {
    const s = upcomingSessions(utc("2026-11-29T23:30:00Z"), MI);
    expect(s[0].startsOn).toBe("2026-11-30");
  });
  it("sin margen (0) la sesión que empieza justo ahora aún cuenta; con margen mayor, no", () => {
    expect(upcomingSessions(utc("2026-11-30T06:30:00Z"), { ...MI, leadMinutes: 0 })[0].startsOn).toBe("2026-11-30");
    expect(upcomingSessions(utc("2026-11-30T06:30:00Z"), { ...MI, leadMinutes: 1 })[0].startsOn).toBe("2026-12-07");
  });
  it("cambio de hora de primavera (28/03/2027): sigue siendo 07:30 LOCAL, el desfase UTC cambia", () => {
    const s = upcomingSessions(utc("2027-03-20T10:00:00Z"), MI);
    expect(s.map((x) => x.startsOn)).toEqual(["2027-03-22", "2027-03-29", "2027-04-05", "2027-04-12"]);
    expect(s[0].startsAt).toBe(utc("2027-03-22T06:30:00Z")); // CET
    expect(s[1].startsAt).toBe(utc("2027-03-29T05:30:00Z")); // CEST
    expect(s.every((x) => local(x.startsAt).endsWith("T07:30"))).toBe(true);
    expect(s[1].startsAt - s[0].startsAt).toBe(7 * 24 * 3_600_000 - 3_600_000);
  });
  it("cambio de hora de otoño (25/10/2026): también conserva la hora local", () => {
    const s = upcomingSessions(utc("2026-10-20T10:00:00Z"), MI);
    expect(s.map((x) => x.startsOn)).toEqual(["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(s.every((x) => local(x.startsAt).endsWith("T07:30"))).toBe(true);
  });
  it("cruza el fin de año y respeta otras zonas", () => {
    const s = upcomingSessions(utc("2026-12-20T10:00:00Z"), { ...MI, timezone: "America/Mexico_City" });
    expect(s.map((x) => x.startsOn)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]);
    expect(s.every((x) => local(x.startsAt, "America/Mexico_City").endsWith("T07:30"))).toBe(true);
  });
  it("otro día y hora configurables", () => {
    const s = upcomingSessions(utc("2026-11-25T12:00:00Z"), { ...MI, weekday: 3, startTime: "18:15", sessionsCount: 2, durationMinutes: 90 }); // miércoles 18:15
    expect(s.map((x) => x.startsOn)).toEqual(["2026-11-25", "2026-12-02"]);
    expect(s[0].endsAt - s[0].startsAt).toBe(90 * 60_000);
  });
  it("es determinista: el mismo instante da las mismas sesiones", () => {
    const a = upcomingSessions(utc("2026-11-25T12:00:00Z"), MI);
    expect(upcomingSessions(utc("2026-11-25T12:00:00Z"), MI)).toEqual(a);
  });
});

describe("avisos de compra", () => {
  const slots = upcomingSessions(utc("2026-11-25T12:00:00Z"), MI);
  const base = { productName: "MORNING IMPULSE", slots, timezone: "Europe/Madrid", seats: 1 };
  it("con enlace real: lo incluye como botón", () => {
    const n = buildRecurringNotice({ ...base, lang: "es", zoomUrl: "https://us02web.zoom.us/j/123456789" });
    expect(n.cta).toEqual({ label: "Ir a la sesión de Zoom", url: "https://us02web.zoom.us/j/123456789" });
    expect(n.paragraphs.join("\n")).toContain("lunes, 30 de noviembre de 2026, 07:30 (Europe/Madrid)");
  });
  it("SIN enlace: no hay botón y lo dice (no promete acceso)", () => {
    const n = buildRecurringNotice({ ...base, lang: "es", zoomUrl: null });
    expect(n.cta).toBeNull();
    expect(n.paragraphs.join("\n")).toContain("Todavía no hay enlace de Zoom");
  });
  it("cuatro idiomas, con el nombre y las fechas; idioma desconocido: alemán", () => {
    for (const l of ["de", "es", "en", "fr"]) {
      const n = buildRecurringNotice({ ...base, lang: l, zoomUrl: null });
      expect(n.subject).toContain("MORNING IMPULSE");
      expect(n.paragraphs.length).toBe(1 + 4 + 1);
    }
    expect(recurringLang("it")).toBe("de");
    expect(recurringLang(undefined)).toBe("de");
    expect(buildRecurringNotice({ ...base, lang: "xx", zoomUrl: null }).title).toBe("Deine Teilnahme ist bestätigt");
  });
  it("varias plazas se indican", () => {
    expect(buildRecurringNotice({ ...base, lang: "en", seats: 2, zoomUrl: null }).paragraphs.join("\n")).toContain("Places booked: 2.");
  });
  it("aviso posterior de Zoom con el enlace", () => {
    const n = buildZoomAccessNotice({ lang: "fr", productName: "MORNING IMPULSE", slots, timezone: "Europe/Madrid", zoomUrl: "https://zoom.us/j/1" });
    expect(n.cta?.url).toBe("https://zoom.us/j/1");
    expect(n.subject).toContain("Zoom");
  });
  it("solo enlaces https sin credenciales", () => {
    expect(isSafeZoomUrl("https://zoom.us/j/1")).toBe(true);
    for (const u of ["http://zoom.us/j/1", "javascript:alert(1)", "https://user:pw@zoom.us/j/1", "", "zoom.us/j/1", 5, null]) expect(isSafeZoomUrl(u)).toBe(false);
  });
});

describe("IVA provisional del 21 % sobre el PVP de Morning Impulse (49 € con IVA incluido)", () => {
  it("49 € → base 40,50 € + cuota 8,50 €; no se suma el IVA encima", () => {
    const items = invoiceLinesFor([{ productId: 24, productName: "MORNING IMPULSE", people: 1, amountTotal: 4900 }], new Map([[24, 21]]));
    expect(items[0]).toMatchObject({ total: 49, taxRate: 21, fiscalRegime: "general" });
    const a = chargedInvoiceAmounts(items, 49);
    expect([a.subtotal, a.taxAmount, a.total]).toEqual([40.5, 8.5, 49]);
  });
});

// ─── Bono según el calendario publicado (MORNING IMPULSE: 4 lunes con sesión, pausa 23/12–07/01) ────────────────────────

import { planSessions, startOptions, weeklyBlock, sessionsFromCalendar, type CalendarDate } from "../shared/recurringSessions";
import { localToUtcMs } from "../shared/editions";

/** Calendario de lunes 07:30 Europe/Madrid del 07/12/2026 al 20/12/2027 sin los lunes de la pausa (28/12/2026, 04/01/2027, 27/12/2027). */
function calendarioLunes(): CalendarDate[] {
  const out: CalendarDate[] = [];
  for (let t = Date.UTC(2026, 11, 7); t <= Date.UTC(2027, 11, 31); t += 7 * 86_400_000) {
    const d = new Date(t);
    const ds = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    const m = d.getUTCMonth() + 1, day = d.getUTCDate();
    if ((m === 12 && day >= 23) || (m === 1 && day <= 7)) continue;
    const startsAt = localToUtcMs(`${ds}T07:30`, MI.timezone) as number;
    out.push({ startsAt, endsAt: startsAt + 30 * 60_000 });
  }
  return out;
}
const CAL = calendarioLunes();
const dias = (s: { startsOn: string }[]) => s.map((x) => x.startsOn);

describe("planSessions · bono de 4 sesiones según el calendario publicado", () => {
  it("semanas normales: compra un miércoles → los 4 lunes siguientes del calendario a las 07:30 locales", () => {
    const s = planSessions(utc("2026-12-02T12:00:00Z"), MI, CAL);
    expect(dias(s)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2027-01-11"]);
    expect(s.every((x) => local(x.startsAt).endsWith("T07:30") && x.endsAt - x.startsAt === 30 * 60_000)).toBe(true);
    expect(s.map((x) => x.n)).toEqual([1, 2, 3, 4]);
  });
  it("cruce de la pausa: compra el 16/12 → 21/12 y después salta al 11/01 (no hay sesión el 28/12 ni el 04/01)", () => {
    expect(dias(planSessions(utc("2026-12-16T10:00:00Z"), MI, CAL))).toEqual(["2026-12-21", "2027-01-11", "2027-01-18", "2027-01-25"]);
  });
  it("compra en plena pausa (30/12): la primera sesión es el primer lunes publicado después, 11/01", () => {
    expect(dias(planSessions(utc("2026-12-30T10:00:00Z"), MI, CAL))).toEqual(["2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]);
  });
  it("compra después de la sesión del lunes (lunes 09:00 locales): ese lunes ya no cuenta", () => {
    expect(dias(planSessions(utc("2026-12-07T08:00:00Z"), MI, CAL))).toEqual(["2026-12-14", "2026-12-21", "2027-01-11", "2027-01-18"]);
  });
  it("compra el lunes con menos de 60 min de antelación (06:45 locales) también salta ese lunes; con más antelación (06:00) entra", () => {
    expect(dias(planSessions(utc("2026-12-07T05:45:00Z"), MI, CAL))[0]).toBe("2026-12-14");
    expect(dias(planSessions(utc("2026-12-07T05:00:00Z"), MI, CAL))[0]).toBe("2026-12-07");
  });
  it("sin calendario (producto sin convocatorias abiertas): regla semanal de siempre", () => {
    expect(planSessions(utc("2026-12-02T12:00:00Z"), MI, [])).toEqual(upcomingSessions(utc("2026-12-02T12:00:00Z"), MI));
    expect(planSessions(utc("2026-12-02T12:00:00Z"), MI, null)).toEqual(upcomingSessions(utc("2026-12-02T12:00:00Z"), MI));
    expect(sessionsFromCalendar(utc("2026-12-02T12:00:00Z"), MI, [])).toBeNull();
  });
  it("calendario agotado: las fechas que quedan y, después de la última, la regla semanal", () => {
    const s = planSessions(utc("2027-12-15T12:00:00Z"), MI, CAL);
    expect(dias(s)).toEqual(["2027-12-20", "2027-12-27", "2028-01-03", "2028-01-10"]);
  });
  it("el calendario se ordena y deduplica, y respeta la hora de fin publicada", () => {
    const dup = [CAL[1], CAL[0], CAL[0], { startsAt: CAL[2].startsAt, endsAt: CAL[2].startsAt + 45 * 60_000 }];
    const s = sessionsFromCalendar(utc("2026-12-02T12:00:00Z"), MI, dup)!;
    expect(dias(s).slice(0, 3)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(s[2].endsAt - s[2].startsAt).toBe(45 * 60_000);
  });
  it("el aviso tras el pago lista exactamente esas fechas (mismo cálculo antes y después de pagar)", () => {
    const s = planSessions(utc("2026-12-16T10:00:00Z"), MI, CAL);
    const n = buildRecurringNotice({ lang: "es", productName: "MORNING IMPULSE", slots: s, timezone: MI.timezone, seats: 1, zoomUrl: null });
    expect(n.paragraphs.filter((p) => /^\d\. /.test(p))).toEqual([
      "1. lunes, 21 de diciembre de 2026, 07:30 (Europe/Madrid)",
      "2. lunes, 11 de enero de 2027, 07:30 (Europe/Madrid)",
      "3. lunes, 18 de enero de 2027, 07:30 (Europe/Madrid)",
      "4. lunes, 25 de enero de 2027, 07:30 (Europe/Madrid)",
    ]);
  });
});

// ─── Margen del checkout: lo visto al abrir el pago es lo concedido al pagar ───────────────────────────────────────────────

import { CHECKOUT_PLAN_TTL_MS, planForCheckout } from "../shared/recurringSessions";

describe("planForCheckout · la selección enseñada sigue válida cuando llega el pago (sesión de Stripe de 31 min)", () => {
  const LUNES_0730 = utc("2026-12-07T06:30:00Z"); // lunes 07/12 07:30 Europe/Madrid
  it("el caso de Dirección: checkout abierto 70 min antes (quedan más de 60) pero el pago llega pasado el límite → se enseña y se concede desde la siguiente fecha, idéntico antes y después", () => {
    const abierto = LUNES_0730 - 70 * 60_000;
    const p = planForCheckout(abierto, MI, CAL);
    expect(dias(p.slots)).toEqual(["2026-12-14", "2026-12-21", "2027-01-11", "2027-01-18"]);
    expect(p.validUntil).toBeGreaterThanOrEqual(abierto + CHECKOUT_PLAN_TTL_MS);
    // El pago llega 15 min después (ya a menos de 60 min de la sesión del 07/12): la selección fijada sigue siendo válida
    expect(p.validUntil).toBeGreaterThan(abierto + 15 * 60_000);
    expect(p.slots[0].startsAt).toBeGreaterThan(abierto + 15 * 60_000);
  });
  it("si el límite de antelación cae dentro del margen del checkout, se parte ya de la siguiente fecha", () => {
    // Abierto 80 min antes: T−60 queda a 20 min, dentro de los 31 min de la sesión de pago → se enseña desde el 14/12
    const p = planForCheckout(LUNES_0730 - 80 * 60_000, MI, CAL);
    expect(dias(p.slots)).toEqual(["2026-12-14", "2026-12-21", "2027-01-11", "2027-01-18"]);
    expect(p.validUntil).toBeGreaterThanOrEqual(LUNES_0730 - 80 * 60_000 + CHECKOUT_PLAN_TTL_MS);
  });
  it("abierto con holgura (2 h antes): incluye la sesión del día y la selección vale más de 31 min", () => {
    const p = planForCheckout(LUNES_0730 - 120 * 60_000, MI, CAL);
    expect(dias(p.slots)[0]).toBe("2026-12-07");
    expect(p.validUntil - (LUNES_0730 - 120 * 60_000)).toBe(60 * 60_000);
  });
  it("abierto después de la sesión: la siguiente fecha; con la pausa, el 11/01 tras el 21/12", () => {
    expect(dias(planForCheckout(utc("2026-12-21T09:00:00Z"), MI, CAL).slots)).toEqual(["2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]);
  });
  it("sin calendario aplica la misma regla sobre la regla semanal", () => {
    const p = planForCheckout(LUNES_0730 - 80 * 60_000, MI, []);
    expect(dias(p.slots)[0]).toBe("2026-12-14");
  });
});

// ─── «Próximas fechas»: las convocatorias de un producto con bono se agrupan en una tarjeta ────────────────────────────────

import { endTimeOf, groupRecurringUpcoming, weekdayName, type PublicRecurringOffer } from "../shared/recurringUpcoming";
import { siteUiText, fillUiText } from "../shared/siteUiText";

describe("groupRecurringUpcoming · una tarjeta por producto con bono", () => {
  const offer: PublicRecurringOffer = { productId: 24, variantId: 12, weekday: 1, startTime: "07:30", durationMinutes: 30, sessionsCount: 4, timezone: "Europe/Madrid", active: false };
  const it_ = (id: number, experienceId: number, startsAt: number) => ({ id, experienceId, startsAt });
  it("MORNING IMPULSE (3 lunes) + un retiro → 2 entradas: el grupo con la próxima sesión y el total, y el retiro tal cual", () => {
    const items = [it_(15, 24, 100), it_(7, 28, 150), it_(16, 24, 200), it_(17, 24, 300)];
    const out = groupRecurringUpcoming(items, [offer]);
    expect(out.map((x) => x.kind)).toEqual(["group", "edition"]);
    expect(out[0].kind === "group" && out[0].e.id).toBe(15);
    expect(out[0].kind === "group" && out[0].total).toBe(3);
    expect(out[1].e.id).toBe(7);
  });
  it("representa al grupo la sesión más próxima aunque llegue desordenada; sin ofertas no agrupa nada", () => {
    const items = [it_(16, 24, 200), it_(15, 24, 100)];
    const out = groupRecurringUpcoming(items, [offer]);
    expect(out).toHaveLength(1);
    expect(out[0].e.id).toBe(15);
    expect(groupRecurringUpcoming(items, []).map((x) => x.kind)).toEqual(["edition", "edition"]);
  });
  it("hora de fin y nombre del día en cada idioma; textos de la tarjeta sin literales", () => {
    expect(endTimeOf("07:30", 30)).toBe("08:00");
    expect(endTimeOf("23:45", 30)).toBe("00:15");
    expect(weekdayName(1, "es")).toBe("Lunes");
    expect(weekdayName(1, "de")).toBe("Montag");
    expect(weekdayName(7, "en")).toBe("Sunday");
    const es = siteUiText("es"), de = siteUiText("de");
    expect(fillUiText(es.recurringWeeklyLine, { weekday: weekdayName(1, "es"), start: "07:30", end: "08:00", place: "Online · Zoom" })).toBe("Lunes de 07:30 a 08:00 · Online · Zoom");
    expect(fillUiText(es.recurringBonoLine, { n: "4", price: "49,00 €" })).toBe("Bono de 4 sesiones · 49,00 € en total, IVA incluido");
    expect(fillUiText(de.recurringWeeklyLine, { weekday: weekdayName(1, "de"), start: "07:30", end: "08:00", place: "Online · Zoom" })).toBe("Montag von 07:30 bis 08:00 Uhr · Online · Zoom");
    expect(fillUiText(de.recurringBonoLine, { n: "4", price: "49,00 €" })).toBe("Paket mit 4 Sitzungen · 49,00 € gesamt, inkl. MwSt.");
    expect(es.recurringSeeDates).toBe("Ver próximas fechas");
    expect(de.recurringSeeDates).toBe("Nächste Termine ansehen");
  });
});

describe("elegir la primera sesión · cuatro semanas seguidas (calendario lunes 07/12/2026 – 31/05/2027, 08:00 Madrid)", () => {
  const SCHED = { weekday: 1, startTime: "08:00", timezone: "Europe/Madrid", durationMinutes: 30, sessionsCount: 4, leadMinutes: 60 };
  const mondays: string[] = [];
  for (let t = Date.UTC(2026, 11, 7); t <= Date.UTC(2027, 4, 31); t += 7 * 86_400_000) mondays.push(new Date(t).toISOString().slice(0, 10));
  const at = (d: string) => localToUtcMs(`${d}T08:00`, "Europe/Madrid") as number;
  const calendar = (over: Record<string, { open?: boolean; seatsLeft?: number | null } | "ausente"> = {}) =>
    mondays.filter((d) => over[d] !== "ausente").map((d) => ({ startsAt: at(d), endsAt: at(d) + 30 * 60_000, open: true, seatsLeft: null as number | null, ...(over[d] as object | undefined) }));
  const NOW = Date.parse("2026-12-01T10:00:00Z");
  const days = (slots: { startsOn: string }[] | null) => slots?.map((s) => s.startsOn) ?? null;

  it("son 26 lunes, con las 08:00 locales antes y después del cambio de hora", () => {
    expect(mondays).toHaveLength(26);
    expect(new Date(at("2027-03-22")).toISOString()).toContain("T07:00");
    expect(new Date(at("2027-03-29")).toISOString()).toContain("T06:00");
  });
  it("inicio en diciembre que cruza a enero: 14, 21, 28 y 4", () => {
    expect(days(weeklyBlock(at("2026-12-14"), SCHED, calendar()))).toEqual(["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  });
  it("el último inicio posible es el 10/05; el 17, 24 y 31 de mayo no empiezan bono", () => {
    const starts = startOptions(NOW, SCHED, calendar()).map((o) => o.slots[0].startsOn);
    expect(starts[0]).toBe("2026-12-07");
    expect(starts.at(-1)).toBe("2027-05-10");
    expect(days(weeklyBlock(at("2027-05-10"), SCHED, calendar()))).toEqual(["2027-05-10", "2027-05-17", "2027-05-24", "2027-05-31"]);
    for (const d of ["2027-05-17", "2027-05-24", "2027-05-31"]) expect(weeklyBlock(at(d), SCHED, calendar())).toBeNull();
  });
  it("una sesión completa, cancelada o ausente deshabilita los inicios que la incluyen; nunca salta a una quinta semana", () => {
    for (const over of [{ "2027-01-18": { open: false } }, { "2027-01-18": { seatsLeft: 0 } }, { "2027-01-18": "ausente" as const }]) {
      const starts = startOptions(NOW, SCHED, calendar(over)).map((o) => o.slots[0].startsOn);
      for (const d of ["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18"]) expect(starts).not.toContain(d);
      expect(starts).toContain("2026-12-21");
      expect(starts).toContain("2027-01-25");
    }
  });
  it("las plazas se piden para todos los participantes", () => {
    const cal = calendar({ "2027-02-08": { seatsLeft: 2 } });
    expect(weeklyBlock(at("2027-02-01"), SCHED, cal, 2)).not.toBeNull();
    expect(weeklyBlock(at("2027-02-01"), SCHED, cal, 3)).toBeNull();
  });
  it("solo vale el día y la hora de la oferta, y con la antelación mínima", () => {
    expect(weeklyBlock(at("2026-12-14") + 86_400_000, SCHED, calendar())).toBeNull();
    const first = (now: number) => startOptions(now, SCHED, calendar())[0].slots[0].startsOn;
    expect(first(at("2026-12-07") - 59 * 60_000)).toBe("2026-12-14");
    expect(first(at("2026-12-07") - 61 * 60_000)).toBe("2026-12-07");
  });
});

describe("INCIDENCIA 19/12/2026 · cambiar la hora de UNA convocatoria no la retira de la venta (oferta lunes 07:30, convocatoria 21/12 a las 08:00)", () => {
  const SCHED = { weekday: 1, startTime: "07:30", timezone: "Europe/Madrid", durationMinutes: 30, sessionsCount: 4, leadMinutes: 60 };
  const mondays: string[] = [];
  for (let t = Date.UTC(2026, 11, 7); t <= Date.UTC(2027, 4, 31); t += 7 * 86_400_000) mondays.push(new Date(t).toISOString().slice(0, 10));
  const at = (d: string, hm = "07:30") => localToUtcMs(`${d}T${hm}`, "Europe/Madrid") as number;
  const calendar = (hours: Record<string, string> = {}, over: Record<string, { open?: boolean; seatsLeft?: number | null }> = {}) =>
    mondays.map((d) => {
      const s = at(d, hours[d] ?? "07:30");
      return { startsAt: s, endsAt: s + 30 * 60_000, open: true, seatsLeft: null as number | null, ...(over[d] ?? {}) };
    });
  const NOW = Date.parse("2026-12-19T10:00:00Z");
  const hm = (ms: number) => utcMsToLocal(ms, "Europe/Madrid").slice(11, 16);

  it("el 21/12 a las 08:00 SE OFRECE como inicio, con sus cuatro fechas y cada una a su hora", () => {
    const o = startOptions(NOW, SCHED, calendar({ "2026-12-21": "08:00" }));
    expect(o[0].slots.map((s) => `${s.startsOn} ${s.startTime}`)).toEqual(["2026-12-21 08:00", "2026-12-28 07:30", "2027-01-04 07:30", "2027-01-11 07:30"]);
    expect(o[0].slots[0].endsAt - o[0].slots[0].startsAt).toBe(30 * 60_000);
    expect(o.map((x) => x.slots[0].startsOn).slice(0, 3)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
  });
  it("el 28/12 a las 07:30 sigue funcionando y no depende de la hora del 21/12", () => {
    for (const hours of [{}, { "2026-12-21": "08:00" }, { "2026-12-21": "09:15" }]) {
      const b = weeklyBlock(at("2026-12-28"), SCHED, calendar(hours));
      expect(b?.map((s) => s.startsOn)).toEqual(["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18"]);
    }
  });
  it("un inicio anterior arrastra la sesión retocada con su hora nueva (14/12 → 21/12 a las 08:00)", () => {
    const b = weeklyBlock(at("2026-12-14"), SCHED, calendar({ "2026-12-21": "08:00" }))!;
    expect(b.map((s) => s.startTime)).toEqual(["07:30", "08:00", "07:30", "07:30"]);
  });
  it("horas distintas en varias semanas y a través del cambio de hora de primavera (28/03/2027): cada una conserva su hora LOCAL", () => {
    const hours = { "2027-03-15": "08:00", "2027-03-22": "08:30", "2027-03-29": "09:00", "2027-04-05": "07:45" };
    const b = weeklyBlock(at("2027-03-15", "08:00"), SCHED, calendar(hours))!;
    expect(b.map((s) => `${s.startsOn} ${hm(s.startsAt)}`)).toEqual(["2027-03-15 08:00", "2027-03-22 08:30", "2027-03-29 09:00", "2027-04-05 07:45"]);
    expect(b[1].startsAt - b[0].startsAt).toBe(7 * 86_400_000 + 30 * 60_000); // invierno → invierno
    expect(b[2].startsAt - b[1].startsAt).toBe(7 * 86_400_000 + 30 * 60_000 - 3_600_000); // cruza el cambio: 1 h menos en UTC
  });
  it("sigue sin saltar semanas ni aceptar días que no son el de la oferta, y la restricción de plazas/estado se mantiene", () => {
    expect(weeklyBlock(at("2026-12-22", "08:00"), SCHED, calendar())).toBeNull();
    expect(weeklyBlock(at("2026-12-21", "08:00"), SCHED, calendar({ "2026-12-21": "08:00" }, { "2027-01-04": { open: false } }))).toBeNull();
    expect(weeklyBlock(at("2026-12-21", "08:00"), SCHED, calendar({ "2026-12-21": "08:00" }, { "2027-01-04": { seatsLeft: 0 } }))).toBeNull();
    const sinSemana = calendar({ "2026-12-21": "08:00" }).filter((c) => hm(c.startsAt) !== "x" && utcMsToLocal(c.startsAt, "Europe/Madrid").slice(0, 10) !== "2027-01-04");
    expect(weeklyBlock(at("2026-12-21", "08:00"), SCHED, sinSemana)).toBeNull();
  });
  it("una hora retocada que no coincide con ninguna convocatoria (hora que no existe) no se ofrece como inicio", () => {
    expect(weeklyBlock(at("2026-12-21", "08:00"), SCHED, calendar())).toBeNull(); // el calendario dice 07:30: 08:00 no es una convocatoria
  });
  it("dos convocatorias el mismo día (una cancelada y otra abierta): vale la abierta", () => {
    const cal = [...calendar({ "2026-12-21": "08:00" }), { startsAt: at("2027-01-04", "06:00"), endsAt: at("2027-01-04", "06:30"), open: false, seatsLeft: null as number | null }];
    expect(weeklyBlock(at("2026-12-21", "08:00"), SCHED, cal)?.map((s) => s.startsOn)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]);
  });
});

describe("línea del carrito del bono: la hora de cada sesión", () => {
  it("todas a la misma hora → una sola hora para la línea", () => {
    expect(sameStartTime([{ startTime: "07:30" }, { startTime: "07:30" }, { startTime: "07:30" }])).toBe(true);
  });
  it("21/12 movida a las 08:00 y el resto a las 07:30 → no se puede mostrar la hora de la primera para todas", () => {
    expect(sameStartTime([{ startTime: "08:00" }, { startTime: "07:30" }, { startTime: "07:30" }, { startTime: "07:30" }])).toBe(false);
  });
  it("sin sesiones no rompe", () => {
    expect(sameStartTime([])).toBe(true);
  });
});
