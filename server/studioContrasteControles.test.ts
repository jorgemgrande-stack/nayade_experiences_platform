/** Controles de contraste opcionales (texto de botones, intensidad, aspecto sobrio) y sus avisos. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { normalizeBlocks } from "./_core/pageBlocks";
import { DEFAULT_BLOCK_STYLE, isDefaultStyle } from "../shared/pageBlocks";
import { DARK_TEXT, LIGHT_TEXT, MIN_TEXT_CONTRAST, bestTextColor, contrastRatio, darkenToReach, mixOver } from "../shared/studio/contrast";

const styleOf = (style: Record<string, unknown>) => normalizeBlocks([{ id: "a1", type: "text", data: { title: "", html: "<p>Hola</p>", align: "left" }, style }])[0].style;
const read = (p: string) => fs.readFileSync(path.join(__dirname, p), "utf8");

describe("contraste opcional", () => {
  it("de serie no cambia nada y no se guarda (marcas y páginas existentes intactas)", () => {
    expect(DEFAULT_BLOCK_STYLE).toMatchObject({ btnText: "keep", textStrength: "keep", btnLook: "keep" });
    expect(isDefaultStyle(DEFAULT_BLOCK_STYLE)).toBe(true);
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE })).toBeUndefined();
  });
  it("guarda las elecciones y descarta lo que no está en la lista", () => {
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE, btnText: "auto", textStrength: "90", btnLook: "sober" })).toMatchObject({ btnText: "auto", textStrength: "90", btnLook: "sober" });
    expect(styleOf({ ...DEFAULT_BLOCK_STYLE, btnText: "neon", textStrength: "5", btnLook: "x" })).toBeUndefined();
  });
  it("texto automático: elige el de más contraste", () => {
    expect(bestTextColor("#ff3035")).toBe(DARK_TEXT);
    expect(bestTextColor("#d0161c")).toBe(LIGHT_TEXT);
    expect(bestTextColor("#ffffff")).toBe(DARK_TEXT);
    expect(bestTextColor("rojo")).toBe(LIGHT_TEXT);
  });
  it("el caso real de la auditoría: blanco sobre #ff3035 = 3,67; oscuro sobre #ff3035 supera 4,5", () => {
    expect(contrastRatio(LIGHT_TEXT, "#ff3035")!).toBeCloseTo(3.67, 1);
    expect(contrastRatio(DARK_TEXT, "#ff3035")!).toBeGreaterThan(MIN_TEXT_CONTRAST);
  });
  it("la sugerencia de acento más oscuro llega al mínimo con el mismo tono y no toca lo que ya cumple", () => {
    const d = darkenToReach("#ff3035")!;
    expect(contrastRatio(LIGHT_TEXT, d)!).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(d).not.toBe("#ff3035");
    expect(darkenToReach("#d0161c")).toBeNull();
    expect(darkenToReach("nada")).toBeNull();
  });
  it("intensidad: el texto al 80 % sobre su fondo da menos contraste que al 100 %", () => {
    const full = contrastRatio(mixOver("#ffffff", "#d0161c", 100)!, "#d0161c")!;
    const soft = contrastRatio(mixOver("#ffffff", "#d0161c", 80)!, "#d0161c")!;
    expect(soft).toBeLessThan(full);
    expect(soft).toBeCloseTo(4.04, 0);
  });
  it("el render solo añade variables con la opción activa; sobrio y automático son opt-in", () => {
    const v = read("../client/src/components/site/PageBlocksView.tsx");
    expect(v).toContain('if (s.btnText === "light") contrastVars["--primary-foreground"] = LIGHT_TEXT;');
    expect(v).toContain('if (s.textStrength !== "keep")');
    expect(v).toContain("bg.inner || sober || autoText ?");
    expect(read("../client/src/index.css")).toContain(".studio-sober [data-slot=\"button\"]");
  });
  it("controles con alemán", () => {
    const i = read("../client/src/components/admin/studio/Inspector.tsx");
    expect(i).toContain('tx("Contraste de botones y texto")');
    expect(read("../shared/i18n/studioLabels/paridad.ts")).toContain('"Contraste de botones y texto"');
  });
});
