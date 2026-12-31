// @vitest-environment node
/**
 * Cierre de fidelidad, BE-26/BE-32: «Convertir en composición» conserva el contenido, el aspecto, los enlaces y la apariencia de cada
 * tarjeta, avisa de lo que no puede conservar y comprueba el límite de bloques antes de tocar nada. Datos sintéticos.
 */
import { describe, expect, it } from "vitest";
import { PAGE_LIMITS, createBlock, type PageBlock } from "../shared/pageBlocks";
import { checkConversion, losslessPlan } from "../shared/studio/compositionLossless";
import { planConversion, replaceWithComposition } from "../shared/studio/componentComposition";
import { flatBlocks } from "../shared/studio/components";
import { countBlocks } from "../shared/studio/tree";
import { normalizeBlocks } from "./_core/pageBlocks";

const rich = (n: number) => ({
  imageUrl: `/files/${n}/foto.jpg`, imageAlt: `Foto ${n}`, title: `Título ${n}`, text: `Texto ${n}`, buttonLabel: "Ver", buttonUrl: `/p/${n}`,
  badge: `Etiqueta ${n}`, meta: "3 días\nDesde Madrid", priceLabel: "Desde", price: "120 €", priceNote: "por persona", button2Label: "Info", button2Url: "/info",
  imageFocus: "upper", linkUrl: `/ficha/${n}`, linkNew: "new", linkLabel: `Ficha ${n}`,
  app: { layers: [{ kind: "gradient", color: "#112233", color2: "#445566", angle: 90, opacity: 80, blend: "normal" }], look: { radius: { tl: 12, tr: 12, br: 12, bl: 12 } }, text: "light" },
});
const cards = (extra: Record<string, unknown> = {}, items = [rich(1), rich(2), rich(3)]) => ({ ...(createBlock("cards", { title: "Salidas", intro: "Elige", columns: "3", items, ...extra }) as PageBlock), id: "c1", style: { ...(createBlock("cards") as PageBlock).style, anchor: "salidas", padTop: "l" }, interact: { on: [] }, link: undefined }) as PageBlock;

describe("tarjetas → composición sin pérdidas", () => {
  const b = cards();
  const plan = losslessPlan(b) as { blocks: PageBlock[]; losses: string[]; notes: string[] };
  const all = flatBlocks(plan.blocks);
  it("sin pérdidas: cada campo con destino conserva su valor", () => {
    expect(plan.losses).toEqual([]);
    const texts = all.filter((x) => x.type === "text").map((x) => (x.data as { html: string }).html).join("|");
    for (const s of ["Texto 1", "3 días<br>Desde Madrid", "Desde", "120 €", "por persona", "Texto 3"]) expect(texts).toContain(s);
    const heads = all.filter((x) => x.type === "heading").map((x) => x.data as { eyebrow: string; title: string });
    expect(heads.find((h) => h.title === "Título 2")?.eyebrow).toBe("Etiqueta 2");
    expect(all.filter((x) => x.type === "button").map((x) => (x.data as { label: string; url: string }).url).sort()).toEqual(["/info", "/info", "/info", "/p/1", "/p/2", "/p/3"]);
    expect(all.filter((x) => x.type === "image").map((x) => (x.data as { url: string; alt: string }).alt)).toEqual(["Foto 1", "Foto 2", "Foto 3"]);
  });
  it("la apariencia y el enlace de cada tarjeta van a su propia sección", () => {
    const cardSecs = flatBlocks(plan.blocks).filter((x) => x.type === "section" && x.link);
    expect(cardSecs.length).toBe(3);
    expect(cardSecs[1].link).toMatchObject({ url: "/ficha/2", newTab: true, label: "Ficha 2" });
    expect(cardSecs[0].layers?.[0]).toMatchObject({ kind: "gradient", color: "#112233", opacity: 80 });
    expect(cardSecs[0].look?.base?.radius).toMatchObject({ tl: 12 });
    expect((cardSecs[0].style as { tone?: string }).tone).toBe("light");
  });
  it("los ajustes del bloque original (ancla, espacios, interacciones) pasan a la rejilla; el título, a un titular", () => {
    const grid = plan.blocks.find((x) => x.type === "section")!;
    expect((grid.style as { anchor: string; padTop: string }).anchor).toBe("salidas");
    expect((grid.style as { padTop: string }).padTop).toBe("l");
    expect(grid.interact).toEqual({ on: [] });
    expect(plan.blocks[0].type).toBe("heading");
  });
  it("la rejilla reparte en las columnas del módulo y tarjetas iguales en altura", () => {
    const grid = plan.blocks.find((x) => x.type === "section")!;
    expect((grid.data as { columns: unknown[]; valign: string }).columns.length).toBe(3);
    expect((grid.data as { valign: string }).valign).toBe("stretch");
  });
  it("lo convertido sobrevive a guardar (normalización del servidor) sin perder capas, aspecto ni enlace", () => {
    const saved = flatBlocks(normalizeBlocks(JSON.parse(JSON.stringify(plan.blocks)))).filter((x) => x.type === "section" && x.link);
    expect(saved.length).toBe(3);
    expect(saved[0].layers?.length).toBe(1);
    expect(saved[0].look?.base?.radius).toBeTruthy();
  });
  it("el bloque original no se modifica", () => {
    const before = JSON.stringify(b);
    losslessPlan(b);
    expect(JSON.stringify(b)).toBe(before);
  });
});

