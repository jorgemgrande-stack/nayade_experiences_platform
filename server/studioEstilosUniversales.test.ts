import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { lookCss } from "../shared/studio/lookCss";
import { duplicateBlock } from "../shared/pageBlocks";
import { copyLook, pasteLook } from "../shared/studio/lookClipboard";
import { normalizeLayers, gradientCss } from "../shared/studio/layers";
import { isPartColor } from "../shared/studio/parts";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", body: "x" }, ...extra });
const norm = (look: unknown) => normalizeBlocks([text({ look })])[0].look;
const FULL = {
  base: {
    opacity: 37.5,
    fill: { kind: "radial", color: "#112233", color2: "primary", cx: 30, cy: 70, alpha: 50 },
    border: { top: { w: 2, style: "dashed", color: "primary" }, left: { w: 0, style: "solid", color: "primary" } },
    radius: { tl: 24, br: 0 },
    shadows: [{ x: 0, y: 8, blur: 24, spread: -2, color: "foreground", alpha: 25 }, { x: 0, y: 0, blur: 4, spread: 0, color: "#ffffff", alpha: 100, inset: true }],
    glow: { color: "primary", size: 12, alpha: 60 }, halo: { color: "accent", size: 40, alpha: 30 },
    blur: 2, backdrop: 12, blend: "multiply", filters: { grayscale: 100, hue: 90 }, mask: { kind: "fade-bottom", size: 40 },
  },
  mobile: { opacity: 80 },
  hover: { opacity: 100, shadows: [{ x: 0, y: 14, blur: 30, spread: 0, color: "foreground", alpha: 35 }] },
  active: { opacity: 90 }, focus: { border: { top: { w: 3, style: "solid", color: "accent" } } }, disabled: { opacity: 40, filters: { grayscale: 100 } },
  transition: { ms: 300, ease: "ease-out" },
  video: { url: "https://example.com/fondo.mp4", poster: "https://example.com/p.jpg", mobile: "hide" },
};

describe("ES-041 look: saneado", () => {
  it("conserva un look completo sin cambiarlo (configurado == publicado)", () => {
    expect(norm(FULL)).toEqual(FULL);
  });
  it("ida y vuelta por la fila publicada", () => {
    const [b] = normalizeBlocks([text({ look: FULL })]);
    const back = normalizeBlocks([rowToBlock({ type: b.type, ...blockToRowData(b) }) as never])[0];
    expect(back.look).toEqual(FULL);
    expect(blockToRowData(b)._look).toEqual(FULL);
  });
  it("opacidad exacta: 0 %, 1 %, 37,5 %, 100 % y acotada fuera de rango", () => {
    const op = (n: unknown) => (norm({ base: { opacity: n } }) as { base?: { opacity?: number } } | undefined)?.base?.opacity;
    expect([op(0), op(1), op(37.5), op(100), op(150), op(-3), op(12.345)]).toEqual([0, 1, 37.5, 100, 100, 0, 12.35]);
    expect(op("50")).toBeUndefined();
    const css = lookCss(norm({ base: { opacity: 37.5 } }), "b1");
    expect(css).toContain("opacity:0.375");
    expect(lookCss(norm({ base: { opacity: 0 } }), "b1")).toContain("opacity:0");
    expect(lookCss(norm({ base: { opacity: 1 } }), "b1")).toContain("opacity:0.01");
  });
  it("descarta valores inválidos: colores libres, url() y expresiones, vídeos no seguros", () => {
    expect(norm({ base: { fill: { kind: "solid", color: "red;}x{" }, shadows: [{ color: "url(javascript:1)", x: 1 }], border: { top: { w: 2, color: "expression(1)" } } } })).toBeUndefined();
    expect(norm({ video: { url: "javascript:alert(1).mp4" } })).toBeUndefined();
    expect(norm({ video: { url: "https://example.com/v.exe" } })).toBeUndefined();
    expect(norm({ video: { url: "https://example.com/v.mp4?x=1" } })).toMatchObject({ video: { url: "https://example.com/v.mp4?x=1", mobile: "hide" } });
    expect(norm({ base: { blend: "expression(1)", mask: { kind: "url(x)" } } })).toBeUndefined();
    expect(norm("hover")).toBeUndefined();
    expect(norm({})).toBeUndefined();
  });
  it("acota rangos: sombras (máx. 4), desenfoques, bordes, esquinas y filtros", () => {
    const l = norm({ base: { shadows: Array.from({ length: 9 }, () => ({ color: "primary", x: 9999, blur: -5, alpha: 500 })), blur: 999, backdrop: 999, border: { top: { w: 999, color: "primary" } }, radius: { tl: 99999 }, filters: { brightness: 9999 } } }) as { base: { shadows: { x: number; blur: number; alpha: number }[]; blur: number; backdrop: number; border: { top: { w: number } }; radius: { tl: number }; filters: { brightness: number } } };
    expect(l.base.shadows).toHaveLength(4);
    expect(l.base.shadows[0]).toMatchObject({ x: 200, blur: 0, alpha: 100 });
    expect([l.base.blur, l.base.backdrop, l.base.border.top.w, l.base.radius.tl, l.base.filters.brightness]).toEqual([120, 60, 32, 240, 300]);
  });
  it("sin look las páginas no cambian", () => {
    expect("look" in normalizeBlocks([text()])[0]).toBe(false);
    expect("_look" in blockToRowData(normalizeBlocks([text()])[0])).toBe(false);
  });
  it("copiar el aspecto y duplicar llevan el look (copia independiente)", () => {
    const [b] = normalizeBlocks([text({ look: FULL })]);
    const [c] = normalizeBlocks([text()]);
    expect(pasteLook(c, copyLook(b)).look).toEqual(FULL);
    const d = duplicateBlock(b);
    expect(d.look).toEqual(FULL);
    expect(d.look).not.toBe(b.look);
  });
});

