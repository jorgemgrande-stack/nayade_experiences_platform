/**
 * Separación efectiva entre EDITAR, PUBLICAR y ADMINISTRAR el catálogo en la sesión corporativa (Mi Big Elephant):
 * mapa procedimiento → nivel, clasificación completa de products.* y discounts.*, y capacidades por rol.
 */
import { describe, it, expect } from "vitest";
import { appRouter } from "../routers";
import { effectiveCapabilities, entryRequirement, panelRoleFor, type CorporateCapability } from "./capabilities";
import { INTERNAL_COMMERCE_CAPABILITIES, internalOffer } from "./activation";
import { activeInternalModules } from "../../shared/corporateNav";
import {
  CLASSIFIED_DISCOUNTS_PROCEDURES,
  CLASSIFIED_PRODUCTS_PROCEDURES,
  catalogLevelAllowed,
  catalogLevelFor,
  catalogPermissionsFor,
} from "./catalogPermissions";

const caps = (...c: CorporateCapability[]) => new Set<CorporateCapability>(c);
const procedures = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);

describe("mapa procedimiento → nivel del catálogo", () => {
  it("clasifica edición, publicación y administración", () => {
    for (const p of ["products.create", "products.update", "products.updateCategory", "products.updateVariant", "products.updateLocation", "discounts.update", "discounts.list"])
      expect(catalogLevelFor(p), p).toBe("edit");
    for (const p of ["products.toggleActive", "products.toggleCategoryActive", "products.toggleLocationActive", "products.createCategory", "products.createLocation", "discounts.toggleStatus", "discounts.create", "discounts.duplicate"]) expect(catalogLevelFor(p), p).toBe("publish");
    for (const p of ["products.delete", "products.hardDelete", "products.deleteCategory", "products.deleteVariant", "products.hardDeleteLocation", "discounts.delete"]) expect(catalogLevelFor(p), p).toBe("admin");
  });
  it("lo público y lo que no es del catálogo queda fuera; lo nuevo sin clasificar exige administrar (fail-closed)", () => {
    for (const p of ["discounts.validate", "discounts.verifyVoucher", "cms.savePageDraft", "auth.me", "products.editions.list"]) expect(catalogLevelFor(p), p).toBeNull();
    expect(catalogLevelFor("products.procedimientoNuevo")).toBe("admin");
    expect(catalogLevelFor("discounts.otroNuevo")).toBe("admin");
  });
  it("cada procedimiento real de products.* y discounts.* está clasificado y no quedan nombres obsoletos", () => {
    const real = (pre: string) => procedures.filter((p) => p.startsWith(pre)).map((p) => p.slice(pre.length)).filter((n) => !n.includes("."));
    expect(real("products.").filter((n) => !CLASSIFIED_PRODUCTS_PROCEDURES.includes(n)), "products.* sin clasificar").toEqual([]);
    expect(CLASSIFIED_PRODUCTS_PROCEDURES.filter((n) => !real("products.").includes(n)), "products.* obsoletos").toEqual([]);
    expect(real("discounts.").filter((n) => !CLASSIFIED_DISCOUNTS_PROCEDURES.includes(n)), "discounts.* sin clasificar").toEqual([]);
    expect(CLASSIFIED_DISCOUNTS_PROCEDURES.filter((n) => !real("discounts.").includes(n)), "discounts.* obsoletos").toEqual([]);
  });
  it("todo lo que activa o desactiva exige publicar y todo borrado, administrar", () => {
    for (const p of procedures.filter((x) => (x.startsWith("products.") && !x.slice(9).includes(".")) || x.startsWith("discounts."))) {
      if (/\.(toggle\w*|toggleStatus)$/.test(p)) expect(catalogLevelFor(p), p).toBe("publish");
      if (/\.(delete|hardDelete)\w*$/.test(p) && !/^discounts\.(validate|verify)/.test(p)) expect(catalogLevelFor(p), p).toBe("admin");
    }
  });
});

describe("niveles frente a capacidades", () => {
  it("editar no publica; publicar incluye editar; administrar incluye todo", () => {
    expect(catalogPermissionsFor(caps("catalog.edit"))).toEqual({ edit: true, publish: false, admin: false });
    expect(catalogPermissionsFor(caps("catalog.publish"))).toEqual({ edit: true, publish: true, admin: false });
    expect(catalogPermissionsFor(caps("catalog.admin"))).toEqual({ edit: true, publish: true, admin: true });
    expect(catalogPermissionsFor(caps("content.edit", "content.publish", "studio.admin"))).toEqual({ edit: false, publish: false, admin: false });
    expect(catalogLevelAllowed(caps(), "edit")).toBe(false);
  });
  it("roles: el administrador lo tiene todo, comercial solo edita, soporte y solo lectura nada", () => {
    expect(effectiveCapabilities("admin").has("catalog.admin")).toBe(true);
    const sales = effectiveCapabilities("sales");
    expect(sales.has("catalog.edit")).toBe(true);
    expect(sales.has("catalog.publish")).toBe(false);
    expect(effectiveCapabilities("support").has("catalog.edit")).toBe(false);
    expect(effectiveCapabilities("readonly").has("catalog.edit")).toBe(false);
    expect(effectiveCapabilities("sales", { "catalog.publish": true }).has("catalog.publish")).toBe(true);
  });
  it("quien solo gestiona catálogo entra al panel como equipo, no como administrador", () => {
    expect(panelRoleFor(caps("catalog.edit"))).toBe("agente");
    expect(panelRoleFor(caps("catalog.publish"))).toBe("agente");
    expect(panelRoleFor(caps("modules.view"))).toBe("readonly");
  });
});

describe("pantallas y módulo corporativo del catálogo", () => {
  it("cada pantalla del catálogo exige una capacidad de catálogo; Marca y Dominio, administrar Studio", () => {
    for (const p of ["/admin/productos/experiencias", "/admin/productos/categorias", "/admin/productos/variantes", "/admin/productos/ubicaciones", "/admin/marketing/descuentos"])
      expect(entryRequirement(p), p).toEqual(["catalog.edit", "catalog.publish", "catalog.admin"]);
    expect(entryRequirement("/admin/configuracion/marca")).toEqual(["studio.admin"]);
    expect(entryRequirement("/admin/configuracion/dominios")).toEqual(["studio.admin"]);
    expect(entryRequirement("/admin/cms/paginas")).toEqual(["studio.admin", "content.edit", "content.publish"]);
  });
  it("«Catálogo y comercio» concede solo catálogo, variantes y cupones, y está en la oferta corporativa", () => {
    expect([...INTERNAL_COMMERCE_CAPABILITIES]).toEqual(["shop-catalog", "shop-variants", "shop-coupons"]);
    const offer = internalOffer({ products: [] } as never);
    expect(offer.map((p) => p.key)).toEqual(expect.arrayContaining(["internal-studio", "internal-commerce"]));
  });
  it("con la licencia aparecen las entradas de Catálogo y de Web, y sin ella no", () => {
    const withBoth = new Set<string>(["cms-pages-forms", "cms-editor", "cms-blog", "cms-domain", "cms-seo", "web-multilang", ...INTERNAL_COMMERCE_CAPABILITIES]);
    const ids = activeInternalModules(withBoth).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["studio", "web-pages", "web-blog", "web-content", "web-brand", "web-domain", "catalog-products", "catalog-categories", "catalog-variants", "catalog-locations", "catalog-discounts"]));
    const onlyStudio = activeInternalModules(new Set(["cms-pages-forms", "cms-editor"])).map((m) => m.id);
    expect(onlyStudio.some((i) => i.startsWith("catalog-"))).toBe(false);
  });
});