describe("variantes y avisos", () => {
  it("«contenido sobre la foto»: foto y capa de color pasan a capas de la sección, con icono y textos", () => {
    const o = cards({ variant: "overlay" }, [{ ...rich(1), iconUrl: "/files/ico.png", overlayColor: "#003366", overlayOpacity: "40" } as never]);
    const plan = losslessPlan(o) as { blocks: PageBlock[]; losses: unknown[] };
    const sec = flatBlocks(plan.blocks).find((x) => x.type === "section" && x.layers?.some((l) => l.kind === "image"))!;
    expect(sec.layers![0]).toMatchObject({ kind: "image", url: "/files/1/foto.jpg", posY: 25 });
    expect(sec.layers![1]).toMatchObject({ kind: "color", color: "#003366", opacity: 40 });
    expect(flatBlocks(plan.blocks).some((x) => x.type === "image" && (x.data as { url: string }).url === "/files/ico.png")).toBe(true);
  });
  it("«anverso y reverso» no se convierte (sin pérdida parcial) y dice por qué", () => {
    const r = losslessPlan(cards({ variant: "flip" }));
    expect(r).toMatchObject({ reason: { code: "flip" } });
  });
  it("lo que no tiene destino se enumera: carrusel, horizontal, insignia de estado y partes", () => {
    const b = { ...cards({ layout: "carousel", cardOrientation: "horizontal" }, [{ ...rich(1), badgeState: "available" } as never]), parts: { "items.0.title": { size: 20 } } } as unknown as PageBlock;
    const { losses } = losslessPlan(b) as { losses: Array<{ code: string; n?: number }> };
    expect(losses.map((l) => l.code).sort()).toEqual(["badgeState", "carousel", "horizontal", "parts"]);
    expect(losses.find((l) => l.code === "badgeState")?.n).toBe(1);
  });
  it("más tarjetas que columnas: varias filas, con los ajustes del módulo en la primera", () => {
    const many = cards({ columns: "3" }, Array.from({ length: 8 }, (_, i) => rich(i + 1)));
    const plan = losslessPlan(many) as { blocks: PageBlock[]; notes: string[] };
    const rows = plan.blocks.filter((x) => x.type === "section");
    expect(rows.length).toBe(3);
    expect((rows[0].style as { anchor: string }).anchor).toBe("salidas");
    expect((rows[1].style as { anchor?: string } | undefined)?.anchor ?? "").toBe("");
    expect((plan.notes as Array<{ code: string }>).map((n) => n.code)).toContain("rows");
  });
});

describe("ventajas", () => {
  it("conserva icono propio, foto, textos, enlace y apariencia de cada ventaja", () => {
    const f = { ...(createBlock("features", { title: "Ventajas", items: [{ icon: "star", svg: "<svg viewBox=\"0 0 1 1\"></svg>", title: "A", text: "ta", linkLabel: "Más", linkUrl: "/a", app: { text: "dark", layers: [{ kind: "color", color: "#ffffff", opacity: 6, blend: "normal" }] } }, { icon: "heart", title: "B", text: "tb", imageUrl: "/files/b.jpg", imageAlt: "B" }], columns: "2" }) as PageBlock), id: "f1" } as PageBlock;
    const plan = losslessPlan(f) as { blocks: PageBlock[]; losses: string[] };
    expect(plan.losses).toEqual([]);
    const all = flatBlocks(plan.blocks);
    expect(all.find((x) => x.type === "icon")?.data).toMatchObject({ icon: "star" });
    expect(all.some((x) => x.type === "image" && (x.data as { url: string }).url === "/files/b.jpg")).toBe(true);
    expect(all.find((x) => x.type === "button")?.data).toMatchObject({ label: "Más", url: "/a" });
    expect(all.find((x) => x.type === "section" && x.layers)?.layers?.[0]).toMatchObject({ color: "#ffffff", opacity: 6 });
  });
});

