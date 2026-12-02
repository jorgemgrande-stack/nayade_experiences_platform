/**
 * Inicio (resumen del negocio): reglas puras de shared/coreHomeSummary.ts y de los bloques de la portada.
 *  - Periodo de N días civiles de Madrid terminando hoy, con el tramo anterior equivalente.
 *  - Cobros por la fecha efectiva (`paidAt`): sin ella no entran en el periodo y el dato sale parcial; las líneas de un
 *    pedido cuentan una vez; la variación solo con periodo anterior con datos.
 *  - Agenda: agrupación por producto (una oferta recurrente = una fila), ocupación solo con aforo.
 *  - Atención: orden por urgencia y recorte a cinco.
 */
import { describe, expect, it } from "vitest";
import {
  dayStartIn,
  groupAgenda,
  occupancy,
  periodDays,
  periodRange,
  summarizeCollected,
  type PaidRow,
} from "../shared/coreHomeSummary";
import { rankAttention } from "../client/src/pages/admin/home/AttentionBar";
import { describeSeries } from "../client/src/pages/admin/home/BusinessSummary";
import { formatBytes } from "../client/src/pages/admin/home/AcademyCard";

const DAY = 86_400_000;
// 18/11/2036 10:00 en Madrid (invierno, UTC+1)
const NOW = Date.UTC(2036, 10, 18, 9, 0);

describe("periodo", () => {
  it("empieza en el día civil de Madrid y termina mañana (fin exclusivo)", () => {
    const r = periodRange(NOW, 7);
    expect(new Date(r.to).toISOString()).toBe("2036-11-18T23:00:00.000Z"); // 19/11 00:00 Madrid
    expect(new Date(r.from).toISOString()).toBe("2036-11-11T23:00:00.000Z"); // 12/11 00:00 Madrid: 7 días con hoy
    expect(r.prevTo).toBe(r.from);
    expect(new Date(r.prevFrom).toISOString()).toBe("2036-11-04T23:00:00.000Z");
    expect(periodDays(r)).toEqual(["2036-11-12", "2036-11-13", "2036-11-14", "2036-11-15", "2036-11-16", "2036-11-17", "2036-11-18"]);
  });
  it("cruza el cambio de hora sin perder ni duplicar días", () => {
    // 2/11/2036 (el cambio a invierno es el 26/10/2036)
    const r = periodRange(Date.UTC(2036, 10, 2, 12), 30);
    expect(periodDays(r)).toHaveLength(30);
    expect(periodDays(r)[0]).toBe("2036-10-04");
    expect(periodDays({ from: r.prevFrom, to: r.prevTo, tz: r.tz })).toHaveLength(30);
  });
  it("dayStartIn: medianoche local de la zona", () => {
    expect(new Date(dayStartIn(Date.UTC(2036, 6, 15, 23, 30), "Europe/Madrid")).toISOString()).toBe("2036-07-15T22:00:00.000Z"); // 16/07 00:00 CEST
    expect(new Date(dayStartIn(Date.UTC(2036, 6, 15, 10), "UTC")).toISOString()).toBe("2036-07-15T00:00:00.000Z");
  });
});

describe("cobros del periodo", () => {
  const range = periodRange(NOW, 7);
  const row = (over: Partial<PaidRow>): PaidRow => ({ paidAt: NOW - DAY, createdAt: NOW - 2 * DAY, amountPaid: 1000, amountTotal: 1000, key: "p:A", ...over });

  it("suma por fecha de cobro, una vez por pedido, y arma la serie sin huecos", () => {
    const s = summarizeCollected([row({ key: "p:A", amountPaid: 1000 }), row({ key: "p:A", amountPaid: 500 }), row({ key: "r:9", paidAt: NOW - 3 * DAY, amountPaid: 2000 })], range);
    expect(s.amount).toBe(35);
    expect(s.count).toBe(2);
    expect(s.series).toHaveLength(7);
    expect(s.series.find((p) => p.date === "2036-11-17")?.amount).toBe(15);
    expect(s.series.find((p) => p.date === "2036-11-15")?.amount).toBe(20);
    expect(s.previous).toBeNull();
    expect(s.change).toBeNull();
    expect(s.coverage).toEqual({ withoutPaidAt: 0, amountFromTotal: 0 });
  });
  it("sin fecha de cobro no se data con la de creación: queda fuera y se anota la cobertura", () => {
    const s = summarizeCollected([row({ paidAt: null, amountPaid: 9999 })], range);
    expect(s.amount).toBe(0);
    expect(s.count).toBe(0);
    expect(s.coverage.withoutPaidAt).toBe(1);
  });
  it("importe: el cobrado; si no consta, el total (y se anota)", () => {
    const s = summarizeCollected([row({ amountPaid: 0, amountTotal: 700 }), row({ key: "p:B", amountPaid: null, amountTotal: 300 })], range);
    expect(s.amount).toBe(10);
    expect(s.coverage.amountFromTotal).toBe(2);
  });
  it("variación solo con periodo anterior con datos", () => {
    const s = summarizeCollected([row({ amountPaid: 1500 }), row({ key: "p:P", paidAt: range.prevFrom + DAY, amountPaid: 1000 })], range);
    expect(s.previous).toEqual({ amount: 10, count: 1 });
    expect(s.change).toBe(0.5);
    const none = summarizeCollected([row({ amountPaid: 1500 })], range);
    expect(none.previous).toBeNull();
    expect(none.change).toBeNull();
  });
  it("lo cobrado fuera de los dos tramos no cuenta", () => {
    const s = summarizeCollected([row({ paidAt: range.prevFrom - 1 }), row({ paidAt: range.to })], range);
    expect(s.amount).toBe(0);
    expect(s.previous).toBeNull();
  });
});

