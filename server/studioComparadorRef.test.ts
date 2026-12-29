import { describe, expect, it } from "vitest";
import { buildReportHtml, clampTolerance, compareImages, compareSameWidth, diffImage, escapeHtml, resizeToWidth, type Rgba } from "../shared/studio/refCompare";

/** Imagen sintética: fondo gris con rectángulos de color. */
function synth(w: number, h: number, rects: { x: number; y: number; w: number; h: number; c: [number, number, number] }[] = [], bg = 200): Rgba {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = bg; data[i * 4 + 1] = bg; data[i * 4 + 2] = bg; data[i * 4 + 3] = 255; }
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const o = (y * w + x) * 4; data[o] = r.c[0]; data[o + 1] = r.c[1]; data[o + 2] = r.c[2];
  }
  return { width: w, height: h, data };
}

describe("ES-048 comparador de referencia (puro)", () => {
  it("imágenes idénticas: 100 % y sin regiones", () => {
    const a = synth(200, 100, [{ x: 10, y: 10, w: 50, h: 30, c: [255, 0, 0] }]);
    const { result } = compareImages(a, synth(200, 100, [{ x: 10, y: 10, w: 50, h: 30, c: [255, 0, 0] }]), 0);
    expect(result.matchPercent).toBe(100);
    expect(result.differentPixels).toBe(0);
    expect(result.regions).toHaveLength(0);
    expect(result.aspectWarning).toBe(false);
  });

  it("un rectángulo desplazado produce diferencia exacta y su bounding box", () => {
    const a = synth(320, 200);
    const b = synth(320, 200, [{ x: 100, y: 64, w: 40, h: 20, c: [0, 0, 255] }]);
    const r = compareSameWidth(a, b, 5);
    expect(r.differentPixels).toBe(800);
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]).toMatchObject({ x: 100, y: 64, width: 40, height: 20, pixels: 800 });
    expect(r.matchPercent).toBeCloseTo(100 - 800 / 640, 2);
  });

  it("la tolerancia absorbe ruido pequeño y es configurable 0–50", () => {
    const a = synth(100, 100, [], 200);
    const b = synth(100, 100, [], 205);
    expect(compareSameWidth(a, b, 4).matchPercent).toBe(0);
    expect(compareSameWidth(a, b, 5).matchPercent).toBe(100);
    expect(clampTolerance(99)).toBe(50);
    expect(clampTolerance(-3)).toBe(0);
    expect(clampTolerance(NaN)).toBe(8);
  });

  it("agrupa celdas contiguas en una región y separa las lejanas; devuelve las 5 mayores", () => {
    const rects = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ x: 10 + i * 100, y: 10, w: 10 + i * 2, h: 10, c: [255, 0, 0] as [number, number, number] }));
    const r = compareSameWidth(synth(800, 100), synth(800, 100, rects), 0);
    expect(r.regions).toHaveLength(7);
    expect(r.topRegions).toHaveLength(5);
    expect(r.topRegions[0].pixels).toBeGreaterThanOrEqual(r.topRegions[4].pixels);
    const touching = compareSameWidth(synth(200, 100), synth(200, 100, [{ x: 20, y: 20, w: 40, h: 10, c: [0, 0, 0] }]), 0); // cruza celdas de 32 px
    expect(touching.regions).toHaveLength(1);
    expect(touching.regions[0]).toMatchObject({ x: 20, width: 40 });
  });

  it("normaliza al ancho común y avisa si las proporciones difieren más del 2 %", () => {
    const big = synth(400, 300, [{ x: 100, y: 100, w: 100, h: 80, c: [0, 128, 0] }]);
    const small = resizeToWidth(big, 200);
    const ok = compareImages(big, small, 20);
    expect(ok.result.width).toBe(200);
    expect(ok.result.aspectWarning).toBe(false);
    expect(ok.result.matchPercent).toBeGreaterThan(99); // objetivo: >99 % en comparación controlada
    const odd = compareImages(big, synth(400, 330), 10);
    expect(odd.result.aspectWarning).toBe(true);
    expect(odd.result.aspectDiffPercent).toBeGreaterThan(2);
  });

  it("geometría: el borde de un rectángulo se localiza con error ≤ 2 px tras reescalar", () => {
    const base = synth(400, 400, [{ x: 120, y: 160, w: 100, h: 60, c: [0, 0, 0] }]);
    const half = resizeToWidth(base, 200);
    const flat = synth(200, 200);
    const r = compareSameWidth(flat, half, 30);
    const g = r.regions[0];
    expect(Math.abs(g.x - 60)).toBeLessThanOrEqual(2);
    expect(Math.abs(g.y - 80)).toBeLessThanOrEqual(2);
    expect(Math.abs(g.width - 50)).toBeLessThanOrEqual(2);
    expect(Math.abs(g.height - 30)).toBeLessThanOrEqual(2);
  });

  it("la zona que solo existe en una imagen cuenta como distinta", () => {
    const r = compareSameWidth(synth(64, 64), synth(64, 96), 0);
    expect(r.sizeMismatch).toBe(true);
    expect(r.differentPixels).toBe(64 * 32);
  });

  it("imagen de diferencia: rojo donde difiere", () => {
    const d = diffImage(synth(10, 10), synth(10, 10, [{ x: 0, y: 0, w: 1, h: 1, c: [0, 0, 0] }]), 0);
    expect([d.data[0], d.data[1], d.data[2]]).toEqual([220, 38, 38]);
    expect(d.data[4]).not.toBe(220);
  });

  it("rechaza imágenes no válidas", () => {
    expect(() => compareImages({ width: 0, height: 0, data: new Uint8ClampedArray(0) }, synth(2, 2), 0)).toThrow();
  });
});

describe("ES-048 informe HTML", () => {
  const a = synth(64, 64); const b = synth(64, 64, [{ x: 0, y: 0, w: 40, h: 40, c: [9, 9, 9] }]);
  const { result } = compareImages(a, b, 0);
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const evil = `<script>alert(1)</script>"x'&`;

  it("escapa todos los textos del usuario y no contiene scripts", () => {
    const html = buildReportHtml({
      title: evil, notes: evil, refName: `${evil}.png`, studioName: `<img src=x onerror=alert(2)>.png`,
      refDataUrl: png, studioDataUrl: png, diffDataUrl: png, result, generatedAt: "2026-01-01 10:00",
    });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&quot;x&#39;&amp;");
    expect(html).not.toMatch(/<[^>]+\sonerror=/i);
    expect(html).not.toMatch(/(src|href)="https?:/i); // sin recursos externos
    expect(html).toContain("default-src 'none'");
  });

  it("solo admite data URL de imagen válida (nada de javascript: ni comillas)", () => {
    const html = buildReportHtml({
      title: "t", notes: "", refName: "a", studioName: "b",
      refDataUrl: `javascript:alert(1)`, studioDataUrl: `data:image/png;base64,AAA" onerror="x`, diffDataUrl: png, result, generatedAt: "x",
    });
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain('onerror="x');
    expect(html).toContain(png);
  });

  it("incluye métricas, regiones y alemán", () => {
    const html = buildReportHtml({ title: "t", notes: "", refName: "a", studioName: "b", refDataUrl: png, studioDataUrl: png, diffDataUrl: png, result, generatedAt: "x", lang: "de" });
    expect(html).toContain('lang="de"');
    expect(html).toContain("Übereinstimmung");
    expect(html).toContain(`${result.differentPixels}`);
    expect(escapeHtml("<&>\"'")).toBe("&lt;&amp;&gt;&quot;&#39;");
  });
});
