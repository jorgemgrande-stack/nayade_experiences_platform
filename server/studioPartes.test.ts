import { describe, expect, it } from "vitest";
import { carryKey, markCopy } from "../shared/studio/itemKeys";
import { createBlock, duplicateBlock, type PageBlock } from "../shared/pageBlocks";
import { blockParts, copyItemStyle, hiddenParts, normalizeParts, pasteItemStyle, reindexListParts, partKind, setPartExtra, partCss, partPath, resetPartStyle, setPartColor, setPartDevice, setPartHidden } from "../shared/studio/parts";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const slideshow = () => ({ ...createBlock("slideshow"), id: "s1" }) as PageBlock;

describe("ajustes por parte", () => {
  it("la parte de una diapositiva tiene su ruta legible", () => {
    expect(partPath("slideshow", "slides.1.title")).toEqual({ item: "Diapositiva 2", itemIndex: 1, part: "Titular" });
    expect(partPath("hero", "subtitle")).toEqual({ item: null, itemIndex: null, part: "Subtítulo" });
    expect(partPath("cards", "items.0.title").item).toBe("Tarjeta 1");
  });

  it("solo se guardan valores de listas cerradas, colores válidos y claves de texto", () => {
    const n = normalizeParts({
      "slides.0.title": { color: "#FFAA00", align: "center", size: "xl", mobile: { align: "left", size: "no" }, hack: 1 },
      "slides.1.title": { color: "red; background:url(x)", align: "justify" },
      "no valida": { color: "#000000" },
      "title": { color: "primary", hidden: true },
    });
    expect(n).toEqual({
      "slides.0.title": { color: "#FFAA00", align: "center", size: "xl", mobile: { align: "left" } },
      title: { color: "primary", hidden: true },
    });
    expect(normalizeParts({ a: 1 })).toBeUndefined();
  });

  it("cambiar la alineación en móvil no toca escritorio ni tableta, y restablecer vuelve a lo heredado", () => {
    let b = slideshow();
    b = setPartDevice(b, "slides.0.title", "mobile", "align", "left");
    expect(b.parts).toEqual({ "slides.0.title": { mobile: { align: "left" } } });
    const css = partCss(b);
    expect(css).toContain("@media (max-width:767.98px)");
    expect(css).not.toContain("@media (min-width:1024px)");
    expect(css).not.toContain("@media (min-width:768px)");
    expect(css).toContain('[data-qr="s1"] [data-part="slides.0.title"]');
    b = setPartDevice(b, "slides.0.title", "mobile", "align", undefined);
    expect(b.parts).toBeUndefined();
    expect(partCss(b)).toBe("");
  });

  it("el valor base vale en todos los dispositivos y el propio de móvil lo sustituye", () => {
    let b = setPartDevice(slideshow(), "slides.0.title", "desktop", "align", "center");
    b = setPartDevice(b, "slides.0.title", "mobile", "align", "left");
    const css = partCss(b);
    expect(css.match(/text-align:center/g)?.length).toBe(2); // escritorio y tableta
    expect(css.match(/text-align:left/g)?.length).toBe(1); // móvil
  });

  it("quitar una parte conserva el texto y las demás partes; se recupera; restablecer no la recupera", () => {
    let b = slideshow();
    const before = JSON.stringify(b.data);
    b = setPartColor(b, "slides.0.title", "#ffffff");
    b = setPartHidden(b, "slides.0.title", true);
    expect(hiddenParts(b)).toEqual(["slides.0.title"]);
    expect(JSON.stringify(b.data)).toBe(before);
    b = resetPartStyle(b, "slides.0.title");
    expect(b.parts).toEqual({ "slides.0.title": { hidden: true } });
    b = setPartHidden(b, "slides.0.title", false);
    expect(b.parts).toBeUndefined();
  });

  it("el servidor guarda, sanea y conserva las partes; el duplicado las copia", () => {
    const b = setPartColor(slideshow(), "slides.0.title", "#112233");
    const dirty = { ...b, parts: { ...b.parts, "slides.0.text": { color: "expression(1)", size: "m" }, "x y": { color: "#000000" } } };
    const out = normalizeBlocks([dirty as unknown as PageBlock]);
    expect(out[0].parts).toEqual({ "slides.0.title": { color: "#112233" }, "slides.0.text": { size: "m" } });
    const copy = duplicateBlock(out[0]);
    expect(copy.parts).toEqual(out[0].parts);
    expect(copy.id).not.toBe(out[0].id);
    // una página sin partes se guarda igual que antes
    expect(normalizeBlocks([slideshow()])[0].parts).toBeUndefined();
  });
  it("al publicar y reabrir lo publicado, las partes se conservan (y sin partes la fila no cambia)", () => {
    const b = setPartColor(slideshow(), "slides.0.title", "#112233");
    const row = blockToRowData(b);
    expect(row._parts).toEqual({ "slides.0.title": { color: "#112233" } });
    expect((rowToBlock(row) as PageBlock).parts).toEqual(b.parts);
    expect("_parts" in blockToRowData(slideshow())).toBe(false);
  });

  it("copiar el estilo de una tarjeta a otra conserva el texto y el enlace de destino", () => {
    let c = { ...createBlock("cards"), id: "c1" } as PageBlock & { data: { items: Array<Record<string, string>> } };
    c = { ...c, data: { ...c.data, items: [{ ...c.data.items[0], title: "Uno", buttonUrl: "/uno" }, { ...c.data.items[0], title: "Dos", buttonUrl: "/dos" }] } } as typeof c;
    let b: PageBlock = setPartColor(c, "items.0.title", "#ff0000");
    b = setPartDevice(b, "items.0.title", "mobile", "align", "center");
    b = setPartHidden(b, "items.0.text", true);
    const clip = copyItemStyle(b, "items", 0);
    expect(clip).toEqual({ title: { color: "#ff0000", mobile: { align: "center" } } });
    const before = JSON.stringify((b as typeof c).data);
    const pasted = pasteItemStyle(b, "items", 1, clip);
    expect(pasted.parts?.["items.1.title"]).toEqual({ color: "#ff0000", mobile: { align: "center" } });
    expect(JSON.stringify((pasted as typeof c).data)).toBe(before);
    expect(pasted.parts?.["items.1.text"]).toBeUndefined();
  });

  it("Estructura lista las partes con contenido y las quitadas, agrupadas por elemento", () => {
    const b = setPartHidden(slideshow(), "slides.0.title", true);
    const keys = blockParts(b);
    expect(keys).toContain("slides.0.title");
    expect(keys).toContain("slides.1.title");
    expect(keys).toContain("slides.0.buttonLabel");
    expect(keys.indexOf("slides.0.title")).toBeLessThan(keys.indexOf("slides.1.title"));
  });
});

