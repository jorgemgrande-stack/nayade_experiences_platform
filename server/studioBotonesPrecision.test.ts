import { describe, expect, it } from "vitest";
import { buttonPrecisionCss, normalizeButtonPrecision, setBxSpec, touchTargetWarnings } from "../shared/studio/buttonPrecision";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const bxFull = {
  icon: "star",
  devices: {
    desktop: { w: { kind: "len", len: { v: 240, u: "px" } }, h: { kind: "kw", kw: "fit-content" }, pad: { t: { v: 12, u: "px" }, l: { v: 1.5, u: "rem" } }, radius: { pill: true }, border: { w: { t: 2, b: 0 }, style: "dashed", color: "#112233" }, fontSize: { v: 18, u: "px" }, weight: 700, tracking: 0.05, align: "space-between", icon: { side: "after", size: 20, gap: 10 } },
    mobile: { minH: { kind: "len", len: { v: 48, u: "px" } }, group: { gapX: { v: 8, u: "px" }, dir: "column", equal: true, distribute: "center", wrap: true } },
  },
  states: { hover: { bg: "#ffffff", shadow: "m", scale: 1.04 }, focus: { outline: 3, outlineOffset: 2, border: "primary" }, disabled: { opacity: 0.5 }, active: { scale: 0.97 } },
};

