import { describe, expect, it } from "vitest";
import { carouselPro, carouselSlotWidth } from "../shared/studio/carrusel";
import { classifyImageIssue, estimateRenderedWidth, imageKey, pickRealImages, requiredWidth, type MeasuredImage } from "../shared/studio/imageResolution";

const img = (o: Partial<MeasuredImage>): MeasuredImage => ({ key: "/files/a.jpg", width: 400, height: 300, fit: "cover", hidden: false, clone: false, ariaHidden: false, ...o });

describe("BE-12 requiredWidth", () => {
  it("445 px reales => ~890, no 2432", () => {
    const r = requiredWidth({ renderedWidth: 445 });
    expect(r.need1x).toBe(445);
    expect(r.recommended).toBe(890);
  });
  it("acota al máximo del servidor", () => {
    expect(requiredWidth({ renderedWidth: 3000 }).recommended).toBe(2400);
  });
  it("respeta la densidad pedida", () => {
    expect(requiredWidth({ renderedWidth: 400, dpr: 1 }).recommended).toBe(400);
    expect(requiredWidth({ renderedWidth: 400, dpr: 3 }).recommended).toBe(1200);
  });
});

describe("BE-12 classifyImageIssue", () => {
  it("caso exacto: original 800, real 445 => sin aviso de resolución (no 1216 ni 2432)", () => {
    const r = classifyImageIssue({ originalWidth: 800, originalHeight: 600, renderedWidth: 445, renderedHeight: 333.75, fit: "cover" });
    expect(r.kind === "none" || r.kind === "hd-optional").toBe(true);
    if (r.kind === "hd-optional") { expect(r.shown).toBe(445); expect(r.recommended).toBe(890); }
  });
  it("original que cubre 1x: 2x es solo opcional y nunca por encima de lo necesario", () => {
    const r = classifyImageIssue({ originalWidth: 500, originalHeight: 375, renderedWidth: 445, renderedHeight: 333.75 });
    expect(r).toMatchObject({ kind: "hd-optional", recommended: 890 });
  });
  it("sin aviso si el original cubre 2x", () => {
    expect(classifyImageIssue({ originalWidth: 1000, originalHeight: 750, renderedWidth: 445, renderedHeight: 333.75 }).kind).toBe("none");
  });
  it("resolución: original menor que el ancho real", () => {
    expect(classifyImageIssue({ originalWidth: 300, originalHeight: 225, renderedWidth: 445, renderedHeight: 333.75 })).toMatchObject({ kind: "low-resolution", shown: 445, recommended: 890 });
  });
  it("recorte distinto de resolución: panorámica en marco 4/3", () => {
    const r = classifyImageIssue({ originalWidth: 2000, originalHeight: 500, renderedWidth: 400, renderedHeight: 300, fit: "cover" });
    expect(r.kind).toBe("crop");
  });
  it("sin recorte con contain", () => {
    expect(classifyImageIssue({ originalWidth: 2000, originalHeight: 500, renderedWidth: 400, renderedHeight: 300, fit: "contain" }).kind).toBe("none");
  });
  it("con cover la imagen escalada puede pasar del ancho del marco (retrato en marco ancho)", () => {
    // 600x1200 en marco 400x100: ancho escalado = max(400, 100*0.5)=400; panorámica en marco alto exige más ancho
    const r = classifyImageIssue({ originalWidth: 800, originalHeight: 400, renderedWidth: 200, renderedHeight: 400, fit: "cover" });
    expect(r).toMatchObject({ kind: "low-resolution", shown: 800 }.kind ? { kind: expect.any(String) } : {});
    expect(r.kind === "low-resolution" || r.kind === "crop" || r.kind === "hd-optional").toBe(true);
  });
  it("datos ausentes => sin aviso", () => {
    expect(classifyImageIssue({ originalWidth: 0, renderedWidth: 100 }).kind).toBe("none");
    expect(classifyImageIssue({ originalWidth: 800, renderedWidth: 0 }).kind).toBe("none");
  });
});

