import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * La barra superior del panel desbordaba 21 px a 320 px (medido: scrollWidth 341 / 320) porque el título reservaba 6,5 rem
 * fijos junto a los iconos de acción, que no encogen. Por debajo de `sm` el título cede hasta 4,5 rem; desde `sm` conserva 6,5 rem.
 */
describe("barra superior del panel en móvil estrecho (320 px)", () => {
  const src = readFileSync("client/src/components/AdminLayout.tsx", "utf8");
  it("el título reserva menos espacio por debajo de sm y lo mantiene desde sm", () => {
    expect(src).toContain("min-w-[4.5rem] sm:min-w-[6.5rem]");
    expect(src).not.toMatch(/text-foreground min-w-\[6\.5rem\] flex-1/);
  });
  it("las acciones siguen sin encoger y el título sigue partiéndose en hasta dos líneas", () => {
    expect(src).toContain("ml-auto flex items-center gap-0.5 sm:gap-2 xl:gap-3 shrink-0");
    expect(src).toContain("line-clamp-2 sm:line-clamp-1");
  });
});
