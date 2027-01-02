import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { cellKind, cmpAnchor, comparisonModel, rowDiffers } from "../shared/studio/comparison";
import { linkedPriceView, readPriceRef } from "../shared/priceRef";

const norm = (data: Record<string, unknown>) => normalizeBlocks([{ id: "cmp1", type: "comparison", data }])[0].data as Record<string, any>;

describe("comparador avanzado (CAP-05)", () => {
  it("un bloque antiguo de 3 planes se conserva y pasa a columnas sin perder datos", () => {
    const out = norm({ title: "T", intro: "I", plan1: "Básico", plan2: "Pro", plan3: "Max", rows: [{ feature: "Soporte", a: "no", b: "sí", c: "24 h" }] });
    expect(out.cols.map((c: any) => c.name)).toEqual(["Básico", "Pro", "Max"]);
    expect(out.rows[0]).toMatchObject({ feature: "Soporte", a: "no", b: "sí", c: "24 h", kind: "text" });
    expect([out.plan1, out.plan2, out.plan3]).toEqual(["Básico", "Pro", "Max"]);
    // Idempotente: volver a guardar no cambia nada
    expect(norm(out)).toEqual(out);
  });

  it("con una opción intermedia vacía, los valores siguen a su columna", () => {
    const out = norm({ title: "", intro: "", plan1: "A", plan2: "", plan3: "C", rows: [{ feature: "x", a: "1", b: "oculto", c: "3" }] });
    expect(out.cols.map((c: any) => c.name)).toEqual(["A", "C"]);
    expect([out.rows[0].a, out.rows[0].b]).toEqual(["1", "3"]);
  });

  it("admite 8 columnas, 120 filas, grupos y diferencias clave; rechaza lo que pasa de ahí", () => {
    const cols = Array.from({ length: 8 }, (_, i) => ({ name: `Plan ${i + 1}`, highlighted: i === 1 ? "on" : "off" }));
    const rows = [
      { kind: "group", feature: "Uso" },
      ...Array.from({ length: 119 }, (_, i) => ({ kind: "text", feature: `Fila ${i}`, a: "sí", b: "no", h: "8", key: i < 10 ? "on" : "off" })),
    ];
    const out = norm({ title: "", intro: "", cols, rows, startOpen: "closed" });
    expect(out.cols).toHaveLength(8);
    expect(out.rows).toHaveLength(120);
    expect(out.rows[1].h).toBe("8");
    expect(out.cols[1].highlighted).toBe("on");
    expect(out.startOpen).toBe("closed");
    expect(() => norm({ cols: [...cols, { name: "9" }], rows: [] })).toThrow();
    expect(() => norm({ cols, rows: [...rows, { feature: "extra" }] })).toThrow();
  });

  it("modelo: grupos, diferencias clave (máximo 8), «solo diferencias» y celdas", () => {
    const m = comparisonModel({
      cols: [{ name: "A" }, { name: "B" }],
      rows: [
        { feature: "Suelta", a: "sí", b: "sí" },
        { kind: "group", feature: "Límites" },
        ...Array.from({ length: 10 }, (_, i) => ({ kind: "text", feature: `L${i}`, a: "1", b: "2", key: "on" })),
        { kind: "text", feature: "Igual", a: "Sí", b: " sí " },
        { kind: "price", feature: "Precio", key: "on" },
      ],
    });
    expect(m.hasGroups).toBe(true);
    expect(m.sections.map((s) => s.name)).toEqual([null, "Límites"]);
    expect(m.keyDiffs).toHaveLength(8);
    const igual = m.sections[1].rows.find((r) => r.feature === "Igual")!;
    expect(rowDiffers(igual)).toBe(false);
    expect(rowDiffers(m.sections[1].rows.find((r) => r.kind === "price")!)).toBe(true);
    expect(cmpAnchor("a:b", 2)).toBe("cmp-ab-f3");
    expect(["sí", "No", "—", "parcial", "", "5 usuarios"].map(cellKind)).toEqual(["yes", "no", "no", "partial", "empty", "text"]);
  });

  it("precio enlazado: se conserva la referencia y nunca se pinta un precio manual (sin fuente, «No disponible»)", () => {
    const out = norm({ title: "", intro: "", cols: [{ name: "Pro", priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1", price: "1 €" }], rows: [{ kind: "price", feature: "Precio" }] });
    expect(out.cols[0]).toMatchObject({ priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1" });
    expect(out.cols[0].price).toBeUndefined();
    const read = readPriceRef(comparisonModel(out).cols[0].ref);
    expect(read.kind).toBe("ref");
    const view = linkedPriceView(read, { state: "unavailable" }, "es");
    expect(view.priceText).toBe("");
    expect(view.statusText).toBe("No disponible");
    expect(linkedPriceView(read, "error", "de").statusText).toBe("Nicht verfügbar");
    // Referencia rota: sigue enlazada e indisponible
    const broken = norm({ cols: [{ name: "X", priceRefPlan: "NO VALE!" }], rows: [] });
    expect(readPriceRef(comparisonModel(broken).cols[0].ref).kind).toBe("broken");
  });
});

describe("comparador en una sola tabla: grupo fijo, nota, botones al pie y celdas largas", () => {
  const cols = [{ name: "A", ctaLabel: "Elegir A", ctaUrl: "/contratar", ctaStyle: "primary" }, { name: "B", ctaLabel: "Sin destino", ctaUrl: "javascript:alert(1)" }];
  const rows = [
    { kind: "group", feature: "Fijo", fold: "off", note: "8 capacidades" },
    { feature: "x", a: "y".repeat(150), b: "z".repeat(260) },
    { kind: "group", feature: "Plegable" },
    { feature: "w", a: "sí", b: "no" },
  ];

  it("se guardan solo si se usan; un enlace inseguro se descarta", () => {
    const out = norm({ title: "", intro: "", cols, rows, headerStyle: "accent", groupStyle: "soft" });
    expect(out.rows[0]).toMatchObject({ fold: "off", note: "8 capacidades" });
    expect(out.rows[2].fold).toBeUndefined();
    expect(out.rows[2].note).toBeUndefined();
    expect([out.rows[1].a.length, out.rows[1].b.length]).toEqual([150, 200]);
    expect(out.cols[0]).toMatchObject({ ctaLabel: "Elegir A", ctaUrl: "/contratar", ctaStyle: "primary" });
    expect(out.cols[1].ctaUrl).toBeUndefined();
    expect(out.headerStyle).toBe("accent");
    expect(out.groupStyle).toBeUndefined();
    const m = comparisonModel(out);
    expect(m.sections.map((s) => [s.name, s.fold, s.note])).toEqual([["Fijo", false, "8 capacidades"], ["Plegable", true, ""]]);
    expect(m.cols.map((c) => c.cta)).toEqual([{ label: "Elegir A", url: "/contratar", style: "primary" }, null]);
  });
});
