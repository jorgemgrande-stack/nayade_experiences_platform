/** Textos largos (opcional por bloque): lo ya publicado no cambia; solo parte palabras si la persona lo activa. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { normalizeBlocks } from "./_core/pageBlocks";
import { DEFAULT_BLOCK_STYLE, isDefaultStyle } from "../shared/pageBlocks";

const styleOf = (style: Record<string, unknown>) => normalizeBlocks([{ id: "a1", type: "text", data: { title: "", html: "<p>Hola</p>", align: "left" }, style }])[0].style;
const read = (p: string) => fs.readFileSync(path.join(__dirname, p), "utf8");

describe("textos largos opcionales", () => {
  it("por defecto está apagado y no se guarda: las páginas existentes no cambian", () => {
    expect(DEFAULT_BLOCK_STYLE.longText).toBe("off");
    expect(isDefaultStyle(DEFAULT_BLOCK_STYLE)).toBe(true);
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE })).toBeUndefined();
  });
  it("se guarda al activarlo y cualquier otro valor vuelve a apagado", () => {
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE, longText: "wrap" })).toMatchObject({ longText: "wrap" });
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE, longText: "truncate" })).toBeUndefined();
  });
  it("la clase solo se pone con la opción activa y la regla CSS está acotada a ella", () => {
    expect(read("../client/src/components/site/PageBlocksView.tsx")).toContain('s.longText === "wrap" && "studio-wrap"');
    const css = read("../client/src/index.css");
    expect(css).toContain(".studio-wrap :is([data-slot=\"button\"]");
    expect(css).not.toMatch(/text-overflow:\s*ellipsis[^}]*studio-wrap|studio-wrap[^}]*text-overflow/);
  });
  it("el control del inspector existe y tiene su alemán", () => {
    expect(read("../client/src/components/admin/studio/Inspector.tsx")).toContain('tx("Partir en botones y pestañas")');
    expect(read("../shared/i18n/studioLabels/paridad.ts")).toContain('"Partir en botones y pestañas"');
  });
});
