import { describe, expect, it } from "vitest";
import { measureRows, widthLimit, type RawMeasures } from "../shared/studio/measures";

const base: RawMeasures = { width: 600.4, height: 200, padding: [16, 16, 16, 16], margin: [0, 0, 0, 0], fontSize: 16, lineHeight: 24, fontWeight: "400", maxWidth: "none", position: "relative", display: "block", parentWidth: 600 };
describe("ES-030 medidas", () => {
  it("filas legibles y lados iguales juntos", () => {
    const r = measureRows(base);
    expect(r[0]).toEqual({ label: "Tamaño visible", value: "600 × 200 px" });
    expect(r[1]!.value).toBe("16 px");
    expect(measureRows({ ...base, padding: [8, 16, 8, 16] })[1]!.value).toBe("8 · 16 · 8 · 16 px");
    expect(r.some((x) => x.label === "Ancho máximo")).toBe(false);
  });
  it("explica el límite de ancho", () => {
    expect(widthLimit(base)).toBeNull();
    expect(widthLimit({ ...base, maxWidth: "720px" })).toBe("max");
    expect(widthLimit({ ...base, width: 300 })).toBe("parent");
  });
});
