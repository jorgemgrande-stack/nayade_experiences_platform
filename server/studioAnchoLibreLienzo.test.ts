/** ES-020: ancho libre del lienzo; el dispositivo que se edita se deduce con los mismos cortes que la web. */
import { describe, expect, it } from "vitest";
import { PREVIEW_WIDTH_MAX, PREVIEW_WIDTH_MIN, PREVIEW_WIDTH_PRESETS, clampPreviewWidth, deviceForWidth } from "../shared/studio/previewWidth";

describe("ancho libre del lienzo (ES-020)", () => {
  it("los cortes coinciden con los de la web (767 / 1023)", () => {
    expect(deviceForWidth(320)).toBe("mobile");
    expect(deviceForWidth(767)).toBe("mobile");
    expect(deviceForWidth(768)).toBe("tablet");
    expect(deviceForWidth(1023)).toBe("tablet");
    expect(deviceForWidth(1024)).toBe("desktop");
    expect(deviceForWidth(1920)).toBe("desktop");
  });
  it("acota y valida el ancho escrito", () => {
    expect(clampPreviewWidth("380")).toBe(380);
    expect(clampPreviewWidth(100)).toBe(PREVIEW_WIDTH_MIN);
    expect(clampPreviewWidth(99999)).toBe(PREVIEW_WIDTH_MAX);
    expect(clampPreviewWidth("1023.6")).toBe(1024);
    expect(clampPreviewWidth("")).toBeNull();
    expect(clampPreviewWidth("abc")).toBeNull();
    expect(clampPreviewWidth(undefined)).toBeNull();
  });
  it("las referencias habituales de la orden están disponibles y son válidas", () => {
    for (const w of [320, 360, 375, 390, 414, 430, 768, 820, 1024, 1280, 1366, 1440, 1536, 1920]) expect(PREVIEW_WIDTH_PRESETS).toContain(w);
    for (const w of PREVIEW_WIDTH_PRESETS) expect(clampPreviewWidth(w)).toBe(w);
  });
});
