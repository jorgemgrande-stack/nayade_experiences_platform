/**
 * Lote C4 del Catálogo (Reglas de precios): comprobaciones estáticas de presentación.
 * Cabecera común, ayuda plegable, menú de acciones y claves ES/DE nuevas, sin tocar datos ni rutas.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../shared/i18n/locales/es/productsPricing";
import de from "../shared/i18n/locales/de/productsPricing";

const page = readFileSync(join(__dirname, "../client/src/pages/admin/products/PricingRules.tsx"), "utf8");
const KEYS = ["summary", "help", "edit", "more", "menuUp", "menuDown", "menuRemove"] as const;

describe("Reglas de precios: presentación C4", () => {
  it("usa la cabecera común y la ayuda plegable", () => {
    expect(page).toContain("<PanelPageHeader");
    expect(page).toContain("productsPricing.page.help");
    expect(page).toContain("<details");
  });

  it("deja editar visible y mueve subir, bajar y eliminar al menú", () => {
    expect(page).toContain("<DropdownMenu>");
    for (const k of ["menuUp", "menuDown", "menuRemove"]) expect(page).toContain(`productsPricing.page.${k}`);
  });

  it("mantiene los mismos controles y llamadas de datos", () => {
    for (const m of ["pricingRules.reorder", "pricingRules.setActive", "pricingRules.remove", "pricingRules.simulate"]) expect(page).toContain(m);
  });

  it("no usa claves de página sin traducir en ES ni DE", () => {
    const used = Array.from(page.matchAll(/productsPricing\.page\.(\w+)/g)).map((m) => m[1]);
    for (const k of used) {
      expect(KEYS as readonly string[]).toContain(k);
      expect((es as any).page[k], `es.${k}`).toBeTruthy();
      expect((de as any).page[k], `de.${k}`).toBeTruthy();
    }
  });

  it("el simulador se adapta a pantallas estrechas", () => {
    expect(page).toContain("sm:grid-cols-2 lg:grid-cols-4");
  });
});
