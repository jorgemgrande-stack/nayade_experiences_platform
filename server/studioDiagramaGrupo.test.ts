import { describe, expect, it } from "vitest";
import { groupStep, ixChoice, type IxRule } from "../shared/studio/interactions";
import { iconPartSelectors, partLookCss } from "../shared/studio/partLooks";

const rule = (on: IxRule["on"], action: IxRule["do"][number]): IxRule => ({ id: "r", on, do: [action] });

describe("045: diagrama con ratón, teclado, foco y toque", () => {
  it("«Elegir pestaña» y «Poner estado» forman un grupo de elección", () => {
    expect(ixChoice([rule("click", { kind: "selectTab", target: "t1", index: 2 })])).toEqual({ key: "tab:t1", value: "2", initial: "0" });
    expect(ixChoice([rule("click", { kind: "setState", key: "nodo", value: "a" })])).toEqual({ key: "nodo", value: "a" });
    expect(ixChoice([rule("hoverIn", { kind: "setState", key: "nodo", value: "a" })])).toBeNull();
    expect(ixChoice([rule("click", { kind: "selectTab", target: "t1", step: "next" })])).toBeNull();
  });
  it("flechas, Inicio y Fin recorren el grupo dando la vuelta", () => {
    expect(groupStep("ArrowRight", 6, 7)).toBe(0);
    expect(groupStep("ArrowUp", 0, 7)).toBe(6);
    expect(groupStep("Home", 3, 7)).toBe(0);
    expect(groupStep("End", 3, 7)).toBe(6);
    expect(groupStep("Tab", 3, 7)).toBeNull();
    expect(groupStep("ArrowRight", 0, 1)).toBeNull();
  });
  it("el estilo «Con foco» del recuadro llega al nodo pulsable que lo envuelve", () => {
    const out = partLookCss({ icon: { focus: { outline: { w: 3, color: "#a855f7" } } } }, iconPartSelectors("i1"));
    expect(out).toContain(':root :focus-visible [data-icon-look="i1"] [data-pl="icon"]');
    expect(out).toContain(':root [data-ix-block]:focus-visible:has([data-icon-look="i1"]){outline:none}');
  });
});
