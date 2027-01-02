import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { gridColumnSteps, lastRowCss } from "../shared/studio/lastRow";
import { overlaySpotStyle } from "../shared/studio/overlaySpot";

type B = { type: string; data: Record<string, unknown> };
const card = { imageUrl: "", imageAlt: "", title: "T", text: "x", buttonLabel: "", buttonUrl: "", iconUrl: "/media/i.png" };
const cards = (data: object) => (normalizeBlocks([{ id: "c1", type: "cards", data: { title: "", intro: "", layout: "grid", columns: "3", items: [card], ...data } }]) as B[])[0].data;

describe("056: icono en «Foto arriba»", () => {
  it("solo se guarda si se activa; las páginas anteriores no cambian", () => {
    expect("standardIcon" in cards({})).toBe(false);
    expect("standardIcon" in cards({ standardIcon: "auto" })).toBe(false);
    expect(cards({ standardIcon: "on" }).standardIcon).toBe("on");
    expect("standardIcon" in cards({ standardIcon: "x" })).toBe(false);
  });
});

describe("057/058: etiqueta, insignia e icono superpuestos", () => {
  it("sin posición propia no hay estilo ni datos nuevos", () => {
    expect(overlaySpotStyle(undefined)).toBeUndefined();
    expect(overlaySpotStyle("auto", "10", "10")).toBeUndefined();
    const d = cards({ iconPos: "auto", badgePos: "x;", iconX: "" });
    expect(["iconPos", "badgePos", "iconX"].filter((k) => k in d)).toEqual([]);
  });

  it("ancla y desplaza de forma independiente y acotada", () => {
    expect(overlaySpotStyle("tr")).toEqual({ position: "absolute", top: "0.75rem", right: "0.75rem" });
    expect(overlaySpotStyle("bc", "9999", "-4")).toEqual({ position: "absolute", bottom: "0.75rem", left: "50%", transform: "translate(calc(-50% + 400px), -4px)" });
    const d = cards({ iconPos: "bc", iconY: "40", badgePos: "br", statePos: "bl" });
    expect(d).toMatchObject({ iconPos: "bc", iconY: "40", badgePos: "br", statePos: "bl" });
  });
});

describe("071/070: selector de pestañas y píldoras", () => {
  const norm = (type: string, data: object) => (normalizeBlocks([{ id: "x1", type, data }]) as B[])[0].data;

  it("el estilo del selector solo se guarda si cambia el de siempre", () => {
    const items = [{ label: "A", text: "a" }];
    const old = norm("tabs", { title: "", items });
    expect("selectorStyle" in old || "selectorBarColor" in old).toBe(false);
    expect("selectorStyle" in norm("tabs", { title: "", items, selectorStyle: "underline" })).toBe(false);
    expect(norm("tabs", { title: "", items, selectorStyle: "segmented", selectorBarColor: "#AABBCC" })).toMatchObject({ selectorStyle: "segmented", selectorBarColor: "#aabbcc" });
  });

  it("Ventajas admite el diseño en píldoras", () => {
    const d = norm("features", { title: "", intro: "", columns: "3", variant: "pills", pillAlign: "center", items: [{ icon: "check", title: "Uno", text: "" }] });
    expect(d).toMatchObject({ variant: "pills", pillAlign: "center" });
  });
});

describe("060/061: medidas y borde por tarjeta", () => {
  it("se guardan acotadas y solo si dicen algo", () => {
    const one = (app: object) => (cards({ items: [{ ...card, app }] }).items as Array<{ app?: unknown }>)[0].app;
    expect(one({ box: {} })).toBeUndefined();
    expect(one({ box: { pad: 999, minH: 10, maxW: 300.4, x: 1 } })).toEqual({ box: { pad: 96, minH: 40, maxW: 300 } });
    expect(one({ look: { border: { top: { w: 2, style: "solid", color: "#000000", alpha: 40 } } } })).toEqual({ look: { border: { top: { w: 2, style: "solid", color: "#000000", alpha: 40 } } } });
  });
});

describe("063/064: enlace abajo y última fila", () => {
  it("sin elegirlo no hay CSS", () => {
    const steps = gridColumnSteps("3");
    expect(steps).toEqual([1, 2, 2, 3]);
    expect(lastRowCss("a", 5, steps, undefined)).toBe("");
    expect(lastRowCss("a", 5, steps, "start")).toBe("");
    expect("lastRow" in cards({ lastRow: "start" })).toBe(false);
  });

  it("centra o estira solo los tramos con fila incompleta", () => {
    const center = lastRowCss("a", 5, [1, 2, 2, 3], "center");
    expect(center).not.toContain("max-width:639px");
    expect(center).toContain("repeat(6,minmax(0,1fr))!important");
    expect(center).toContain(":nth-child(4){grid-column:2/span 2}");
    const stretch = lastRowCss("a", 5, [1, 2, 2, 3], "stretch");
    expect(stretch).toContain(":nth-child(n+4){grid-column:span 3}");
    expect(lastRowCss("a", 6, [1, 2, 2, 3], "center")).toBe("");
  });
});
