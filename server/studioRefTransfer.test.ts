import { describe, expect, it } from "vitest";
import { applyTransfer, parseBoxShadow, transferItems } from "../shared/studio/refTransfer";
import type { RefElement } from "../shared/studio/refAnalysis";
import type { PageBlock } from "../shared/pageBlocks";

const el: RefElement = {
  tag: "h1", x: 0, y: 0, width: 420.4, height: 96,
  style: { color: "rgb(10, 20, 30)", backgroundColor: "rgb(250, 250, 240)", fontSize: "32px", fontWeight: "700", lineHeight: "40px", letterSpacing: "0.64px", paddingTop: "24px", paddingBottom: "24px", paddingLeft: "16px", paddingRight: "16px", marginTop: "-4px", marginBottom: "8px", borderRadius: "12px 12px 0px 0px", boxShadow: "rgba(0, 0, 0, 0.2) 0px 4px 12px 0px" },
};
const block = { id: "b1", type: "text", data: { title: "t", body: "b" } } as unknown as PageBlock;
const ids = (list: ReturnType<typeof transferItems>) => list.map((i) => i.id);

describe("ES-048 traslado de propiedades a Studio", () => {
  it("propone colores, medidas, espaciado, radio, sombra y tipografía con antes y después", () => {
    const items = transferItems(el, block, "desktop");
    expect(ids(items)).toEqual(expect.arrayContaining(["color:textColor", "color:background", "size:w", "size:h", "space:pt", "space:pl", "space:mb", "radius", "shadow", "type:size", "type:weight", "type:line", "type:spacing"]));
    expect(ids(items)).not.toContain("space:mt");
    const w = items.find((i) => i.id === "size:w")!;
    expect([w.before, w.after]).toEqual(["–", "420px"]);
    expect(items.find((i) => i.id === "type:line")!.after).toBe("1.25");
    expect(items.find((i) => i.id === "type:spacing")!.after).toBe("0.02em");
  });
  it("no cambia nada hasta aplicar y lo aplicado pasa por los normalizadores", () => {
    const items = transferItems(el, block, "tablet");
    expect(block).toEqual({ id: "b1", type: "text", data: { title: "t", body: "b" } });
    const next = applyTransfer(block, items) as unknown as Record<string, any>;
    expect(next.box.tablet.w).toEqual({ kind: "len", len: { v: 420, u: "px" } });
    expect(next.space.tablet.pt).toEqual({ v: 24, u: "px" });
    expect(next.space.tablet.mt).toBeUndefined();
    expect(next.look.tablet.radius).toEqual({ tl: 12, tr: 12, br: 0, bl: 0 });
    expect(next.look.tablet.shadows[0]).toMatchObject({ x: 0, y: 4, blur: 12, color: "#000000", alpha: 20 });
    expect(next.typo.all.tablet.fontSize).toEqual({ v: 32, u: "px" });
    expect(next.typo.all.tablet.weight).toBe(700);
    expect(next.style).toMatchObject({ background: "color", bgColor: "#fafaf0", textColor: "#0a141e" });
  });
  it("en escritorio va al ajuste base y se pueden trasladar solo algunos", () => {
    const only = transferItems(el, block, "desktop").filter((i) => i.id === "type:size" || i.id === "radius");
    const next = applyTransfer(block, only) as unknown as Record<string, any>;
    expect(next.typo.all.fontSize).toEqual({ v: 32, u: "px" });
    expect(next.look.base.radius.tl).toBe(12);
    expect(next.box).toBeUndefined();
  });
  it("sombras: varias, inset, sin sombra y basura", () => {
    expect(parseBoxShadow("none")).toBeNull();
    expect(parseBoxShadow("rgb(0, 0, 255) 2px 3px 4px 1px inset, rgba(0, 0, 0, 0.5) 0px 0px 1px 0px")).toMatchObject({ x: 2, y: 3, blur: 4, spread: 1, color: "#0000ff", alpha: 100, inset: true });
    expect(parseBoxShadow("url(x) 1px")).toBeNull();
  });
});
