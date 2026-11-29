/**
 * Lote C6 del Catálogo (navegación del módulo): comprobaciones estáticas de presentación.
 * Pestañas comunes entre pantallas, accesibilidad (nav con nombre, aria-current, foco, truncado) y claves ES/DE.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../shared/i18n/locales/es/productsNav";
import de from "../shared/i18n/locales/de/productsNav";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const nav = read("client/src/components/admin/CatalogNav.tsx");
const adminNav = read("shared/adminNav.ts");
const hrefs = Array.from(nav.matchAll(/href: "([^"]+)"/g)).map((m) => m[1]);
const ids = Array.from(nav.matchAll(/id: "([a-z]+)"/g)).map((m) => m[1]);

describe("Catálogo: navegación del módulo C6", () => {
  it("es una navegación con nombre accesible, página actual marcada y foco visible", () => {
    expect(nav).toContain("<nav");
    expect(nav).toContain('aria-label={t("productsNav.label")}');
    expect(nav).toContain('aria-current={on ? "page" : undefined}');
    expect(nav).toContain("TAB_BASE"); // incluye focus-visible:ring
  });

  it("trunca los nombres largos y deja el nombre completo en title; se desplaza en móvil", () => {
    expect(nav).toContain("truncate");
    expect(nav).toContain("title={label}");
    expect(nav).toContain("SCROLL_NAV");
  });

  it("enlaza solo a rutas existentes del menú lateral, con las mismas licencias", () => {
    expect(hrefs.length).toBe(7);
    for (const href of hrefs) {
      expect(adminNav, href).toContain(`"${href}"`);
    }
    expect(read("client/src/App.tsx")).toContain('path="/admin/productos/lego-packs"');
  });

  it("tiene todas las claves en ES y DE", () => {
    expect(ids.length).toBe(7);
    for (const id of ids) {
      expect((es as any)[id], `es.${id}`).toBeTruthy();
      expect((de as any)[id], `de.${id}`).toBeTruthy();
    }
    expect(es.label).toBeTruthy();
    expect(de.label).toBeTruthy();
  });

  it("las siete pantallas la incluyen con su pestaña activa", () => {
    const want: Record<string, string> = {
      "client/src/pages/admin/products/ExperiencesManager.tsx": "products",
      "client/src/pages/admin/products/CategoriesManager.tsx": "categories",
      "client/src/pages/admin/products/LocationsManager.tsx": "locations",
      "client/src/pages/admin/products/Inventory.tsx": "inventory",
      "client/src/pages/admin/products/VariantsManager.tsx": "variants",
      "client/src/pages/admin/products/LegoPacksManager.tsx": "packs",
      "client/src/pages/admin/products/PricingRules.tsx": "pricing",
    };
    for (const [file, id] of Object.entries(want)) expect(read(file)).toContain(`<CatalogNav active="${id}" />`);
  });
});
