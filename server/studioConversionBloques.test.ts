/**
 * Fase B · conversión y edición: anclas por pestaña/apartado/fila, periodo y ruta de contratación configurables, estados semánticos,
 * caja de precio, parámetros dinámicos, segundos por elemento del carrusel, acento de página y titular resaltado. Sin base de datos.
 */
import { describe, expect, it } from "vitest";
import { createBlock, defaultBlockData, type BlockDataMap } from "../shared/pageBlocks";
import { normalizeBlocks, normalizeBySchema } from "./_core/pageBlocks";
import { MODULES, moduleDef } from "../shared/studio/modules";
import { cleanAnchor, effectiveAnchors, indexForHash, itemAnchors, openCounter, setAll } from "../shared/studio/anchors";
import { cmpAnchor, comparisonModel, rowAnchor } from "../shared/studio/comparison";
import { DEFAULT_PERIOD_CONFIG, contractHref, isContractPath, normalizePeriodConfig, periodFromSearch, readPriceRef, readWithPeriod } from "../shared/priceRef";
import { SEMANTIC_STATES, STATE_TEXT, STATE_TONE, parseState, periodicityText, stateAllowsAction, stateFromPrice, stateLabel } from "../shared/studio/status";
import { applyLinkParams, parseParamLines, resolveParamValue } from "../shared/studio/linkParams";

const blocks = (type: string, data: Record<string, unknown>) => normalizeBlocks([{ id: "b1", type, data }]) as Array<{ type: string; data: Record<string, any> }>;

