/** Reglas puras de la economía de telefonía (shared/zadarmaEconomics.ts). Importes y porcentajes ficticios. */
import { describe, it, expect } from "vitest";
import {
  parseAmountMinor, parseSettlementCsv, rateOn, ratesOverlap, summarize, isDate,
  type Attribution, type CommissionRate, type Entry,
} from "../../shared/zadarmaEconomics";

const rate = (over: Partial<CommissionRate> = {}): CommissionRate => ({ id: 1, rateBps: 800, validFrom: "2026-01-01", validTo: "2026-10-31", note: null, createdBy: "t", createdAt: 0, voidedAt: null, ...over });
const entry = (over: Partial<Entry>): Entry => ({ id: 1, kind: "topup", tenantId: "a", period: "2026-10", date: "2026-10-10", amountMinor: 10_000, currency: "EUR", reference: "r", note: null, source: "manual", createdBy: "t", createdAt: 0, voidedAt: null, voidedBy: null, voidReason: null, ...over });
const confirmed: Attribution = { tenantId: "a", state: "confirmed", attributedFrom: "2026-10-05", note: "x", updatedBy: "t", updatedAt: 0 };

describe("importes y fechas", () => {
  it("acepta coma o punto y rechaza lo ambiguo", () => {
    expect(parseAmountMinor("12,3")).toBe(1230);
    expect(parseAmountMinor("0.07")).toBe(7);
    for (const bad of ["1.234,50", "-3", "0", "1e3", "12,345", ""]) expect(parseAmountMinor(bad)).toBeNull();
  });
  it("solo admite fechas reales", () => {
    expect(isDate("2026-12-01")).toBe(true);
    expect(isDate("2026-02-30")).toBe(false);
  });
});

describe("porcentajes por vigencia", () => {
  it("el último día cuenta y no se solapan", () => {
    const r = [rate(), rate({ id: 2, rateBps: 500, validFrom: "2026-11-01", validTo: null })];
    expect(rateOn(r, "2026-10-31")?.rateBps).toBe(800);
    expect(rateOn(r, "2026-11-01")?.rateBps).toBe(500);
    expect(rateOn(r, "2025-12-31")).toBeNull();
    expect(ratesOverlap(r[0]!, r[1]!)).toBe(false);
    expect(ratesOverlap(rate({ validTo: null }), r[1]!)).toBe(true);
  });
});

describe("resumen", () => {
  it("solo estima lo atribuido desde su fecha y con porcentaje; nunca mezcla monedas ni cuenta lo anulado", () => {
    const { periods, totals } = summarize(
      [
        entry({ date: "2026-10-04" }),
        entry({ date: "2026-10-05" }),
        entry({ tenantId: "b" }),
        entry({ currency: "USD" }),
        entry({ period: "2026-11", date: "2026-11-02" }),
        entry({ kind: "commission", tenantId: null, amountMinor: 700 }),
        entry({ kind: "settlement", tenantId: null, amountMinor: 600 }),
        entry({ kind: "settlement", tenantId: null, amountMinor: 999, voidedAt: 1 }),
      ],
      [rate()],
      [confirmed],
    );
    expect(periods.find((p) => p.period === "2026-10" && p.currency === "EUR")).toMatchObject({ topupsMinor: 30_000, unattributedTopupsMinor: 20_000, estimatedMinor: 800, confirmedMinor: 700, receivedMinor: 600, pendingMinor: 100, estimateGapMinor: 100 });
    expect(periods.find((p) => p.period === "2026-11")).toMatchObject({ noRateTopupsMinor: 10_000, estimatedMinor: 0 });
    expect(totals.map((t) => [t.currency, t.estimatedMinor])).toEqual([["EUR", 800], ["USD", 800]]);
  });
});

describe("CSV de liquidaciones", () => {
  const head = "fecha_liquidacion,periodo,importe,moneda,referencia,empresa";
  it("cabecera obligatoria, separador coma o punto y coma, comillas y BOM", () => {
    expect(parseSettlementCsv("fecha;importe\n").errors[0]!.message).toContain("periodo");
    const r = parseSettlementCsv(`﻿${head}\r\n2026-12-01,2026-11,"12,50",eur,LIQ-1,\r\n`);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ amountMinor: 1250, currency: "EUR", tenantId: null, kind: "settlement" });
  });
  it("señala cada línea mala y los repetidos dentro del fichero", () => {
    const r = parseSettlementCsv(`${head}\n2026-12-01,2026-11,5,EUR,LIQ-1,\n2026-12-01,2026-11,5,EUR,liq-1,\n2026-12-01,2026-13,x,JPY,a,\n1,2`);
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
  });
});