describe("ES-041 look: CSS generado", () => {
  const css = lookCss(norm(FULL), "b1");
  it("emite base, tableta/móvil y los cuatro estados interactivos", () => {
    expect(css).toContain('[data-lk="b1"]{');
    expect(css).toContain("@media (max-width:767.98px){[data-lk=\"b1\"]{opacity:0.8}}");
    expect(css).toContain('@media (hover:hover){[data-lk="b1"]:hover{');
    expect(css).toContain('[data-lk="b1"]:active{opacity:0.9}');
    expect(css).toContain('[data-lk="b1"]:focus-visible{');
    expect(css).toContain('[data-lk="b1"]:has(:focus-visible){');
    expect(css).toContain('[data-lk="b1"][aria-disabled="true"]{opacity:0.4;filter:');
  });
  it("propiedades visuales: relleno radial, bordes por lado, esquinas, sombras interior, filtros, máscara, mezcla", () => {
    expect(css).toContain("radial-gradient(circle at 30% 70%");
    expect(css).toContain("border-top:2px dashed var(--primary)");
    expect(css).toContain("border-left:0 none");
    expect(css).toContain("border-top-left-radius:24px");
    expect(css).toContain("inset 0px 0px 4px 0px #ffffff");
    expect(css).toContain("backdrop-filter:blur(12px)");
    expect(css).toContain("filter:blur(2px) grayscale(100%) hue-rotate(90deg)");
    expect(css).toContain("mask-image:linear-gradient(to bottom, #000 60%, transparent)");
    expect(css).toContain("mix-blend-mode:multiply");
  });
  it("el hover hereda lo no cambiado: sombras nuevas + resplandor y halo del estado normal", () => {
    const hover = /\[data-lk="b1"\]:hover\{([^}]*)\}/.exec(css)![1];
    expect(hover).toContain("0px 14px 30px 0px");
    expect(hover).toContain("0 0 12px");
    expect(hover).not.toContain("inset");
  });
  it("transición configurable y respeta reduced-motion; vídeo y fondos anulan los de la caja interior", () => {
    expect(css).toContain("transition:opacity 300ms ease-out");
    expect(css).toContain("@media (prefers-reduced-motion:reduce){[data-lk=\"b1\"]{transition:none}}");
    expect(css).toContain("position:relative;isolation:isolate");
    expect(css).toContain(">*,[data-lk=\"b1\"]>.container>*{background:none!important}");
    expect(lookCss(norm({ base: { opacity: 50 } }), "b1")).not.toContain("transition");
    expect(lookCss(norm({ base: { opacity: 50 } }), "b1")).not.toContain("background:none");
    expect(lookCss(norm({ transition: { ms: 0, ease: "linear" }, hover: { opacity: 50 } }), "b1")).toContain("transition:none");
  });
  it("el identificador no puede romper el selector", () => {
    expect(lookCss(norm({ base: { opacity: 5 } }), 'a"]{}x')).toContain('[data-lk="ax"]');
    expect(lookCss(undefined, "b1")).toBe("");
  });
  it("ningún CSS generado contiene url(), expression ni javascript", () => {
    expect(css).not.toMatch(/url\(|expression|javascript/i);
  });
});

describe("ES-041 fondos: degradados radial y cónico, posición y tamaño", () => {
  const isColor = isPartColor;
  const safe = (v: unknown) => (typeof v === "string" ? v : "");
  it("conserva forma, centro, posición, tamaño y mosaico; sin ellos queda como antes", () => {
    const out = normalizeLayers([
      { kind: "gradient", color: "primary", color2: "#ffffff", angle: 45, shape: "conic", cx: 20, cy: 80, opacity: 0, blend: "normal" },
      { kind: "gradient", color: "primary", color2: "#ffffff", angle: 45, shape: "radial", cx: 999, opacity: 1, blend: "normal" },
      { kind: "image", url: "https://example.com/a.jpg", posX: 10, posY: 90, size: 5000, repeat: true, opacity: 37.5, blend: "normal" },
      { kind: "gradient", color: "primary", shape: "evil", opacity: 100, blend: "normal" },
    ], isColor, safe)!;
    expect(out[0]).toMatchObject({ shape: "conic", cx: 20, cy: 80, opacity: 0 });
    // El centro puede quedar fuera de la caja (-100 a 200), para halos que asoman por un borde
    expect(out[1]).toMatchObject({ shape: "radial", cx: 200, cy: 50, opacity: 1 });
    expect(out[2]).toMatchObject({ posX: 10, posY: 90, size: 400, repeat: true, opacity: 37.5 });
    expect("shape" in out[3]).toBe(false);
  });
  it("gradientCss genera las tres formas", () => {
    expect(gradientCss(undefined, "a", "b", 90, undefined, undefined)).toBe("linear-gradient(90deg, a, b)");
    expect(gradientCss("radial", "a", "b", undefined, 10, 20)).toBe("radial-gradient(circle at 10% 20%, a, b)");
    expect(gradientCss("conic", "a", "b", 30, 50, 50)).toBe("conic-gradient(from 30deg at 50% 50%, a, b, a)");
  });
  it("la capa de superposición de la imagen admite 100 % (ya no se recorta a 95 %)", () => {
    const [b] = normalizeBlocks([{ id: "h", type: "text", data: { title: "A", body: "x" }, style: { background: "image", bgImage: "https://example.com/a.jpg", overlayOpacity: 100 } }]);
    expect(b.style?.overlayOpacity).toBe(100);
  });
});
