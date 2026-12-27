import { describe, it, expect } from "vitest";
import { revalidateQuote, netOf } from "./catalogRevalidation";
import type { QuoteResult } from "../catalog/quote";
import type { OrderQuote } from "../orchestrator/types";

const stored = (o: Partial<OrderQuote> = {}): OrderQuote => ({ catalogVersion: "v1", currency: "EUR", contractAmountCents: 2900, firstPeriodCents: 3509, capabilities: [], blocking: [], onRequest: [], contractable: "self_service", ...o });
const current = (o: Partial<QuoteResult> = {}, monthly = 2900): QuoteResult =>
  ({ ok: true, errors: [], warnings: [], catalogVersion: "v1", currency: "EUR", plan: null, lines: [], totals: { monthlyCents: monthly, yearlyCents: 0, annualizedCents: monthly * 12, taxRateBp: 2100, monthlyTaxCents: 609, yearlyTaxCents: 0, annualizedTaxCents: 0 }, bundleSavings: [], suggestions: [], capabilities: [], variableCosts: [], contractable: "self_service", blocking: [], ...o }) as QuoteResult;

describe("D2: revalidación del presupuesto antes del pago", () => {
  it("sin cambios: sigue", () => {
    expect(revalidateQuote(stored(), current(), "month")).toEqual({ ok: true });
    expect(revalidateQuote(stored(), current(), "month", { catalogVersion: "v1", netCents: 2900, currency: "eur" })).toEqual({ ok: true });
  });
  it("cambia el importe: nueva confirmación con lo que cambió y lo vigente", () => {
    const r = revalidateQuote(stored(), current({}, 3100), "month");
    expect(r).toMatchObject({ ok: false, kind: "reconfirm", current: { netCents: 3100, taxRateBp: 2100 } });
    expect((r as { changes: string[] }).changes.join(" ")).toMatch(/2900 → 3100/);
  });
  it("cambia la versión del catálogo aunque el importe sea igual (cambian las condiciones)", () => {
    expect(revalidateQuote(stored(), current({ catalogVersion: "v2" }), "month")).toMatchObject({ ok: false, kind: "reconfirm" });
  });
  it("cambia la moneda", () => {
    expect(revalidateQuote(stored(), current({ currency: "USD" }), "month")).toMatchObject({ ok: false, kind: "reconfirm" });
  });
  it("lo que vio la persona difiere de lo vigente: reconfirmar", () => {
    const r = revalidateQuote(stored(), current(), "month", { catalogVersion: "v0", netCents: 2500, currency: "EUR" });
    expect(r).toMatchObject({ ok: false, kind: "reconfirm" });
  });
  it("anual: compara el coste anualizado", () => {
    expect(netOf(current(), "year")).toBe(2900 * 12);
    expect(revalidateQuote(stored({ contractAmountCents: 34800 }), current(), "year")).toEqual({ ok: true });
  });
  it("«bajo solicitud» (o contratable=request) solo admite solicitud: ni cobro ni contratación", () => {
    expect(revalidateQuote(stored(), current({ contractable: "request" }), "month")).toMatchObject({ ok: false, kind: "request_only" });
    const line = { commercialStatus: "on_request" } as never;
    expect(revalidateQuote(stored(), current({ lines: [line] }), "month")).toMatchObject({ ok: false, kind: "request_only" });
  });
  it("configuración que ya no es válida: reconfirmar, nunca cobrar", () => {
    expect(revalidateQuote(stored(), current({ ok: false, errors: ["plan retirado"] }), "month")).toMatchObject({ ok: false, kind: "reconfirm", changes: ["plan retirado"] });
  });
});
