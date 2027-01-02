import { describe, expect, it } from "vitest";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const save = (data: object) => {
  const block = createBlock("icon");
  return (normalizeBlocks([{ ...block, data: { ...block.data, ...data } }]) as unknown as Array<{ data: object }>)[0].data;
};

describe("039/046: colores y disposición del bloque Icono", () => {
  it("sin elegirlos no se guarda nada nuevo", () => {
    const data = save({ layout: "stack", layoutMobile: "auto", boxColor: "" });
    for (const k of ["layout", "layoutTablet", "layoutMobile", "glyphColor", "boxColor", "boxColor2"]) expect(data).not.toHaveProperty(k);
  });
  it("guarda lo elegido y descarta lo que no es un color", () => {
    const data = save({ layout: "row", layoutMobile: "stack", glyphColor: "#FFFFFF", boxColor: "#7c3aed", boxColor2: "url(x)" });
    expect(data).toMatchObject({ layout: "row", layoutMobile: "stack", glyphColor: "#ffffff", boxColor: "#7c3aed" });
    expect(data).not.toHaveProperty("boxColor2");
  });
});
