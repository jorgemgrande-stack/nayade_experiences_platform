import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { toComposition, planConversion } from "../shared/studio/componentComposition";

const withId = (b: PageBlock, id: string): PageBlock => ({ ...b, id }) as PageBlock;
const flat = (l: PageBlock[]): PageBlock[] => l.flatMap((b) => [b, ...(b.type === "section" ? b.data.columns.flatMap((c) => flat(c.blocks)) : [])]);

describe("conversión sin pérdidas de Pestañas y Apartados", () => {
  const tabs = withId(createBlock("tabs", { title: "Cómo funciona", intro: "Introducción", items: [
    { label: "Uno", title: "Uno", text: "Texto uno", bullets: "a\nb" },
    { label: "Dos", title: "Dos", text: "Texto dos", bullets: "" },
  ] } as never) as PageBlock, "t1");

  it("pestañas: una sección «Pestañas» con un contenedor por pestaña, titular centrado y paneles con aspecto de tarjeta", () => {
    const comp = toComposition(tabs)!;
    expect(comp).toHaveLength(1);
    const outer = comp[0] as unknown as { data: { composition: string; tabsPosition: string; columns: Array<{ blocks: Array<PageBlock & { style: Record<string, string>; data: { columns: Array<{ blocks: PageBlock[] }> } }> }> } };
    expect(outer.data).toMatchObject({ composition: "tabs", tabsPosition: "top" });
    const [head, ...panels] = outer.data.columns[0].blocks;
    expect(head.type).toBe("heading");
    expect((head.data as unknown as { align: string }).align).toBe("center");
    expect(panels).toHaveLength(2);
    expect(panels[0].style).toMatchObject({ border: "thin", radius: "m", shadow: "s" });
    // el primer bloque de cada contenedor es la pestaña
    expect(panels.map((p) => (p.data.columns[0].blocks[0].data as { html: string }).html)).toEqual(["<p>Uno</p>", "<p>Dos</p>"]);
    const saved = normalizeBlocks(JSON.parse(JSON.stringify(comp)));
    expect(saved[0].data).toMatchObject({ composition: "tabs" });
    expect(flat(saved).length).toBe(flat(comp).length);
  });

  it("pestañas: avisa de lo que no tiene equivalente en vez de perderlo en silencio", () => {
    const t = withId(createBlock("tabs", { items: [{ label: "A", title: "A", text: "x" }], layout: "side", numbered: "on", transition: "fade" } as never) as PageBlock, "t2");
    const r = planConversion([t], "t2");
    expect(r && r.ok).toBe(true);
    if (r && r.ok) {
      expect(r.losses.map((l) => l.field)).toEqual(expect.arrayContaining(["transition"]));
      // la numeración ya tiene equivalente
      expect(r.losses.map((l) => l.field)).not.toContain("numbered");
      expect(r.blocks[0].data).toMatchObject({ tabsNumbered: "on" });
      // la posición lateral ya tiene equivalente
      expect(r.blocks[0].data).toMatchObject({ tabsPosition: "left" });
    }
  });

  it("apartados: una sección de desplegables con un contenedor por apartado y el primero abierto", () => {
    const acc = withId(createBlock("accordion", { title: "Preguntas", items: [{ title: "P1", text: "R1" }, { title: "P2", text: "R2" }], firstOpen: "on" } as never) as PageBlock, "a1");
    const comp = toComposition(acc)!;
    expect(comp).toHaveLength(1);
    const outer = comp[0] as unknown as { data: { composition: string; discFirstOpen?: string; columns: Array<{ blocks: Array<PageBlock & { style: Record<string, string>; data: { columns: Array<{ blocks: PageBlock[] }> } }> }> } };
    expect(outer.data).toMatchObject({ composition: "disclosure", discFirstOpen: "on" });
    const [head, ...rows] = outer.data.columns[0].blocks;
    expect(head.type).toBe("heading");
    expect(rows).toHaveLength(2);
    // «Marco de la lista» de serie (una tarjeta con separadores), en «Apariencia» de cada apartado
    expect((rows[0] as unknown as { look: { base: { border: Record<string, unknown> } } }).look.base.border).toHaveProperty("top");
    for (const row of rows) {
      expect(row.data.columns[0].blocks.map((b) => b.type)).toEqual(["heading", "text"]);
      expect(row.data.columns[0].blocks[0]).toMatchObject({
        typo: { title: { fontSize: { v: 16, u: "px" }, lineHeight: { v: 24, u: "px" }, weight: 500 } },
      });
    }
    const custom = { ...acc, typo: { title: { weight: 650 } } } as PageBlock;
    const heads = flat(toComposition(custom)!).filter((b) => b.type === "heading" && ["P1", "P2"].includes((b.data as { title: string }).title));
    for (const h of heads) expect(h.typo?.title).toMatchObject({ weight: 650 });
  });
});
