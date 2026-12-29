import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { buttonPrecisionCss, normalizeButtonPrecision } from "../shared/studio/buttonPrecision";
import { carouselPro, freeNumber, parseWidths } from "../shared/studio/carrusel";
import { groupMany } from "../shared/studio/batch";
import { groupRun } from "../shared/studio/groups";
import { copyLook, LOOK_KEYS, pasteLook } from "../shared/studio/lookClipboard";
import { lookCss } from "../shared/studio/lookCss";
import { createBlock, type PageBlock } from "../shared/pageBlocks";

const roundTrip = (b: PageBlock): PageBlock => normalizeBlocks([rowToBlock({ type: b.type, ...blockToRowData(b) }) as never])[0];

describe("ES-045 cierre: botones de cualquier componente y de cada botón del grupo", () => {
  const bx = { devices: { desktop: { h: { kind: "len", len: { v: 52, u: "px" } }, fill: { color: "#112233", gradient: { kind: "linear", angle: 90, stops: [{ c: "#ff0000", at: 0 }, { c: "primary", at: 100 }] } }, shadow: { x: 2, y: 6, blur: 18.5, spread: -1, color: "#000000", alpha: 0.3 }, lineHeight: 1.4, transform: "uppercase", decoration: "underline" } } };

  it("bx de bloque vale para cualquier componente y sobrevive a guardar/publicar", () => {
    const [b] = normalizeBlocks([{ id: "h1", type: "hero", data: { title: "T", subtitle: "S", imageUrl: "", imageAlt: "", buttonLabel: "Ir", buttonUrl: "/x" }, bx }]);
    expect(b.bx).toEqual(normalizeButtonPrecision(bx));
    expect(blockToRowData(b)._bx).toEqual(b.bx);
    expect(roundTrip(b).bx).toEqual(b.bx);
    const css = buttonPrecisionCss(b);
    expect(css).toContain('[data-qr="h1"] [data-slot="button"]');
    expect(css).toContain("height:52px!important");
    expect(css).toContain("background-image:linear-gradient(90deg,#ff0000 0%,var(--primary) 100%)!important");
    expect(css).toContain("box-shadow:2px 6px 18.5px -1px rgba(0,0,0,0.3)!important");
    expect(css).toContain("text-transform:uppercase");
  });
  it("sin bx no hay clave ni CSS (páginas existentes intactas)", () => {
    const [b] = normalizeBlocks([{ id: "h2", type: "hero", data: { title: "T", subtitle: "S", imageUrl: "", imageAlt: "", buttonLabel: "Ir", buttonUrl: "/x" } }]);
    expect("bx" in b).toBe(false);
    expect(buttonPrecisionCss(b)).toBe("");
  });
  it("cada botón de un grupo lleva su propia precisión, con orden y alineación propios", () => {
    const [g] = normalizeBlocks([{ id: "g1", type: "button_group", data: { align: "left", items: [{ label: "A", url: "/a", variant: "primary" }, { label: "B", url: "/b", variant: "outline", bx: { icon: "star", devices: { mobile: { order: -1, self: "end", fill: { color: "#00ff00" } } }, states: { hover: { bg: "#ffffff" } } } }], bx: { devices: { desktop: { group: { alignItems: "center", distribute: "space-evenly" } } } } } }]);
    const items = (g.data as { items: Array<{ bx?: unknown }> }).items;
    expect(items[0].bx).toBeUndefined();
    expect(items[1].bx).toBeTruthy();
    expect(roundTrip(g).data).toEqual(g.data);
    const css = buttonPrecisionCss(g);
    expect(css).toContain('[data-qr="g1"] [data-bx-btn][data-bx-i="1"]');
    expect(css).toContain("order:-1!important");
    expect(css).toContain("align-self:flex-end!important");
    expect(css).toContain("align-items:center!important");
    expect(css).toContain("justify-content:space-evenly!important");
  });
  it("valores fuera de lista se descartan", () => {
    const n = normalizeButtonPrecision({ devices: { desktop: { fill: { gradient: { kind: "conic", stops: [{ c: "red", at: 0 }, { c: "blue", at: 1 }] } }, transform: "evil", self: "x", shadow: { blur: 9999 } } } });
    expect(n?.devices?.desktop?.fill).toBeUndefined();
    expect(n?.devices?.desktop?.transform).toBeUndefined();
    expect(n?.devices?.desktop?.shadow?.blur).toBe(200);
  });
});