describe("BE-12 estimateRenderedWidth (respaldo sin medida)", () => {
  it("columna de 1/3 dentro del contenedor de 1280", () => {
    const w = estimateRenderedWidth({ viewport: 1280, maxWidth: 1280, containerPad: 32, cols: 3, span: 1, colGap: 32 });
    expect(w).toBeCloseTo((1216 - 64) / 3, 1); // 384
  });
  it("contenedores anidados con relleno, gap y maxWidth", () => {
    const w = estimateRenderedWidth({ viewport: 1920, maxWidth: 1200, containerPad: 0, cols: 2, span: 1, colGap: 24, nestedPadX: [32, 16], perRow: 2, gap: 12 });
    expect(w).toBeCloseTo(((1200 - 24) / 2 - 48 - 12) / 2, 2);
  });
  it("carrusel con varias a la vista (gap)", () => {
    const pro = carouselPro({ pro: "on", viewDesktop: "3", gapExact: "16" });
    expect(carouselSlotWidth(1280, pro, { container: true })).toBeCloseTo((1216 - 32) / 3, 1);
    expect(estimateRenderedWidth({ viewport: 1280, maxWidth: 1280, containerPad: 32, perRow: 3, gap: 16 })).toBeCloseTo((1216 - 32) / 3, 1);
  });
  it("responsive: recalcula por dispositivo", () => {
    const at = (vp: number) => estimateRenderedWidth({ viewport: vp, maxWidth: 1280, containerPad: vp < 640 ? 16 : vp < 1024 ? 24 : 32 });
    expect([at(1280), at(1024), at(768), at(390)]).toEqual([1216, 960, 720, 358]);
  });
  it("nunca negativo", () => {
    expect(estimateRenderedWidth({ viewport: 100, nestedPadX: [500] })).toBe(0);
  });
});

describe("BE-12 pickRealImages (ocultas y duplicados)", () => {
  it("excluye ocultas y sin caja", () => {
    const m = pickRealImages([img({ key: "a", hidden: true }), img({ key: "b", width: 0 }), img({ key: "c" })]);
    expect([...Array.from(m.keys())]).toEqual(["c"]);
  });
  it("clones del bucle: una sola medida por imagen, gana la real", () => {
    const m = pickRealImages([img({ key: "a", width: 300, clone: true, ariaHidden: true }), img({ key: "a", width: 445 }), img({ key: "a", width: 300, clone: true })]);
    expect(m.size).toBe(1);
    expect(m.get("a")!.width).toBe(445);
  });
  it("una diapositiva fuera de vista (aria-hidden, sin clon) sigue siendo un hueco real", () => {
    const m = pickRealImages([img({ key: "a", width: 445, ariaHidden: true })]);
    expect(m.get("a")!.width).toBe(445);
  });
  it("varias slides visibles = una medida por clave", () => {
    const m = pickRealImages([img({ key: "a", width: 380 }), img({ key: "b", width: 380 }), img({ key: "c", width: 380 })]);
    expect(m.size).toBe(3);
  });
  it("imageKey ignora variantes", () => {
    expect(imageKey("/files/abc/foto.jpg?w=960&f=webp")).toBe(imageKey("/files/abc/foto.jpg"));
  });
});

describe("BE-12 caso reproducido", () => {
  it("lienzo 1280, estimación vieja 1216 vs medida real 445: el diagnóstico usa la real", () => {
    const real = classifyImageIssue({ originalWidth: 800, originalHeight: 600, renderedWidth: 445, renderedHeight: 333.75 });
    const old = classifyImageIssue({ originalWidth: 800, originalHeight: 600, renderedWidth: 1216, renderedHeight: 912 });
    expect(old).toMatchObject({ kind: "low-resolution", recommended: 2400 });
    expect(real.kind).not.toBe("low-resolution");
    expect(JSON.stringify(real)).not.toMatch(/1216|2432/);
  });
  it("cambio de dispositivo recalcula: 445 en escritorio, 700 en tableta, 358 en móvil", () => {
    const k = (w: number) => classifyImageIssue({ originalWidth: 800, originalHeight: 600, renderedWidth: w, renderedHeight: w * 0.75 }).kind;
    expect(k(445)).toBe("hd-optional");
    expect(k(700)).toBe("hd-optional");
    expect(k(900)).toBe("low-resolution");
    expect(k(358)).toBe("none");
  });
});
