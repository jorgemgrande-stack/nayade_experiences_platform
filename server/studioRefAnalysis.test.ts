import { describe, expect, it } from "vitest";
import { analyzeRegion, applyNativeColor, compareBySection, cssColorToHex, detectSections, elementAt, findMissingImages, measureDistance, nativeFromComputed, normalizeHistory, normalizeRefElements, pushHistory, textLines, HISTORY_MAX } from "../shared/studio/refAnalysis";
import { buildReportHtml, compareImages, compareSameWidth, diffImage, type Rgba } from "../shared/studio/refCompare";
import type { PageBlock } from "../shared/pageBlocks";

type R = { x: number; y: number; w: number; h: number; c: [number, number, number] };
function synth(w: number, h: number, rects: R[] = [], bg: [number, number, number] = [255, 255, 255]): Rgba {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { const o = (y * w + x) * 4; data[o] = r.c[0]; data[o + 1] = r.c[1]; data[o + 2] = r.c[2]; }
  return { width: w, height: h, data };
}
/** Foto sintética: ruido determinista de alto contraste que cubre toda la caja. */
const photo = (x: number, y: number, w: number, h: number): R[] => { const out: R[] = []; for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) out.push({ x: x + i, y: y + j, w: 2, h: 2, c: ((i / 2 + j / 2) % 2 ? [20, 40, 160] : [230, 200, 60]) as [number, number, number] }); return out; };

describe("ES-048 exclusión de regiones dinámicas y alto", () => {
  it("lo excluido no cuenta ni como diferencia ni como píxel comparado", () => {
    const a = synth(100, 100); const b = synth(100, 100, [{ x: 10, y: 10, w: 20, h: 20, c: [255, 0, 0] }]);
    expect(compareSameWidth(a, b, 0).differentPixels).toBe(400);
    const r = compareSameWidth(a, b, 0, 32, [{ x: 0, y: 0, width: 50, height: 50 }]);
    expect(r.differentPixels).toBe(0);
    expect(r.totalPixels).toBe(10000 - 2500);
    expect(r.matchPercent).toBe(100);
  });
  it("igualar al más corto: lo que sobra no cuenta", () => {
    const a = synth(100, 100); const b = synth(100, 160);
    expect(compareImages(a, b, 0).result.differentPixels).toBe(6000);
    expect(compareImages(a, b, 0, { heightMode: "crop" }).result.differentPixels).toBe(0);
  });
  it("el mapa de diferencias pinta distinto lo excluido", () => {
    const a = synth(10, 10); const d = diffImage(a, a, 0, [{ x: 0, y: 0, width: 5, height: 5 }]);
    expect([d.data[0], d.data[1], d.data[2]]).toEqual([120, 120, 200]);
  });
});

describe("ES-048 análisis por zona", () => {
  it("color de fondo, alineación y tamaño", () => {
    const a = synth(300, 200, [{ x: 20, y: 20, w: 100, h: 40, c: [0, 0, 0] }]);
    const b = synth(300, 200, [{ x: 40, y: 30, w: 100, h: 40, c: [0, 0, 0] }], [200, 205, 255]);
    const an = analyzeRegion(a, b, { x: 0, y: 0, width: 300, height: 200 }, 8);
    const kinds = an.findings.map((f) => f.kind);
    expect(kinds).toContain("background");
    expect(kinds).toContain("alignment");
    const al = an.findings.find((f) => f.kind === "alignment")!;
    expect([al.a, al.b]).toEqual([20, 10]);
    expect(an.matchPercent).toBeLessThan(100);
  });
  it("tipografía: altura de línea y nº de líneas", () => {
    const lines = (h: number, n: number, pitch: number): R[] => Array.from({ length: n }, (_, i) => ({ x: 10, y: 10 + i * pitch, w: 200, h, c: [0, 0, 0] as [number, number, number] }));
    const a = synth(260, 200, lines(10, 3, 20)); const b = synth(260, 200, lines(18, 3, 30));
    const an = analyzeRegion(a, b, { x: 0, y: 0, width: 260, height: 200 }, 8);
    expect(an.findings.some((f) => f.kind === "typography")).toBe(true);
    expect(textLines(an.linesA.count ? [0, 5, 5, 5, 0, 0, 7, 7, 7] : []).count).toBe(2);
  });
  it("sin diferencias no hay hallazgos", () => {
    const a = synth(200, 100, [{ x: 10, y: 10, w: 50, h: 20, c: [0, 0, 0] }]);
    expect(analyzeRegion(a, a, { x: 0, y: 0, width: 200, height: 100 }, 8).findings).toEqual([]);
  });
});

