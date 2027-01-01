import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { circularLayout, normalizePosition, posCss } from "../shared/studio/position";
import { boxCss, normalizeBoxModel } from "../shared/studio/boxModel";
import { layoutCss } from "../shared/studio/layoutCss";
import type { PageBlock } from "../shared/pageBlocks";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", html: "<p>x</p>", align: "left" }, ...extra });

describe("giro 3D de un bloque", () => {
  it("se guarda acotado y genera perspectiva y giros antes de la rotación plana", () => {
    const pos = normalizePosition({ desktop: { tiltY: -13, tiltX: 90, perspective: 900, rotate: 2 }, mobile: { perspective: 800 } });
    expect(pos?.desktop).toEqual({ tiltY: -13, tiltX: 60, perspective: 900, rotate: 2 });
    expect(posCss(pos, '[data-lay="b1"]')).toContain("transform:perspective(900px) rotateY(-13deg) rotateX(60deg) rotate(2deg)!important");
  });

  it("usa la perspectiva de serie y no cambia los bloques sin giro 3D", () => {
    expect(posCss(normalizePosition({ desktop: { tiltY: 10 } }), "x")).toContain("perspective(1200px) rotateY(10deg)");
    expect(posCss(normalizePosition({ desktop: { rotate: 10 } }), "x")).not.toContain("perspective");
  });
});

describe("ES-035 posicionamiento", () => {
  it("conserva valores válidos por dispositivo y descarta lo inválido", () => {
    const p = normalizePosition({ desktop: { mode: "absolute", anchor: "c", x: { v: 120.456, u: "px" }, y: { v: -40, u: "%" }, z: 5, rotate: 15, scale: 1.2, origin: "tl", overflow: "hidden" }, tablet: { mode: "evil", x: { v: 1, u: "px;}x{" } }, mobile: { mode: "static" } });
    expect(p?.desktop).toEqual({ mode: "absolute", anchor: "c", x: { v: 120.46, u: "px" }, y: { v: -40, u: "%" }, z: 5, rotate: 15, scale: 1.2, origin: "tl", overflow: "hidden" });
    expect(p?.tablet).toBeUndefined();
    expect(p?.mobile).toBeUndefined();
  });
  it("acota rangos y rechaza números no finitos", () => {
    const p = normalizePosition({ desktop: { mode: "relative", x: { v: 1e9, u: "px" }, y: { v: NaN, u: "px" }, z: 99999, scale: 0 } });
    expect(p?.desktop?.x?.v).toBe(5000);
    expect(p?.desktop?.y).toBeUndefined();
    expect(p?.desktop?.z).toBe(1000);
    expect(p?.desktop?.scale).toBe(0.05);
  });
  it("CSS: anclaje al centro, profundidad y transformaciones; por dispositivo", () => {
    const css = posCss(normalizePosition({ desktop: { mode: "absolute", anchor: "c", x: { v: 120, u: "px" }, y: { v: -60, u: "px" }, z: 3, rotate: 10 }, mobile: { mode: "relative", y: { v: 8, u: "px" } } }), '[data-lay="b1"]');
    expect(css).toContain("position:absolute!important");
    expect(css).toContain("left:calc(50% + 120px)!important");
    expect(css).toContain("top:calc(50% + -60px)!important");
    expect(css).toContain("transform:translate(-50%,-50%) rotate(10deg)!important");
    expect(css).toContain("z-index:3!important");
    expect(css).toMatch(/@media \(max-width:767\.98px\)\{\[data-lay="b1"\]\{position:relative!important;top:8px!important\}\}/);
  });
  it("anclaje a la esquina inferior derecha usa right/bottom", () => {
    const css = posCss(normalizePosition({ desktop: { mode: "absolute", anchor: "br", x: { v: 10, u: "px" }, y: { v: 20, u: "px" } } }), "s");
    expect(css).toContain("right:10px");
    expect(css).toContain("bottom:20px");
    expect(css).not.toContain("translate(");
  });
  it("siete elementos en círculo alrededor de un centro", () => {
    const pts = circularLayout(7, 200);
    expect(pts).toHaveLength(7);
    for (const p of pts) expect(Math.hypot(p.x!.v, p.y!.v)).toBeCloseTo(200, 0);
    expect(pts[0].x!.v).toBeCloseTo(0, 0);
    expect(pts[0].y!.v).toBeCloseTo(-200, 0);
  });
});

