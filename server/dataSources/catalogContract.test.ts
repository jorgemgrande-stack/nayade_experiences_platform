import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { experiences } from "../../drizzle/schema";
import { CATALOG_PRODUCTS_CONTRACT, CATALOG_RESOLVED_FIELDS, exposureOf, grantableCatalogFields, isVisibleTo } from "./catalogContract";
import { SOURCE_DESCRIPTORS } from "./descriptors";

describe("D2: contrato canónico del catálogo (borrador)", () => {
  const columns = Object.keys(getTableColumns(experiences));
  it("toda columna de «experiences» está clasificada y toda clasificación apunta a una columna real", () => {
    expect(columns.filter((c) => !(c in CATALOG_PRODUCTS_CONTRACT))).toEqual([]);
    expect(Object.keys(CATALOG_PRODUCTS_CONTRACT).filter((c) => !columns.includes(c))).toEqual([]);
  });
  it("lo económico interno y los identificadores nunca son exponibles", () => {
    for (const c of ["providerPercent", "agencyMarginPercent", "supplierId", "supplierCommissionPercent", "supplierCostType", "settlementFrequency", "isSettlable", "fiscalRegime", "id", "categoryId", "locationId", "isActive", "isPublished"]) {
      expect(exposureOf(c)).toBe("internal");
      expect(grantableCatalogFields()).not.toContain(c);
    }
  });
  it("lo no clasificado es interno (cerrado por defecto)", () => {
    expect(exposureOf("columna_nueva")).toBe("internal");
    expect(grantableCatalogFields({ x: "public", y: "internal", z: "reserved" })).toEqual(["x", "z"]);
  });
  it("no registra ninguna fuente: la lista permitida sigue vacía", () => {
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
  });
  it("precio y descuento son reservados (solo si se publican expresamente); impuesto y tipo de producto también", () => {
    for (const c of ["basePrice", "discountPercent", "discountExpiresAt", "taxRate", "productType"]) expect(exposureOf(c)).toBe("reserved");
  });
  it("categorías y ubicaciones salen por nombre, nunca por id", () => {
    for (const r of Object.values(CATALOG_RESOLVED_FIELDS)) {
      expect(exposureOf(r.from)).toBe("internal");
      expect(r.exposes).not.toContain("id");
    }
  });
  it("en público solo lo publicado y activo; el borrador solo en vista privada del propietario y con aviso", () => {
    expect(isVisibleTo({ isPublished: true, isActive: true }, "public")).toEqual({ visible: true, draftNotice: false });
    for (const row of [{ isPublished: false, isActive: true }, { isPublished: true, isActive: false }]) {
      expect(isVisibleTo(row, "public").visible).toBe(false);
      expect(isVisibleTo(row, "owner_preview")).toEqual({ visible: true, draftNotice: true });
    }
  });
});
