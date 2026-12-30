// @vitest-environment node
/**
 * Diapositivas vacías (decisión de Dirección): se permiten al editar, se avisa antes de publicar, la web no pinta las vacías salvo
 * «conservar», y nada se borra del documento guardado. Contenido válido = texto, botones, fondos, imágenes, vídeos y gráficos.
 */
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeBlocks } from "./_core/pageBlocks";
import { carouselItemEmpty, htmlHasContent, publishedSlides, slideshowSlideEmpty } from "../shared/studio/emptySlide";
import { prePublishIssues } from "../shared/studio/prePublish";
vi.mock("@/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("@/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], isLoading: false }) }));
import { PageBlocksView, StudioEditContext } from "../client/src/components/site/PageBlocksView";

const slide = (extra: object = {}) => ({ imageUrl: "", mobileImageUrl: "", imageAlt: "", eyebrow: "", title: "", text: "", buttonLabel: "", buttonUrl: "", button2Label: "", button2Url: "", align: "left", valign: "center", ...extra });
const show = (slides: object[], extra: object = {}) => ({ id: "s", type: "slideshow", data: { slides, height: "m", transition: "slide", autoplay: "off", interval: "6", arrows: "on", dots: "on", overlay: "none", ...extra } });
const car = (images: object[]) => ({ id: "k", type: "carousel", data: { title: "", images, perView: "1", autoplay: "off", interval: "5", lightbox: "off" } });
const render = (blocks: unknown[], edit = false) => {
  const el = createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: normalizeBlocks(blocks) }));
  return renderToStaticMarkup(edit ? createElement(StudioEditContext.Provider, { value: new Proxy({ a11y: undefined, fx: undefined, itemFocus: null, selectedPart: null, selectedId: null, readOnly: false, device: "desktop", raw: new Map() }, { get: (t: any, k) => (k in t ? t[k] : () => false) }) as never }, el) : el);
};

describe("qué es una diapositiva vacía", () => {
  it("el HTML en blanco está vacío; texto, imagen, vídeo, gráfico o línea cuentan como contenido", () => {
    for (const h of ["", "<p></p>", "<p>&nbsp;</p>", " <div> <br> </div> "]) expect(htmlHasContent(h), h).toBe(false);
    for (const h of ["<p>Hola</p>", '<img src="/a.png" alt="">', "<svg></svg>", "<iframe></iframe>", "<hr>", "<video></video>"]) expect(htmlHasContent(h), h).toBe(true);
  });
  it("presentación: sin imagen, texto ni botón = vacía; cualquier cosa de eso o «conservar» = válida", () => {
    expect(slideshowSlideEmpty(slide())).toBe(true);
    expect(slideshowSlideEmpty(slide({ title: "  " }))).toBe(true);
    for (const e of [{ imageUrl: "/files/1/a.jpg" }, { mobileImageUrl: "/files/1/m.jpg" }, { title: "Hola" }, { text: "x" }, { eyebrow: "x" }, { buttonLabel: "Ir" }, { keep: "on" }]) expect(slideshowSlideEmpty(slide(e)), JSON.stringify(e)).toBe(false);
  });
  it("carrusel: libre en blanco vacía; con fondo, imagen, texto, gráfico, pie o «conservar» no; vídeo sin enlace válido vacío", () => {
    expect(carouselItemEmpty({ kind: "free", html: "<p></p>", url: "", alt: "" })).toBe(true);
    for (const e of [{ html: "<p>x</p>" }, { bg: "#ff0000" }, { url: "/files/1/a.jpg" }, { html: "<svg/>" }, { caption: "pie" }, { keep: "on" }]) expect(carouselItemEmpty({ kind: "free", html: "<p></p>", url: "", alt: "", ...e } as never), JSON.stringify(e)).toBe(false);
    expect(carouselItemEmpty({ kind: "video", videoUrl: "nada", url: "", alt: "" })).toBe(true);
    expect(carouselItemEmpty({ kind: "video", videoUrl: "https://www.youtube.com/watch?v=abcdefghijk", url: "", alt: "" })).toBe(false);
  });
});

