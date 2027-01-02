import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { losslessPlan } from "../shared/studio/compositionLossless";
import { toComposition } from "../shared/studio/componentComposition";

const withId = (b: PageBlock, id: string): PageBlock => ({ ...b, id }) as PageBlock;
const feat = (n: number) => Array.from({ length: n }, (_, i) => ({ icon: "star", title: `V${i}`, text: `Texto ${i}` }));

describe("conversión de Ventajas y Tarjetas con medidas exactas (H75-02)", () => {
  it("Ventajas: separación 20/24 px, relleno 24 px y hueco entre filas, y todo sobrevive al guardado", () => {
    const b = withId(createBlock("features", { title: "T", intro: "", columns: "3", items: feat(6) } as never) as PageBlock, "f1");
    const out = normalizeBlocks(toComposition(b)!) as unknown as Array<{ type: string; box?: Record<string, any>; data: any }>;
    const rows = out.filter((x) => x.type === "section");
    expect(rows.length).toBe(2);
    expect(rows[0].box?.desktop?.cols?.gapX).toEqual({ v: 24, u: "px" });
    expect(rows[0].box?.mobile?.cols?.gapY).toEqual({ v: 20, u: "px" });
    expect(rows[0].box?.desktop?.geo?.page?.pad?.b).toEqual({ v: 24, u: "px" });
    // la última fila cierra con el margen inferior del módulo
    expect(rows[1].box?.desktop?.geo?.page?.pad?.b).toEqual({ v: 56, u: "px" });
    expect(rows[0].data.vspace).toBe("none");
    const card = rows[0].data.columns[0].blocks[0] as { box?: Record<string, any> };
    expect(card.box?.desktop?.geo?.page?.pad?.l).toEqual({ v: 24, u: "px" });
  });

  it("Tarjetas: relleno 20 px", () => {
    const b = withId(createBlock("cards", { title: "", intro: "", columns: "3", items: [{ title: "A", text: "a" }] } as never) as PageBlock, "c1");
    const out = normalizeBlocks(toComposition(b)!) as unknown as Array<{ type: string; data: any }>;
    const card = out.find((x) => x.type === "section")!.data.columns[0].blocks[0] as { box?: Record<string, any>; data: any };
    // Sin foto, el módulo pinta un recuadro a sangre: se conserva y el relleno de 20 px queda en el contenido
    const [slot, first] = card.data.columns[0].blocks as Array<{ type: string; box?: Record<string, any> }>;
    expect(slot.type).toBe("image");
    expect(card.box?.desktop?.geo?.page?.pad?.t).toEqual({ v: 0, u: "px" });
    for (const side of ["t", "l", "r"]) expect(first.box?.desktop?.geo?.page?.pad?.[side]).toEqual({ v: 20, u: "px" });
  });
});

describe("conversión conserva los valores PERSONALIZADOS (caso real de la portada)", () => {
  const L = (v: number) => ({ v, u: "px" });
  const geoBox = {
    desktop: { geo: { content: { gapX: L(16), gapY: L(16) }, items: { pad: { t: L(19.2), b: L(19.2), l: L(20.8), r: L(20.8) } } } },
    mobile: { geo: { content: { gapX: L(12.5), gapY: L(10) }, items: { pad: { t: L(14), b: L(14), l: L(15.5), r: L(15.5) }, minH: { kind: "len", len: L(120) } } } },
  };
  const b = { ...(createBlock("features", { title: "", intro: "", columns: "5", items: feat(10) } as never) as PageBlock), id: "f2", box: geoBox } as unknown as PageBlock;

  it("separación 16 y relleno 20,8 × 19,2 (con decimales) y valores propios del móvil, tras guardar", () => {
    const out = normalizeBlocks(toComposition(b)!) as unknown as Array<{ type: string; box?: Record<string, any>; data: any }>;
    const rows = out.filter((x) => x.type === "section");
    expect(rows.length).toBe(2);
    for (const r of rows) {
      expect(r.box?.desktop?.cols?.gapX).toEqual(L(16));
      expect(r.box?.desktop?.cols?.gapY).toEqual(L(16));
      expect(r.box?.mobile?.cols?.gapX).toEqual(L(12.5));
      expect(r.box?.mobile?.cols?.gapY).toEqual(L(10));
      // tableta: sin valor propio, el de serie del módulo
      expect(r.box?.tablet?.cols?.gapX).toEqual(L(24));
    }
    // el hueco entre filas es la separación vertical propia, y solo en la primera
    expect(rows[0].box?.desktop?.geo?.page?.pad?.b).toEqual(L(16));
    expect(rows[0].box?.mobile?.geo?.page?.pad?.b).toEqual(L(10));
    // la última fila cierra con el margen inferior del módulo
    expect(rows[1].box?.desktop?.geo?.page?.pad?.b).toEqual({ v: 56, u: "px" });
    // la primera fila no arrastra medidas de tarjeta que una sección no tiene
    expect(rows[0].box?.desktop?.geo?.items).toBeUndefined();
    for (const c of rows.flatMap((r) => r.data.columns.flatMap((k: any) => k.blocks))) {
      expect(c.box.desktop.geo.page.pad).toEqual({ t: L(19.2), r: L(20.8), b: L(19.2), l: L(20.8) });
      expect(c.box.mobile.geo.page.pad).toEqual({ t: L(14), r: L(15.5), b: L(14), l: L(15.5) });
      expect(c.box.mobile.minH).toEqual({ kind: "len", len: L(120) });
      expect(c.box.tablet.geo.page.pad.l).toEqual(L(24));
    }
  });
});

