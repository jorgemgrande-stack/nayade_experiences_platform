import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "../server/_core/pageBlocks";
import { BLOCK_LABEL_MAX, cleanBlockLabel } from "../shared/pageBlocks";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", body: "x" }, ...extra });

describe("ES-029 nombre propio de un bloque en el árbol", () => {
  it("limpia etiquetas, espacios y longitud; vacío = sin nombre", () => {
    expect(cleanBlockLabel("  <b>Mi   portada</b> ")).toBe("b Mi portada /b");
    expect(cleanBlockLabel("x".repeat(200))).toHaveLength(BLOCK_LABEL_MAX);
    expect(cleanBlockLabel("   ")).toBeUndefined();
    expect(cleanBlockLabel(42)).toBeUndefined();
  });
  it("se conserva al normalizar y nunca contiene marcado", () => {
    const [b] = normalizeBlocks([text({ label: "Portada <script>alert(1)</script>" })]);
    expect(b.label).toBeDefined();
    expect(b.label).not.toMatch(/[<>]/);
  });
  it("los bloques sin nombre no cambian", () => {
    const [b] = normalizeBlocks([text()]);
    expect("label" in b).toBe(false);
  });
});
