import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { contractHref, manualPeriodHref, hasLinkedPlan, linkedPriceView, parseBillingPeriod, readPriceRef, readWithPeriod } from "../shared/priceRef";

/** CAP-04: el selector mensual/anual gobierna también los planes enlazados al catálogo (global por página). */
const read = (tariff: string, plan = "plan-pro") => readPriceRef({ priceRefPlan: plan, priceRefTariff: tariff, priceRefV: "1", price: "99 € obsoleto" });
const norm = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

describe("CAP-04 · referencia efectiva según el periodo", () => {
  it("con selector manda el periodo elegido; sin selector, la tarifa guardada", () => {
    const r = read("monthly");
    expect(readWithPeriod(r, "yearly")).toEqual({ kind: "ref", ref: { v: 1, plan: "plan-pro", tariff: "yearly" } });
    expect(readWithPeriod(r, "monthly")).toEqual(r);
    expect(readWithPeriod(r, null)).toEqual(r);
    expect(readWithPeriod(read("yearly"), null)).toEqual(read("yearly"));
  });
  it("una referencia rota o ausente no se «repara» con el periodo", () => {
    const broken = readPriceRef({ priceRefPlan: "Plan raro!", priceRefTariff: "monthly" });
    expect(readWithPeriod(broken, "yearly")).toEqual({ kind: "broken" });
    expect(readWithPeriod({ kind: "none" }, "yearly")).toEqual({ kind: "none" });
    expect(linkedPriceView(readWithPeriod(broken, "yearly"), { state: "available", amountMinor: 100, currency: "EUR" }, "es").priceText).toBe("");
  });
  it("sin tarifa anual publicada se ve el estado existente, nunca un importe ni el precio manual", () => {
    const y = readWithPeriod(read("monthly"), "yearly");
    expect(linkedPriceView(y, { state: "retired" }, "es").statusText).toBe("No disponible");
    expect(linkedPriceView(y, { state: "on_request" }, "es").statusText).toBe("Consultar precio");
    expect(linkedPriceView(y, "loading", "es")).toMatchObject({ state: "loading", priceText: "", canContract: false });
    expect(JSON.stringify(linkedPriceView(y, "error", "de"))).not.toContain("obsoleto");
  });
  it("con la tarifa anual disponible, la vista dice «/ año» y el importe publicado", () => {
    const v = linkedPriceView(readWithPeriod(read("monthly"), "yearly"), { state: "available", amountMinor: 29000, currency: "EUR", taxIncluded: false }, "es");
    expect(v.periodText).toBe("/ año");
    expect(v.priceText).toMatch(/290/);
    expect(v.canContract).toBe(true);
  });
  it("parseBillingPeriod solo admite yearly; cualquier otra cosa es mensual", () => {
    expect(parseBillingPeriod("yearly")).toBe("yearly");
    for (const x of ["monthly", "", null, undefined, "anual", 3]) expect(parseBillingPeriod(x)).toBe("monthly");
  });
  it("hasLinkedPlan detecta planes enlazados (también con referencia rota)", () => {
    expect(hasLinkedPlan([{ name: "a" }, { priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1" }])).toBe(true);
    expect(hasLinkedPlan([{ priceRefPlan: "x!", priceRefTariff: "monthly" }])).toBe(true);
    expect(hasLinkedPlan([{ name: "a", priceAnnual: "1" }])).toBe(false);
  });
});

describe("CAP-04 · enlaces de contratación con periodo=", () => {
  const y = readWithPeriod(read("monthly"), "yearly");
  const m = readWithPeriod(read("yearly"), "monthly");
  it("reescribe /contratacion con plan= y periodo=", () => {
    expect(contractHref("/contratacion", y)).toBe("/contratacion?plan=plan-pro&periodo=anual");
    expect(contractHref("/contratacion", m)).toBe("/contratacion?plan=plan-pro&periodo=mensual");
    expect(contractHref("/de/contratacion/", y)).toBe("/de/contratacion/?plan=plan-pro&periodo=anual");
  });
  it("respeta un plan= ya puesto, sustituye periodo= y conserva otros parámetros y el ancla", () => {
    expect(contractHref("/contratacion?plan=otro&periodo=mensual&x=1#form", y)).toBe("/contratacion?plan=otro&periodo=anual&x=1#form");
  });
  it("no toca otros destinos ni referencias rotas", () => {
    for (const u of ["/contacto", "#", "https://ejemplo.com/contratacion", "/contratacion-extra", "/tienda/contratacion"]) expect(contractHref(u, y)).toBe(u);
    expect(contractHref("/contratacion", { kind: "broken" })).toBe("/contratacion");
    expect(contractHref("/contratacion", { kind: "none" })).toBe("/contratacion");
  });
});

describe("CAP-04 · el bloque lo cablea sin pintar el precio manual", () => {
  const v = norm("client/src/components/site/PageBlocksView.tsx");
  const card = v.slice(v.indexOf("function PricingPlanCard"), v.indexOf("function CountUp"));
  it("la tarjeta consulta la referencia efectiva y reescribe solo con plan enlazado", () => {
    expect(card).toContain("const effRead = readWithPeriod(read, toggle ? billing : null);");
    expect(card).toContain("usePriceProjection(effRead, lang)");
    expect(card).toContain("linkedPriceView(effRead, status, lang)");
    expect(card).toContain("view ? contractHref(url, effRead, cfg) : toggle && p.priceAnnual ? manualPeriodHref(url, billing, cfg) : url");
    expect(card).toContain('planHref(p.buttonUrl');
    expect(card).toContain('planHref(p.button2Url');
    expect(card).toContain("const useAnnual = !linked && toggle");
    expect(card).toContain("const contract = !view || view.canContract;");
  });
  it("el selector es global (un solo estado), accesible y respeta el movimiento reducido", () => {
    const block = v.slice(v.indexOf("function PricingBlock"), v.indexOf("function PricingPlanCard"));
    expect(block).toContain("useBillingPeriod()");
    expect(block).not.toContain("useState(false)");
    expect(block).toContain("aria-checked={annual === isAnnual}");
    expect(block).toContain('role="radiogroup"');
    expect(block).toContain("ArrowRight");
    expect(block).toContain("focus-visible:ring-2");
    expect(block).toContain("motion-reduce:transition-none");
    expect(block).toContain('aria-live="polite"');
    expect(block).toContain("hasLinkedPlan(");
  });
  it("el estado vive en sessionStorage, sin cookies", () => {
    const s = norm("client/src/lib/billingPeriod.ts");
    expect(s).toContain("sessionStorage");
    expect(s).not.toMatch(/document\.cookie|localStorage/);
    expect(s).toContain("useSyncExternalStore");
  });
});

describe("periodo en planes con precio escrito a mano", () => {
  it("añade el periodo a un enlace de contratación que ya indica el plan, sin tocar el resto", () => {
    expect(manualPeriodHref("/contratacion?plan=enterprise&motivo=proposal", "yearly")).toBe("/contratacion?plan=enterprise&motivo=proposal&periodo=anual");
    expect(manualPeriodHref("/de/contratacion?plan=enterprise&periodo=anual#f", "monthly")).toBe("/de/contratacion?plan=enterprise&periodo=mensual#f");
  });

  it("no recodifica el resto de la dirección", () => {
    expect(manualPeriodHref("/contratacion?plan=a&ref=x%20y/z&flag", "monthly")).toBe("/contratacion?plan=a&ref=x%20y/z&flag&periodo=mensual");
  });

  it("no cambia enlaces sin plan, a otras páginas o externos", () => {
    for (const url of ["/contratacion", "/solicitar-demostracion?plan=enterprise", "https://otra.example/contratacion?plan=a", "#precios"]) {
      expect(manualPeriodHref(url, "yearly")).toBe(url);
    }
  });
});
