/** ES-010: espaciado exacto por lado y dispositivo, opcional, acotado y sin CSS libre. */
import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockDeviceCss } from "../shared/studio/responsive";
import { copySpaceToAll, normalizeSpace, normalizeSpaceValue, setSpaceSide, spaceCss } from "../shared/studio/spacing";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { content: "<p>Hola</p>" }, ...extra });

describe("espaciado de precisión (ES-010)", () => {
  it("valida unidad y límites; los rellenos no admiten negativos y los márgenes solo uno pequeño", () => {
    expect(normalizeSpaceValue("pt", { v: -10, u: "px" })).toEqual({ v: 0, u: "px" });
    expect(normalizeSpaceValue("mt", { v: -500, u: "px" })).toEqual({ v: -120, u: "px" });
    expect(normalizeSpaceValue("mt", { v: -5, u: "%" })).toEqual({ v: 0, u: "%" });
    expect(normalizeSpaceValue("pl", { v: 9999, u: "vw" })).toEqual({ v: 50, u: "vw" });
    expect(normalizeSpaceValue("pt", { v: 12.345, u: "rem" })).toEqual({ v: 12.35, u: "rem" });
    expect(normalizeSpaceValue("pt", { v: 5, u: "calc(1px)" })).toBeNull();
    expect(normalizeSpaceValue("pt", { v: "5; background:url(x)", u: "px" })).toBeNull();
    expect(normalizeSpaceValue("pt", NaN)).toBeNull();
  });
  it("descarta lo desconocido y no guarda nada si no queda nada", () => {
    expect(normalizeSpace(undefined)).toBeUndefined();
    expect(normalizeSpace({ desktop: { zz: { v: 1, u: "px" } } })).toBeUndefined();
    expect(normalizeSpace({ desktop: { pt: { v: 24, u: "px" } }, hack: { pt: { v: 1, u: "px" } } })).toEqual({ desktop: { pt: { v: 24, u: "px" } } });
  });
  it("el CSS sale solo de números y unidades de la lista, por dispositivo", () => {
    const css = spaceCss({ mobile: { pt: { v: 24, u: "px" }, ml: { v: -8, u: "px" } } }, '[data-qr="b1"]');
    expect(css).toContain("@media");
    expect(css).toContain("padding-top:24px!important");
    expect(css).toContain("margin-left:-8px!important");
    expect(spaceCss(undefined, '[data-qr="b1"]')).toBe("");
  });
  it("sin espaciado propio la hoja del bloque no cambia (páginas existentes idénticas)", () => {
    expect(blockDeviceCss(text() as any)).toBe("");
    expect(blockDeviceCss(text({ space: { desktop: { pb: { v: 40, u: "px" } } } }) as any)).toContain("padding-bottom:40px!important");
  });
  it("el servidor conserva el espaciado válido, recorta el inválido y no guarda la propiedad vacía", () => {
    const [ok] = normalizeBlocks([text({ space: { tablet: { mt: { v: 16, u: "rem" }, pt: { v: -3, u: "px" } }, desktop: { pt: { v: 1, u: "evil" } } } })]) as any[];
    expect(ok.space).toEqual({ tablet: { mt: { v: 16, u: "rem" }, pt: { v: 0, u: "px" } } });
    const [none] = normalizeBlocks([text({ space: { desktop: {} } })]) as any[];
    expect("space" in none).toBe(false);
  });
  it("editar un lado, quitarlo y aplicar a todos los tamaños", () => {
    let s = setSpaceSide(undefined, "mobile", "pt", { v: 10, u: "px" });
    expect(s).toEqual({ mobile: { pt: { v: 10, u: "px" } } });
    expect(copySpaceToAll(s, "mobile")).toEqual({ desktop: { pt: { v: 10, u: "px" } }, tablet: { pt: { v: 10, u: "px" } }, mobile: { pt: { v: 10, u: "px" } } });
    s = setSpaceSide(s, "mobile", "pt", undefined);
    expect(s).toBeUndefined();
  });
});
