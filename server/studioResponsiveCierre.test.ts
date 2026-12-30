import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BREAKPOINTS, hideCss, mediaFor, normalizeBreakpoints, setActiveBreakpoints } from "../shared/studio/siteBreakpoints";
import { DEVICE_MEDIA, blockDeviceCss, setDeviceValue } from "../shared/studio/responsive";
import { overlapIssues } from "../shared/studio/responsiveAv";
import { SCALE_FACTORS, listGroups, scaleGroup } from "../shared/studio/groupScale";
import { deviceForWidth } from "../shared/studio/previewWidth";
import type { PageBlock } from "../shared/pageBlocks";

afterEach(() => setActiveBreakpoints(DEFAULT_BREAKPOINTS));

const text = (id: string, extra: Record<string, unknown> = {}): PageBlock => ({ id, type: "text", data: { title: "T", body: "B" }, ...extra } as unknown as PageBlock);

describe("ES-047 puntos de ruptura del sitio", () => {
  it("sin ajuste, los cortes y el CSS son exactamente los de siempre", () => {
    expect(DEVICE_MEDIA.desktop).toBe("(min-width:1024px)");
    expect(DEVICE_MEDIA.tablet).toBe("(min-width:768px) and (max-width:1023.98px)");
    expect(DEVICE_MEDIA.mobile).toBe("(max-width:767.98px)");
    const b = setDeviceValue(text("a1"), "headingSize", "mobile", "s");
    expect(blockDeviceCss(b)).toContain("@media (max-width:767.98px)");
  });
  it("lista cerrada: fuera de lista o incoherente vuelve a los de siempre", () => {
    expect(normalizeBreakpoints({ tablet: 600, desktop: 1024 })).toEqual(DEFAULT_BREAKPOINTS);
    expect(normalizeBreakpoints({ tablet: 1024, desktop: 768 })).toEqual(DEFAULT_BREAKPOINTS);
    expect(normalizeBreakpoints({ tablet: 1024, desktop: 1024 })).toEqual(DEFAULT_BREAKPOINTS);
    expect(normalizeBreakpoints("no es json")).toEqual(DEFAULT_BREAKPOINTS);
    expect(normalizeBreakpoints('{"tablet":430,"desktop":1366}')).toEqual({ tablet: 430, desktop: 1366 });
    expect(normalizeBreakpoints(null)).toEqual(DEFAULT_BREAKPOINTS);
  });
  it("con cortes propios cambian el CSS generado (espaciado y tipografía) y el dispositivo del ancho", () => {
    setActiveBreakpoints({ tablet: 430, desktop: 1366 });
    expect(DEVICE_MEDIA.mobile).toBe("(max-width:429.98px)");
    expect(DEVICE_MEDIA.tablet).toBe("(min-width:430px) and (max-width:1365.98px)");
    expect(DEVICE_MEDIA.desktop).toBe("(min-width:1366px)");
    expect(blockDeviceCss(setDeviceValue(text("a1"), "headingSize", "mobile", "s"))).toContain("@media (max-width:429.98px)");
    expect(deviceForWidth(429)).toBe("mobile");
    expect(deviceForWidth(430)).toBe("tablet");
    expect(deviceForWidth(1366)).toBe("desktop");
  });
  it("visibilidad por dispositivo con CSS propio", () => {
    const css = hideCss(["mobile", "desktop"], ['[data-qr="a1"]'], { tablet: 430, desktop: 1366 });
    expect(css).toContain(`@media ${mediaFor("mobile", { tablet: 430, desktop: 1366 })}{[data-qr="a1"]{display:none!important}}`);
    expect(css).toContain("(min-width:1366px)");
    expect(css).not.toContain("tablet");
    expect(hideCss([], ["x"])).toBe("");
  });
});

describe("ES-047 solapamientos", () => {
  const r = (blockId: string, left: number, top: number, right: number, bottom: number, ancestors: string[] = []) => ({ blockId, left, top, right, bottom, ancestors });
  it("detecta dos bloques que se pisan y no cuenta los que se tocan ni los anidados", () => {
    const out = overlapIssues([r("a", 0, 0, 400, 300), r("b", 0, 250, 400, 600), r("c", 0, 600, 400, 800), r("d", 10, 10, 100, 100, ["a"])], [], 390);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ blockId: "a", other: "b", kind: "overlap", intent: "error", by: 50 });
  });
  it("marcado como intencionado en cualquiera de los dos", () => {
    const out = overlapIssues([r("a", 0, 0, 400, 300), r("b", 0, 100, 400, 600)], ["b"], 390);
    expect(out[0].intent).toBe("marked");
  });
});

describe("ES-047 escalado proporcional de conjuntos", () => {
  const g = { id: "g1", name: "Cabecera" };
  const mk = (id: string, group?: typeof g) => text(id, { ...(group ? { group } : {}), space: { mobile: { pt: { v: 20, u: "px" }, pb: { v: 4, u: "%" } } }, box: { mobile: { w: { kind: "len", len: { v: 300, u: "px" } }, h: { kind: "kw", kw: "auto" } } } });
  it("escala px y deja % y palabras clave; solo el dispositivo y el conjunto indicados", () => {
    const blocks = [mk("a", g), mk("b", g), mk("c")];
    const r = scaleGroup(blocks, "g1", "mobile", 150);
    expect(r.touched).toBe(2);
    const a = r.blocks[0] as unknown as { space: { mobile: { pt: { v: number }; pb: { v: number; u: string } } }; box: { mobile: { w: { len: { v: number } }; h: { kw: string } } } };
    expect(a.space.mobile.pt.v).toBe(30);
    expect(a.space.mobile.pb).toEqual({ v: 4, u: "%" });
    expect(a.box.mobile.w.len.v).toBe(450);
    expect(a.box.mobile.h.kw).toBe("auto");
    expect(r.blocks[2]).toBe(blocks[2]);
  });
  it("sin medidas fijas en ese dispositivo o con factor fuera de lista no cambia nada", () => {
    const blocks = [mk("a", g)];
    expect(scaleGroup(blocks, "g1", "desktop", 150).blocks).toBe(blocks);
    expect(scaleGroup(blocks, "g1", "mobile", 137).blocks).toBe(blocks);
    expect(SCALE_FACTORS).toContain(90);
  });
  it("lista los conjuntos de la página", () => {
    expect(listGroups([mk("a", g), mk("b", g), mk("c")])).toEqual([{ id: "g1", name: "Cabecera", count: 2 }]);
  });
});

import { CHROME_MEDIA } from "../shared/studio/chromeAdvanced";
import { whatsappHidden } from "../shared/whatsappButton";
describe("ES-047 el resto de CSS y lógica de dispositivo sigue los cortes del sitio", () => {
  it("cabecera/pie avanzados y botón de WhatsApp", () => {
    expect(CHROME_MEDIA.mobile).toBe("(max-width:767.98px)");
    setActiveBreakpoints({ tablet: 430, desktop: 1366 });
    expect(CHROME_MEDIA.mobile).toBe("(max-width:429.98px)");
    expect(CHROME_MEDIA.desktop).toBe("(min-width:1366px)");
    const box = { left: 0, top: 0, right: 10, bottom: 10 } as never;
    expect(whatsappHidden(box, [box], 500)).toBe(false);
    expect(whatsappHidden(box, [box], 400)).toBe(true);
  });
});