describe("ES-036 dimensiones y contenedores", () => {
  it("medidas exactas, funciones y palabras clave; descarta unidades y funciones inválidas", () => {
    const b = normalizeBoxModel({ desktop: { w: { kind: "len", len: { v: 50, u: "%" } }, h: { kind: "kw", kw: "fit-content" }, maxW: { kind: "fn", fn: "clamp", args: [{ v: 280, u: "px" }, { v: 40, u: "vw" }, { v: 1200, u: "px" }] }, minW: { kind: "fn", fn: "clamp", args: [{ v: 1, u: "px" }] }, minH: { kind: "len", len: { v: 10, u: "calc(" } }, aspect: { w: 16, h: 9 } } });
    const d = b?.desktop;
    expect(d?.w).toEqual({ kind: "len", len: { v: 50, u: "%" } });
    expect(d?.h).toEqual({ kind: "kw", kw: "fit-content" });
    expect(d?.minW).toBeUndefined();
    expect(d?.minH).toBeUndefined();
    const css = boxCss(b, { item: "[i]", cols: "[c]", col: "[k]" });
    expect(css).toContain("width:50%!important");
    expect(css).toContain("height:fit-content!important");
    expect(css).toContain("max-width:clamp(280px,40vw,1200px)!important");
    expect(css).toContain("aspect-ratio:16/9!important");
  });
  it("rejilla con columnas y filas personalizadas, separaciones independientes y ocupación de varias filas/columnas", () => {
    const b = normalizeBoxModel({ tablet: { colSpan: 2, rowSpan: 3, order: -1, cols: { display: "grid", columns: [{ v: 1, u: "fr" }, { v: 2, u: "fr" }, { v: 240, u: "px" }], gapX: { v: 24, u: "px" }, gapY: { v: 8, u: "rem" } }, inner: { display: "flex", dir: "column", wrap: true, align: "center" } } });
    const css = boxCss(b, { item: "[i]", cols: "[c]", col: "[k]" });
    expect(css).toContain("grid-column:auto / span 2");
    expect(css).toContain("grid-row:auto / span 3");
    expect(css).toContain("order:-1");
    expect(css).toContain("grid-template-columns:minmax(0,1fr) minmax(0,2fr) 240px");
    expect(css).toContain("column-gap:24px");
    expect(css).toContain("row-gap:8rem");
    expect(css).toMatch(/\[k\]\{display:flex!important;flex-direction:column!important;flex-wrap:wrap!important;align-items:center!important\}/);
  });
});

describe("ES-035/036 persistencia y compatibilidad", () => {
  it("sobreviven a normalizar y a la fila publicada", () => {
    const [b] = normalizeBlocks([text({ pos: { desktop: { mode: "absolute", anchor: "tr", x: { v: 5, u: "px" } } }, box: { mobile: { w: { kind: "len", len: { v: 100, u: "%" } } } } })]);
    expect(b.pos?.desktop?.anchor).toBe("tr");
    const back = rowToBlock(blockToRowData(b)) as PageBlock;
    expect(back.pos).toEqual(b.pos);
    expect(back.box).toEqual(b.box);
    expect("_pos" in (back.data as object)).toBe(false);
  });
  it("sin posición ni dimensiones no hay CSS ni propiedades nuevas", () => {
    const [b] = normalizeBlocks([text()]);
    expect(layoutCss(b)).toBe("");
    expect("pos" in b || "box" in b).toBe(false);
  });
  it("un identificador no seguro no genera CSS", () => {
    expect(layoutCss({ id: 'x"]{}', pos: { desktop: { mode: "absolute" } } } as never)).toBe("");
  });
});
