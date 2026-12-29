/** ES-047 responsive avanzado: herencia visible, desbordes clasificados, informe por anchos e ida y vuelta de «desborde intencionado». */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { applyToAll, blockDeviceCss, isOverflowOk, normalizeResponsive, setDeviceValue, setOverflowOk } from "../shared/studio/responsive";
import { CUSTOM_WIDTHS_MAX, PREVIEW_WIDTH_PRESETS, REPORT_WIDTHS, normalizeCustomWidths, reportWidths } from "../shared/studio/previewWidth";
import { causeOf, classifyOverflow, groupReport, intentionalIds, overflowMessage, ownSummary, valueOrigin, widthRange, type TaggedSample, type WidthReport } from "../shared/studio/responsiveAv";
import { STUDIO_DE_RESPONSIVE_AV } from "../shared/i18n/studioLabels/responsiveAv";
import { normalizeBlocks, readStoredBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const text = () => createBlock("text") as PageBlock;
const s = (o: Partial<TaggedSample>): TaggedSample => ({ blockId: "a", width: 300, left: 0, right: 300, scrollWidth: 300, scrolls: false, ...o });

describe("anchos de referencia", () => {
  it("incluye todas las referencias pedidas", () => {
    for (const w of [320, 375, 390, 430, 768, 1024, 1280, 1366, 1440, 1920, 2560]) expect(REPORT_WIDTHS as readonly number[]).toContain(w);
    expect(PREVIEW_WIDTH_PRESETS as readonly number[]).toContain(2560);
  });
  it("los anchos propios se sanean: sin repetidos, sin los de serie, acotados y ordenados", () => {
    expect(normalizeCustomWidths([500, "500", 320, 99999, "x", null, 610])).toEqual([500, 610]);
    expect(normalizeCustomWidths("no")).toEqual([]);
    expect(normalizeCustomWidths(Array.from({ length: 40 }, (_, i) => 281 + i)).length).toBe(CUSTOM_WIDTHS_MAX);
    expect(reportWidths([500])).toContain(500);
    expect(reportWidths([500, 500, 1280]).filter((w) => w === 1280).length).toBe(1);
  });
});

describe("herencia visible", () => {
  it("distingue valor propio, base y de serie, y qué otros dispositivos tienen el suyo", () => {
    let b = text();
    expect(valueOrigin(b, "textSize", "mobile").source).toBe("default");
    b = setDeviceValue(b, "textSize", "mobile", "s");
    b = setDeviceValue(b, "textSize", "tablet", "l");
    const m = valueOrigin(b, "textSize", "mobile");
    expect(m.source).toBe("own");
    expect(m.ownIn).toEqual(["tablet", "mobile"]);
    expect(valueOrigin(b, "textSize", "desktop").source).toBe("default");
    expect(ownSummary(b)).toEqual({ desktop: [], tablet: ["textSize"], mobile: ["textSize"] });
  });
  it("la base común se reconoce como heredada de la base", () => {
    const b = applyToAll(text(), "padTop", "l");
    expect(valueOrigin(b, "padTop", "mobile")).toMatchObject({ source: "base", value: "l" });
  });
  it("el ajuste móvil anterior (mobileAlign) se muestra como tal", () => {
    const b = { ...text(), style: { ...(text() as { style?: object }).style, mobileAlign: "left" } } as PageBlock;
    expect(valueOrigin(b, "align", "mobile").source).toBe("legacyMobile");
    expect(valueOrigin(b, "align", "desktop").source).not.toBe("legacyMobile");
  });
  it("rangos de ancho de cada dispositivo (cortes 767 / 1023)", () => {
    expect(widthRange(390)).toEqual({ device: "mobile", from: 0, to: 767 });
    expect(widthRange(768)).toEqual({ device: "tablet", from: 768, to: 1023 });
    expect(widthRange(1024)).toEqual({ device: "desktop", from: 1024, to: null });
  });
});

describe("desbordes clasificados", () => {
  it("un título que sobresale es un error con causa y propiedad probables, y recoge el ancho", () => {
    const r = classifyOverflow([s({ blockId: "x", right: 500, tag: "h2" })], 390, 500, [], 390);
    expect(r).toEqual([{ blockId: "x", kind: "outside", by: 110, intent: "error", cause: "heading", prop: "headingSize", tag: "h2", width: 390, device: "mobile" }]);
  });
  it("marcado por el usuario: sigue apareciendo pero como intencionado", () => {
    const r = classifyOverflow([s({ blockId: "x", right: 500, tag: "div" })], 390, 500, ["x"], 390);
    expect(r[0].intent).toBe("marked");
  });
  it("un carrusel con scroll propio es intencionado automático y no ensucia la página", () => {
    const r = classifyOverflow([s({ blockId: "c", scrolls: true, scrollWidth: 900, right: 900 })], 390, 390, [], 390);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "block", intent: "auto" });
  });
  it("sin desborde no avisa; página con scroll sin culpable da aviso de página", () => {
    expect(classifyOverflow([s({}), s({ scrollWidth: 301 })], 390, 390, [])).toEqual([]);
    expect(classifyOverflow([s({})], 390, 420, [], 390)[0]).toMatchObject({ kind: "page", by: 30, blockId: "" });
  });
  it("causeOf reconoce etiquetas", () => {
    expect(causeOf("IMG")).toBe("image");
    expect(causeOf("table")).toBe("table");
    expect(causeOf("p")).toBe("text");
    expect(causeOf(undefined)).toBe("unknown");
  });
  it("encuentra los bloques marcados, también dentro de columnas", () => {
    const inner = setOverflowOk(text(), true);
    const sec = createBlock("section") as PageBlock & { data: { columns: Array<{ blocks: PageBlock[] }> } };
    sec.data.columns[0].blocks = [inner];
    expect(intentionalIds([text(), sec])).toEqual([inner.id]);
  });
});