describe("ES-046 cierre: carrusel profesional", () => {
  it("valores fraccionarios, separaciones exactas, posición inicial, anchuras y alturas libres", () => {
    const p = carouselPro({ pro: "on", viewDesktopX: "1,35", viewTabletX: "1.2", gapExact: "17,5", gapMobile: "3", start: "3", slideH: "420", slideHU: "px", slideHMobile: "60", widths: "320-480-0-" });
    expect(p.view.desktop).toBe(1.35);
    expect(p.view.tablet).toBe(1.2);
    expect(p.gapBy).toEqual({ desktop: 17.5, tablet: 17.5, mobile: 3 });
    expect(p.start).toBe(2);
    expect(p.height.desktop).toEqual({ v: 420, u: "px" });
    expect(p.height.mobile?.v).toBe(60);
    expect(p.widths).toEqual([320, 480, undefined, undefined]);
  });
  it("transición de escala, flechas e indicadores propios, por dispositivo", () => {
    const p = carouselPro({ pro: "on", transition: "scale", arrowIcon: "arrow", arrowImage: "https://example.com/a.svg", arrowColor: "#ff0000", dotActiveColor: "#00ff00", arrowsMobile: "off", dotsTablet: "off" });
    expect(p.scale && p.fade).toBe(true);
    expect(p.arrowIcon).toBe("arrow");
    expect(p.arrowImage).toBe("https://example.com/a.svg");
    expect(p.arrowColor).toBe("#ff0000");
    expect(p.arrowsBy).toEqual({ desktop: true, tablet: true, mobile: false });
    expect(p.dotsBy).toEqual({ desktop: true, tablet: false, mobile: false });
    expect(carouselPro({ pro: "on", arrowImage: "javascript:alert(1)" }).arrowImage).toBe("");
  });
  it("la presentación y la sección usan las mismas opciones con prefijo, sin tocar las de siempre", () => {
    const p = carouselPro({ carPro: "on", carViewDesktopX: "1.5", carGapExact: "10", carLoop: "on", carStart: "2" }, "car");
    expect(p.on).toBe(true);
    expect(p.view.desktop).toBe(1.5);
    expect(p.gap).toBe(10);
    expect(p.loop).toBe(true);
    expect(p.start).toBe(1);
    expect(carouselPro({ viewDesktopX: "9" }, "car").view.desktop).toBe(1);
    expect(freeNumber("abc", 0, 5)).toBeUndefined();
    expect(parseWidths("")).toEqual([]);
  });
  it("las opciones nuevas se guardan en la presentación y en la sección y no aparecen si no se usan", () => {
    const slides = [{ imageUrl: "", mobileImageUrl: "", imageAlt: "", eyebrow: "", title: "Uno", text: "", buttonLabel: "", buttonUrl: "", button2Label: "", button2Url: "", align: "left", valign: "center", focus: "center" }];
    const [s0, s1] = normalizeBlocks([
      { id: "s0", type: "slideshow", data: { slides, height: "l", transition: "slide", autoplay: "off", interval: "6", overlay: "medium", arrows: "on", dots: "on", zoom: "off", zoomAmount: "9", zoomSeconds: "20" } },
      { id: "s1", type: "slideshow", data: { slides, height: "l", transition: "slide", autoplay: "off", interval: "6", overlay: "medium", arrows: "on", dots: "on", zoom: "off", zoomAmount: "9", zoomSeconds: "20", carPro: "on", carViewDesktopX: "1,25", carStart: "1", overlayPct: "1" } },
    ]);
    const d0 = s0.data as unknown as Record<string, unknown>, d1 = s1.data as unknown as Record<string, unknown>;
    expect(Object.keys(d0).some((k) => k.startsWith("car") || k === "overlayPct")).toBe(false);
    expect(d1.carPro).toBe("on");
    expect(d1.carViewDesktopX).toBe("1,25");
    expect(d1.overlayPct).toBe("1");
    expect(roundTrip(s1).data).toEqual(s1.data);
  });
  it("sección en modo carrusel: cada columna es una diapositiva (hasta 8)", () => {
    const [sec] = normalizeBlocks([{ id: "c8", type: "section", data: { layout: "1-1-1-1-1-1-1-1", gap: "m", valign: "top", mobile: "stack", tablet: "auto", width: "normal", vspace: "normal", composition: "carousel", carLoop: "on", columns: Array.from({ length: 8 }, (_, i) => ({ blocks: [{ id: `t${i}`, type: "text", data: { title: `T${i}`, body: "x" } }] })) } }]);
    const d = sec.data as unknown as { columns: unknown[]; composition: string; carLoop?: string };
    expect(d.columns).toHaveLength(8);
    expect(d.composition).toBe("carousel");
    expect(d.carLoop).toBe("on");
    expect(roundTrip(sec).data).toEqual(sec.data);
  });
});

