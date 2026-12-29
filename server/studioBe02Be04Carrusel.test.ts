import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { captionPartKey, carouselImageSizes, carouselPro, carouselSlotWidth, imageAdequacy, pickVariantWidth } from "../shared/studio/carrusel";
import { partCss } from "../shared/studio/parts";
import { VARIANT_WIDTHS } from "../shared/studio/responsiveImage";
import type { PageBlock } from "../shared/pageBlocks";

const roundTrip = (b: PageBlock): PageBlock => normalizeBlocks([rowToBlock({ type: b.type, ...blockToRowData(b) }) as never])[0];
const imgs = [1, 2, 3, 4].map((n) => ({ url: `/files/${"a".repeat(25)}${n}/f${n}.jpg`, alt: `Foto ${n}`, caption: `Pie ${n}` }));
const block = (parts?: Record<string, unknown>, extra: Record<string, unknown> = {}): PageBlock =>
  ({ id: "car1", type: "carousel", data: { title: "T", images: imgs, pro: "on", ...extra }, ...(parts ? { parts } : {}) }) as unknown as PageBlock;

describe("BE-02: el pie de foto conserva su color propio", () => {
  it("la clave de la parte coincide con la que lista el inspector", () => {
    expect(captionPartKey(2)).toBe("images.2.caption");
  });
  it("color explícito de una leyenda: regla con !important sobre su propio elemento y solo sobre él", () => {
    const css = partCss({ id: "car1", parts: { [captionPartKey(0)]: { color: "#f4f5f7" } } });
    expect(css).toContain('[data-qr="car1"] [data-part="images.0.caption"]{color:#f4f5f7!important}');
    expect(css).not.toContain("images.1.caption");
  });
  it("cuatro pies con cuatro colores: cada uno su regla y ninguno toca otros elementos", () => {
    const parts: Record<string, { color: string }> = {};
    ["#f4f5f7", "#112233", "#ffcc00", "#00aa55"].forEach((c, i) => { parts[captionPartKey(i)] = { color: c }; });
    const css = partCss({ id: "car1", parts });
    for (let i = 0; i < 4; i++) expect(css).toContain(`[data-part="images.${i}.caption"]{color:${Object.values(parts)[i].color}!important}`);
    expect(css).not.toMatch(/arrow|dot|pause|data-pc/);
  });
  it("sin color propio no hay regla (hereda el del bloque, p. ej. «Texto oscuro»)", () => {
    expect(partCss({ id: "car1", parts: { [captionPartKey(0)]: { weight: "bold" } } })).not.toContain("color:");
    expect(partCss({ id: "car1" })).toBe("");
  });
  it("ida y vuelta: los colores de pie de foto y de pausa sobreviven a guardar/publicar/reabrir", () => {
    const parts = { "images.0.caption": { color: "#f4f5f7" }, "images.3.caption": { color: "#112233" } };
    const b = roundTrip(block(parts, { pauseColor: "#111827", pauseBg: "#ffffff", arrowColor: "#ff0000", dotColor: "#00ff00" }));
    expect(b.parts).toEqual(parts);
    const d = b.data as unknown as Record<string, unknown>;
    expect(d).toMatchObject({ pauseColor: "#111827", pauseBg: "#ffffff", arrowColor: "#ff0000", dotColor: "#00ff00" });
    expect((d.images as Array<{ caption: string }>).map((i) => i.caption)).toEqual(["Pie 1", "Pie 2", "Pie 3", "Pie 4"]);
  });
  it("pausa, flechas e indicadores tienen claves separadas; sin valor propio quedan vacías (herencia)", () => {
    const own = carouselPro({ pro: "on", pauseColor: "#111827", pauseBg: "#FFFFFF", arrowColor: "#ff0000", dotColor: "#00ff00" });
    expect(own).toMatchObject({ pauseColor: "#111827", pauseBg: "#ffffff", arrowColor: "#ff0000", dotColor: "#00ff00" });
    const none = carouselPro({ pro: "on" });
    expect(none).toMatchObject({ pauseColor: "", pauseBg: "", arrowColor: "", arrowBg: "", dotColor: "", dotActiveColor: "" });
    expect(carouselPro({ pro: "on", pauseColor: "red", pauseBg: "javascript:1" })).toMatchObject({ pauseColor: "", pauseBg: "" });
  });
});