describe("CAP-11 / CAP-21 / CAP-05 · anclas", () => {
  it("limpia las anclas: minúsculas, números y guiones", () => {
    expect(cleanAnchor(" Cómo Funciona! ")).toBe("como-funciona");
    expect(cleanAnchor("--a--")).toBe("a");
    expect(cleanAnchor(3)).toBe("");
    expect(cleanAnchor("x".repeat(80)).length).toBeLessThanOrEqual(40);
  });
  it("sin ancla propia se deriva del nombre (no de la posición) y nunca se repite", () => {
    const items = [{ name: "Planes" }, { name: "Planes" }, { name: "", anchor: "" }, { anchor: "planes-3", name: "Otro" }];
    const a = itemAnchors(items);
    expect(new Set(a).size).toBe(a.length);
    expect(a[0]).toBe("planes");
    expect(a[3]).toBe("planes-3");
    // reordenar no cambia el ancla de un elemento con nombre
    expect(itemAnchors([{ name: "Zeta" }, { name: "Alfa" }])[1]).toBe(itemAnchors([{ name: "Alfa" }])[0]);
  });
  it("las derivadas solo valen si el bloque lo pide: no pisan enlaces a otras secciones", () => {
    const items = [{ name: "Planes", anchor: "" }, { name: "Precios", anchor: "tarifas" }];
    expect(effectiveAnchors(items, false)).toEqual(["", "tarifas"]);
    expect(effectiveAnchors(items, true)).toEqual(["planes", "tarifas"]);
  });
  it("lee #hash con o sin «#» y con «?…»", () => {
    const a = ["uno", "dos"];
    expect(indexForHash(a, "#dos")).toBe(1);
    expect(indexForHash(a, "dos?x=1")).toBe(1);
    expect(indexForHash(a, "#Dos")).toBe(1);
    expect(indexForHash(a, "#nada")).toBe(-1);
    expect(indexForHash(a, "")).toBe(-1);
  });
  it("abrir/cerrar todo y contador", () => {
    expect(setAll(3, true)).toEqual([0, 1, 2]);
    expect(setAll(3, false)).toEqual([]);
    expect(openCounter(2, 5, { of: "de", open: "abiertos" })).toBe("2 de 5 abiertos");
    expect(openCounter(0, 0, { of: "de", open: "abiertos" })).toBe("");
  });
  it("el servidor guarda las anclas de pestañas y apartados ya limpias y no ensucia lo que no las tiene", () => {
    const t = blocks("tabs", { title: "", items: [{ label: "Uno", text: "x", anchor: "Cómo Va!" }, { label: "Dos", text: "y" }], deepLink: "on" });
    expect(t[0].data.items[0].anchor).toBe("como-va");
    expect("anchor" in t[0].data.items[1]).toBe(false);
    expect(t[0].data.deepLink).toBe("on");
    const a = blocks("accordion", { title: "", items: [{ title: "Modalidad", text: "x", anchor: "Modalidad Online" }], firstOpen: "off", exclusive: "off", toggleAll: "on", showCount: "on" });
    expect(a[0].data.items[0].anchor).toBe("modalidad-online");
    expect(a[0].data).toMatchObject({ toggleAll: "on", showCount: "on" });
    const plain = blocks("accordion", { title: "", items: [{ title: "A", text: "x" }], firstOpen: "off", exclusive: "off" });
    expect(["deepLink", "toggleAll", "showCount"].some((k) => k in plain[0].data)).toBe(false);
  });
  it("comparador: ancla propia de fila legible, única y estable al reordenar; sin ella, la automática de siempre", () => {
    const rows = [
      { kind: "text", feature: "PMS", a: "sí", b: "no", c: "", anchor: "hotel-net-pms" },
      { kind: "text", feature: "CRM", a: "sí", b: "sí", c: "", anchor: "hotel-net-pms" },
      { kind: "text", feature: "Otro", a: "sí", b: "sí", c: "" },
    ];
    const m = comparisonModel({ cols: [{ name: "A" }, { name: "B" }], rows });
    const all = m.sections.flatMap((s) => s.rows);
    expect(all.map((r) => r.anchor)).toEqual(["hotel-net-pms", "hotel-net-pms-2", ""]);
    expect(rowAnchor("blk", all[0])).toBe("hotel-net-pms");
    expect(rowAnchor("blk", all[2])).toBe(cmpAnchor("blk", 2));
    // reordenar las filas no cambia el ancla propia
    const swapped = comparisonModel({ cols: [{ name: "A" }, { name: "B" }], rows: [rows[2], rows[0]] }).sections.flatMap((s) => s.rows);
    expect(swapped.find((r) => r.feature === "PMS")!.anchor).toBe("hotel-net-pms");
    const saved = blocks("comparison", { title: "", intro: "", cols: [{ name: "A" }, { name: "B" }], rows: [{ ...rows[0], anchor: "Hotel Net PMS" }, rows[2]] });
    expect(saved[0].data.rows[0].anchor).toBe("hotel-net-pms");
    expect("anchor" in saved[0].data.rows[1]).toBe(false);
  });
  it("el comparador sigue el periodo de la página por defecto y se puede desactivar", () => {
    const d = blocks("comparison", { title: "", intro: "", cols: [{ name: "A" }], rows: [{ kind: "text", feature: "x", a: "sí", b: "", c: "" }] })[0].data;
    expect(d.followPeriod).toBeUndefined();
    const off = blocks("comparison", { ...d, followPeriod: "off" })[0].data;
    expect(off.followPeriod).toBe("off");
    const col = readPriceRef({ priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1" });
    expect(readWithPeriod(col, "yearly")).toMatchObject({ ref: { tariff: "yearly" } });
  });
});

describe("CAP-04 · ruta de contratación y valores del periodo configurables", () => {
  const read = readPriceRef({ priceRefPlan: "plan-pro", priceRefTariff: "yearly", priceRefV: "1" });
  it("de serie, igual que antes", () => {
    expect(normalizePeriodConfig({})).toEqual(DEFAULT_PERIOD_CONFIG);
    expect(contractHref("/contratacion", read)).toBe("/contratacion?plan=plan-pro&periodo=anual");
    expect(contractHref("/de/contratacion#x", read)).toBe("/de/contratacion?plan=plan-pro&periodo=anual#x");
    expect(contractHref("/otra", read)).toBe("/otra");
  });
  it("con ruta, parámetros y valores propios", () => {
    const cfg = normalizePeriodConfig({ contractPath: "/alta, /pedido/", planParam: "producto", periodParam: "ciclo", monthlyValue: "m", yearlyValue: "y" });
    expect(cfg.paths).toEqual(["/alta", "/pedido"]);
    expect(contractHref("/alta", read, cfg)).toBe("/alta?producto=plan-pro&ciclo=y");
    expect(contractHref("/es/pedido", read, cfg)).toBe("/es/pedido?producto=plan-pro&ciclo=y");
    expect(contractHref("/contratacion", read, cfg)).toBe("/contratacion");
    expect(contractHref("/alta?producto=otro", read, cfg)).toBe("/alta?producto=otro&ciclo=y");
    expect(isContractPath("/alta/", cfg)).toBe(true);
  });
  it("lo no válido vuelve al valor de serie y dos valores iguales no se admiten", () => {
    const cfg = normalizePeriodConfig({ contractPath: "https://x.es/a, javascript:1", planParam: "1x!", periodParam: "plan", monthlyValue: "same", yearlyValue: "SAME" });
    expect(cfg.paths).toEqual(["/contratacion"]);
    expect(cfg.planParam).toBe("plan");
    expect(cfg.periodParam).toBe("periodo");
    expect(cfg.values.monthly.toLowerCase()).not.toBe(cfg.values.yearly.toLowerCase());
  });
  it("lee el periodo de la dirección (configurable, con sinónimos)", () => {
    expect(periodFromSearch("?periodo=anual")).toBe("yearly");
    expect(periodFromSearch("?periodo=mensual&plan=x")).toBe("monthly");
    expect(periodFromSearch("?periodo=yearly")).toBe("yearly");
    expect(periodFromSearch("?periodo=Jährlich")).toBe("yearly");
    expect(periodFromSearch("?periodo=otro")).toBeNull();
    expect(periodFromSearch("")).toBeNull();
    const cfg = normalizePeriodConfig({ periodParam: "ciclo", yearlyValue: "y", monthlyValue: "m" });
    expect(periodFromSearch("?ciclo=y", cfg)).toBe("yearly");
    expect(periodFromSearch("?periodo=anual", cfg)).toBeNull();
  });
  it("el servidor conserva los ajustes del selector solo cuando se escriben", () => {
    const base = { title: "", intro: "", plans: [], billing: "on" };
    expect(["contractPath", "planParam", "periodParam", "monthlyValue", "yearlyValue"].some((k) => k in blocks("pricing", base)[0].data)).toBe(false);
    expect(blocks("pricing", { ...base, contractPath: "/alta", periodParam: "ciclo" })[0].data).toMatchObject({ contractPath: "/alta", periodParam: "ciclo" });
  });
});

describe("CAP-22 · estados semánticos y caja de precio", () => {
  it("vocabulario cerrado con tono y texto en español, alemán e inglés", () => {
    for (const s of SEMANTIC_STATES) {
      expect(STATE_TONE[s]).toBeTruthy();
      for (const l of ["es", "de", "en"] as const) expect(STATE_TEXT[s][l].length).toBeGreaterThan(2);
    }
    expect(stateLabel("coming_soon", "", "de")).toBe("Demnächst verfügbar");
    expect(stateLabel("available", " A medida ", "de")).toBe("A medida");
    expect(parseState("none")).toBeNull();
    expect(parseState("inventado")).toBeNull();
    expect(parseState("limited")).toBe("limited");
  });
  it("solo se ofrece la acción con la oferta abierta", () => {
    expect(stateAllowsAction("available")).toBe(true);
    expect(stateAllowsAction("on_request")).toBe(true);
    for (const s of ["coming_soon", "in_preparation", "retired"] as const) expect(stateAllowsAction(s)).toBe(false);
    expect(stateFromPrice("available")).toBe("available");
    expect(stateFromPrice("retired")).toBe("retired");
    expect(stateFromPrice("unavailable")).toBe("retired");
    expect(stateFromPrice("loquesea")).toBe("retired");
  });
  it("periodicidad", () => {
    expect(periodicityText("monthly", "", "es")).toBe("/ mes");
    expect(periodicityText("yearly", "", "de")).toBe("/ Jahr");
    expect(periodicityText("once", "", "en")).toBe("one-off");
    expect(periodicityText("none", "", "es")).toBe("");
    expect(periodicityText("monthly", "al trimestre", "es")).toBe("al trimestre");
  });
  it("el módulo «Caja de precio» está registrado, con valores de serie y sin JSON", () => {
    expect(moduleDef("pricebox")).toBeTruthy();
    const d = defaultBlockData("pricebox") as BlockDataMap["pricebox"];
    expect(d).toMatchObject({ state: "available", periodicity: "monthly", tone: "plain" });
    const kinds = new Set(moduleDef("pricebox")!.fields.map((f) => f.kind));
    expect(kinds.has("priceRef")).toBe(true);
    expect(kinds.has("link")).toBe(true);
  });
  it("guarda una caja con precio manual y otra enlazada al catálogo (la referencia es la misma que la de los planes)", () => {
    const manual = blocks("pricebox", { ...defaultBlockData("pricebox"), state: "coming_soon", stateLabel: "En otoño" })[0].data;
    expect(manual).toMatchObject({ state: "coming_soon", stateLabel: "En otoño", price: "49 €" });
    expect("priceRefPlan" in manual).toBe(false);
    const linked = blocks("pricebox", { ...defaultBlockData("pricebox"), priceRefPlan: "plan-pro", priceRefTariff: "yearly", priceRefV: "1", price: "99 € obsoleto" })[0].data;
    const read = readPriceRef(linked);
    expect(read).toEqual({ kind: "ref", ref: { v: 1, plan: "plan-pro", tariff: "yearly" } });
    // un estado inventado vuelve al de serie
    expect(blocks("pricebox", { ...defaultBlockData("pricebox"), state: "hackeado" })[0].data.state).toBe("available");
  });
  it("insignias de estado en tarjetas y pestañas (solo cuando se eligen)", () => {
    const tabs = blocks("tabs", { title: "", items: [{ label: "A", text: "x", badgeState: "coming_soon" }, { label: "B", text: "y", badgeState: "none" }, { label: "C", text: "z" }] })[0].data.items;
    expect(tabs[0].badgeState).toBe("coming_soon");
    expect("badgeState" in tabs[1]).toBe(false);
    expect("badgeState" in tabs[2]).toBe(false);
    const cards = blocks("cards", { ...defaultBlockData("cards"), items: [{ ...(defaultBlockData("cards") as BlockDataMap["cards"]).items[0], badgeState: "limited" }] })[0].data.items;
    expect(cards[0].badgeState).toBe("limited");
  });
});

describe("parámetros dinámicos de botones", () => {
  it("lee líneas clave=valor válidas", () => {
    expect(parseParamLines("origen=caja\n=sin-clave\nmala clave=1\nok=\nplan={plan}")).toEqual([["origen", "caja"], ["plan", "{plan}"]]);
    expect(parseParamLines(undefined)).toEqual([]);
  });
  it("sustituye los valores del momento y descarta los que no tienen dato", () => {
    expect(resolveParamValue("x-{pagina}", { pagina: "precios" })).toBe("x-precios");
    expect(resolveParamValue("{plan}", {})).toBeNull();
  });
  it("añade los parámetros sin pisar los existentes ni tocar correo, teléfono o anclas", () => {
    const ctx = { plan: "pro", periodo: "anual", pagina: "precios", idioma: "de" };
    expect(applyLinkParams("/contacto", "origen=caja-{pagina}\nlang={idioma}", ctx)).toBe("/contacto?origen=caja-precios&lang=de");
    expect(applyLinkParams("/c?origen=ya#x", "origen=otro\nplan={plan}", ctx)).toBe("/c?origen=ya&plan=pro#x");
    expect(applyLinkParams("mailto:a@b.es", "x=1", ctx)).toBe("mailto:a@b.es");
    expect(applyLinkParams("#solicitud", "x=1", ctx)).toBe("#solicitud");
    expect(applyLinkParams("/c", "plan={plan}", {})).toBe("/c");
    expect(applyLinkParams("/c", "a=Ä\nb", ctx)).toBe("/c?a=%C3%84");
  });
  it("el botón y los planes guardan los parámetros solo si se escriben", () => {
    expect("params" in blocks("button", { label: "Ir", url: "/x", variant: "primary", align: "center" })[0].data).toBe(false);
    expect(blocks("button", { label: "Ir", url: "/x", variant: "primary", align: "center", params: "origen=a" })[0].data.params).toBe("origen=a");
  });
});

describe("CAP-10 · carrusel", () => {
  it("segundos por elemento y de serie del bloque, acotados", () => {
    const d = blocks("carousel", { title: "", perView: "3", autoplay: "on", lightbox: "off", interval: "8", images: [{ url: "/a.jpg", alt: "", seconds: 12 }, { url: "/b.jpg", alt: "", seconds: 500 }, { url: "/c.jpg", alt: "" }] })[0].data;
    expect(d.interval).toBe("8");
    expect(d.images.map((i: { seconds?: number }) => i.seconds)).toEqual([12, 60, undefined]);
  });
  it("sin ajustes nuevos, el bloque guardado es el de siempre", () => {
    const d = blocks("carousel", { title: "", perView: "3", autoplay: "on", lightbox: "off", images: [{ url: "/a.jpg", alt: "" }] })[0].data;
    expect("interval" in d).toBe(false);
    expect("seconds" in d.images[0]).toBe(false);
  });
});

describe("CAP-01 · acento de página y titular resaltado", () => {
  it("el módulo de acento de página está registrado y guarda un color válido", () => {
    expect(moduleDef("page_accent")).toBeTruthy();
    expect(blocks("page_accent", { color: "#2F6F4F" })[0].data.color).toBe("#2f6f4f");
    expect(blocks("page_accent", { color: "rojo" })[0].data.color).toBe("");
  });
  it("el titular admite una parte resaltada con su color, solo si se escribe", () => {
    const d = blocks("heading", { eyebrow: "", title: "Gestiona", subtitle: "", level: "h2", align: "left", titleHighlight: "sin esfuerzo", highlightColor: "#C2410C", titleBreak: "line" })[0].data;
    expect(d).toMatchObject({ titleHighlight: "sin esfuerzo", highlightColor: "#c2410c", titleBreak: "line" });
    const plain = blocks("heading", { eyebrow: "", title: "Gestiona", subtitle: "", level: "h2", align: "left" })[0].data;
    expect(["titleHighlight", "highlightColor", "titleBreak"].some((k) => k in plain)).toBe(false);
  });
  it("todos los módulos nuevos y sus campos pasan por el esquema del servidor sin romper los existentes", () => {
    for (const m of MODULES) expect(() => normalizeBySchema(m.type, defaultBlockData(m.type) as unknown as Record<string, unknown>)).not.toThrow();
    expect(createBlock("pricebox").type).toBe("pricebox");
  });
});