describe("los ajustes de una parte siguen a su elemento", () => {
  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `T${i}` }));
  const parts = {
    "slides.0.title": { color: "#ff0000" },
    "slides.1.title": { color: "#00ff00", mobile: { align: "right" as const } },
    "slides.1.cta": { hidden: true as const },
    "title": { size: "xl" as const },
  };

  it("mover: cada ajuste viaja con su diapositiva", () => {
    const old = mk(3);
    const next = [old[1], old[0], old[2]];
    const out = reindexListParts(parts, "slides", old, next)!;
    expect(out["slides.0.title"]).toEqual(parts["slides.1.title"]);
    expect(out["slides.0.cta"]).toEqual({ hidden: true });
    expect(out["slides.1.title"]).toEqual({ color: "#ff0000" });
    expect(out.title).toEqual({ size: "xl" });
  });

  it("quitar: los ajustes del quitado se van y los demás se desplazan", () => {
    const old = mk(3);
    const out = reindexListParts(parts, "slides", old, [old[1], old[2]])!;
    expect(out["slides.0.title"]).toEqual(parts["slides.1.title"]);
    expect(out["slides.1.title"]).toBeUndefined();
    expect(Object.keys(out).filter((k) => k.startsWith("slides.1."))).toEqual([]);
  });

  it("duplicar: la copia hereda los ajustes y los siguientes se desplazan", () => {
    const old = mk(2);
    const copy = markCopy({ ...old[1] }, old[1]);
    const out = reindexListParts(parts, "slides", old, [old[0], old[1], copy])!;
    expect(out["slides.1.title"]).toEqual(parts["slides.1.title"]);
    expect(out["slides.2.title"]).toEqual(parts["slides.1.title"]);
    expect(out["slides.2.cta"]).toEqual({ hidden: true });
  });

  it("sin cambio de lista devuelve las mismas partes; editar un elemento conserva su identidad", () => {
    const old = mk(2);
    expect(reindexListParts(parts, "slides", old, [...old])).toBe(parts);
    const edited = carryKey(old[0], { title: "otro" });
    expect(reindexListParts(parts, "slides", old, [edited, old[1]])).toBe(parts);
  });

  it("otra lista y las partes sueltas no se tocan", () => {
    const old = mk(2);
    const out = reindexListParts({ ...parts, "items.0.title": { size: "l" as const } }, "slides", old, [old[1], old[0]])!;
    expect(out["items.0.title"]).toEqual({ size: "l" });
    expect(out.title).toEqual({ size: "xl" });
  });
});

