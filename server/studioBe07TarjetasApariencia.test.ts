import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { applyOps } from "../shared/studio/agentOps";
import { itemAppearanceStyle, itemTextAdvice, normalizeItemAppearance } from "../shared/studio/itemAppearance";

const H = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v), safeUrl: (v: unknown) => (typeof v === "string" && v.startsWith("/") ? v : "") };

const GRAD = { layers: [{ kind: "gradient", color: "#112233", color2: "#445566", angle: 90, opacity: 100, blend: "normal" }], text: "light" };
const IMG = { layers: [{ kind: "image", url: "/uploads/a.jpg", fit: "cover", position: "center", opacity: 100, blend: "normal" }, { kind: "color", color: "#000000", opacity: 55, blend: "normal" }], look: { radius: { tl: 24, tr: 24, br: 24, bl: 24 }, border: { top: { w: 2, style: "solid", color: "#ffffff" } } }, text: "light" };

function cards3(): PageBlock {
  const b = createBlock("cards") as PageBlock & { data: { items: Array<Record<string, unknown>> } };
  b.data.items = [{ ...b.data.items[0], app: GRAD }, { ...b.data.items[1], app: IMG }, { ...b.data.items[2] }];
  return { ...b, id: "c1" } as PageBlock;
}
const itemsOf = (b: PageBlock) => (b.data as unknown as { items: Array<{ app?: unknown }> }).items;

describe("BE-07 apariencia propia por tarjeta", () => {
  it("el normalizador descarta basura y acota", () => {
    expect(normalizeItemAppearance("x", H)).toBeUndefined();
    expect(normalizeItemAppearance({ layers: [{ kind: "color", color: "red;background:url(x)", opacity: 50, blend: "normal" }], look: { fill: { kind: "solid", color: "#ffffff" } }, text: "pink", hack: 1 }, H)).toBeUndefined();
    const n = normalizeItemAppearance({ ...IMG, look: { opacity: 500, radius: { tl: 9999 }, shadows: [{ x: 0, y: 4, blur: 10, spread: 0, color: "#000000", alpha: 30 }], fill: { kind: "solid", color: "#ffffff" } }, layers: [...IMG.layers, { kind: "image", url: "javascript:alert(1)" }] }, H)!;
    expect(n.layers).toHaveLength(2);
    expect(n.look).toEqual({ opacity: 100, radius: { tl: 240 }, shadows: [expect.objectContaining({ blur: 10 })] });
    expect((n.look as Record<string, unknown>).fill).toBeUndefined();
  });

  it("herencia: sin app no cambia nada en los datos guardados", () => {
    const b = createBlock("cards");
    const [out] = normalizeBlocks([b]);
    expect(itemsOf(out).every((i) => !("app" in i))).toBe(true);
    expect(JSON.stringify(normalizeBlocks([out]))).toBe(JSON.stringify([out]));
  });

  it("cada tarjeta conserva la suya (3 apariencias distintas) tras normalizar dos veces", () => {
    const once = normalizeBlocks([cards3()]);
    const twice = normalizeBlocks(once);
    const it = itemsOf(twice[0]);
    expect((it[0].app as { layers: Array<{ kind: string }> }).layers[0].kind).toBe("gradient");
    expect((it[1].app as { layers: unknown[] }).layers).toHaveLength(2);
    expect(it[2].app).toBeUndefined();
    expect(twice).toEqual(once);
  });

  it("ida y vuelta por la base de datos (guardar, cerrar, reabrir)", () => {
    const [b] = normalizeBlocks([cards3()]);
    const back = rowToBlock({ ...blockToRowData(b), type: b.type });
    expect(itemsOf(normalizeBlocks([back])[0])).toEqual(itemsOf(b));
  });

  it("features, pricing, testimonials y stats también la admiten", () => {
    for (const [type, key] of [["features", "items"], ["pricing", "plans"], ["testimonials", "items"], ["stats", "items"]] as const) {
      const b = createBlock(type) as unknown as { data: Record<string, Array<Record<string, unknown>>> };
      b.data[key][0] = { ...b.data[key][0], app: GRAD };
      const [out] = normalizeBlocks([b as unknown as PageBlock]);
      const list = (out.data as unknown as Record<string, Array<{ app?: unknown }>>)[key];
      expect(list[0].app, type).toBeTruthy();
      expect(list[list.length - 1].app, type).toBeUndefined();
    }
  });

  it("estilo en línea por tarjeta: la 3ª no lleva nada", () => {
    const [b] = normalizeBlocks([cards3()]);
    const it = itemsOf(b) as Array<{ app?: Parameters<typeof itemAppearanceStyle>[0] }>;
    expect(itemAppearanceStyle(it[0].app)).toMatchObject({ color: "#ffffff", "--foreground": "#ffffff" });
    expect(itemAppearanceStyle(it[1].app)).toMatchObject({ borderTopLeftRadius: "24px", borderTop: "2px solid #ffffff" });
    expect(itemAppearanceStyle(it[2].app)).toEqual({});
  });

  it("contraste: solo se mide lo medible", () => {
    expect(itemTextAdvice(GRAD as never).status).toBe("ok");
    expect(itemTextAdvice({ layers: [{ kind: "color", color: "#ffffcc", opacity: 100, blend: "normal" }], text: "light" } as never).status).toBe("low");
    expect(itemTextAdvice(IMG as never).status).toBe("unknown");
    expect(itemTextAdvice({ layers: [{ kind: "color", color: "primary", opacity: 100, blend: "normal" }], text: "light" } as never).status).toBe("unknown");
    expect(itemTextAdvice({ text: "light" } as never).status).toBe("unknown");
  });

  it("un agente (ES-049) puede escribirla con «datos.items» y queda normalizada", () => {
    const base = normalizeBlocks([createBlock("cards") as PageBlock]);
    const items = itemsOf(base[0]).map((i, n) => ({ ...i, ...(n === 1 ? { app: IMG } : {}) }));
    const r = applyOps(base, [{ op: "modificar", id: base[0].id, cambios: { datos: { items } } } as never], 100);
    const out = normalizeBlocks(r.blocks);
    expect(itemsOf(out[0])[1].app).toBeTruthy();
    expect(itemsOf(out[0])[0].app).toBeUndefined();
  });
});