describe("ES-048 imágenes ausentes y secciones", () => {
  it("detecta la foto que falta y la que sobra, y no confunde texto con foto", () => {
    const ref = synth(300, 300, photo(20, 20, 128, 96));
    const studio = synth(300, 300, [{ x: 20, y: 150, w: 120, h: 6, c: [0, 0, 0] }]);
    const out = findMissingImages(ref, studio);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("missing");
    expect(findMissingImages(studio, ref)[0].kind).toBe("extra");
    expect(findMissingImages(studio, studio)).toEqual([]);
  });
  it("secciones por cambio de fondo y desplazamiento vertical", () => {
    const mk = (shift: number) => synth(200, 400, [{ x: 0, y: 150 + shift, w: 200, h: 250 - shift, c: [20, 20, 80] }]);
    const s = detectSections(mk(0));
    expect(s).toHaveLength(2);
    expect(s[1].y).toBe(150);
    const rows = compareBySection(mk(0), mk(30), 8);
    expect(rows).toHaveLength(2);
    expect(rows[1].dy).toBe(30);
  });
  it("una página larga sin cambios se parte en bandas", () => {
    expect(detectSections(synth(100, 2400)).length).toBe(3);
  });
});

describe("ES-048 medidas, inspector, histórico, informe", () => {
  it("distancias en px del dispositivo", () => {
    expect(measureDistance({ x: 0, y: 0 }, { x: 30, y: 40 }, 2)).toEqual({ dx: 60, dy: 80, length: 100 });
    expect(measureDistance({ x: 0, y: 0 }, { x: 3, y: 4 }, NaN).length).toBe(5);
  });
  it("el inspector acota claves y valores, elige el elemento más pequeño y traslada solo colores", () => {
    const list = normalizeRefElements([
      { tag: "DIV", x: 0, y: 0, width: 500, height: 500, style: { backgroundColor: "rgb(255, 255, 255)", evil: "x" } },
      { tag: "h1", x: 10, y: 10, width: 100, height: 30, style: { color: "rgb(10, 20, 30)", backgroundColor: "rgba(0, 0, 0, 0)", fontSize: "32px" } },
      { tag: "p", x: NaN, y: 0, width: 1, height: 1 },
    ]);
    expect(list).toHaveLength(2);
    expect((list[0].style as Record<string, string>).evil).toBeUndefined();
    const e = elementAt(list, 20, 20)!;
    expect(e.tag).toBe("h1");
    expect(cssColorToHex("rgb(10, 20, 30)")).toBe("#0a141e");
    expect(cssColorToHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(nativeFromComputed(e).map((n) => n.prop)).toEqual(["textColor", "accentColor"]);
    const block = { id: "b1", type: "text", data: { title: "t", body: "b" } } as unknown as PageBlock;
    expect(applyNativeColor(block, "background", "#0a141e").style).toMatchObject({ background: "color", bgColor: "#0a141e" });
    expect(applyNativeColor(block, "textColor", "javascript:1")).toBe(block);
  });
  it("registro histórico saneado y acotado, sin imágenes", () => {
    const e = { at: "2026-12-29T10:00:00Z", device: "mobile", title: "x", matchPercent: 90, differentPixels: 1, totalPixels: 10, tolerance: 8, regions: 1, excluded: 0, findings: 2, imagen: "data:..." };
    expect(normalizeHistory([e, { device: "tv" }, null])).toHaveLength(1);
    expect(Object.keys(normalizeHistory([e])[0])).not.toContain("imagen");
    let l = normalizeHistory([e]);
    for (let i = 0; i < 40; i++) l = pushHistory(l, l[0]);
    expect(l).toHaveLength(HISTORY_MAX);
  });
  it("el informe lleva secciones extra escapadas y ningún nombre de archivo", () => {
    const a = synth(20, 20);
    const { result } = compareImages(a, a, 0);
    const html = buildReportHtml({ title: "T", notes: "", refName: "Referencia · Móvil 390 px", studioName: "Studio", refDataUrl: "", studioDataUrl: "", diffDataUrl: "", result, generatedAt: "now", extra: [{ h: "Por sección", items: ["<script>alert(1)</script>"] }] });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Content-Security-Policy");
  });
});
