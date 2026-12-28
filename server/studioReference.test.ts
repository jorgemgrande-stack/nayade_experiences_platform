import { describe, expect, it } from "vitest";
import { clampRefOpacity, parseGuides, refFileProblem, REF_MAX_BYTES } from "../shared/studio/reference";

describe("ES-031 referencia", () => {
  it("guías: enteros dentro del lienzo, sin repetidos y ordenadas", () => {
    expect(parseGuides("640, 120 640;9999;-5;abc;1.5", 1280)).toEqual([120, 640]);
    expect(parseGuides("", 1280)).toEqual([]);
    expect(parseGuides(Array.from({ length: 30 }, (_, i) => i).join(","), 100)).toHaveLength(12);
  });
  it("opacidad acotada", () => {
    expect(clampRefOpacity(2)).toBe(0.95);
    expect(clampRefOpacity(0)).toBe(0.05);
    expect(clampRefOpacity(NaN)).toBe(0.5);
  });
  it("archivo: solo ráster y con tope de peso", () => {
    expect(refFileProblem({ type: "image/png", size: 10 })).toBeNull();
    expect(refFileProblem({ type: "image/svg+xml", size: 10 })).toBe("type");
    expect(refFileProblem({ type: "application/pdf", size: 10 })).toBe("type");
    expect(refFileProblem({ type: "image/jpeg", size: REF_MAX_BYTES + 1 })).toBe("size");
  });
});