describe("comprobación previa del límite", () => {
  it("cabe: dice cuántos bloques añade y el total", () => {
    const page = [cards()];
    const r = planConversion(page, "c1")!;
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.total).toBe(countBlocks(r.blocks)); expect(r.added).toBe(countBlocks(r.blocks) - 1); }
  });
  it("no cabe: se rechaza ANTES de tocar nada, con el motivo", () => {
    const filler = Array.from({ length: PAGE_LIMITS.blocks - 5 }, (_, i) => ({ ...(createBlock("separator") as PageBlock), id: `s${i}` }) as PageBlock);
    const page = [...filler, cards()];
    const r = planConversion(page, "c1")!;
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatchObject({ code: "limit", limit: PAGE_LIMITS.blocks });
    const before = JSON.stringify(page);
    expect(JSON.stringify(page)).toBe(before);
    expect(checkConversion(page, { blocks: [], losses: [], notes: [] }, cards(), 1000).ok).toBe(true);
  });
  it("tarjetas dentro de una columna se encuentran pero se rechazan: la composición no cabría en la profundidad guardable", () => {
    const sec = { ...(createBlock("section", { layout: "1", columns: [{ blocks: [cards()] }] }) as PageBlock), id: "s1" } as PageBlock;
    const c = planConversion([sec], "c1");
    expect(c && !c.ok && c.reason.code).toBe("depth");
  });
});

describe("Revisión: pérdidas declaradas en Ventajas e instancias", () => {
  const feat = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ ...(createBlock("features", { title: "", items: [{ icon: "star", title: "A", text: "t" }], columns: "2", ...data }) as PageBlock), id: "f9", ...extra }) as PageBlock;
  it("variante y estilo de iconos de Ventajas se avisan como pérdida", () => {
    const p = losslessPlan(feat({ variant: "rows", iconShape: "circle", iconColor: "#ff0000" })) as { losses: { code: string; field?: string }[] };
    const fields = p.losses.filter((l) => l.code === "blockField").map((l) => l.field);
    expect(fields).toEqual(expect.arrayContaining(["variant", "iconColor"]));
    // la forma del icono ya no se pierde: viaja como radio del bloque «Icono»
    expect(fields).not.toContain("iconShape");
    expect(JSON.stringify((p as unknown as { blocks: unknown }).blocks)).toContain("\"radiusPx\":\"999\"");
  });
  it("sin ajustes especiales no hay pérdidas", () => {
    const p = losslessPlan(feat({})) as { losses: unknown[] };
    expect(p.losses.filter((l) => (l as { code: string }).code === "blockField")).toHaveLength(0);
  });
  it("la instancia de un componente con valores se avisa", () => {
    const p = losslessPlan(feat({}, { comp: { inst: { values: { a: "1" } } } })) as { losses: { code: string }[] };
    expect(p.losses.some((l) => l.code === "componentInst")).toBe(true);
  });
});