describe("persistencia: no se borra ni se modifica nada", () => {
  it("las diapositivas vacías y la marca «conservar» sobreviven al guardado", () => {
    const [b] = normalizeBlocks([show([slide({ title: "A" }), slide(), slide({ keep: "on" })])]);
    const sl = (b.data as { slides: Array<Record<string, unknown>> }).slides;
    expect(sl).toHaveLength(3);
    expect(sl[2].keep).toBe("on");
    expect(sl[1]).not.toHaveProperty("keep");
    const [c] = normalizeBlocks([car([{ kind: "free", html: "<p></p>", keep: "on" }, { kind: "free", html: "<p></p>" }])]);
    const im = (c.data as { images: Array<Record<string, unknown>> }).images;
    expect(im).toHaveLength(2);
    expect(im[0].keep).toBe("on");
    expect(im[1].keep).toBeUndefined();
  });
});

describe("publicado y editor", () => {
  it("web: la presentación solo pinta las no vacías y los puntos coinciden", () => {
    const html = render([show([slide({ title: "Primera" }), slide(), slide({ title: "Tercera" })])]);
    expect(html).toContain("Primera");
    expect(html).toContain("Tercera");
    // Dos diapositivas publicadas y dos puntos de navegación (no tres)
    expect((html.match(/aria-roledescription="diapositiva"/g) ?? []).length).toBe(2);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-label="2 de 2"');
  });
  it("web: la marcada «conservar» se publica aunque esté vacía", () => {
    expect((render([show([slide({ title: "Primera" }), slide({ keep: "on" })])]).match(/aria-roledescription="diapositiva"/g) ?? []).length).toBe(2);
    expect((render([show([slide({ title: "Primera" }), slide()])]).match(/aria-roledescription="diapositiva"/g) ?? []).length).toBe(1);
  });
  it("editor: se ven todas (también las vacías)", () => {
    const html = render([show([slide({ title: "Primera" }), slide()])], true);
    expect((html.match(/aria-roledescription="diapositiva"/g) ?? []).length).toBe(2);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(2);
  });
  it("renumeración de estilos propios al quitar una vacía", () => {
    const parts = { "slides.2.title": { color: "#ff0000" }, "slides.0.title": { color: "#00ff00" } } as never;
    const r = publishedSlides([slide({ title: "A" }), slide(), slide({ title: "C" })] as never, parts);
    expect(r.removed).toEqual([1]);
    expect(Object.keys(r.parts ?? {}).sort()).toEqual(["slides.0.title", "slides.1.title"]);
    expect((r.parts as Record<string, { color: string }>)["slides.1.title"].color).toBe("#ff0000");
    const same = publishedSlides([slide({ title: "A" })] as never, undefined);
    expect(same.removed).toEqual([]);
  });
  it("carrusel web: omite la libre en blanco y publica la que tiene fondo", () => {
    const html = render([car([{ kind: "free", html: "<p></p>" }, { kind: "free", html: "<p></p>", bg: "#112233" }])]);
    expect((html.match(/data-carousel-free/g) ?? []).length).toBe(1);
  });
});

describe("aviso antes de publicar", () => {
  it("avisa de la presentación y del carrusel; no avisa si se conserva", () => {
    const issues = prePublishIssues(normalizeBlocks([show([slide({ title: "A", imageUrl: "/files/1/a.jpg" }), slide()]), car([{ kind: "free", html: "<p></p>" }, { kind: "free", html: "<p></p>", keep: "on" }])]));
    const msgs = issues.map((i) => `${i.blockId}:${i.message}:${i.params?.n ?? ""}`);
    expect(msgs.some((m) => m.startsWith("s:La diapositiva {n} está vacía") && m.endsWith(":2"))).toBe(true);
    expect(msgs.filter((m) => m.startsWith("k:La diapositiva libre {n}"))).toEqual(["k:La diapositiva libre {n} del carrusel está vacía y no se publicará. Añádele contenido o márcala para conservarla.:1"]);
  });
});
