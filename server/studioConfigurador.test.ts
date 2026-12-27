/**
 * Bloque «Configurador» de Studio: registro y normalización, contrato de la dirección de la web original (`plan`, `periodo`, `items`…),
 * enlaces del recorrido con la procedencia comercial y EQUIVALENCIA de totales con la lógica comercial existente
 * (`server/catalog/quote.ts`, la que compila la web original, y `commercialQuote` con la política vigente). Catálogo SINTÉTICO.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BLOCK_TYPES, createBlock } from "../shared/pageBlocks";
import { moduleDef } from "../shared/studio/modules";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { QUOTE_DEFAULT_NOTICE } from "../shared/studio/quoteBlock";
import {
  CONFIGURATOR_DEFAULT_PATHS, CONFIGURATOR_ITEM_FAMILIES, configuratorLinks, mergeConfiguratorSearch, normalizeConfiguratorPath, parseConfiguratorQuery, serializeConfiguratorQuery,
} from "../shared/studio/configuratorUrl";
import { computeQuote, type QuoteInput } from "../shared/studio/quoteEngine";
import { projectQuoteCatalog } from "./dataSources/quoteCatalogProjection";
import { synthProducts, synthSite } from "./dataSources/quoteCatalog.fixture";
import { quote } from "./catalog/quote";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { commercialQuote } from "./catalog/commercial/commercialQuote";
import { CATALOG_POLICY } from "./catalog/commercial/policy";
import { studioText } from "../shared/i18n/studioLabels";

const one = (data: Record<string, unknown>) => normalizeBlocks([{ id: "c1", type: "configurator", data }])[0] as any;
const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");

describe("bloque configurator: registro y normalización", () => {
  it("está registrado, con módulo, valores de serie y traducción, y sobrevive a guardar y volver a guardar", () => {
    expect(BLOCK_TYPES).toContain("configurator");
    expect(moduleDef("configurator")).toBeTruthy();
    const saved = one(createBlock("configurator").data as Record<string, unknown>);
    expect(saved.data).toMatchObject({ defaultPlan: "essential", visibleKeys: "", notice: QUOTE_DEFAULT_NOTICE, trialLabel: "Probar gratis 15 días", contractPath: "/contratacion", requestPath: "/contratacion", trialPath: "/prueba-gratuita" });
    expect(one(saved.data).data).toEqual(saved.data);
    expect(blocksToHtml([saved])).toContain("Nada se contrata automáticamente");
    expect(studioText("Configurador", "de")).toBe("Konfigurator");
  });
  it("todos los textos y rutas son editables desde el inspector (P0)", () => {
    const keys = moduleDef("configurator")!.fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(["title", "intro", "defaultPlan", "visibleKeys", "notice", "trialLabel", "requestLabel", "contractLabel", "trialPath", "contractPath", "requestPath"]));
  });
  it("las rutas solo pueden ser del propio sitio o https; lo demás vuelve a la ruta de serie", () => {
    const d = one({ trialPath: "javascript:alert(1)", contractPath: "//evil.example/x", requestPath: "http://x.example", trialLabel: "  " }).data;
    expect(d).toMatchObject({ trialPath: "/prueba-gratuita", contractPath: "/contratacion", requestPath: "/contratacion", trialLabel: "Probar gratis 15 días" });
    expect(normalizeConfiguratorPath("/alta/prueba", "/x")).toBe("/alta/prueba");
    expect(normalizeConfiguratorPath("https://www.ejemplo.es/contratar", "/x")).toBe("https://www.ejemplo.es/contratar");
    expect(normalizeConfiguratorPath("/a?b=1", "/x")).toBe("/x");
  });
});

describe("contrato de la dirección del configurador original", () => {
  it("lee plan, periodo, items (clave*cantidad), usuarios, sedes y almacenamiento", () => {
    expect(parseConfiguratorQuery("?plan=business&periodo=anual&items=hotel-net-pms*3,connect-tax&usuarios=20&sedes=4&almacenamiento=100", "essential")).toEqual({
      plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 3 }, { key: "connect-tax" }], users: 20, sites: 4, storageGb: 100,
    });
  });
  it("sin plan válido usa el plan por defecto; periodo desconocido = mensual; repetidos y valores raros se descartan", () => {
    expect(parseConfiguratorQuery("?plan=%3Cx%3E&periodo=semana&items=BAD!!,a,a,b*0&usuarios=-1&sedes=0&almacenamiento=x", "essential")).toEqual({ plan: "essential", interval: "month", items: [{ key: "a" }, { key: "b" }] });
  });
  it("también entiende los nombres del Cotizador de Studio", () => {
    expect(parseConfiguratorQuery("?plan=business&interval=year&items=hotel-net-pms:2&users=7&sites=2&storageGb=9", "essential")).toEqual({ plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 2 }], users: 7, sites: 2, storageGb: 9 });
  });
  it("solo admite las familias que ofrecía el original cuando se conoce el catálogo; tope de 60 ítems", () => {
    const fam = new Map([["a", "net_module"], ["b", "core_plan"], ["c", "extension"], ["d", "service"]]);
    expect(parseConfiguratorQuery("?items=a,b,c,d,zz", "essential", fam).items).toEqual([{ key: "a" }, { key: "d" }]);
    expect(CONFIGURATOR_ITEM_FAMILIES).toEqual(["net_module", "net_bundle", "connect", "connect_bundle", "extra", "service"]);
    const many = Array.from({ length: 80 }, (_, i) => `k${i}`).join(",");
    expect(parseConfiguratorQuery(`?items=${many}`, "essential").items).toHaveLength(60);
  });
  it("serializa con el mismo formato y orden que el original y vuelve a leerse igual", () => {
    const input: QuoteInput = { plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 3 }, { key: "connect-tax" }], users: 20, sites: 4, storageGb: 100 };
    const s = serializeConfiguratorQuery(input).toString();
    expect(s).toBe("plan=business&periodo=anual&items=hotel-net-pms*3%2Cconnect-tax&usuarios=20&sedes=4&almacenamiento=100");
    expect(parseConfiguratorQuery(s, "essential")).toEqual(input);
    expect(serializeConfiguratorQuery({ plan: "essential", interval: "month" }).toString()).toBe("plan=essential&periodo=mensual");
  });
  it("la dirección conserva los demás parámetros (utm, ancla…) y sustituye los propios", () => {
    const s = mergeConfiguratorSearch("?utm_source=a&plan=old&periodo=anual&users=3&items=x", { plan: "business", interval: "month", items: [{ key: "connect-tax" }] });
    const q = new URLSearchParams(s);
    expect([q.get("utm_source"), q.get("plan"), q.get("periodo"), q.get("items"), q.get("users")]).toEqual(["a", "business", "mensual", "connect-tax", null]);
  });
});

describe("enlaces del recorrido: solicitud, prueba gratuita y contratación", () => {
  const input: QuoteInput = { plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 2 }], users: 20 };
  it("llevan la configuración completa y la procedencia comercial; la solicitud añade la marca de presupuesto", () => {
    const l = configuratorLinks(input, CONFIGURATOR_DEFAULT_PATHS, "?utm_source=google&utm_campaign=otono&ref=socio7&gclid=abc&foo=bar");
    const c = new URL(l.contract, "https://x.test");
    expect(c.pathname).toBe("/contratacion");
    expect([c.searchParams.get("plan"), c.searchParams.get("periodo"), c.searchParams.get("items"), c.searchParams.get("usuarios")]).toEqual(["business", "anual", "hotel-net-pms*2", "20"]);
    expect([c.searchParams.get("utm_source"), c.searchParams.get("utm_campaign"), c.searchParams.get("ref"), c.searchParams.get("gclid"), c.searchParams.get("foo")]).toEqual(["google", "otono", "socio7", "abc", null]);
    const r = new URL(l.request, "https://x.test");
    expect(r.searchParams.get("solicitud")).toBe("presupuesto");
    expect(r.searchParams.get("items")).toBe("hotel-net-pms*2");
    const t = new URL(l.trial, "https://x.test");
    expect(t.pathname).toBe("/prueba-gratuita");
    expect([t.searchParams.get("plan"), t.searchParams.get("utm_source")]).toEqual(["business", "google"]);
  });
  it("sin procedencia, mismo formato que el original (`/contratacion?…` y `…&solicitud=presupuesto`)", () => {
    const l = configuratorLinks({ plan: "essential", interval: "month" }, CONFIGURATOR_DEFAULT_PATHS);
    expect(l).toEqual({ contract: "/contratacion?plan=essential&periodo=mensual", request: "/contratacion?plan=essential&periodo=mensual&solicitud=presupuesto", trial: "/prueba-gratuita?plan=essential" });
  });
  it("las rutas configuradas se respetan", () => {
    const l = configuratorLinks({ plan: "essential", interval: "month" }, { contract: "/alta", request: "/pedir", trial: "https://app.ejemplo.es/prueba" });
    expect([l.contract.split("?")[0], l.request.split("?")[0], l.trial.split("?")[0]]).toEqual(["/alta", "/pedir", "https://app.ejemplo.es/prueba"]);
  });
});

describe("EQUIVALENCIA de totales: bloque (motor de Studio) frente a la lógica comercial existente", () => {
  const site = synthSite();
  const view = projectQuoteCatalog(site);
  const original = quoteCatalogFromSite(site);
  const keys = (...k: string[]) => k.map((key) => ({ key }));
  const combos: Array<{ name: string; input: QuoteInput }> = [];
  for (const plan of ["essential", "business", "enterprise"]) {
    for (const interval of ["month", "year"] as const) {
      const sets: Array<[string, QuoteInput["items"], Partial<QuoteInput>]> = [
        ["solo plan", undefined, {}],
        ["connect-tax", keys("connect-tax"), {}],
        ["módulos Net con dependencia", keys("hotel-net-pms", "hotel-net-channel-manager"), {}],
        ["módulo sin su dependencia", keys("hotel-net-channel-manager"), {}],
        ["paquete Net", keys("hotel-net-complete"), {}],
        ["paquete y un componente a la vez", keys("hotel-net-complete", "hotel-net-pms"), {}],
        ["paquete Finance con componentes", [{ key: "connect-pack-finance" }, { key: "connect-fin-a" }, { key: "connect-fin-b" }], {}],
        ["dos componentes sugieren paquete", keys("connect-fin-a", "connect-fin-b"), {}],
        ["sectores mezclados", keys("hotel-net-pms", "restaurant-net-floor", "restaurant-net-kds", "extra-contracts-esign"), { sites: 3 }],
        ["módulo por sede en varias sedes", [{ key: "hotel-net-pms", quantity: 3 }], { sites: 3 }],
        ["por integración", [{ key: "connect-integration", quantity: 4 }], {}],
        ["próximamente", keys("connect-future"), {}],
        ["servicio sin tarifa", keys("service-domain"), {}],
        ["usuarios, sedes y almacenamiento", keys("connect-tax"), { users: 40, sites: 7, storageGb: 120 }],
        ["cuota exacta", undefined, { users: 3, sites: 1, storageGb: 5 }],
      ];
      for (const [name, items, extra] of sets) combos.push({ name: `${plan}/${interval}/${name}`, input: { plan, interval, ...(items ? { items } : {}), ...extra } });
    }
  }
  const toRequest = (i: QuoteInput) => ({ plan: i.plan, interval: i.interval, items: i.items, users: i.users, sites: i.sites, storageGb: i.storageGb });

  it("hay combinaciones suficientes", () => expect(combos.length).toBeGreaterThanOrEqual(90));

  it.each(combos.map((c) => [c.name, c.input] as const))("%s: mismos totales, IVA, errores y contratación que quote.ts", (_n, input) => {
    const a = quote(original, toRequest(input));
    const b = computeQuote(view, input);
    // Misma decisión sobre si la configuración es válida. Plan sin la tarifa pedida (Enterprise anual): el original da error y el motor
    // «no disponible»; en ambos casos, sin importes.
    expect(b.ok).toBe(a.ok);
    if (!a.ok) {
      expect(b.totals).toBeNull();
      if (b.available) expect(b.errors.length > 0).toBe(a.errors.length > 0);
      return;
    }
    expect(b.available).toBe(true);
    expect(b.errors.length > 0).toBe(a.errors.length > 0);
    expect(b.totals).toMatchObject({
      monthlyCents: a.totals.monthlyCents, yearlyCents: a.totals.yearlyCents, annualizedCents: a.totals.annualizedCents,
      taxRateBp: a.totals.taxRateBp, monthlyTaxCents: a.totals.monthlyTaxCents, yearlyTaxCents: a.totals.yearlyTaxCents, annualizedTaxCents: a.totals.annualizedTaxCents,
    });
    expect(b.contracting.state).toBe(a.contractable);
    expect(b.contracting.blocking.slice().sort()).toEqual(a.blocking.slice().sort());
    // Mismas líneas y mismos importes por producto
    const amount = (ls: Array<{ key: string; amountCents: number; interval: string }>) => Object.fromEntries(ls.filter((l) => !l.key.startsWith("cuota-")).map((l) => [`${l.key}/${l.interval}`, l.amountCents]));
    expect(amount(b.lines)).toEqual(amount(a.lines));
    // Mismas sugerencias y ahorros de paquete
    expect(b.suggestions.map((s) => [s.bundle, s.savingCents]).sort()).toEqual(a.suggestions.map((s) => [s.bundle, s.savingCents]).sort());
    expect(b.savings.bundles.map((s) => [s.bundle, s.savingCents]).sort()).toEqual(a.bundleSavings.map((s) => [s.bundle, s.savingCents]).sort());
  });

  it.each(combos.filter((c) => c.input.plan !== "enterprise").map((c) => [c.name, c.input] as const))("%s: los importes recurrentes coinciden con el cotizador comercial (política vigente)", (_n, input) => {
    const policyQuote = commercialQuote(original, CATALOG_POLICY, toRequest(input));
    const b = computeQuote(view, input);
    if (!b.ok || !policyQuote.ok) return;
    expect(b.totals?.monthlyCents).toBe(policyQuote.recurring.monthlyCents);
    expect(b.totals?.yearlyCents).toBe(policyQuote.recurring.yearlyCents);
    expect(b.totals?.annualizedCents).toBe(policyQuote.recurring.annualizedCents);
  });

  it("un enlace del configurador original se traduce a la misma cotización que su equivalente en el motor", () => {
    const url = "?plan=business&periodo=anual&items=hotel-net-pms*2,hotel-net-channel-manager&sedes=3&usuarios=20";
    const input = parseConfiguratorQuery(url, "essential", new Map(synthProducts().map((p) => [p.key, p.family])));
    expect(input.items).toEqual([{ key: "hotel-net-pms", quantity: 2 }, { key: "hotel-net-channel-manager" }]);
    expect(computeQuote(view, input).totals?.yearlyCents).toBe(quote(original, toRequest(input)).totals.yearlyCents);
  });
});

describe("garantías de la vista del configurador", () => {
  const src = read("client/src/components/site/QuoteCalculator.tsx");
  it("sin importes ni rutas escritas en el componente, ni envíos: las rutas vienen del bloque", () => {
    expect(src).not.toMatch(/\d+[.,]\d{2}\s?€/);
    expect(src).not.toMatch(/\/contratacion|\/prueba-gratuita/);
    expect(src).not.toMatch(/trpc|fetch\(|method:\s*"POST"/);
    expect(src).toContain("configuratorLinks");
  });
  it("el bloque se pinta en el editor, la vista previa y la web con el mismo componente", () => {
    const view = read("client/src/components/site/PageBlocksView.tsx");
    expect(view).toContain('case "configurator":');
    expect(view).toContain("configurator={{ trialLabel");
  });
});
