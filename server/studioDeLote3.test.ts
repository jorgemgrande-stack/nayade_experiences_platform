import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatEur } from "../client/src/lib/money";
import { STUDIO_DE } from "../shared/i18n/studioLabels";

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8");

describe("Studio DE lote 3", () => {
  it("el filtro «Todas» de la galería se traduce", () => {
    expect(STUDIO_DE["Todas"]).toBe("Alle");
    expect(read("client/src/pages/admin/cms/GalleryManager.tsx")).toContain('tx("Todas")');
  });

  it("precios de los módulos de la home con formato de idioma, sin importes tocados", () => {
    const src = read("client/src/pages/admin/cms/HomeModulesManager.tsx");
    expect(src).not.toMatch(/\{exp\.basePrice\}\s*€/);
    expect(src).toContain("formatEur(exp.basePrice");
    expect(formatEur("144.00", { locale: "de" })).toBe("144,00\u00a0€");
    expect(formatEur("0.00", { locale: "de" })).toBe("0,00\u00a0€");
    expect(formatEur("1234.5", { locale: "es" })).toBe("1.234,50\u00a0€");
  });

  it("«Añadir submenú» no duplica el «+» del icono", () => {
    expect(STUDIO_DE["Añadir submenú"]).toBe("Untermenü hinzufügen");
    expect(STUDIO_DE["+ Añadir submenú"]).toBeUndefined();
    expect(read("client/src/pages/admin/cms/MenusManager.tsx")).not.toContain('"+ Añadir submenú"');
  });
});