describe("ES-037 cierre: agrupar una selección y copiar el aspecto completo", () => {
  const blocks = ["a", "b", "c", "d"].map((id) => ({ ...createBlock("text"), id })) as PageBlock[];
  it("agrupa los bloques marcados, juntos y en su orden, donde está el primero", () => {
    const r = groupMany(blocks, ["d", "b"], "Mi conjunto");
    expect(r.blocks.map((b) => b.id)).toEqual(["a", "b", "d", "c"]);
    expect(r.grouped).toEqual(["b", "d"]);
    const run = groupRun(r.blocks, 1)!;
    expect([run.from, run.to, run.name]).toEqual([1, 2, "Mi conjunto"]);
  });
  it("menos de dos, o bloqueados, no forman conjunto", () => {
    expect(groupMany(blocks, ["a"], "x").grouped).toEqual([]);
    expect(groupMany(blocks, ["a", "b"], "x", new Set(["a"])).grouped).toEqual([]);
  });
  it("copiar y pegar estilo incluye posición, dimensiones, tipografía y animación", () => {
    for (const k of ["pos", "box", "typo", "anim"]) expect(LOOK_KEYS).toContain(k);
    const src = { ...createBlock("text"), pos: { mode: "absolute" }, box: { w: { kind: "len", len: { v: 10, u: "px" } } }, typo: { size: { v: 2, u: "rem" } }, anim: { enter: "fade" } } as unknown as PageBlock;
    const out = pasteLook(createBlock("heading"), copyLook(src)) as unknown as Record<string, unknown>;
    expect(out.pos).toEqual({ mode: "absolute" });
    expect(out.box).toBeTruthy();
    expect(out.typo).toBeTruthy();
    expect(out.anim).toEqual({ enter: "fade" });
  });
});

describe("ES-041 cierre: opacidad exacta, máscara de imagen y estados seleccionado/abierto/cerrado", () => {
  const norm = (look: unknown) => normalizeBlocks([{ id: "b1", type: "text", data: { title: "A", body: "x" }, look }])[0].look;
  it("el oscurecido de la portada y la capa de las tarjetas aceptan cualquier % exacto", () => {
    const slides = [{ imageUrl: "", mobileImageUrl: "", imageAlt: "", eyebrow: "", title: "Uno", text: "", buttonLabel: "", buttonUrl: "", button2Label: "", button2Url: "", align: "left", valign: "center", focus: "center" }];
    const [s] = normalizeBlocks([{ id: "s1", type: "slideshow", data: { slides, height: "l", transition: "slide", autoplay: "off", interval: "6", overlay: "none", arrows: "on", dots: "on", zoom: "off", zoomAmount: "9", zoomSeconds: "20", overlayPct: "1" } }]);
    expect((s.data as unknown as { overlayPct: string }).overlayPct).toBe("1");
    const [c] = normalizeBlocks([{ id: "k1", type: "cards", data: { title: "", intro: "", layout: "grid", columns: "3", variant: "overlay", items: [{ ...createBlockCard(), overlayOpacity: "1" }, { ...createBlockCard(), overlayOpacity: "37.5" }] } }]);
    const items = (c.data as unknown as { items: Array<{ overlayOpacity: string }> }).items;
    expect(items.map((i) => i.overlayOpacity)).toEqual(["1", "37.5"]);
  });
  it("máscara por imagen propia: solo con dirección válida", () => {
    const ok = norm({ base: { mask: { kind: "image", size: 80, image: "https://example.com/m.svg" } } }) as { base: { mask: { image: string } } };
    expect(ok.base.mask.image).toBe("https://example.com/m.svg");
    const css = lookCss(ok as never, "b1");
    expect(css).toContain('mask-image:url("https://example.com/m.svg")');
    expect(css).toContain("mask-size:80% auto");
    expect(norm({ base: { mask: { kind: "image", size: 80 } } })).toBeUndefined();
    expect(norm({ base: { mask: { kind: "image", image: "javascript:alert(1)" } } })).toBeUndefined();
  });
  it("estados seleccionado, abierto y cerrado se guardan y generan su CSS", () => {
    const look = { selected: { opacity: 100 }, open: { opacity: 80, radius: { tl: 12 } }, closed: { opacity: 40 } };
    const n = norm(look) as typeof look;
    expect(n).toEqual(look);
    const css = lookCss(n as never, "b1");
    expect(css).toContain('[data-lk="b1"][aria-selected="true"]{opacity:1}');
    expect(css).toContain('[data-lk="b1"][aria-expanded="true"]');
    expect(css).toContain('[data-lk="b1"][aria-expanded="false"]{opacity:0.4}');
    expect(roundTrip(normalizeBlocks([{ id: "b1", type: "text", data: { title: "A", body: "x" }, look }])[0]).look).toEqual(look);
  });
});

