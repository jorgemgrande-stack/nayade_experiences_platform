import { describe, expect, it } from "vitest";
import { headerCollapsed, neededHeaderWidth } from "../shared/headerFit";

describe("cabecera que no cabe", () => {
  const row = { left: 24, right: 990 };
  it("apunta el ancho necesario solo cuando el final se sale de la fila", () => {
    expect(neededHeaderWidth(0, row, 990)).toBe(0);
    expect(neededHeaderWidth(0, row, 1059)).toBe(1035);
    expect(neededHeaderWidth(1035, row, 900)).toBe(1035);
  });
  it("se pliega mientras haya menos sitio del necesario y vuelve cuando cabe", () => {
    expect(headerCollapsed(1035, 966)).toBe(true);
    expect(headerCollapsed(1035, 1035)).toBe(false);
    expect(headerCollapsed(0, 320)).toBe(false);
  });
});
