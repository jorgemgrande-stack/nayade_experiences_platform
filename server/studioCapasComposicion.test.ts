import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { partCss, setPartBox } from "../shared/studio/parts";
import { layersSpan, withLayersSpan } from "../shared/studio/layers";
import { backgroundRuns } from "../shared/studio/backgroundRuns";
import { layoutCss } from "../shared/studio/layoutCss";
import { copyBoxToAll } from "../shared/studio/boxModel";
import { normalizeVector } from "../shared/studio/vector";
import { vecFrameCss } from "../shared/studio/vectorFrame";
import { studioText } from "../shared/i18n/studioLabels";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", body: "x" }, ...extra });
const px = (v: number) => ({ v, u: "px" as const });

describe("019: medidas y márgenes por parte", () => {
  it("se guardan por dispositivo, llegan al CSS y sobreviven a la fila publicada", () => {
    const [b] = normalizeBlocks([text({ parts: { title: { box: { w: px(300), mt: px(-10), h: { v: "x", u: "px" } }, mobile: { box: { w: { v: 100, u: "%" } } } } } })]);
    expect(b.parts?.title.box).toEqual({ w: px(300), mt: px(-10) });
    const css = partCss(b);
    expect(css).toContain("width:300px!important;margin-top:-10px!important");
    expect(css).toContain("width:100%!important");
    expect((rowToBlock(blockToRowData(b)) as typeof b).parts).toEqual(b.parts);
  });
  it("quitar la última medida deja el bloque como estaba", () => {
    const [b] = normalizeBlocks([text()]);
    const edited = setPartBox(b, "title", "desktop", "mt", px(8));
    expect(edited.parts?.title.box).toEqual({ mt: px(8) });
    expect(setPartBox(edited, "title", "desktop", "mt", undefined).parts).toBeUndefined();
  });
});

describe("075, 077 y 023: capas", () => {
  const halo = { kind: "gradient", color: "primary", color2: "#ffffff", shape: "radial", cx: -40, cy: 260, opacity: 100, blend: "normal" };
  const color = { kind: "color", color: "primary", opacity: 40, blend: "normal" };
  const layers = (list: object[]) => normalizeBlocks([text({ layers: list })])[0].layers!;
  it("el centro puede quedar fuera de la caja y cada capa se puede ocultar por tamaño", () => {
    const [l] = layers([{ ...halo, hideOn: ["mobile", "desktop", "reloj"] }]);
    expect(l).toMatchObject({ cx: -40, cy: 200, hideOn: ["desktop", "mobile"] });
    const plain = layers([color])[0];
    expect("hideOn" in plain || "span" in plain).toBe(false);
  });
  it("la continuación vive en la primera capa y sigue ahí al reordenar", () => {
    const list = layers([color, { ...color, span: 40 }]);
    expect(layersSpan(list)).toBe(10);
    expect("span" in list[1]).toBe(false);
    const moved = withLayersSpan([list[1], list[0]], 2);
    expect(moved.map((l) => l.span)).toEqual([2, undefined]);
    expect(withLayersSpan(moved, 0).some((l) => "span" in l)).toBe(false);
  });
  it("forma tramos sin solaparse ni pasarse del final", () => {
    const withSpan = (span?: number) => ({ type: "text", layers: span ? layers([{ ...color, span }]) : undefined });
    expect(backgroundRuns([withSpan(), withSpan(2), withSpan(5), withSpan(), withSpan(3)])).toEqual([{ from: 1, to: 3 }]);
    expect(backgroundRuns([withSpan(5), withSpan()])).toEqual([{ from: 0, to: 1 }]);
  });
});

describe("023: columnas por intervalo de anchura", () => {
  const box = { desktop: { w: { kind: "len", len: px(900) }, ranges: [{ from: 1280, columns: 3 }, { from: 500, to: 400, columns: 2 }, { from: 600, to: 900, columns: 2 }] } };
  const [b] = normalizeBlocks([text({ box })]);
  it("descarta intervalos incoherentes y genera su consulta", () => {
    expect(b.box?.desktop?.ranges).toEqual([{ from: 1280, columns: 3 }, { from: 600, to: 900, columns: 2 }]);
    const css = layoutCss(b);
    expect(css).toContain('@media (min-width:1280px){[data-qr-cols="b1"]{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important}');
    expect(css).toContain("@media (min-width:600px) and (max-width:900px){");
  });
  it("«Aplicar a todos los tamaños» no repite los intervalos", () => {
    const all = copyBoxToAll(b.box, "desktop")!;
    expect(all.desktop?.ranges).toHaveLength(2);
    expect(all.mobile?.w).toBeDefined();
    expect(all.mobile?.ranges).toBeUndefined();
  });
});

describe("082: formas con tamaño propio y anclaje", () => {
  const vec = normalizeVector({ shapes: [
    { id: "a", kind: "ellipse", hideOn: ["mobile"], frames: { desktop: { anchor: "br", x: px(16), w: px(120), h: px(120) }, mobile: { w: px(40), h: px(40) }, tablet: { w: "x" } } },
    { id: "b", kind: "rect", frames: { mobile: { w: px(40), h: px(40) } } },
  ] }, { isColor: () => true })!;
  it("sanea los marcos y exige el de escritorio", () => {
    const [a, b] = vec.shapes!;
    expect(a.hideOn).toEqual(["mobile"]);
    expect(Object.keys(a.frames!)).toEqual(["desktop", "mobile"]);
    expect("frames" in b).toBe(false);
  });
  it("ancla desde la esquina elegida con medidas propias en cada tamaño", () => {
    const css = vecFrameCss(vec.shapes![0].frames!, "[data-x]");
    expect(css).toContain("position:absolute!important;right:16px!important;bottom:0px!important;width:120px!important;height:120px!important");
    expect(css).toContain("width:40px!important;height:40px!important");
  });
});

describe("textos del inspector", () => {
  it("tienen traducción al alemán", () => {
    for (const s of ["Medidas y márgenes", "Continuar este fondo en los bloques siguientes", "Ocultar esta capa en", "Columnas por intervalos de anchura", "Tamaño propio y anclaje (no se deforma)", "Ocultar esta forma en"]) {
      expect(studioText(s, "de")).not.toBe(s);
    }
  });
});
