import { describe, it, expect } from "vitest";
import { dialogWidthClass } from "../client/src/components/ui/dialog";

describe("ancho de los diálogos", () => {
  it("los anchos amplios sin prefijo se aplican desde sm", () => {
    expect(dialogWidthClass("max-w-3xl max-h-[90vh] overflow-y-auto")).toBe("sm:max-w-3xl max-h-[90vh] overflow-y-auto");
    expect(dialogWidthClass("p-0 max-w-2xl")).toBe("p-0 sm:max-w-2xl");
    expect(dialogWidthClass("max-w-xl")).toBe("sm:max-w-xl");
  });
  it("los compactos y los que ya usan sm: no cambian", () => {
    for (const c of ["max-w-md", "max-w-sm", "max-w-lg", "sm:max-w-2xl", "md:max-w-3xl", "w-[min(92vw,40rem)]", ""]) expect(dialogWidthClass(c)).toBe(c);
    expect(dialogWidthClass(undefined)).toBeUndefined();
  });
  it("no toca clases que solo contienen ese texto", () => {
    expect(dialogWidthClass("min-max-w-2xl max-w-2xlx")).toBe("min-max-w-2xl max-w-2xlx");
  });
});