describe("conversión conserva la APARIENCIA del módulo", () => {
  type B = { type: string; data: any; typo?: any; look?: any; style?: any; space?: any; box?: any };
  const L = (v: number) => ({ v, u: "px" });
  const convert = (b: PageBlock, first: boolean) => normalizeBlocks((losslessPlan(b, { first }) as { blocks: PageBlock[] }).blocks) as unknown as B[];

  it("Ventajas: titular H1 en color principal, tipografía, fondo y radio de tarjeta, icono de 44 px", () => {
    const out = convert(withId(createBlock("features", { title: "T", intro: "I", columns: "3", items: feat(3) } as never) as PageBlock, "f3"), true);
    const [head, row] = out;
    expect(head.data.level).toBe("h1");
    expect(head.typo.title).toMatchObject({ color: "primary", weight: 700, fontSize: L(36), mobile: { fontSize: L(30) } });
    expect(head.box.desktop.geo.page.pad.t).toEqual(L(56));
    expect(head.box.mobile.geo.page.pad.b).toEqual(L(32));
    const card = row.data.columns[0].blocks[0] as B;
    expect(card.style.radius).toBe("m");
    expect(card.look.base.fill).toMatchObject({ kind: "solid", color: "card" });
    const [icon, title, text] = card.data.columns[0].blocks as B[];
    expect(icon.data).toMatchObject({ boxPx: "44", glyphPx: "20", radiusPx: "12" });
    expect(title.typo.title).toMatchObject({ fontSize: L(18), weight: 600, lineHeight: L(28) });
    expect(title.box.desktop.geo.page.pad.t).toEqual(L(16));
    expect(text.typo.body).toMatchObject({ fontSize: L(14), lineHeight: L(20), color: "muted-foreground" });
    expect(text.box.desktop.geo.page.pad.t).toEqual(L(8));
    expect(text.space.desktop.mb).toEqual(L(-16));
  });

  it("si no es el primer titular, H2 con el color del texto", () => {
    const [head] = convert(withId(createBlock("features", { title: "T", intro: "", columns: "3", items: feat(1) } as never) as PageBlock, "f4"), false);
    expect(head.data.level).toBe("h2");
    expect(head.typo.title.color).toBeUndefined();
    expect(head.typo.title.fontSize).toEqual(L(30));
  });

  it("Tarjetas con foto: la foto llega a los bordes y el relleno pasa a las piezas", () => {
    const out = convert(withId(createBlock("cards", { title: "", intro: "", columns: "3", items: [{ title: "A", text: "a", imageUrl: "/uploads/a.jpg" }] } as never) as PageBlock, "c2"), false);
    const card = out[0].data.columns[0].blocks[0] as B;
    expect(card.box.desktop.geo.page.pad).toMatchObject({ t: L(0), l: L(0), r: L(0), b: L(20) });
    const [img, title] = card.data.columns[0].blocks as B[];
    expect(img.box.desktop.geo.page.pad.l).toEqual(L(0));
    expect(title.box.desktop.geo.page.pad).toMatchObject({ t: L(20), l: L(20), r: L(20) });
  });

  it("un módulo con otros ajustes de «Estilo» (márgenes a 0 de serie) conserva su espaciado vertical", () => {
    const b = { ...withId(createBlock("features", { title: "T", intro: "", columns: "3", items: feat(3) } as never) as PageBlock, "f5"), style: { padTop: "0", padBottom: "0", anchor: "a" } } as unknown as PageBlock;
    const out = convert(b, false);
    expect(out[0].box.desktop.geo.page.pad.t).toEqual(L(56));
    expect(out[1].box.desktop.geo.page.pad.b).toEqual(L(56));
  });
});
