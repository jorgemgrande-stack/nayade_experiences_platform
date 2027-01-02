import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs, numberStyle } from "../client/src/components/site/ExtraBlocks";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const base = createBlock("tabs").data;
const html = (extra: object) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, numbered: "on", ...extra } as typeof base }));

describe("número con color propio y señal de pestaña activa", () => {
  it("sin configurar no cambia nada", () => {
    expect(html({})).not.toContain("lucide-arrow-right");
    expect(html({})).not.toContain("background-color:#");
  });

  it("pinta la flecha solo en la pestaña activa y el color solo donde se eligió", () => {
    const out = html({ activeMark: "arrow", items: base.items.map((t, i) => (i === 0 ? { ...t, numberColor: "#facc15" } : t)) });
    // Se reserva el hueco en todas para que nada salte al cambiar; solo la activa la enseña
    expect(out.match(/lucide-arrow-right/g)).toHaveLength(base.items.length);
    expect(out.match(/lucide-arrow-right[^"]*invisible/g)).toHaveLength(base.items.length - 1);
    expect(out).toContain("background-color:#facc15");
  });

  it("elige el texto legible sobre el color y descarta lo que no sea un color", () => {
    expect(numberStyle("#facc15", true)?.color).toBe("#000000");
    expect(numberStyle("#1d4ed8", true)?.color).toBe("#ffffff");
    expect(numberStyle("url(x)", true)).toBeUndefined();
    expect(numberStyle(undefined, false)).toBeUndefined();
  });

  it("050: degradado en la activa y medidas propias del número", () => {
    expect(numberStyle("#facc15", true, "#1d4ed8")?.backgroundImage).toBe("linear-gradient(135deg,#facc15,#1d4ed8)");
    expect(numberStyle("#facc15", false, "#1d4ed8")?.backgroundImage).toBeUndefined();
    expect(numberStyle("#facc15", true, "url(x)")?.backgroundImage).toBeUndefined();
    const out = html({ numberSize: "38", numberRadius: "12" });
    expect(out).toContain("width:38px;height:38px;border-radius:12px");
    const block = createBlock("tabs");
    const data = { ...block.data, numbered: "on", numberSize: "38", items: block.data.items.map((t) => ({ ...t, numberColor2: "#1d4ed8" })) };
    const [saved] = normalizeBlocks([{ ...block, data }]) as unknown as Array<{ data: { numberSize?: string; items: Array<{ numberColor2?: string }> } }>;
    expect(saved.data.numberSize).toBe("38");
    expect(saved.data.items[0].numberColor2).toBe("#1d4ed8");
  });

  it("el servidor conserva las dos opciones al guardar", () => {
    const block = createBlock("tabs");
    const data = { ...block.data, activeMark: "arrow", items: block.data.items.map((t) => ({ ...t, numberColor: "#facc15" })) };
    const [saved] = normalizeBlocks([{ ...block, data }]) as unknown as Array<{ data: { activeMark?: string; items: Array<{ numberColor?: string }> } }>;
    expect(saved.data.activeMark).toBe("arrow");
    expect(saved.data.items[0].numberColor).toBe("#facc15");
  });
});
