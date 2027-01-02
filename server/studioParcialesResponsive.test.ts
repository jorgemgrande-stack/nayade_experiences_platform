import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProCarousel } from "../client/src/components/site/ProCarousel";
import { boxCss, normalizeBoxModel, normalizeColumnRange, rangesPlaceColumns } from "../shared/studio/boxModel";
import { carouselImageSizes, carouselPro, ownBreakpoints } from "../shared/studio/carrusel";
import { tabListGroups } from "../shared/studio/interactions";
import { MODULES } from "../shared/studio/modules";

const sel = { item: "I", cols: "C", col: "K" };

describe("023: rejilla de 12 y orden por intervalo de anchura", () => {
  it("normaliza rejilla y orden, y descarta lo que no sirve", () => {
    expect(normalizeColumnRange({ from: 600, to: 899, columns: 3, spans: "8-4", order: "2-1" })).toEqual({ from: 600, to: 899, spans: "8-4", order: "2-1" });
    expect(normalizeColumnRange({ from: 600, order: "2-1" })).toEqual({ from: 600, order: "2-1" });
    expect(normalizeColumnRange({ from: 600, spans: "13-1" })).toBeUndefined();
    expect(normalizeColumnRange({ from: 600, order: "1-1" })).toBeUndefined();
    expect(normalizeColumnRange({ from: 600, spans: "8-4;}" })).toBeUndefined();
  });
  it("genera el CSS del intervalo y solo entonces numera las columnas", () => {
    const box = normalizeBoxModel({ desktop: { ranges: [{ from: 600, to: 899, spans: "8-4", order: "2-1" }] } });
    const css = boxCss(box, sel);
    expect(css).toContain("grid-template-columns:repeat(12,minmax(0,1fr))!important");
    expect(css).toContain('C>:where([data-col-i="0"]){grid-column:span 8!important}');
    expect(css).toContain('C>:where([data-col-i="1"]){order:1!important}');
    expect(css).toContain('C>:where([data-col-i="0"]){order:2!important}');
    expect(css).toContain(":where(C){column-gap:0.25rem!important}");
    expect(rangesPlaceColumns(box)).toBe(true);
    const plain = normalizeBoxModel({ desktop: { ranges: [{ from: 600, columns: 2 }] } });
    expect(rangesPlaceColumns(plain)).toBe(false);
    expect(boxCss(plain, sel)).not.toContain("data-col-i");
  });
});

describe("034: cortes propios y orden dentro de la diapositiva", () => {
  const html = (data: Record<string, unknown>, device: "desktop" | "mobile") =>
    renderToStaticMarkup(createElement(ProCarousel, { slides: ["a", "b"], label: "x", pro: { ...carouselPro({ perView: "1", ...data }), on: true }, autoplay: false, intervalMs: 5000, device }));

  it("sin datos no añade nada", () => {
    const pro = carouselPro({});
    expect(pro).not.toHaveProperty("breaks");
    expect(pro).not.toHaveProperty("stackBy");
    expect(html({}, "mobile")).not.toContain("data-pc-stack");
  });
  it("los cortes propios mandan sobre los del sitio y llegan a `sizes`", () => {
    const site = { tablet: 768, desktop: 1024 };
    expect(ownBreakpoints(undefined, site)).toEqual(site);
    expect(ownBreakpoints({ tablet: 980, desktop: 1180 }, site)).toEqual({ tablet: 980, desktop: 1180 });
    expect(ownBreakpoints({ tablet: 1200 }, site)).toEqual({ tablet: 1200, desktop: 1200 });
    const pro = carouselPro({ bpTablet: "980", bpDesktop: "1180" });
    expect(pro.breaks).toEqual({ tablet: 980, desktop: 1180 });
    expect(carouselImageSizes(pro)).toContain("(max-width: 979px)");
    expect(carouselImageSizes(pro)).toContain("(max-width: 1179px)");
  });
  it("el orden invertido se aplica solo en su dispositivo", () => {
    expect(carouselPro({ stackMobile: "reverse" }).stackBy).toEqual({ mobile: "reverse" });
    expect(html({ stackMobile: "reverse" }, "mobile")).toContain("flex-col-reverse");
    expect(html({ stackMobile: "reverse" }, "desktop")).not.toContain("flex-col-reverse");
  });
  it("los campos existen en el carrusel de imágenes y en la sección-carrusel", () => {
    for (const [type, prefix] of [["carousel", ""], ["section", "car"]]) {
      const keys = MODULES.find((m) => m.type === type)?.fields.map((f) => f.key) ?? [];
      for (const k of ["bpTablet", "bpDesktop", "stackMobile"]) expect(keys).toContain(prefix ? prefix + k[0].toUpperCase() + k.slice(1) : k);
    }
  });
});

describe("045: lista de pestañas cuando los nodos eligen pestaña", () => {
  const node = (id: string, value: string, key = "tab:t1", visible = true) => ({ id, key, value, visible });
  it("agrupa los nodos visibles que eligen pestañas distintas", () => {
    expect(tabListGroups([node("a", "0"), node("b", "1"), node("c", "2", "tab:t1", false)])).toEqual([{ key: "tab:t1", ids: ["a", "b"], values: ["0", "1"] }]);
  });
  it("un botón suelto, botones repetidos o un estado que no es pestaña no forman lista", () => {
    expect(tabListGroups([node("a", "1")])).toEqual([]);
    expect(tabListGroups([node("a", "1"), node("b", "1")])).toEqual([]);
    expect(tabListGroups([node("a", "x", "nodo"), node("b", "y", "nodo")])).toEqual([]);
  });
});
