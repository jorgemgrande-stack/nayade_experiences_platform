import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProCarousel } from "../client/src/components/site/ProCarousel";
import { carouselPro } from "../shared/studio/carrusel";
import { dashPattern, normalizeVector } from "../shared/studio/vector";

describe("033: medidas exactas de los puntos", () => {
  const html = (data: Record<string, unknown>) => renderToStaticMarkup(createElement(ProCarousel, { slides: ["a", "b"], label: "x", pro: { ...carouselPro({ perView: "1", ...data }), on: true }, autoplay: false, intervalMs: 5000 }));
  it("sin ellas no hay estilo propio; con ellas, medidas en px", () => {
    expect(html({})).not.toContain("width:11px");
    const out = html({ dotPx: "11", dotActivePx: "11" });
    expect(out.match(/height:11px;width:11px/g)).toHaveLength(2);
  });
});

describe("040/041: guiones, hueco y flujo de líneas", () => {
  it("usa el patrón propio y da uno de serie al animar una línea continua", () => {
    expect(dashPattern({})).toBeUndefined();
    expect(dashPattern({ dash: "dashed", dashLen: 5, gapLen: 9 })).toBe("5 9");
    expect(dashPattern({ dashLen: 5 })).toBeUndefined();
    expect(dashPattern({ flow: true })).toBe("8 6");
  });
  it("el saneado conserva guion, hueco y flujo", () => {
    const out = normalizeVector({ shapes: [{ id: "a", kind: "rect", x: 0, y: 0, w: 10, h: 10, style: { dash: "dashed", dashLen: 5, gapLen: 500, flow: true } }] }, { isColor: () => true, safeUrl: () => "" });
    expect(out?.shapes?.[0].style).toMatchObject({ dashLen: 5, gapLen: 100, flow: true });
  });
});
