/**
 * Elephant Studio: autoguardado con ediciones seguidas, deshacer desde los textos del panel, grosor intermedio en las partes,
 * márgenes del texto, calidad de imagen según columnas y colecciones grandes. Datos sintéticos.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTOSAVE_MAX_WAIT_MS, AUTOSAVE_MS, RETRY_DELAYS_MS, autosaveDelay, isRetryableSaveError, retryDelay } from "../shared/studio/autosave";
import { normalizeParts, partCss, partWeight, setPartWeight, type PartStyles } from "../shared/studio/parts";
import { normalizeTypo, typoCss, type BlockTypo } from "../shared/studio/typo";
import { IMAGE_SIZES, cardSizes } from "../shared/studio/responsiveImage";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const helpers = { isColor: (v: unknown) => typeof v === "string", safeUrl: () => "" };

describe("autoguardado", () => {
  it("espera a una pausa, pero nunca más del tope si se edita sin parar", () => {
    expect(autosaveDelay(1000, 1000)).toBe(AUTOSAVE_MS);
    expect(autosaveDelay(AUTOSAVE_MAX_WAIT_MS - 500, 0)).toBe(500);
    expect(autosaveDelay(AUTOSAVE_MAX_WAIT_MS + 5000, 0)).toBe(0);
  });
  it("reintenta pocas veces, cada vez más tarde, y solo lo que puede mejorar solo", () => {
    expect(RETRY_DELAYS_MS.map((_, i) => retryDelay(i))).toEqual([...RETRY_DELAYS_MS]);
    expect(retryDelay(RETRY_DELAYS_MS.length)).toBeNull();
    expect([...RETRY_DELAYS_MS].sort((a, b) => a - b)).toEqual([...RETRY_DELAYS_MS]);
    expect(isRetryableSaveError(new Error("red"))).toBe(true);
    expect(isRetryableSaveError({ data: { httpStatus: 503 } })).toBe(true);
    expect(isRetryableSaveError({ data: { httpStatus: 400 } })).toBe(false);
    expect(isRetryableSaveError({ data: { httpStatus: 403 } })).toBe(false);
  });
  it("el editor usa el tope y no reintenta sin conexión ni con conflicto", () => {
    const hook = read("client/src/components/admin/studio/useStudioDocument.ts");
    expect(hook).toContain("autosaveDelay(now, pendingSince.current)");
    expect(hook).toContain('if (status !== "error" || paused || conflict || offline');
  });
});

describe("deshacer en los textos del panel", () => {
  it("el editor de texto usa el mismo manejo que el lienzo y enlaza con el historial de la página", () => {
    expect(read("client/src/components/admin/pageBuilder/RichTextEditor.tsx")).toContain("handleUndoKey(e, globalUndo)");
    expect(read("client/src/pages/admin/studio/StudioPage.tsx")).toContain("<StudioUndoContext.Provider value={panelUndo}>");
  });
});

describe("grosor de una parte", () => {
  type B = { id: string; type: string; parts?: PartStyles };
  const block: B = { id: "b1", type: "hero", parts: { title: { weight: "bold" } } };

  it("650 en escritorio sustituye al predefinido antiguo y llega al CSS", () => {
    const next = setPartWeight(block, "title", "desktop", 650);
    expect(next.parts?.title.weight).toBeUndefined();
    expect(partWeight(next.parts?.title, "desktop")).toBe(650);
    expect(partWeight(next.parts?.title, "mobile")).toBe(650);
    expect(normalizeParts(next.parts)?.title.type?.fontWeight).toBe(650);
    expect(partCss(next)).toContain("font-weight:650!important");
  });
  it("por dispositivo no toca el base, y quitarlo vuelve al heredado", () => {
    const next = setPartWeight(block, "title", "mobile", 450);
    expect(partWeight(next.parts?.title, "desktop")).toBe(700);
    expect(partWeight(next.parts?.title, "mobile")).toBe(450);
    expect(setPartWeight(next, "title", "desktop", undefined).parts?.title.weight).toBeUndefined();
  });
});

describe("márgenes del texto", () => {
  const typo = normalizeTypo(
    {
      title: { spaceAfter: { v: 24, u: "px" }, itemGap: { v: 4, u: "px" } },
      body: { spaceAfter: { v: 1, u: "em" }, mobile: { spaceAfter: { v: 8, u: "px" } } },
      list: { spaceBefore: { v: 12, u: "px" }, itemGap: { v: 6, u: "px" } },
      eyebrow: { spaceAfter: { v: 999, u: "px" } },
      all: { spaceAfter: { v: 10, u: "px" } },
    },
    helpers,
  ) as BlockTypo;
  const css = typoCss({ id: "t1", typo });

  it("cada separación se guarda solo donde tiene sentido y dentro de sus límites", () => {
    expect(typo.all).toBeUndefined();
    expect(typo.title?.itemGap).toBeUndefined();
    expect(typo.eyebrow?.spaceAfter).toEqual({ v: 200, u: "px" });
  });
  it("título, párrafo, lista y antetítulo tienen su regla", () => {
    expect(css).toContain('[data-qr="t1"] :is(h1,h2,h3,h4,h5,h6){margin-bottom:24px!important;}');
    expect(css).toContain('[data-qr="t1"] p:where(:not([data-part$="eyebrow"])){margin-bottom:1em!important;}');
    expect(css).toContain('[data-qr="t1"] :is(ul,ol){margin-top:12px!important;}');
    expect(css).toContain('[data-qr="t1"] li+li{margin-top:6px!important}');
    expect(css).toContain('[data-part$=".eyebrow"]){margin-bottom:200px!important;}');
    expect(css).toContain('p:where(:not([data-part$="eyebrow"])){margin-bottom:8px!important;}');
  });
  it("sin ajustes no sale nada", () => {
    expect(typoCss({ id: "t1" })).toBe("");
  });
});

describe("imágenes y colecciones grandes", () => {
  it("una tarjeta ancha pide más píxeles que una de tres columnas", () => {
    expect(cardSizes("1")).toBe(IMAGE_SIZES.content);
    expect(cardSizes("2")).toContain("600px");
    expect(cardSizes("3")).toBe(IMAGE_SIZES.card);
    expect(cardSizes(undefined)).toBe(IMAGE_SIZES.card);
  });
  it("la lista de colecciones cuenta sin cargar las fichas y la de fichas no envía su contenido", () => {
    expect(read("server/studioCollectionsService.ts")).toContain("this.store.countEntries(c.id)");
    expect(read("server/studioCollectionsRouter.ts")).toContain("all.map((e) => ({ id: e.id");
    expect(read("client/src/pages/admin/studio/StudioColecciones.tsx")).toContain("entries.slice(0, shown)");
  });
});