describe("tipografía, botones, imágenes e iconos como partes", () => {
  const cards = () => ({ ...createBlock("cards"), id: "c1" }) as PageBlock;

  it("clasifica cada parte por su campo", () => {
    expect(partKind("items.0.title")).toBe("text");
    expect(partKind("items.2.buttonLabel")).toBe("button");
    expect(partKind("slides.1.button2Label")).toBe("button");
    expect(partKind("items.0.imageUrl")).toBe("image");
    expect(partKind("items.0.iconUrl")).toBe("icon");
    expect(partKind("items.0.backIconUrl")).toBe("icon");
  });

  it("tipografía del texto: solo valores de listas cerradas", () => {
    let b = cards();
    b = setPartExtra(b, "items.0.title", "weight", "bold");
    b = setPartExtra(b, "items.0.title", "italic", true);
    b = setPartExtra(b, "items.0.title", "tracking", "wide");
    b = setPartExtra(b, "items.0.title", "leading", "loose");
    const css = partCss(b);
    expect(css).toContain('[data-qr="c1"] [data-part="items.0.title"]{font-weight:700!important;font-style:italic!important;line-height:1.8!important;letter-spacing:0.08em!important;}');
    const dirty = normalizeParts({ "items.0.title": { weight: "expression(alert(1))", italic: "sí", radius: "url(x)", bg: "red;x", fit: "cover" } });
    expect(dirty).toEqual({ "items.0.title": { fit: "cover" } });
  });

  it("botón: fondo, esquinas y relleno van al enlace que contiene el texto", () => {
    let b = cards();
    b = setPartExtra(b, "items.0.buttonLabel", "bg", "#112233");
    b = setPartExtra(b, "items.0.buttonLabel", "radius", "full");
    b = setPartExtra(b, "items.0.buttonLabel", "pad", "l");
    const css = partCss(b);
    expect(css).toContain('[data-qr="c1"] a:has(>[data-part="items.0.buttonLabel"]){background-color:#112233!important;border-color:#112233!important;border-radius:9999px!important;padding:0.875rem 1.75rem!important;}');
  });

  it("imagen e icono: esquinas, encuadre y tamaño del icono por dispositivo", () => {
    let b = cards();
    b = setPartExtra(b, "items.0.imageUrl", "radius", "l");
    b = setPartExtra(b, "items.0.imageUrl", "fit", "contain");
    b = setPartDevice(b, "items.0.iconUrl", "mobile", "size", "s");
    b = setPartDevice(b, "items.0.iconUrl", "desktop", "size", "xl");
    const css = partCss(b);
    expect(css).toContain('border-radius:1.5rem!important;overflow:hidden;');
    expect(css).toContain('object-fit:contain!important');
    expect(css).toMatch(/max-width:767\.98px\)\{[^}]*data-part="items\.0\.iconUrl"\]\{width:2rem!important;height:2rem!important;\}/);
    expect(css).toMatch(/min-width:1024px\)\{[^}]*width:7rem!important/);
  });

  it("Estructura lista imágenes e iconos de las tarjetas con contenido y el restablecer vuelve al heredado", () => {
    let b = cards();
    (b.data as { items: Array<Record<string, string>> }).items[0].iconUrl = "/files/i.png";
    (b.data as { items: Array<Record<string, string>> }).items[0].imageUrl = "/files/p.png";
    expect(blockParts(b)).toEqual(expect.arrayContaining(["items.0.imageUrl", "items.0.iconUrl"]));
    b = setPartExtra(b, "items.0.imageUrl", "radius", "m");
    expect(resetPartStyle(b, "items.0.imageUrl").parts).toBeUndefined();
    const hero = { ...createBlock("hero"), id: "h1" } as PageBlock;
    (hero.data as { imageUrl: string }).imageUrl = "/files/h.png";
    expect(blockParts(hero)).toContain("imageUrl");
    // Fuera de las portadas, diapositivas y tarjetas, las imágenes las sigue tratando el inspector del bloque
    const text = { ...createBlock("columns"), id: "c1" } as PageBlock;
    (text.data as { imageUrl: string }).imageUrl = "/files/c.png";
    expect(blockParts(text)).not.toContain("imageUrl");
  });

  it("estados: fondo y color al pasar el ratón o enfocar, y elevar, solo en botones; el color también en texto", () => {
    let b = cards();
    b = setPartExtra(b, "items.0.buttonLabel", "hoverBg", "accent");
    b = setPartExtra(b, "items.0.buttonLabel", "hoverColor", "#112233");
    b = setPartExtra(b, "items.0.buttonLabel", "lift", true);
    b = setPartExtra(b, "items.0.title", "hoverColor", "primary");
    const css = partCss(b);
    expect(css).toContain('a:has(>[data-part="items.0.buttonLabel"]):is(:hover,:focus-visible){background-color:var(--accent)!important');
    expect(css).toContain("color:#112233!important;transform:translateY(-2px)");
    expect(css).toContain('[data-part="items.0.title"]:is(:hover,:focus-visible){color:var(--primary)!important}');
    expect(normalizeParts({ "items.0.buttonLabel": { hoverBg: "red", hoverColor: "javascript:1", lift: "yes" } })).toBeUndefined();
    expect(resetPartStyle(setPartExtra(cards(), "items.0.buttonLabel", "hoverBg", "accent"), "items.0.buttonLabel").parts).toBeUndefined();
  });

  it("fondo de portada y diapositivas: encuadre y velo propios, sin tocar lo ya guardado", () => {
    let h = { ...createBlock("hero"), id: "h1" } as PageBlock;
    expect(partCss(h)).toBe("");
    h = setPartExtra(h, "imageUrl", "veil", "strong");
    h = setPartExtra(h, "imageUrl", "fit", "contain");
    const css = partCss(h);
    expect(css).toContain('[data-qr="h1"] [data-veil="imageUrl"]{background:rgb(0 0 0 / .65)!important}');
    expect(css).toContain("object-fit:contain!important");
    expect(normalizeParts({ imageUrl: { veil: "black" } })).toBeUndefined();
    const s = slideshow();
    (s.data as { slides: Array<Record<string, string>> }).slides[0].imageUrl = "/files/s.png";
    expect(blockParts(s)).toContain("slides.0.imageUrl");
  });

  it("los ajustes nuevos sobreviven a guardar y publicar", () => {
    let b = cards();
    b = setPartExtra(b, "items.0.buttonLabel", "bg", "primary");
    b = setPartExtra(b, "items.0.imageUrl", "fit", "contain");
    const back = rowToBlock(blockToRowData(b, 0) as never);
    expect(back.parts).toEqual(b.parts);
  });
});
