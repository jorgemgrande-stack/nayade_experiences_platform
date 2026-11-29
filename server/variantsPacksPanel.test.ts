/**
 * Lote C5 del Catálogo (Variantes y extras, Lego Packs): comprobaciones estáticas de presentación.
 * Ayuda plegable, acciones secundarias en menú, móvil sin tabla ancha y claves ES/DE, sin tocar datos ni rutas.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import esV from "../shared/i18n/locales/es/productsVariants";
import deV from "../shared/i18n/locales/de/productsVariants";
import esP from "../shared/i18n/locales/es/productsPacks";
import deP from "../shared/i18n/locales/de/productsPacks";

const dir = join(__dirname, "../client/src/pages/admin/products");
const variants = readFileSync(join(dir, "VariantsManager.tsx"), "utf8");
const packs = readFileSync(join(dir, "LegoPacksManager.tsx"), "utf8");

function pageKeys(src: string, ns: string): string[] {
  return Array.from(src.matchAll(new RegExp(`${ns}\\.page\\.(\\w+)`, "g"))).map((m) => m[1]);
}

describe("Variantes y extras: presentación C5", () => {
  it("usa cabecera común y ayuda plegable", () => {
    expect(variants).toContain("<PanelPageHeader");
    expect(variants).toContain("<details");
    expect(variants).toContain("productsVariants.page.help");
  });
  it("deja Editar visible y el resto en el menú", () => {
    expect(variants).toContain("productsVariants.page.more");
    expect(variants).toContain("includedServices");
    expect(variants).toContain("<DropdownMenu>");
  });
  it("mantiene las mismas llamadas de datos", () => {
    for (const m of ["products.createVariant", "products.updateVariant", "products.deleteVariant", "products.getVariants"]) expect(variants).toContain(m);
  });
  it("claves de página traducidas en ES y DE", () => {
    const used = pageKeys(variants, "productsVariants");
    expect(used.length).toBeGreaterThan(0);
    for (const k of used) {
      expect((esV as any).page[k], `es.${k}`).toBeTruthy();
      expect((deV as any).page[k], `de.${k}`).toBeTruthy();
    }
  });
});

describe("Lego Packs: presentación C5", () => {
  it("usa cabecera con resumen y ayuda plegable", () => {
    expect(packs).toContain("productsPacks.page.summary");
    expect(packs).toContain("<details");
    expect(packs).toContain("productsPacks.page.helpText");
  });
  it("publicar y eliminar van al menú de la tarjeta", () => {
    expect(packs).toContain("productsPacks.page.more");
    expect(packs).toContain("productsPacks.page.menuDelete");
    expect(packs).toContain("<DropdownMenu>");
  });
  it("la tabla de líneas solo se ve en escritorio y hay lista móvil", () => {
    expect(packs).toMatch(/hidden[^"]*overflow-x-auto md:block/);
    expect(packs).toContain("data-pack-lines-mobile");
  });
  it("mantiene las mismas mutaciones", () => {
    for (const m of ["togglePublishedMutation", "deleteMutation", "deleteLineMutation"]) expect(packs).toContain(m);
  });
  it("claves de página traducidas en ES y DE", () => {
    const used = pageKeys(packs, "productsPacks");
    expect(used.length).toBeGreaterThan(0);
    for (const k of used) {
      expect((esP as any).page[k], `es.${k}`).toBeTruthy();
      expect((deP as any).page[k], `de.${k}`).toBeTruthy();
    }
  });
});
