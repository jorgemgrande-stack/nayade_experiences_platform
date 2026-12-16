import { describe, it, expect } from "vitest";
import { isFormulaLike, neutralizeCell, sanitizeCsv } from "./_core/csvSafe";

describe("CSV: inyección de fórmulas", () => {
  it("detecta lo que una hoja de cálculo evaluaría y deja pasar números y texto normal", () => {
    for (const v of ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\t=1", "\r=1", " =HYPERLINK(\"http://x\")", "=WEBSERVICE(\"http://x\")", "-cmd|' /C calc'!A0", "+34 600 123 456"]) expect(isFormulaLike(v), v).toBe(true); // un teléfono con «+» y espacios también se neutraliza (política segura)
    for (const v of ["hola", "-12,50", "1,5", "-5", "12%", "-1.234,56", "email@x.es", "a=b", "", "—"]) expect(isFormulaLike(v), v).toBe(false);
    expect(neutralizeCell("=1+1")).toBe("'=1+1");
    expect(neutralizeCell("normal")).toBe("normal");
    expect(neutralizeCell("-12,50")).toBe("-12,50");
  });
  it("sanea un CSV: solo toca las celdas peligrosas y respeta comillas, separadores y saltos de línea", () => {
    const src = 'nombre,importe,nota\r\nAna,-12.5,"=cmd|\' /C calc\'!A0"\r\n"=1+1";+x;hola\r\nluis,@sum(1),"línea 1\n=2+2"\r\n';
    const r = sanitizeCsv(src);
    expect(r.neutralized).toBe(4);
    expect(r.text).toBe('nombre,importe,nota\r\nAna,-12.5,"\'=cmd|\' /C calc\'!A0"\r\n"\'=1+1";\'+x;hola\r\nluis,\'@sum(1),"línea 1\n=2+2"\r\n');
    // el «=» de la segunda línea DENTRO de un campo con comillas no es inicio de celda: no se toca
    expect(r.text).toContain("línea 1\n=2+2");
  });
  it("un CSV limpio no cambia ni un byte; el vacío y los finales sin salto de línea funcionan", () => {
    const clean = "a,b\r\n1,2\r\n-3,4";
    expect(sanitizeCsv(clean)).toEqual({ text: clean, neutralized: 0 });
    expect(sanitizeCsv("")).toEqual({ text: "", neutralized: 0 });
    expect(sanitizeCsv("=1").text).toBe("'=1");
    expect(sanitizeCsv("a,=1").text).toBe("a,'=1");
    expect(sanitizeCsv("a,\n=1\n").text).toBe("a,\n'=1\n");
    expect(sanitizeCsv("\"\"\"=x\"\"\",ok").neutralized).toBe(0);
  });
  it("dos pasadas dan lo mismo que una (idempotente)", () => {
    const once = sanitizeCsv("=1,+2,@3\r\n=4").text;
    expect(sanitizeCsv(once)).toEqual({ text: once, neutralized: 0 });
  });
});

import { registerCsv } from "./invoicing/register";
describe("exportaciones de Big Elephant", () => {
  it("el libro registro neutraliza un nombre de cliente con fórmula, incluso con forma «-1+1», y no toca los importes", () => {
    const inv: any = { id: 1, number: "A-1", issueDate: "2026-01-02", operationDate: "2026-01-02", seriesCode: "A", status: "issued", kind: "invoice", paymentStatus: "paid", totalCents: 12100, originalInvoiceId: null, fiscal: { invoiceType: "complete" }, customer: { taxId: "B123", legalName: "-1+cmd|' /C calc'!A0" }, lines: [{ taxRateBp: 2100, baseCents: 10000, taxCents: 2100 }] };
    const csv = registerCsv([inv]);
    expect(csv).toContain("'-1+cmd|");
    expect(csv).not.toMatch(/;-1\+cmd/);
  });
});
