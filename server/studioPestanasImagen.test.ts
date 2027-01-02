import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs } from "../client/src/components/site/ExtraBlocks";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const base = createBlock("tabs").data;
const own = "/files/0123456789abcdefghjkmnpqrs/captura.png";
const html = (url: string, data: object = {}) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, ...data, items: [{ ...base.items[0], imageUrl: url }] } as typeof base }));

describe("037/038: capturas de Pestañas", () => {
  it("la foto propia lleva variantes y tamaños; la ajena queda como estaba", () => {
    const out = html(own);
    expect(out).toMatch(/srcSet="[^"]*w=2400/i);
    expect(out).toContain("sizes=");
    expect(html("https://otra.example/x.png")).not.toMatch(/srcset/i);
  });

  it("solo con proporción elegida reserva medidas", () => {
    expect(html(own)).not.toContain("aspect-ratio");
    const out = html(own, { imageRatio: "16-10" });
    expect(out).toContain('width="1600"');
    expect(out).toContain('height="1000"');
    expect(out).toContain("aspect-ratio:1600 / 1000");
  });

  it("el servidor guarda la proporción solo si se elige", () => {
    const block = createBlock("tabs");
    const save = (data: object) => (normalizeBlocks([{ ...block, data: { ...block.data, ...data } }]) as unknown as Array<{ data: object }>)[0].data;
    expect(save({ imageRatio: "16-10" })).toHaveProperty("imageRatio", "16-10");
    expect(save({ imageRatio: "auto" })).not.toHaveProperty("imageRatio");
  });
});