describe("BE-04: sizes según el espacio real", () => {
  const three = carouselPro({ pro: "on", perView: "3", gapExact: "16" });
  it("ancho mostrado por dispositivo (contenedor, columnas y separación)", () => {
    expect(carouselSlotWidth(390, three)).toBe(358); // 1 a la vista en móvil: 390 - 32
    expect(carouselSlotWidth(768, three)).toBe(352); // tableta 2 a la vista: (768 - 48 - 16) / 2
  });
  it("tabla 390 / 768 / 1440 con 1× y 2×: ancho mostrado, recurso elegido", () => {
    const rows = [390, 768, 1440].map((vw) => {
      const w = carouselSlotWidth(vw, three);
      return { vw, w, r1: pickVariantWidth(w, 1, VARIANT_WIDTHS), r2: pickVariantWidth(w, 2, VARIANT_WIDTHS) };
    });
    expect(rows[0]).toEqual({ vw: 390, w: 358, r1: 480, r2: 960 });
    expect(rows[1]).toEqual({ vw: 768, w: 352, r1: 480, r2: 960 });
    // 1440: contenedor 1280 - 64 = 1216; 3 a la vista y 2 separaciones de 16 -> 394.67
    expect(rows[2].w).toBeCloseTo(394.67, 1);
    expect(rows[2]).toMatchObject({ r1: 480, r2: 960 });
  });
  it("una imagen de 515 px recibe un recurso que alcanza (no el de 480 px)", () => {
    const two = carouselPro({ pro: "on", viewDesktopX: "2", gapExact: "16" });
    const w = carouselSlotWidth(1440, two); // (1216 - 16) / 2 = 600
    expect(w).toBe(600);
    expect(pickVariantWidth(515, 1, VARIANT_WIDTHS)).toBe(960);
    expect(pickVariantWidth(w, 2, VARIANT_WIDTHS)).toBe(1600);
  });
  it("diapositivas fraccionarias y anchura propia", () => {
    const frac = carouselPro({ pro: "on", viewDesktopX: "2,5", gapExact: "20" });
    expect(carouselSlotWidth(1440, frac)).toBe(r2((1216 - 20 * 1.5) / 2.5));
    const own = carouselPro({ pro: "on", widths: "320-480-" });
    expect(carouselSlotWidth(1440, own, { index: 1 })).toBe(480);
    expect(carouselSlotWidth(390, own, { index: 1 })).toBe(358);
  });
  it("el atributo sizes contiene el cálculo real y ya no los 360 px fijos", () => {
    const s = carouselImageSizes(three, { container: true });
    expect(s).toContain("(max-width: 639px) calc(100vw - 32px)");
    expect(s).toContain("(max-width: 1023px) calc((100vw - 48px - 16px) / 2)");
    expect(s).toContain("calc((min(100vw, 1280px) - 64px - 32px) / 3)");
    expect(s).not.toContain("360px");
  });
  it("presentación a todo el ancho y fundido: 100vw", () => {
    expect(carouselImageSizes(carouselPro({ pro: "on", transition: "fade" }), { container: false })).toBe("(max-width: 767px) 100vw, (max-width: 1023px) 100vw, 100vw");
    expect(carouselImageSizes(carouselPro({ pro: "on", widths: "320-480" }), { index: 0 })).toContain("min(320px,");
  });
  it("si el original no alcanza se indica", () => {
    expect(imageAdequacy(480, 600)).toEqual({ enough: false, needed2x: 1200, shown: 600 });
    expect(imageAdequacy(1600, 600).enough).toBe(true);
    expect(pickVariantWidth(5000, 1, VARIANT_WIDTHS)).toBe(2400);
  });
});
const r2 = (n: number) => Math.round(n * 100) / 100;

describe("BE-04: cortes del sitio opcionales y nitidez del texto", () => {
  it("con cortes propios el sizes y el ancho siguen esos cortes; sin ellos 768/1024", () => {
    const pro = carouselPro({ pro: "on", perView: "3", gapExact: "16" });
    const bp = { mobile: 600, tablet: 900 };
    expect(carouselImageSizes(pro, { breakpoints: bp })).toContain("(max-width: 899px) calc((100vw - 48px - 16px) / 2)");
    expect(carouselSlotWidth(700, pro, { breakpoints: bp })).toBe((700 - 48 - 16) / 2);
    expect(carouselSlotWidth(700, pro)).toBe(carouselSlotWidth(700, pro, { breakpoints: { mobile: 768, tablet: 1024 } }));
  });
  it("la pista no usa translate3d ni will-change fijo (texto nítido en reposo)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("client/src/components/site/ProCarousel.tsx", "utf8");
    expect(src).not.toMatch(/translate3d|will-change-transform/);
    expect(src).toContain('willChange: "transform"');
  });
});