describe("ES-045 botones de precisión", () => {
  it("sanea: listas cerradas, números acotados y sin CSS libre", () => {
    const bx = normalizeButtonPrecision({
      icon: "star;}", devices: { desktop: { pad: { t: { v: 9999, u: "px" }, r: { v: -4, u: "px" }, b: { v: 3, u: "vw" } }, border: { style: "evil", color: "red;}", w: { t: 99 } }, weight: 1450, tracking: 9, fontSize: { v: 4000, u: "px" }, w: { kind: "len", len: { v: 10, u: "px;}" } } } },
      states: { hover: { bg: "url(x)", color: "#ABCDEF", opacity: 7, scale: 5 }, bogus: { bg: "#000000" } },
    });
    expect(bx).toEqual({ devices: { desktop: { pad: { t: { v: 200, u: "px" }, r: { v: 0, u: "px" } }, border: { w: { t: 20 } }, tracking: 0.5 } }, states: { hover: { color: "#abcdef", opacity: 1, scale: 1.1 } } });
    expect(normalizeButtonPrecision({})).toBeUndefined();
    expect(normalizeButtonPrecision("x")).toBeUndefined();
  });

  it("genera CSS acotado al bloque con !important, por dispositivo, con hover solo con puntero y foco visible", () => {
    const bx = normalizeButtonPrecision(bxFull)!;
    const css = buttonPrecisionCss({ id: "abc-1", type: "button", data: { bx } });
    expect(css).toContain('@media (min-width:1024px){[data-qr="abc-1"] [data-bx-btn]{');
    expect(css).toContain("width:240px!important");
    expect(css).toContain("height:fit-content!important");
    expect(css).toContain("padding-top:12px!important");
    expect(css).toContain("padding-left:1.5rem!important");
    expect(css).toContain("border-radius:9999px!important");
    expect(css).toContain("border-top-width:2px!important");
    expect(css).toContain("border-style:dashed!important");
    expect(css).toContain("flex-direction:row-reverse!important");
    expect(css).toContain('[data-bx-icon]{width:20px!important;height:20px!important');
    expect(css).toContain("@media (hover:hover) and (pointer:fine){");
    expect(css).toContain(":focus-visible{border-color:var(--primary)!important;outline:3px solid var(--primary)!important;outline-offset:2px!important}");
    expect(css).toContain(":is(:disabled,[aria-disabled=\"true\"]){opacity:0.5!important}");
    expect(css).toContain('[data-bx-grp]{display:flex!important;flex-direction:column!important;flex-wrap:wrap!important;column-gap:8px!important;justify-content:center!important;align-items:stretch!important}');
    expect(css).toContain("prefers-reduced-motion:no-preference");
    // nada que no salga de las listas
    expect(css).not.toMatch(/[<>;]\s*[<>]|url\(|expression/);
  });

  it("sin bx no hay CSS y un id inseguro se descarta", () => {
    expect(buttonPrecisionCss({ id: "a", type: "button", data: { label: "x" } })).toBe("");
    expect(buttonPrecisionCss({ id: 'a"]{}', type: "button", data: { bx: bxFull } })).toBe("");
    expect(buttonPrecisionCss({ id: "a", type: "text", data: { bx: bxFull } })).toBe("");
  });

  it("avisa del objetivo táctil menor de 44 px solo cuando es seguro", () => {
    expect(touchTargetWarnings(normalizeButtonPrecision({ devices: { mobile: { h: { kind: "len", len: { v: 36, u: "px" } } } } }))).toEqual([{ device: "mobile", axis: "alto", px: 36 }]);
    expect(touchTargetWarnings(normalizeButtonPrecision({ devices: { mobile: { h: { kind: "len", len: { v: 36, u: "px" } }, minH: { kind: "len", len: { v: 44, u: "px" } } } } }))).toEqual([]);
    expect(touchTargetWarnings(normalizeButtonPrecision({ devices: { desktop: { h: { kind: "len", len: { v: 3, u: "rem" } } } } }))).toEqual([]);
    expect(touchTargetWarnings(normalizeButtonPrecision({ devices: { tablet: { pad: { t: { v: 2, u: "px" }, b: { v: 2, u: "px" } } } } }))).toEqual([{ device: "tablet", axis: "alto", px: 28 }]);
    expect(touchTargetWarnings(undefined)).toEqual([]);
  });

  it("setBxSpec quita lo vacío", () => {
    const bx = setBxSpec(undefined, "mobile", { weight: 600 });
    expect(bx).toEqual({ devices: { mobile: { weight: 600 } } });
    expect(setBxSpec(bx, "mobile", undefined)).toBeUndefined();
  });

  it("el servidor guarda bx en button y button_group, hace ida y vuelta y no toca los botones existentes", () => {
    const blocks = normalizeBlocks([
      { id: "b1", type: "button", data: { label: "Hola", url: "/x", variant: "outline", align: "left", bx: bxFull } },
      { id: "b2", type: "button", data: { label: "Viejo", url: "/y", variant: "primary", align: "center" } },
      { id: "g1", type: "button_group", data: { align: "center", items: [{ label: "A", url: "/a", variant: "primary" }], bx: { devices: { desktop: { group: { gapX: { v: 4, u: "px" } } } } } } },
      { id: "g2", type: "button_group", data: { align: "left", items: [{ label: "A", url: "/a", variant: "outline" }] } },
    ]) as Array<{ id: string; type: string; data: Record<string, unknown> }>;
    expect(blocks[0].data.bx).toEqual(normalizeButtonPrecision(bxFull));
    expect("bx" in blocks[1].data).toBe(false);
    expect(blocks[1].data).toEqual({ label: "Viejo", url: "/y", variant: "primary", align: "center" });
    expect((blocks[2].data.bx as { devices: object }).devices).toEqual({ desktop: { group: { gapX: { v: 4, u: "px" } } } });
    expect("bx" in blocks[3].data).toBe(false);
    for (const b of blocks) {
      const back = rowToBlock({ ...blockToRowData(b as never), type: b.type }) as { data: unknown };
      expect(back.data).toEqual(b.data);
      expect(normalizeBlocks([back])[0]).toEqual(b);
    }
  });
});

describe("BE-34: grosor preciso en botones", () => {
  it("admite 650 y redondea; fuera de 100–900 se descarta", () => {
    expect(setBxSpec(undefined, "mobile", { weight: 650 })).toEqual({ devices: { mobile: { weight: 650 } } });
    expect(setBxSpec(undefined, "mobile", { weight: 649.6 })).toEqual({ devices: { mobile: { weight: 650 } } });
    expect(setBxSpec(undefined, "mobile", { weight: 1000 })).toBeUndefined();
  });
});

import { readFileSync as readSrc } from "node:fs";
describe("BE-34: el campo de grosor se puede teclear carácter a carácter", () => {
  const src = readSrc("client/src/components/admin/studio/ButtonPrecisionEditor.tsx", "utf8").replace(/\r\n/g, "\n");
  const body = src.slice(src.indexOf("export function WeightField"), src.indexOf("function StateFields("));
  it("onChange solo actualiza un borrador local; el valor se confirma en blur/Intro y se acota a 100–900", () => {
    expect(body).toContain("onChange={(e) => setDraft(e.target.value)}");
    expect(body).toContain("onBlur={commit}");
    expect(body).toContain('e.key === "Enter"');
    expect(body).toContain("Math.min(900, Math.max(100, n))");
    expect(body).not.toMatch(/onChange=\{[^}]*onCommit/);
  });
  it("el editor usa WeightField y no un input controlado directo", () => {
    expect(src).toContain("<WeightField");
    expect(src).not.toMatch(/-fw`\} type="number"/);
  });
});
