/**
 * Costes compartidos de un mes: lectura del CSV, validación (moneda, periodo único, duplicados, total) y reparto por
 * peticiones con «No disponible» sin medición. Todo con un mes FICTICIO (noviembre de 2026).
 */
import { describe, it, expect } from "vitest";
import { MemoryUsageStore, hourOf } from "./usage";
import { MemorySharedCostStore, SharedCostMonthExists, allocateSharedMonth, monthRange, parseAmountCents, parseSharedCostsCsv, sha256, splitCsvLine, validateSharedCosts } from "./sharedCosts";
import { MES_FICTICIO, TOTAL_FICTICIO_CENTS } from "./sharedCosts.fixture";

describe("lectura del CSV", () => {
  it("importes en los formatos habituales de factura", () => {
    expect(parseAmountCents("184.30")).toBe(18430);
    expect(parseAmountCents("184,30")).toBe(18430);
    expect(parseAmountCents("1.234,56")).toBe(123456);
    expect(parseAmountCents("1,234.56")).toBe(123456);
    expect(parseAmountCents("1,234")).toBe(123400);
    expect(parseAmountCents("12,5")).toBe(1250);
    expect(parseAmountCents("1 234,56 €")).toBe(123456);
    expect(parseAmountCents("-3.10")).toBe(-310);
    expect(parseAmountCents("abc")).toBeNull();
    expect(parseAmountCents("")).toBeNull();
  });
  it("comillas y separador «;» con decimales con coma", () => {
    expect(splitCsvLine('a;"b;c";"d ""e"""', ";")).toEqual(["a", "b;c", 'd "e"']);
    const r = parseSharedCostsCsv("Proveedor;Concepto;Importe sin IVA;Periodo;Moneda;Evidencia\nRailway;\"Plan; uso\";184,30;2026-11;eur;RW-1\n");
    expect(r.errors).toEqual([]);
    expect(r.lines[0]).toMatchObject({ line: 1, provider: "Railway", concept: "Plan; uso", amountCents: 18430, vatCents: null, currency: "EUR", evidence: "RW-1", category: null });
  });
  it("cabecera incompleta o importe no numérico", () => {
    expect(parseSharedCostsCsv("proveedor,concepto\nx,y").errors[0]).toMatchObject({ code: "header" });
    expect(parseSharedCostsCsv("").errors[0]).toMatchObject({ code: "empty" });
    const r = parseSharedCostsCsv("proveedor,concepto,importe_sin_iva,periodo,moneda,evidencia\nA,B,doce,2026-11,EUR,E1\nA,C,1,2026-11,EUR,E2");
    expect(r.errors).toEqual([expect.objectContaining({ code: "amount", line: 1 })]);
    expect(r.lines).toHaveLength(1);
  });
});

describe("validación de un mes", () => {
  it("el mes ficticio completo es válido: total, IVA, periodo y desglose", () => {
    const v = validateSharedCosts(MES_FICTICIO, { period: "2026-11", totalCents: TOTAL_FICTICIO_CENTS });
    expect(v.ok).toBe(true);
    expect(v.errors).toEqual([]);
    expect(v).toMatchObject({ period: "2026-11", currency: "EUR", totalCents: 28475, vatCents: 5980, lineCount: 6 });
    expect(v.byProvider[0]).toEqual({ provider: "Railway", cents: 22530, lines: 2 });
    expect(v.byConcept.map((c) => c.concept)[0]).toBe("Plan Pro y uso de servicios");
    expect(v.byProvider.reduce((s, p) => s + p.cents, 0)).toBe(v.totalCents);
  });
  it("moneda distinta de EUR, periodos mezclados y periodo distinto del esperado", () => {
    const csv = MES_FICTICIO.replace("2026-11,EUR,S3-F", "2026-11,USD,S3-F").replace("2026-11,EUR,DNS-F", "2026-10,EUR,DNS-F");
    const v = validateSharedCosts(csv, { period: "2026-11" });
    expect(v.ok).toBe(false);
    expect(v.errors.map((e) => e.code)).toEqual(expect.arrayContaining(["currency", "period_mixed"]));
    expect(v.period).toBeNull();
    const otro = validateSharedCosts(MES_FICTICIO, { period: "2026-10" });
    expect(otro.errors.map((e) => e.code)).toEqual(["period_expected"]);
  });
  it("duplicados, evidencia vacía y total declarado que no cuadra", () => {
    const dup = `${MES_FICTICIO}\nRailway,Plan Pro y uso de servicios,184.30,38.70,2026-11,EUR,RW-2026-11-0001,hosting`;
    const v = validateSharedCosts(dup);
    expect(v.errors).toEqual([expect.objectContaining({ code: "duplicate", line: 7 })]);
    const sinEv = validateSharedCosts("proveedor,concepto,importe_sin_iva,periodo,moneda,evidencia\nA,B,10,2026-11,EUR,");
    expect(sinEv.errors.map((e) => e.code)).toEqual(["evidence"]);
    const total = validateSharedCosts(MES_FICTICIO, { totalCents: TOTAL_FICTICIO_CENTS + 1 });
    expect(total.errors.map((e) => e.code)).toEqual(["total_mismatch"]);
  });
  it("un abono es un aviso, no un error; el periodo con formato malo sí", () => {
    const v = validateSharedCosts("proveedor,concepto,importe_sin_iva,periodo,moneda,evidencia\nA,Abono,-5,2026-11,EUR,AB-1\nA,Mal,5,noviembre,EUR,X");
    expect(v.warnings.map((w) => w.code)).toEqual(["negative"]);
    expect(v.errors.map((e) => e.code)).toEqual(["period_format"]);
  });
});

