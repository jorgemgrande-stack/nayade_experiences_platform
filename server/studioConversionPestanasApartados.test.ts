import { effectiveBlock } from "../shared/studio/interactions";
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

  it("pestañas: titular centrado, selector a la izquierda y paneles con aspecto de tarjeta", () => {
    const comp = toComposition(tabs)!;
    const head = comp[0] as PageBlock & { data: { align: string; title: string } };
    expect(head.type).toBe("heading");
    expect(head.data.align).toBe("center");
    const sections = comp.filter((b) => b.type === "section");
    // selector: texto pulsable por pestaña, con la línea de la seleccionada editable en «Apariencia»
    const selectors = flat(sections.slice(0, 1)).filter((b) => b.type === "text") as unknown as Array<{ look: any; interact: any; typo: any }>;
    expect(selectors).toHaveLength(2);
    expect(selectors[0].look.base.border.bottom).toMatchObject({ w: 2, alpha: 0 });
    expect(selectors[1].interact.react).toEqual([{ key: expect.any(String), is: "1", typo: { body: { color: "foreground" } }, look: { base: { border: { bottom: { w: 2, style: "solid", color: "primary", alpha: 99 } } } } }]);
    const panel = sections[1] as unknown as { interact: { react: unknown[] }; data: any };
    expect(panel.data.columns[0].blocks[0].style).toMatchObject({ border: "thin", radius: "m", shadow: "s" });
    expect(panel.interact.react.length).toBeGreaterThan(0);
    const saved = normalizeBlocks(JSON.parse(JSON.stringify(comp)));
    expect(saved.length).toBe(comp.length);
    // lo que hace funcionar las pestañas sobrevive al guardado
    const kept = flat(saved).filter((b) => b.type === "text" && (b as { interact?: { on?: unknown[] } }).interact?.on?.length) as unknown as Array<{ look: any; interact: any }>;
    expect(kept).toHaveLength(2);
    expect(kept[0].interact.react[0].typo.body.color).toBe("foreground");
    expect(kept[0].interact.react[0].look.base.border.bottom.color).toBe("primary");
    // tras guardar, la pestaña activa sigue teniendo opacidad propia (si no, hereda la 0 de la base y no se ve)
    expect(effectiveBlock(kept[0] as never, {}).look).toMatchObject({ base: { border: { bottom: { color: "primary", alpha: 99 } } } });
  });

  it("pestañas: avisa de lo que no tiene equivalente en vez de perderlo en silencio", () => {
    const t = withId(createBlock("tabs", { items: [{ label: "A", title: "A", text: "x" }], layout: "side", numbered: "on", transition: "fade" } as never) as PageBlock, "t2");
    const r = planConversion([t], "t2");
    expect(r && r.ok).toBe(true);
    if (r && r.ok) expect(r.losses.map((l) => l.field)).toEqual(expect.arrayContaining(["layout", "numbered", "transition"]));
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
    expect(rows[0].style.border).toBe("thin");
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
