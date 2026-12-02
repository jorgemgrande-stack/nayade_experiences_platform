/**
 * Economía › Transacciones, columna «Base» (fila 40 de la auditoría): la transacción contable guarda en `taxBase` la
 * base imponible (sin IVA), no el bruto de las líneas. Lógica pura y guarda sobre el código que crea las transacciones.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupTaxBreakdown, totalTaxAmount, totalTaxBase } from "./taxUtils";

describe("base imponible de la transacción", () => {
  it("2,00 € con IVA 21 %: base 1,65 €, cuota 0,35 € (base + cuota = bruto); nunca el bruto como base", () => {
    const bd = groupTaxBreakdown([{ total: 2, taxRate: 21 }]);
    expect(totalTaxBase(bd)).toBe(1.65);
    expect(totalTaxAmount(bd)).toBe(0.35);
    expect(totalTaxBase(bd) + totalTaxAmount(bd)).toBeCloseTo(2, 2);
  });

  it("varios tipos: suma de las bases de cada tipo; las líneas REAV no cuentan", () => {
    const lines = [{ total: 121, taxRate: 21 }, { total: 110, taxRate: 10 }, { total: 50, fiscalRegime: "reav" }];
    const bd = groupTaxBreakdown(lines);
    expect(bd).toEqual([{ rate: 21, base: 100, amount: 21 }, { rate: 10, base: 100, amount: 10 }]);
    expect(totalTaxBase(bd)).toBe(200);
    expect(totalTaxBase([])).toBe(0);
  });

  it("toda transacción creada al confirmar un cobro del CRM guarda como base la del desglose, no el subtotal bruto", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "routers/crm.ts"), "utf8");
    const calls = src.split("await postConfirmOperation({").slice(1);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const rest of calls) {
      const args = rest.slice(0, rest.indexOf("});"));
      const m = args.match(/taxBase:\s*([A-Za-z0-9_.]+)/);
      if (!m) continue;
      expect(m[1], args.slice(0, 80)).toMatch(/^taxBase(ForTx|T)$/);
      expect(m[1]).not.toMatch(/Subtotal/);
    }
    expect(src).not.toMatch(/taxBase:\s*generalSubtotal/);
  });
});
