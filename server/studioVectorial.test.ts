import { describe, expect, it } from "vitest";
import { normalizeVector, safePath, connectorGeometry, effectiveVecStyle, connectorTargets } from "../shared/studio/vector";
import { linkedBlockIds } from "../shared/studio/sectionLinks";

const h = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$|^[a-z-]+$/i.test(v) };

describe("ES-040 vectorial", () => {
  it("saneado: descarta basura y limita", () => {
    expect(normalizeVector(null, h)).toBeUndefined();
    expect(normalizeVector({ shapes: [{ kind: "nope" }] }, h)).toBeUndefined();
    const v = normalizeVector({ shapes: [{ id: "a", kind: "rect", x: 10, y: 10, w: 20, h: 20, style: { stroke: "#112233", width: 3, dash: "dashed" } }], connectors: [{ id: "c", from: "x", to: "y", curve: "elbow", arrow: "end" }] }, h);
    expect(v?.shapes?.[0].kind).toBe("rect");
    expect(v?.connectors?.[0]).toMatchObject({ from: "x", to: "y", curve: "elbow", arrow: "end" });
  });
  it("trazado seguro", () => {
    expect(safePath("M10 80 C 30 10, 70 10, 90 80")).toBeTruthy();
    expect(safePath("M0 0 <script>")).toBeUndefined();
    expect(safePath("javascript:alert(1)")).toBeUndefined();
    expect(safePath("L10 10")).toBeUndefined();
  });
  it("geometría de conectores sigue a los elementos", () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    const g1 = connectorGeometry(a, { x: 100, y: 0, w: 10, h: 10 }, {});
    const g2 = connectorGeometry(a, { x: 100, y: 50, w: 10, h: 10 }, {});
    expect(g1.d).not.toBe(g2.d);
    expect(g1.start.x).toBeCloseTo(10);
    expect(g1.end.x).toBeCloseTo(100);
  });
  it("estilo por estado", () => {
    const base = { stroke: "#111111", width: 2 };
    const r = [{ key: "sel", is: "1", style: { stroke: "#ff0000" } }];
    expect(effectiveVecStyle(base, r, { sel: "1" }).stroke).toBe("#ff0000");
    expect(effectiveVecStyle(base, r, { sel: "0" }).stroke).toBe("#111111");
  });
  it("destinos de conectores", () => {
    expect(connectorTargets({ vec: { connectors: [{ id: "c", from: "a", to: "b" }] } } as never)).toEqual(["a", "b"]);
    expect(typeof linkedBlockIds).toBe("function");
  });
});
