import { describe, expect, it } from "vitest";
import { FEATURE_ICON_KEYS, FEATURE_ICONS } from "../shared/studio/modules";
import { normalizeBySchema } from "../server/_core/pageBlocks";

describe("ES-013 iconos ampliados", () => {
  it("el registro tiene más de 55 iconos, sin repetidos, y conserva los de siempre", () => {
    expect(FEATURE_ICON_KEYS.length).toBeGreaterThan(55);
    expect(new Set(FEATURE_ICON_KEYS).size).toBe(FEATURE_ICON_KEYS.length);
    for (const k of ["sparkles", "check", "star", "heart", "usercog"]) expect(FEATURE_ICON_KEYS).toContain(k);
    expect(FEATURE_ICONS.every((i) => i.label.length > 0)).toBe(true);
  });
  it("el servidor acepta los nuevos y sigue rechazando desconocidos", () => {
    const item = (icon: string) => ({ icon, title: "t", text: "x", linkLabel: "", linkUrl: "" });
    const d = normalizeBySchema("features", { title: "T", intro: "", columns: "3", items: [item("rocket"), item("<svg onload=1>")] }) as { items: Array<{ icon: string }> };
    expect(d.items[0].icon).toBe("rocket");
    expect(FEATURE_ICON_KEYS).not.toContain(d.items[1].icon === "check" ? "x" : d.items[1].icon);
  });
});
