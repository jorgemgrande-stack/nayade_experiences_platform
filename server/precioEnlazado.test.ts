import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PRICE_STATES, PRICE_STATUS_TEXT, linkedPriceView, readPriceRef, isLinked, type PriceProjection } from "../shared/priceRef";
import { moduleDef } from "../shared/studio/modules";

const REF = { priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1" };
const read = (o: Record<string, string>) => readPriceRef(o);
const MANUAL = "99 € obsoleto";

describe("priceRef: lectura del plan (contrato D2 #1435)", () => {
  it("sin ningún campo = bloque antiguo, sin referencia", () => {
    expect(readPriceRef({ price: MANUAL, name: "x" }).kind).toBe("none");
    expect(isLinked({ priceRefPlan: "", priceRefTariff: "", priceRefV: "" })).toBe(false);
  });
  it("referencia válida", () => {
    expect(read(REF)).toEqual({ kind: "ref", ref: { v: 1, plan: "plan-pro", tariff: "monthly" } });
    expect(read({ priceRefPlan: "plan-pro", priceRefTariff: "yearly" }).kind).toBe("ref");
  });
  it("ilegible, de otra versión o a medias = enlazado e indisponible, nunca «sin referencia»", () => {
    for (const bad of [{ priceRefPlan: "", priceRefTariff: "monthly" }, { priceRefPlan: "Plan Pro!", priceRefTariff: "monthly" }, { priceRefPlan: "plan-pro", priceRefTariff: "weekly" }, { ...REF, priceRefV: "2" }, { priceRefPlan: "plan-pro" }]) {
      expect(read(bad).kind, JSON.stringify(bad)).toBe("broken");
      expect(isLinked(bad)).toBe(true);
    }
  });
});

describe("priceRef: qué se pinta (nunca el precio manual)", () => {
  const ok: PriceProjection = { state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false };
  it("available: importe, periodo e IVA del catálogo, en cada idioma, y permite contratar", () => {
    const es = linkedPriceView(read(REF), ok, "es");
    expect(es).toMatchObject({ canContract: true, state: "available", periodText: "/ mes", noteText: "+ IVA" });
    expect(es.priceText.replace(/\s/g, " ")).toBe("29 €");
    const de = linkedPriceView(read(REF), ok, "de");
    expect(de.periodText).toBe("/ Monat");
    expect(de.noteText).toBe("zzgl. MwSt.");
    expect(linkedPriceView(read({ ...REF, priceRefTariff: "yearly" }), { ...ok, amountMinor: 29000, taxIncluded: true }, "en")).toMatchObject({ periodText: "/ year", noteText: "VAT included" });
  });
  it("«Consultar precio» y «Próximamente» por idioma, sin importe y sin contratar", () => {
    expect(linkedPriceView(read(REF), { state: "on_request" }, "es").statusText).toBe("Consultar precio");
    expect(linkedPriceView(read(REF), { state: "on_request" }, "de").statusText).toBe("Preis auf Anfrage");
    expect(linkedPriceView(read(REF), { state: "on_request" }, "en").statusText).toBe("Price on request");
    expect(linkedPriceView(read(REF), { state: "coming_soon" }, "es").statusText).toBe("Próximamente");
    expect(linkedPriceView(read(REF), { state: "coming_soon" }, "de").statusText).toBe("Demnächst verfügbar");
    expect(linkedPriceView(read(REF), { state: "coming_soon" }, "en").statusText).toBe("Coming soon");
  });
  it("todos los estados sin precio: sin importe, sin periodo, sin contratar", () => {
    for (const state of PRICE_STATES.filter((s) => s !== "available")) {
      const v = linkedPriceView(read(REF), { state }, "es");
      expect(v, state).toMatchObject({ priceText: "", periodText: "", noteText: "", canContract: false });
      expect(v.statusText).toBe(PRICE_STATUS_TEXT[state].es);
    }
  });
  it("cargando, error, referencia rota o respuesta inválida: nada de precio y nada de contratar", () => {
    for (const status of ["loading", "error", undefined, { state: "raro" as never }, { state: "available" as const }, { state: "available" as const, amountMinor: -5, currency: "EUR" }, { state: "available" as const, amountMinor: 100, currency: "euro" }]) {
      const v = linkedPriceView(read(REF), status, "es");
      expect(v.priceText, JSON.stringify(status)).toBe("");
      expect(v.canContract).toBe(false);
    }
    expect(linkedPriceView(read({ priceRefPlan: "", priceRefTariff: "monthly" }), { state: "available", amountMinor: 1, currency: "EUR" }, "es")).toMatchObject({ priceText: "", canContract: false });
    expect(linkedPriceView(read(REF), "loading", "es").statusText).toBe("");
  });
  it("la vista no recibe el precio manual: no puede devolverlo", () => {
    for (const st of [...PRICE_STATES.map((state) => ({ state })), "loading", "error"] as const) {
      expect(JSON.stringify(linkedPriceView(read(REF), st as never, "es"))).not.toContain("obsoleto");
    }
    expect(linkedPriceView.length).toBe(3);
  });
});

describe("priceRef: bloque, inspector y fuente", () => {
  it("el plan del bloque de precios ofrece «Origen del precio» y conserva los campos manuales", () => {
    const plans = moduleDef("pricing")!.fields.find((f) => f.key === "plans") as { fields: Array<{ key: string; kind: string }> };
    expect(plans.fields.find((f) => f.key === "priceRefPlan")?.kind).toBe("priceRef");
    expect(plans.fields.some((f) => f.key === "price")).toBe(true);
  });
  it("el bloque no pinta el precio manual de un plan enlazado ni ningún botón sin estado «available»", () => {
    const v = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
    const card = v.slice(v.indexOf("function PricingPlanCard"), v.indexOf("function CountUp"));
    expect(card).toContain("const view = linked ? linkedPriceView(read, status, lang) : null;");
    expect(card).toContain("{view ? (");
    expect(card).toContain("{contract && itemButton(ed, b.id, p.buttonLabel, p.buttonUrl) && (");
    expect(card).toContain("{contract && itemButton(ed, b.id, p.button2Label");
    expect(card).toContain("const contract = !view || view.canContract;");
    expect(card).toContain("const useAnnual = !linked && toggle");
  });
  it("el inspector oculta los campos de precio manuales mientras haya referencia y permite desvincular", () => {
    const i = readFileSync("client/src/components/admin/studio/Inspector.tsx", "utf8");
    expect(i).toContain("!(isLinked(item) && (MANUAL_PRICE_KEYS as readonly string[]).includes(sub.key))");
    expect(i).toContain('tx("Desvincular")');
    expect(i).toContain('set("priceRefPlan", "", false); set("priceRefTariff", "", false); set("priceRefV", "", false);');
  });
  it("sin fuente conectada no hay planes que elegir y todo enlace queda «no disponible» (ni precio manual ni simulación en producción)", () => {
    const c = readFileSync("client/src/lib/priceCatalog.ts", "utf8");
    expect(c).toContain('listPlans: async () => []');
    expect(c).toContain('resolve: async () => ({ state: "unavailable" })');
    expect(c).toContain('import.meta.env.VITE_PRICE_SIM === "1" ? SIM_SOURCE : NO_SOURCE');
  });
});

describe("priceRef: el servidor conserva la referencia al guardar", () => {
  it("guarda priceRefPlan/Tariff/V, conserva el precio manual y no inventa campos en planes sin referencia", async () => {
    const { normalizeBySchema } = await import("./_core/pageBlocks");
    const plan = { name: "Pro", price: "99 €", period: "/ mes", description: "", features: "a", buttonLabel: "c", buttonUrl: "/c", highlighted: "off" };
    const out = normalizeBySchema("pricing", { title: "T", intro: "", plans: [{ ...plan, priceRefPlan: "plan-pro", priceRefTariff: "yearly", priceRefV: "1" }, plan] }) as { plans: Array<Record<string, string>> };
    expect(out.plans[0]).toMatchObject({ price: "99 €", priceRefPlan: "plan-pro", priceRefTariff: "yearly", priceRefV: "1" });
    expect("priceRefPlan" in out.plans[1] || "priceRefTariff" in out.plans[1] || "priceRefV" in out.plans[1]).toBe(false);
  });
  it("una referencia ilegible NO se descarta (seguiría siendo «enlazada e indisponible», nunca el manual)", async () => {
    const { normalizeBySchema } = await import("./_core/pageBlocks");
    const plan = { name: "Pro", price: "99 € obsoleto", period: "", description: "", features: "a", buttonLabel: "c", buttonUrl: "/c", highlighted: "off", priceRefPlan: "Plan raro!" };
    const saved = (normalizeBySchema("pricing", { title: "T", intro: "", plans: [plan] }) as { plans: Array<Record<string, string>> }).plans[0];
    expect(saved.priceRefPlan).toBe("Plan raro!");
    expect(readPriceRef(saved).kind).toBe("broken");
  });
});

describe("priceRef: revisión antes de publicar (solo avisa; la referencia retirada la conoce la fuente, no el bloque)", async () => {
  const { prePublishIssues } = await import("../shared/studio/prePublish");
  const { createBlock } = await import("../shared/pageBlocks");
  const plan = (extra: Record<string, unknown>) => ({ name: "Pro", price: "99 €", period: "/ mes", description: "", features: "", buttonLabel: "Contratar", buttonUrl: "https://example.com/comprar", highlighted: "off", ...extra });
  const issues = (plans: unknown[]) => prePublishIssues([{ ...createBlock("pricing", { plans } as never), id: "p1" }]).filter((i) => /referencia de precio/.test(i.message));
  it("avisa de una referencia ilegible (versión desconocida, periodo inválido, clave inválida o a medias)", () => {
    for (const bad of [{ priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "2" }, { priceRefPlan: "plan-pro", priceRefTariff: "weekly" }, { priceRefPlan: "Plan Pro!", priceRefTariff: "monthly" }, { priceRefPlan: "plan-pro" }, { priceRefTariff: "yearly" }]) {
      const r = issues([plan(bad)]);
      expect(r, JSON.stringify(bad)).toHaveLength(1);
      expect(r[0].params).toEqual({ name: "Pro" });
    }
  });
  it("calla con referencia válida y con planes antiguos sin referencia", () => {
    expect(issues([plan({ priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1" })])).toHaveLength(0);
    expect(issues([plan({})])).toHaveLength(0);
  });
  it("el aviso tiene su traducción alemana", async () => {
    const { STUDIO_DE_PARIDAD } = await import("../shared/i18n/studioLabels/paridad");
    expect(STUDIO_DE_PARIDAD[issues([plan({ priceRefTariff: "x" })])[0].message]).toMatch(/Preisreferenz/);
  });
});

describe("priceRef: decimales del importe (29,00 € → «29 €»; 29,50 € conserva los dos)", () => {
  const price = (amountMinor: number, locale: string, currency = "EUR") => linkedPriceView(read(REF), { state: "available", amountMinor, currency, taxIncluded: false }, locale).priceText.replace(/\s/g, " ");
  it("importe entero: sin decimales, en cada idioma", () => {
    expect(price(2900, "es")).toBe("29 €");
    expect(price(2900, "de")).toBe("29 €");
    expect(price(2900, "en")).toBe("€29");
    expect(price(29000, "es")).toBe("290 €");
    expect(price(0, "es")).toBe("0 €");
  });
  it("con céntimos: conserva siempre los dos decimales", () => {
    expect(price(2950, "es")).toBe("29,50 €");
    expect(price(2950, "de")).toBe("29,50 €");
    expect(price(2950, "en")).toBe("€29.50");
    expect(price(1999, "es")).toBe("19,99 €");
    expect(price(99, "es")).toBe("0,99 €");
    expect(price(105, "es")).toBe("1,05 €");
  });
  it("monedas sin decimales (JPY) y un importe con céntimos sobre euros no se redondean", () => {
    expect(price(2900, "es", "JPY")).toMatch(/2900|2\.900/);
    expect(price(2901, "es")).toBe("29,01 €");
  });
});
