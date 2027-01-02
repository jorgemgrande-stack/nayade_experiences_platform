import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProCarousel } from "../client/src/components/site/ProCarousel";
import { carouselPro, withAlpha } from "../shared/studio/carrusel";
import { MODULES } from "../shared/studio/modules";

const html = (data: Record<string, unknown>, device?: "desktop" | "tablet" | "mobile") =>
  renderToStaticMarkup(createElement(ProCarousel, { slides: ["a", "b", "c"], label: "x", pro: { ...carouselPro({ perView: "1", ...data }), on: true }, autoplay: true, intervalMs: 5000, device }));

describe("032-034: flechas, indicadores y controles del carrusel", () => {
  it("sin datos no añade propiedades ni cambia el marcado", () => {
    const pro = carouselPro({}) as unknown as Record<string, unknown>;
    for (const k of ["arrowAt", "arrowPosBy", "arrowBgAlpha", "arrowBorder", "dotGapPx", "dotHalo", "pausePx", "controlsAlign", "controlsPlace"]) expect(pro).not.toHaveProperty(k);
    const plain = html({});
    expect(plain).toContain('class="mt-4 flex flex-wrap items-center justify-center gap-3"');
    expect(plain).not.toContain("--pc-hover");
    expect(plain).not.toContain("overflow-x:clip");
  });
  it("posición por dispositivo, con herencia hacia abajo", () => {
    const pro = carouselPro({ arrowTop: "44", arrowPrevX: "0", arrowNextX: "-24", arrowNextXMobile: "4", arrowPosMobile: "below" });
    expect(pro.arrowAt?.tablet).toEqual({ top: 44, prev: 0, next: -24 });
    expect(pro.arrowAt?.mobile).toEqual({ top: 44, prev: 0, next: 4 });
    expect(pro.arrowPosBy).toEqual({ mobile: "below" });
    const desktop = html({ arrowTop: "44", arrowNextX: "-24" });
    expect(desktop).toContain("top:44%");
    expect(desktop).toContain("right:-24px");
    expect(desktop).toContain("overflow-x:clip");
  });
  it("fondo con opacidad, borde, colores al pasar y desenfoque", () => {
    expect(withAlpha("#0c0e28", 55)).toBe("color-mix(in srgb, #0c0e28 55%, transparent)");
    expect(withAlpha(undefined, undefined)).toBeUndefined();
    const out = html({ arrowBg: "#0c0e28", arrowBgAlpha: "55", arrowBorderColor: "#ffffff", arrowBorderAlpha: "35", arrowHoverBg: "#ffffff", arrowBlur: "6" });
    expect(out).toContain("color-mix(in srgb, #0c0e28 55%, transparent)");
    expect(out).toContain("color-mix(in srgb, #ffffff 35%, transparent)");
    expect(out).toContain("--pc-hover-bg:#ffffff");
    expect(out).toContain("blur(6px)");
  });
  it("puntos, pausa y fila de controles", () => {
    const out = html({ dotGapPx: "9", dotActiveColor: "#a855f7", dotActiveColor2: "#22d3ee", dotHalo: "4", pausePx: "44", controlsAlign: "start", controlsInset: "22", controlsPlaceMobile: "above" });
    expect(out).toContain("gap:9px");
    expect(out).toContain("linear-gradient(135deg, #a855f7, #22d3ee)");
    expect(out).toContain("0 0 0 4px");
    expect(out).toContain("width:44px;height:44px");
    expect(out).toContain("justify-start");
    expect(out).toContain("padding-left:22%");
    const mobile = html({ controlsPlaceMobile: "above" }, "mobile");
    expect(mobile.indexOf("data-pc-pause")).toBeLessThan(mobile.indexOf("cursor-grab"));
  });
  it("los campos existen en los tres carruseles", () => {
    for (const [type, key] of [["carousel", "arrowPrevX"], ["section", "carArrowPrevX"], ["slideshow", "carArrowPrevX"]]) {
      expect(MODULES.find((m) => m.type === type)?.fields.some((f) => f.key === key)).toBe(true);
    }
  });
});
