/**
 * ES-046 Carruseles profesionales: saneado de las opciones, compatibilidad con los carruseles existentes, ida y vuelta de datos,
 * lógica pura de navegación y control desde acciones de ES-038.
 */
import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { applyAction, interactionProblems, normalizeInteract, type IxState } from "../shared/studio/interactions";
import { canLoop, carouselPro, externalIndex, slideStops, stepIndex, trackPosition, viewCount, visibleRange } from "../shared/studio/carrusel";
import { moduleDef } from "../shared/studio/modules";

const norm = (d: unknown): Record<string, unknown> => normalizeBlocks([{ id: "c1", type: "carousel", data: d }])[0].data as unknown as Record<string, unknown>;
const imgs = [{ url: "/files/a.jpg", alt: "A" }, { url: "/files/b.jpg", alt: "B" }, { url: "/files/c.jpg", alt: "C" }];

describe("saneado de opciones profesionales", () => {
  it("un carrusel existente no gana ningún campo nuevo", () => {
    const d = norm({ title: "Obras", images: imgs, perView: "3", autoplay: "on", lightbox: "on", interval: "8" });
    expect(Object.keys(d).sort()).toEqual(["autoplay", "images", "interval", "lightbox", "perView", "title"]);
    expect(createBlock("carousel").data).not.toHaveProperty("pro");
  });
  it("guarda valores de listas cerradas y descarta el resto", () => {
    const d = norm({ images: imgs, pro: "on", viewDesktop: "2.5", viewTablet: "1.5", viewMobile: "1.25", gap: "24", align: "center", loop: "on", transition: "fade", speed: "800", easing: "spring", arrows: "off", arrowPos: "below", dotsStyle: "numbers", progress: "on", thumbs: "on" });
    expect(d).toMatchObject({ pro: "on", viewDesktop: "2.5", viewTablet: "1.5", viewMobile: "1.25", gap: "24", align: "center", loop: "on", transition: "fade", speed: "800", easing: "spring", arrows: "off", arrowPos: "below", dotsStyle: "numbers", progress: "on", thumbs: "on" });
    const bad = norm({ images: imgs, pro: "quizá", viewDesktop: "9", gap: "999", easing: "url(x)", speed: "5", align: "right", loop: "yes", dotsStyle: "<b>" });
    for (const k of ["pro", "viewDesktop", "gap", "easing", "speed", "align", "loop", "dotsStyle"]) expect(bad).not.toHaveProperty(k);
  });
  it("el valor de serie de cada opción no se guarda", () => {
    const d = norm({ images: imgs, pro: "on", loop: "off", viewDesktop: "auto", gap: "auto", pauseHover: "on", arrows: "on", dots: "on" });
    expect(d).toEqual(expect.objectContaining({ pro: "on" }));
    for (const k of ["loop", "viewDesktop", "gap", "pauseHover", "arrows", "dots"]) expect(d).not.toHaveProperty(k);
  });
  it("el texto bajo cada diapositiva se limpia y solo se guarda si existe", () => {
    const d = norm({ images: [{ url: "/files/a.jpg", alt: "", caption: "  Pie de foto  " }, { url: "/files/b.jpg", alt: "", caption: "" }, { url: "/files/c.jpg", alt: "", caption: "x".repeat(500) }] });
    const out = d.images as Array<Record<string, unknown>>;
    expect(out[0].caption).toBe("Pie de foto");
    expect(out[1]).not.toHaveProperty("caption");
    expect((out[2].caption as string).length).toBe(200);
  });
  it("las opciones solo se muestran con las profesionales activadas", () => {
    const f = moduleDef("carousel")!.fields.filter((x) => x.key !== "pro" && "onlyWhen" in x && x.onlyWhen);
    expect(f.length).toBeGreaterThan(15);
    expect(f.every((x) => x.onlyWhen!.key === "pro" && x.onlyWhen!.value === "on")).toBe(true);
  });
});

describe("ida y vuelta de los datos", () => {
  it("blockToRowData → rowToBlock conserva todas las opciones y el pie de foto", () => {
    const [b] = normalizeBlocks([{ id: "c1", type: "carousel", data: { images: [{ url: "/files/a.jpg", alt: "", caption: "Uno" }, ...imgs.slice(1)], pro: "on", viewDesktop: "3.5", gap: "12", loop: "on", transition: "fade", easing: "ease-in-out", arrowStyle: "plain", thumbs: "on", autoplay: "on", interval: "6" } }]);
    const back = rowToBlock({ ...blockToRowData(b as PageBlock), type: "carousel" }) as PageBlock;
    expect(back.data).toEqual(b.data);
    const again = normalizeBlocks([back])[0];
    expect(again.data).toEqual(b.data);
  });
});

