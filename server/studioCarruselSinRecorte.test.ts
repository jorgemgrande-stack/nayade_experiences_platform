import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProCarousel } from "../client/src/components/site/ProCarousel";
import { carouselPro } from "../shared/studio/carrusel";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const pro = { ...carouselPro({}, "car"), on: true };
const html = (extra: object) => renderToStaticMarkup(createElement(ProCarousel, { slides: ["a", "b", "c"], label: "x", pro, autoplay: false, intervalMs: 5000, ...extra }));

describe("030: carrusel de sección sin recorte", () => {
  it("sin configurar recorta como siempre y no oculta nada con visibility", () => {
    const out = html({});
    expect(out).toContain("overflow-hidden outline-none");
    expect(out).not.toContain("visibility:hidden");
    expect(out).not.toContain("overflow-x:clip");
  });

  it("dejando sobresalir no recorta y oculta solo las que están fuera", () => {
    const out = html({ overflowVisible: true });
    expect(out).not.toContain("overflow-hidden outline-none");
    expect(out.match(/visibility:hidden/g)).toHaveLength(2);
    expect(out).toContain("body{overflow-x:clip}");
  });

  it("el servidor guarda la opción y no la añade si no se elige", () => {
    const section = createBlock("section");
    const save = (data: object) => (normalizeBlocks([{ ...section, data: { ...section.data, composition: "carousel", ...data } }]) as unknown as Array<{ data: { carOverflow?: string } }>)[0].data;
    expect(save({ carOverflow: "visible" }).carOverflow).toBe("visible");
    expect(save({})).not.toHaveProperty("carOverflow");
    expect(save({ carOverflow: "clip" })).not.toHaveProperty("carOverflow");
  });
});
