/** ST-08: «Automático» por defecto solo en altas nuevas; lo existente no cambia. */
import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { BUTTON_BLOCK_TYPES, DEFAULT_BLOCK_STYLE, PAGE_TEMPLATES, createBlock, templateBlocks, type PageBlock } from "../shared/pageBlocks";

const flat = (bs: PageBlock[]): PageBlock[] => bs.flatMap((b) => {
  const cols = (b.data as { columns?: unknown }).columns;
  return [b, ...(Array.isArray(cols) ? cols.flatMap((c: { blocks: PageBlock[] }) => flat(c.blocks)) : [])];
});
const styleAfterSave = (b: PageBlock) => normalizeBlocks([JSON.parse(JSON.stringify(b))])[0].style;

describe("contraste: altas nuevas frente a configuración existente", () => {
  it("un bloque con botones recién añadido sale con texto «Automático» y se conserva al guardar", () => {
    for (const t of ["cta", "hero", "button"] as const) {
      expect(createBlock(t).style).toMatchObject({ btnText: "auto" });
      expect(styleAfterSave(createBlock(t))).toMatchObject({ btnText: "auto" });
    }
  });
  it("un bloque sin botones recién añadido no lleva diseño propio", () => {
    for (const t of ["text", "separator", "faq", "image"] as const) expect(createBlock(t).style).toBeUndefined();
  });
  it("un bloque ya guardado sin ese campo sigue en «Sin cambios» (no se toca lo existente)", () => {
    const existing = { id: "a1", type: "cta", data: { ...createBlock("cta").data } };
    expect(normalizeBlocks([existing])[0].style).toBeUndefined();
    expect(normalizeBlocks([{ ...existing, style: { ...DEFAULT_BLOCK_STYLE } }])[0].style).toBeUndefined();
  });
  it("un valor existente elegido por una persona se respeta tal cual", () => {
    for (const v of ["light", "dark"] as const)
      expect(normalizeBlocks([{ id: "a2", type: "cta", data: createBlock("cta").data, style: { ...DEFAULT_BLOCK_STYLE, btnText: v } }])[0].style).toMatchObject({ btnText: v });
  });
  it("la persona puede volver a «Sin cambios» en un bloque nuevo", () => {
    const b = createBlock("cta");
    expect(styleAfterSave({ ...b, style: { ...b.style!, btnText: "keep" } } as PageBlock)).toBeUndefined();
  });
  it("el valor de serie global no cambia (las marcas y páginas existentes siguen igual)", () => {
    expect(DEFAULT_BLOCK_STYLE.btnText).toBe("keep");
  });
  it("las plantillas de página nuevas aplican «Automático» a los bloques con botones, también si llevan diseño propio", () => {
    const all = PAGE_TEMPLATES.flatMap((p) => flat(templateBlocks(p.key, "Prueba")));
    const withButtons = all.filter((b) => BUTTON_BLOCK_TYPES.includes(b.type));
    expect(withButtons.length).toBeGreaterThan(0);
    for (const b of withButtons) expect(b.style?.btnText, b.type).toBe("auto");
    for (const b of all.filter((x) => !BUTTON_BLOCK_TYPES.includes(x.type))) expect(b.style?.btnText ?? "keep", b.type).toBe("keep");
  });
});
