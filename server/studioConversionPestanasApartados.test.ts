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
    const selector = sections[0] as PageBlock & { data: { spans?: string } };
    expect(selector.data.spans).toBe("2-2");
    const panel = sections[1] as unknown as { style: Record<string, string>; interact: { react: unknown[] } };
    expect(panel.style).toMatchObject({ border: "thin", radius: "l", shadow: "s" });
    expect(panel.interact.react.length).toBeGreaterThan(0);
    const saved = normalizeBlocks(JSON.parse(JSON.stringify(comp)));
    expect(saved.length).toBe(comp.length);
    expect(flat(saved).filter((b) => b.type === "button")).toHaveLength(2);
  });

  it("pestañas: avisa de lo que no tiene equivalente en vez de perderlo en silencio", () => {
    const t = withId(createBlock("tabs", { items: [{ label: "A", title: "A", text: "x" }], layout: "side", numbered: "on", transition: "fade" } as never) as PageBlock, "t2");
    const r = planConversion([t], "t2");
    expect(r && r.ok).toBe(true);
    if (r && r.ok) expect(r.losses.map((l) => l.field)).toEqual(expect.arrayContaining(["layout", "numbered", "transition"]));
  });

  it("apartados: cada uno se pliega y la primera abierta se mantiene", () => {
    const acc = withId(createBlock("accordion", { title: "Preguntas", items: [{ title: "P1", text: "R1" }, { title: "P2", text: "R2" }], firstOpen: "on" } as never) as PageBlock, "a1");
    const comp = toComposition(acc)!;
    const rows = comp.filter((b) => b.type === "section") as unknown as Array<{ style: Record<string, string>; data: { columns: Array<{ blocks: Array<{ interact?: { on?: Array<{ do: Array<{ value: string; value2: string }> }>; react?: Array<{ is: string }> } }> }> } }>;
    expect(rows).toHaveLength(2);
    expect(rows[0].style.border).toBe("thin");
    const [h0, b0] = rows[0].data.columns[0].blocks;
    expect(h0.interact!.on![0].do[0]).toMatchObject({ value: "c", value2: "o" });
    expect(b0.interact!.react!.map((r) => r.is)).toEqual(["c"]);
    const [h1, b1] = rows[1].data.columns[0].blocks;
    expect(h1.interact!.on![0].do[0]).toMatchObject({ value: "o", value2: "c" });
    expect(b1.interact!.react!.map((r) => r.is)).toEqual(["", "c"]);
  });
});