describe("reparto del mes por peticiones", () => {
  const { from } = monthRange("2026-11");
  it("proporcional al consumo del mes natural, en céntimos que cuadran con el total", async () => {
    const usage = new MemoryUsageStore();
    const h = hourOf(from + 10 * 86_400_000);
    await usage.add([
      { tenantId: "a", metric: "http.request", hourStart: h, quantity: 2 },
      { tenantId: "b", metric: "http.request", hourStart: h, quantity: 1 },
      // Fuera del mes: no cuenta
      { tenantId: "c", metric: "http.request", hourStart: hourOf(from - 3_600_000), quantity: 1000 },
    ]);
    const r = await allocateSharedMonth(usage, { period: "2026-11", totalCents: 1001, basis: "http.request", tenantIds: ["a", "b", "c"] });
    expect(r.available).toBe(true);
    expect(r.basisTotal).toBe(3);
    expect(r.tenants).toEqual([
      { tenantId: "a", quantity: 2, share: 0.6667, cents: 667, available: true },
      { tenantId: "b", quantity: 1, share: 0.3333, cents: 334, available: true },
      { tenantId: "c", quantity: 0, share: 0, cents: 0, available: true },
    ]);
    expect(r.tenants.reduce((s, t) => s + t.cents!, 0)).toBe(1001);
  });
  it("sin medición o sin peticiones en el mes: «No disponible» para todas, nunca a partes iguales", async () => {
    const sin = await allocateSharedMonth(undefined, { period: "2026-11", totalCents: 100, basis: "http.request", tenantIds: ["a", "b"] });
    expect(sin.available).toBe(false);
    expect(sin.tenants).toEqual([
      { tenantId: "a", quantity: null, share: null, cents: null, available: false },
      { tenantId: "b", quantity: null, share: null, cents: null, available: false },
    ]);
    const vacio = await allocateSharedMonth(new MemoryUsageStore(), { period: "2026-11", totalCents: 100, basis: "http.request", tenantIds: ["a", "b"] });
    expect(vacio.available).toBe(false);
    expect(vacio.reason).toMatch(/No disponible|no está disponible/i);
  });
});

describe("almacén en memoria", () => {
  it("crea, no cambia con la misma huella, exige replace para sustituir y sube la versión", async () => {
    const store = new MemorySharedCostStore();
    const v = validateSharedCosts(MES_FICTICIO);
    const o = { fileName: "costes-2026-11.csv", fileSha256: sha256(MES_FICTICIO), note: null, actor: "operator:test", now: 1, replace: false };
    const first = await store.save({ ...v, period: v.period! }, o);
    expect(first.status).toBe("created");
    expect(first.month).toMatchObject({ period: "2026-11", totalCents: 28475, lineCount: 6, version: 1 });
    expect((await store.save({ ...v, period: v.period! }, o)).status).toBe("unchanged");
    const v2 = validateSharedCosts(MES_FICTICIO.replace("12.00,2.52", "15.00,3.15"));
    await expect(store.save({ ...v2, period: v2.period! }, { ...o, fileSha256: sha256("otro") })).rejects.toBeInstanceOf(SharedCostMonthExists);
    const rep = await store.save({ ...v2, period: v2.period! }, { ...o, fileSha256: sha256("otro"), replace: true, now: 2 });
    expect(rep).toMatchObject({ status: "replaced", month: { version: 2, totalCents: 28775, loadedAt: 2 } });
    expect((await store.get("2026-11"))!.lines).toHaveLength(6);
    expect(await store.list()).toHaveLength(1);
    await expect(store.save({ ...v, ok: false, period: "2026-11" }, o)).rejects.toThrow(/errores de validación/);
  });
});