describe("agenda agrupada", () => {
  const ed = (id: number, experienceId: number, offset: number, over: Record<string, unknown> = {}) => ({
    id, experienceId, productTitle: `P${experienceId}`, label: `Ed ${id}`, status: "open", startsAt: NOW + offset, endsAt: null, timezone: "Europe/Madrid", capacity: null, reserved: 0, ...over,
  });
  it("una fila por producto con la próxima fecha y cuántas más; borradores y canceladas fuera", () => {
    const g = groupAgenda([ed(3, 24, 2 * DAY), ed(1, 24, DAY), ed(2, 24, 3 * DAY), ed(9, 1, 1.5 * DAY), ed(7, 1, DAY / 2, { status: "draft" }), ed(8, 5, DAY, { status: "cancelled" })], NOW, (x) => `/p/${x}`);
    expect(g.map((x) => [x.experienceId, x.next.editionId, x.count, x.href])).toEqual([[24, 1, 3, "/p/24"], [1, 9, 1, "/p/1"]]);
  });
  it("una convocatoria en curso (empezó ayer, termina mañana) sigue en agenda; una terminada no", () => {
    const g = groupAgenda([ed(1, 24, -DAY, { endsAt: NOW + DAY }), ed(2, 7, -3 * DAY, { endsAt: NOW - DAY })], NOW, () => "#");
    expect(g.map((x) => x.experienceId)).toEqual([24]);
  });
  it("ocupación solo con aforo definido", () => {
    expect(occupancy({ capacity: null, reserved: 5 })).toBeNull();
    expect(occupancy({ capacity: 0, reserved: 0 })).toBeNull();
    expect(occupancy({ capacity: 10, reserved: 4 })).toEqual({ pct: 40, full: false });
    expect(occupancy({ capacity: 10, reserved: 12 })).toEqual({ pct: 100, full: true });
  });
});

describe("requiere atención", () => {
  it("ordena por severidad y luego por cantidad, y recorta a cinco con el resto contado", () => {
    const items = [
      { key: "a", severity: "info" as const, text: "a", count: 9, href: "#" },
      { key: "b", severity: "critical" as const, text: "b", count: 1, href: "#" },
      { key: "c", severity: "warning" as const, text: "c", count: 2, href: "#" },
      { key: "d", severity: "warning" as const, text: "d", count: 7, href: "#" },
      { key: "e", severity: "info" as const, text: "e", href: "#" },
      { key: "f", severity: "info" as const, text: "f", count: 3, href: "#" },
    ];
    const r = rankAttention(items);
    expect(r.shown.map((x) => x.key)).toEqual(["b", "d", "c", "a", "f"]);
    expect(r.rest).toBe(1);
  });
});

describe("lectura del gráfico y de los bytes", () => {
  it("serie: máximo con su día y media; vacía o toda a cero → null", () => {
    expect(describeSeries([])).toBeNull();
    expect(describeSeries([{ date: "2036-11-01", amount: 0 }])).toBeNull();
    expect(describeSeries([{ date: "2036-11-01", amount: 10 }, { date: "2036-11-02", amount: 30 }, { date: "2036-11-03", amount: 20 }])).toEqual({ max: 30, maxDay: "2036-11-02", avg: 20 });
  });
  it("bytes legibles", () => {
    const f = { number: (n: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat("es-ES", o).format(n) };
    expect(formatBytes(3.2 * 1024 ** 3, f)).toBe("3,2 GB");
    expect(formatBytes(15 * 1024 ** 2, f)).toBe("15 MB");
    expect(formatBytes(500, f)).toBe("1 KB");
  });
});