function createBlockCard() {
  return { imageUrl: "", imageAlt: "", title: "T", text: "x", imageFocus: "center", badge: "", meta: "", priceLabel: "", price: "", priceNote: "", button2Label: "", button2Url: "", buttonLabel: "", buttonUrl: "", iconUrl: "", overlayColor: "", overlayOpacity: "60", backTitle: "", backText: "", backImageUrl: "", backImageAlt: "", backIconUrl: "", backButtonLabel: "", backButtonUrl: "" };
}

describe("cierre 2: diapositiva libre en el carrusel de medios y estado propio del bloque", () => {
  it("el carrusel de medios guarda diapositivas libres (texto con formato saneado, fondo) y hace ida y vuelta", () => {
    const [c] = normalizeBlocks([{ id: "cm", type: "carousel", data: { title: "", images: [{ url: "", alt: "", kind: "free", html: "<h2>Hola</h2><p onclick=\"x()\">Texto <script>alert(1)</script></p>", bg: "#112233" }, { url: "", alt: "", kind: "free", html: "" }], perView: "3", autoplay: "off", lightbox: "off" } }]);
    const imgs = (c.data as unknown as { images: Array<{ kind: string; html: string; bg?: string }> }).images;
    // D2 (#2022): la diapositiva libre vacía NO se descarta al guardar; se conservan las dos y en su orden
    expect(imgs).toHaveLength(2);
    expect(imgs.map((i) => i.kind)).toEqual(["free", "free"]);
    expect(imgs[0].html).toContain("<h2>Hola</h2>");
    expect(imgs[0].html).toContain("Texto");
    expect(imgs[0].html).not.toContain("script");
    expect(imgs[0].html).not.toContain("alert");
    expect(imgs[0].html).not.toMatch(/\son\w+\s*=/i);
    expect(imgs[0].bg).toBe("#112233");
    expect(imgs[1].html).toBe("");
    expect(imgs[1].bg ?? "").toBe("");
    const back = roundTrip(c).data as unknown as { images: typeof imgs };
    expect(back.images).toHaveLength(2);
    expect(back.images.map((i) => i.html)).toEqual(imgs.map((i) => i.html));
    expect(back.images[0].bg).toBe("#112233");
    expect(roundTrip(c).data).toEqual(c.data);
  });
  it("el orden se conserva y los elementos realmente inválidos siguen descartándose", () => {
    const [c] = normalizeBlocks([{ id: "cm2", type: "carousel", data: { title: "", images: [{ url: "", alt: "", kind: "free", html: "" }, { url: "", alt: "", kind: "free", html: "<p>B</p>", bg: "#abcdef" }, { url: "", alt: "" }, { url: "javascript:alert(1)", alt: "x" }, { url: "https://example.com/a.jpg", alt: "ok" }], perView: "3", autoplay: "off", lightbox: "off" } }]);
    const imgs = (c.data as unknown as { images: Array<{ kind?: string; url: string; html?: string }> }).images;
    expect(imgs[0].kind).toBe("free");
    expect(imgs[0].html).toBe("");
    expect(imgs[1].html).toContain("<p>B</p>");
    expect(imgs.some((i) => i.url.startsWith("javascript:"))).toBe(false);
    expect(imgs.some((i) => i.url === "https://example.com/a.jpg")).toBe(true);
    expect(imgs.filter((i) => i.kind !== "free" && !i.url)).toHaveLength(0);
  });
  it("los estilos abierto, cerrado y seleccionado también tienen selector del propio bloque", () => {
    const css = lookCss({ open: { opacity: 100 }, closed: { opacity: 50 }, selected: { opacity: 90 } } as never, "b1");
    expect(css).toContain('[data-lk="b1"][data-lk-state="open"]{opacity:1}');
    expect(css).toContain('[data-lk="b1"][data-lk-state="closed"]{opacity:0.5}');
    expect(css).toContain('[data-lk="b1"][data-lk-state="selected"]{opacity:0.9}');
  });
});
