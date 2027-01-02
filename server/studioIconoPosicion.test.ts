import { describe, expect, it } from "vitest";
import { buttonPrecisionCss, effectiveIconPlace, normalizeButtonPrecision } from "../shared/studio/buttonPrecision";
import { bxIconCss } from "../client/src/components/site/bxIconCss";

const spec = (icon: object) => normalizeButtonPrecision({ icon: "star", devices: { desktop: { icon } } })!;

describe("090: posición real del icono de un botón", () => {
  it("la página guardada con el valor heredado se pinta igual y el selector dice dónde se ve", () => {
    const old = spec({ side: "after" });
    expect(old.devices?.desktop?.icon).toEqual({ side: "after" });
    expect(buttonPrecisionCss({ id: "a", type: "button", data: { bx: old } })).toContain("flex-direction:row-reverse!important");
    // Botón propio: el icono va detrás en el HTML
    expect(effectiveIconPlace({ side: "after" }, false)).toBe("before");
    expect(effectiveIconPlace({ side: "before" }, false)).toBe("after");
    expect(effectiveIconPlace(undefined, false)).toBe("after");
    // Botones de este bloque (::before / ::after)
    expect(effectiveIconPlace({ side: "after" }, true)).toBe("before");
    expect(effectiveIconPlace(undefined, true)).toBe("before");
  });

  it.each([["before", -1], ["after", 0]] as const)("botón propio: «%s» usa order y no invierte la fila", (place, order) => {
    const bx = spec({ place, side: "after" });
    expect(bx.devices?.desktop?.icon).toEqual({ place });
    const css = buttonPrecisionCss({ id: "a", type: "button", data: { bx } });
    expect(css).toContain(`[data-bx-icon]{order:${order}!important}`);
    expect(css).not.toContain("row-reverse");
    expect(effectiveIconPlace(bx.devices?.desktop?.icon, false)).toBe(place);
  });

  it.each(["before", "after"] as const)("botones de este bloque: «%s» usa el pseudoelemento de ese lado", (place) => {
    const bx = spec({ place });
    const css = bxIconCss({ id: "a", type: "cards", bx });
    const desktop = css.slice(css.indexOf("@media"));
    expect(desktop).toContain(`::${place}{content:""`);
    expect(desktop).toContain(`::${place === "before" ? "after" : "before"}{content:none!important}`);
    expect(buttonPrecisionCss({ id: "a", type: "cards", bx })).not.toContain("row-reverse");
  });
});