describe("informe por varios anchos", () => {
  it("agrupa el mismo problema en los anchos donde aparece y pone los errores primero", () => {
    const issue = (width: number, intent: "error" | "auto", id = "x") => ({ blockId: id, kind: "outside" as const, by: width / 10, intent, cause: "image" as const, width, device: "mobile" as const });
    const reports: WidthReport[] = [
      { width: 320, device: "mobile", measured: true, issues: [issue(320, "error"), issue(320, "auto", "c")] },
      { width: 375, device: "mobile", measured: true, issues: [issue(375, "error")] },
      { width: 1280, device: "desktop", measured: false, issues: [] },
    ];
    const rows = groupReport(reports);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ blockId: "x", intent: "error", widths: [320, 375], maxBy: 37.5 });
    expect(rows[1].intent).toBe("auto");
  });
});

describe("desborde intencionado: persistencia", () => {
  it("se marca y se desmarca sin dejar restos", () => {
    const on = setOverflowOk(text(), true);
    expect(isOverflowOk(on)).toBe(true);
    const off = setOverflowOk(on, false);
    expect(off).not.toHaveProperty("responsive");
  });
  it("convive con ajustes por dispositivo y no rompe su CSS", () => {
    const b = setOverflowOk(setDeviceValue(text(), "textSize", "mobile", "s"), true);
    expect(b.responsive).toEqual({ mobile: { textSize: "s" }, overflowOk: true });
    expect(blockDeviceCss(b)).toContain("max-width:767.98px");
    expect(blockDeviceCss(setOverflowOk(text(), true))).toBe("");
    expect(isOverflowOk(setDeviceValue(b, "textSize", "mobile", undefined))).toBe(true);
  });
  it("el saneado conserva solo el valor verdadero y lo demás se descarta", () => {
    expect(normalizeResponsive({ overflowOk: true })).toEqual({ overflowOk: true });
    expect(normalizeResponsive({ overflowOk: "sí" })).toBeUndefined();
    expect(normalizeResponsive({ overflowOk: false, mobile: { textSize: "s" } })).toEqual({ mobile: { textSize: "s" } });
  });
  it("sobrevive a la ida y vuelta por la fila publicada y por el saneado de bloques", () => {
    const b = setOverflowOk(text(), true);
    const row = blockToRowData(b);
    expect(row._responsive).toEqual({ overflowOk: true });
    const [back] = readStoredBlocks([rowToBlock({ ...row, type: b.type })]);
    expect(isOverflowOk(back)).toBe(true);
    expect(isOverflowOk(normalizeBlocks([back])[0])).toBe(true);
  });
  it("applyToAll no pierde la marca", () => {
    expect(isOverflowOk(applyToAll(setOverflowOk(text(), true), "padTop", "l"))).toBe(true);
  });
});

describe("textos", () => {
  it("todas las frases compuestas del aviso tienen alemán con los mismos parámetros", () => {
    const causes = ["heading", "text", "image", "table", "box", "unknown"] as const;
    for (const kind of ["page", "outside", "block", "distorted"] as const) {
      for (const c of causes) {
        const es = overflowMessage(kind, c);
        const de = STUDIO_DE_RESPONSIVE_AV[es];
        expect(de, es).toBeTruthy();
        expect(de.match(/\{\w+\}/g)?.sort()).toEqual(es.match(/\{\w+\}/g)?.sort());
      }
    }
  });
});
