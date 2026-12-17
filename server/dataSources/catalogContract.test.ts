import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { experiences } from "../../drizzle/schema";
import { CATALOG_PRODUCTS_CONTRACT, exposureOf, grantableCatalogFields } from "./catalogContract";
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
    expect(SOURCE_DESCRIPTORS).toEqual([]);
  });
});
