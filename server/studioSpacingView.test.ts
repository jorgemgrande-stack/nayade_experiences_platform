import { describe, expect, it } from "vitest";
import { spacingZones } from "../shared/studio/spacingView";

const b = { left: 100, top: 50, width: 400, height: 200, padding: [10, 20, 10, 20] as [number, number, number, number], margin: [30, 0, 30, 0] as [number, number, number, number] };
describe("ES-010 espacios", () => {
  it("dibuja margen fuera y relleno dentro, sin franjas vacías", () => {
    const z = spacingZones(b, 1);
    expect(z.filter((x) => x.kind === "margin")).toHaveLength(2); // solo arriba y abajo
    expect(z.filter((x) => x.kind === "padding")).toHaveLength(4);
    expect(z.find((x) => x.kind === "margin" && x.top === 20)).toMatchObject({ left: 100, width: 400, height: 30 });
    expect(z.find((x) => x.kind === "padding" && x.left === 100 && x.top === 60)).toMatchObject({ width: 20, height: 180 });
  });
  it("aplica el zoom y tolera valores negativos", () => {
    const z = spacingZones({ ...b, margin: [-10, 0, 0, 0] }, 0.5);
    expect(z.some((x) => x.kind === "margin")).toBe(false);
    expect(z.find((x) => x.kind === "padding")).toMatchObject({ left: 50, top: 25 });
  });
});
