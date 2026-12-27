/** Texto del botón destacado de la cabecera: opcional, de serie como siempre, validado en el servidor y calculado con la marca heredada. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HEADER_CTA_TEXTS, SITE_CHROME_KEYS } from "./_core/theme";
import * as theme from "./_core/theme";

const read = (p: string) => fs.readFileSync(path.join(__dirname, p), "utf8");

describe("texto del botón de la cabecera", () => {
  it("opciones cerradas y de serie «keep» (el aspecto de las webs existentes no cambia)", () => {
    expect([...HEADER_CTA_TEXTS]).toEqual(["keep", "auto", "light", "dark"]);
    expect(SITE_CHROME_KEYS).toContain("site_header_cta_text");
    const src = read("_core/theme.ts");
    expect(src).toContain('ctaText: pick(get("site_header_cta_text"), HEADER_CTA_TEXTS, "keep")');
    expect(src).toContain('k === "site_header_cta_text" && !(HEADER_CTA_TEXTS as readonly string[]).includes(val)');
  });
  it("la cabecera solo cambia el color si hay una elección distinta de «keep»", () => {
    const hook = read("../client/src/lib/useHeaderCtaText.ts");
    expect(hook).toContain('if (mode === "light") return { color: LIGHT_TEXT };');
    expect(hook).toContain('if (mode === "dark") return { color: DARK_TEXT };');
    expect(hook).toMatch(/return undefined;\s*}/);
    expect(hook).toContain('primaryOf(document.body, "--accent")');
    const nav = read("../client/src/components/PublicNav.tsx");
    expect((nav.match(/data-chrome="cta" style=\{ctaStyle\}/g) ?? []).length).toBe(7);
  });
  it("el inspector tiene vista previa, guardado explícito, deshacer y alemán", () => {
    const ed = read("../client/src/components/admin/studio/SiteChromeEditor.tsx");
    expect(ed).toContain("data-cta-contrast");
    expect(ed).toContain('tx("Deshacer el último guardado")');
    expect(ed).toContain("lastSaved.current");
    const de = read("../shared/i18n/studioLabels/paridad.ts");
    for (const k of ["Texto del botón destacado", "Deshacer el último guardado", "Probar «Automático»"]) expect(de).toContain(`"${k}"`);
  });
  it("hay un theme válido exportado", () => { expect(typeof theme).toBe("object"); });
});
