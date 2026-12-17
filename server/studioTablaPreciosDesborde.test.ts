/**
 * ST-07 / I-06: en tableta, «Consúltanos» (precio de texto) necesita 186 px y la columna da 174: desborda 15 px sin
 * barra horizontal. El precio baja de tamaño en tableta y puede partirse en último recurso; no se oculta con overflow.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../client/src/components/site/PageBlocksView.tsx", import.meta.url), "utf8");

describe("tabla de precios sin desborde", () => {
  it("el precio se adapta al ancho de la columna", () => {
    const line = src.split("\n").find((l) => l.includes("plans.${i}.priceAnnual")) ?? "";
    expect(line).toContain("text-2xl");
    expect(line).toContain("lg:text-3xl");
    expect(line).toContain("[overflow-wrap:anywhere]");
    expect(line).not.toContain("overflow-hidden");
  });
});