describe("opciones efectivas", () => {
  it("sin datos reproduce el carrusel de siempre", () => {
    const p = carouselPro({ perView: "4" });
    expect(p.on).toBe(false);
    expect(p.view).toEqual({ mobile: 1, tablet: 2, desktop: 4 });
    expect(p.gap).toBe(16);
    expect(p.pauseHover && p.pauseFocus && p.arrows && p.dots).toBe(true);
    expect(p.loop || p.fade || p.progress || p.thumbs).toBe(false);
  });
  it("elementos por vista exactos por dispositivo", () => {
    const p = carouselPro({ pro: "on", viewDesktop: "2.5", viewTablet: "1.5", viewMobile: "1.25", gap: "32" });
    expect(p.view).toEqual({ mobile: 1.25, tablet: 1.5, desktop: 2.5 });
    expect(p.gap).toBe(32);
    expect(viewCount("7", 3)).toBe(3);
    expect(viewCount("auto", 3)).toBe(3);
  });
});

describe("navegación", () => {
  it("posiciones y bucle", () => {
    expect(slideStops(5, 2.5, false, false)).toBe(4);
    expect(slideStops(5, 2.5, true, false)).toBe(5);
    expect(slideStops(2, 3, false, false)).toBe(1);
    expect(canLoop(3, 3)).toBe(false);
    expect(canLoop(4, 3)).toBe(true);
    expect(stepIndex(4, 1, 5, true)).toBe(0);
    expect(stepIndex(0, -1, 5, true)).toBe(4);
    expect(stepIndex(4, 1, 5, false)).toBe(4);
    expect(stepIndex(0, -1, 5, false)).toBe(0);
  });
  it("la pista nunca se pasa del final y centra la activa", () => {
    expect(trackPosition(4, 5, 2.5, false)).toBe(2.5);
    expect(trackPosition(1, 5, 2.5, false)).toBe(1);
    expect(trackPosition(2, 5, 3, true)).toBe(1);
    expect(visibleRange(0, 5, 2, false, false)).toEqual([0, 1]);
    expect(visibleRange(4, 5, 2, false, true)).toEqual([4, 0]);
  });
});

describe("control desde ES-038", () => {
  const blocks = (): PageBlock[] => [
    { ...createBlock("carousel"), id: "car" },
    { ...createBlock("button"), id: "btn", interact: { on: [{ id: "r1", on: "click", do: [{ kind: "selectTab", target: "car", index: 2 }] }] } } as PageBlock,
  ];
  it("«ir a n» apunta a un carrusel sin error y a otros bloques sí lo marca", () => {
    expect(interactionProblems(blocks()).filter((p) => p.code === "tab-target")).toHaveLength(0);
    const bad = blocks();
    bad[1].interact!.on![0].do[0].target = "btn";
    expect(interactionProblems(bad).map((p) => p.code)).toContain("tab-target");
  });
  it("siguiente y anterior parten de la diapositiva activa", () => {
    const next = normalizeInteract({ on: [{ id: "r", on: "click", do: [{ kind: "selectTab", target: "car", step: "next" }, { kind: "selectTab", target: "car", step: "dado" }] }] }, { data: (p) => p, style: () => ({}) })!;
    expect(next.on![0].do[0].step).toBe("next");
    expect(next.on![0].do[1].step).toBeUndefined();
    let s: IxState = { "tab:car": "2" };
    s = applyAction(s, { kind: "selectTab", target: "car", step: "next" });
    expect(s["tab:car"]).toBe("3");
    s = applyAction(s, { kind: "selectTab", target: "car", step: "prev" });
    expect(s["tab:car"]).toBe("2");
    expect(applyAction({}, { kind: "selectTab", target: "car", index: 4 })["tab:car"]).toBe("4");
  });
  it("el valor pedido se ajusta al carrusel: da la vuelta con bucle y se detiene sin él", () => {
    expect(externalIndex("5", 5, true)).toBe(0);
    expect(externalIndex("-1", 5, true)).toBe(4);
    expect(externalIndex("5", 5, false)).toBe(4);
    expect(externalIndex("-1", 5, false)).toBe(0);
    expect(externalIndex(undefined, 5, true)).toBeNull();
    expect(externalIndex("x", 5, true)).toBeNull();
  });
});