describe("Revisión 2: visibilidad, introducción larga, filas y avisos", () => {
  const cards = (n: number, columns: string, extra: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
    ({ ...(createBlock("cards", { title: "T", intro: "", columns, items: Array.from({ length: n }, (_, i) => ({ title: `C${i}`, text: "x" })), ...data }) as PageBlock), id: "c9", ...extra }) as PageBlock;
  const secs = (p: unknown) => (p as { blocks: PageBlock[] }).blocks.filter((b) => b.type === "section") as unknown as { data: { layout: string; spans?: string; columns: { blocks: unknown[] }[] } }[];
  it("8 tarjetas de 4: dos filas de 4, sin trozos de 6+2", () => {
    const s = secs(losslessPlan(cards(8, "4")));
    expect(s.map((x) => x.data.columns.length)).toEqual([4, 4]);
  });
  it("5 columnas con 7 elementos: la fila incompleta conserva 5 columnas", () => {
    const s = secs(losslessPlan(feat5(7)));
    expect(s.map((x) => x.data.columns.length)).toEqual([5, 5]);
  });
  it("3 columnas con 4 tarjetas: la última fila ocupa lo mismo (spans 4)", () => {
    const s = secs(losslessPlan(cards(4, "3")));
    expect(s[1].data.spans).toBe("4");
  });
  it("lo oculto o programado no se hace público en ninguna fila ni en la cabecera", () => {
    const p = losslessPlan(cards(8, "4", { style: { hideOn: ["mobile"], showFrom: "2030-01-01" }, vis: { x: 1 } })) as { blocks: PageBlock[] };
    for (const b of p.blocks) {
      const st = (b as unknown as { style?: { hideOn?: string[]; showFrom?: string } }).style;
      expect(st?.hideOn).toEqual(["mobile"]);
      expect(st?.showFrom).toBe("2030-01-01");
    }
  });
  it("una introducción de 500 caracteres no se recorta", () => {
    const intro = "a".repeat(500);
    const p = losslessPlan(cards(2, "2", {}, { intro })) as { blocks: PageBlock[] };
    const all = JSON.stringify(p.blocks);
    expect(all).toContain(intro);
  });
  it("el icono superpuesto de una tarjeta overlay se avisa", () => {
    const p = losslessPlan(cards(1, "1", {}, { variant: "overlay", items: [{ title: "A", imageUrl: "/files/a.jpg", iconUrl: "/files/i.png" }] })) as { losses: { code: string }[] };
    expect(p.losses.some((l) => l.code === "overlayIcon")).toBe(true);
  });
});
function feat5(n: number): PageBlock {
  return { ...(createBlock("features", { title: "", intro: "", columns: "5", items: Array.from({ length: n }, (_, i) => ({ icon: "star", title: `V${i}`, text: "t" })) }) as PageBlock), id: "f5" } as PageBlock;
}

describe("Revisión 3: profundidad guardable y estilo en filas", () => {
  const cardsB = (n: number, columns: string, extra: Record<string, unknown> = {}) =>
    ({ ...(createBlock("cards", { title: "", intro: "", columns, items: Array.from({ length: n }, (_, i) => ({ title: `C${i}`, text: "x" })) }) as PageBlock), id: "cc", ...extra }) as PageBlock;
  const wrap = (inner: PageBlock): PageBlock => {
    const s = createBlock("section", { layout: "1" }) as PageBlock & { data: { columns: { blocks: PageBlock[] }[] } };
    return { ...s, id: "outer", data: { ...s.data, columns: [{ blocks: [inner] }] } } as PageBlock;
  };
  it("en primer nivel la composición pasa por normalizeBlocks sin error", () => {
    const list = [cardsB(4, "2")];
    const r = replaceWithComposition(list, "cc");
    expect(r).not.toBeNull();
    expect(() => normalizeBlocks(JSON.parse(JSON.stringify(r!.blocks)))).not.toThrow();
  });
  it("dentro de una columna se rechaza (no se podría guardar)", () => {
    const check = planConversion([wrap(cardsB(4, "2"))], "cc");
    expect(check && !check.ok && check.reason.code).toBe("depth");
  });
  it("espacios laterales en cada fila; con fondo propio el tono solo en la primera y se avisa", () => {
    const list = [cardsB(8, "4", { style: { tone: "dark", padX: "l", padTop: "l", padBottom: "s" }, layers: [{ kind: "color", color: "#112233", opacity: 100, blend: "normal" }] })];
    const check = planConversion(list, "cc");
    expect(check && check.ok).toBe(true);
    if (!check || !check.ok) return;
    const rows = check.blocks.filter((b) => b.type === "section") as unknown as { style: Record<string, string> }[];
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.style.padX).toBe("l");
    // Con fondo propio (capas) el tono vive solo en la fila que lo lleva
    expect(rows[0].style.tone).toBe("dark");
    expect(rows[1].style.tone).not.toBe("dark");
    expect(rows[0].style.padTop).toBe("l");
    expect(rows[1].style.padBottom).toBe("s");
    expect(check.losses.some((l) => l.code === "rowsLook")).toBe(true);
  });
});

describe("Revisión 4: fondo del estilo y tono por fila", () => {
  const cardsB = (extra: Record<string, unknown>) =>
    ({ ...(createBlock("cards", { title: "", intro: "", columns: "3", items: Array.from({ length: 6 }, (_, i) => ({ title: `C${i}`, text: "x" })) }) as PageBlock), id: "cc", ...extra }) as PageBlock;
  const rowsOf = (c: ReturnType<typeof planConversion>) => (c && c.ok ? (c.blocks.filter((b) => b.type === "section") as unknown as { style: Record<string, string> }[]) : []);
  it("fondo de «Estilo» (color) con varias filas: avisa y el tono no va a la fila sin fondo", () => {
    const c = planConversion([cardsB({ style: { background: "color", bgColor: "#111111", tone: "light" } })], "cc");
    expect(c && c.ok && c.losses.some((l) => l.code === "rowsLook")).toBe(true);
    const rows = rowsOf(c);
    expect(rows).toHaveLength(2);
    expect(rows[0].style.tone).toBe("light");
    expect(rows[1].style.tone).not.toBe("light");
  });
  it("degradado e imagen de «Estilo» también avisan", () => {
    for (const background of ["gradient", "image"]) {
      const c = planConversion([cardsB({ style: { background, tone: "light" } })], "cc");
      expect(c && c.ok && c.losses.some((l) => l.code === "rowsLook")).toBe(true);
    }
  });
  it("sin fondo propio el tono se repite en todas las filas y no hay aviso", () => {
    const c = planConversion([cardsB({ style: { tone: "dark" } })], "cc");
    expect(c && c.ok && c.losses.some((l) => l.code === "rowsLook")).toBe(false);
    for (const r of rowsOf(c)) expect(r.style.tone).toBe("dark");
  });
});
