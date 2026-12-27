import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { projectQuoteCatalog } from "./quoteCatalogProjection";
import { projectPlans } from "./planCatalogProjection";
import { parseQuoteCatalog } from "../../shared/studio/quoteCatalogView";

/** Copia del catálogo público real (datos públicos de /cp/v1/public/site, sin textos editoriales). */
const real = JSON.parse(readFileSync(join(__dirname, "fixtures", "catalogoPublicoReal.json"), "utf8"));

describe("catálogo público real → vista del cotizador", () => {
  it("no rechaza ningún producto y conserva los planes", () => {
    const view = projectQuoteCatalog(real);
    expect(view.rejected).toEqual([]);
    expect(view.items.filter((i) => i.family === "core_plan").map((i) => i.key).sort()).toEqual(["business", "enterprise", "essential", "life"]);
    expect(view.items.some((i) => i.family === "net_module")).toBe(true);
    expect(view.items.some((i) => i.family === "connect_bundle")).toBe(true);
  });

  it("las cuotas de métricas fuera de serie se conservan y no alteran las de serie", () => {
    const view = projectQuoteCatalog(real);
    const metrics = new Set(view.items.flatMap((i) => i.quotas.map((q) => q.metric)));
    for (const m of ["contacts", "orders_month", "websites"]) expect(metrics.has(m)).toBe(true);
    for (const m of ["users", "sites", "storage_gb"]) expect(metrics.has(m)).toBe(true);
  });

  it("una cuota nueva no tumba el catálogo; una cuota mal formada solo descarta ese producto", () => {
    const base = (quotas: unknown) => ({
      version: "v1",
      items: [
        { key: "p1", name: "P1", family: "core_plan", commercialStatus: "available", planned: false, scope: "company", quotas },
        { key: "p2", name: "P2", family: "core_plan", commercialStatus: "available", planned: false, scope: "company", quotas: [] },
      ],
    });
    const nueva = parseQuoteCatalog(base([{ metric: "metrica_futura", included: 5 }]));
    expect(nueva.ok && nueva.catalog.rejected).toEqual([]);
    const mala = parseQuoteCatalog(base([{ metric: "NO VALIDA!", included: 5 }]));
    expect(mala.ok && mala.catalog.rejected.map((r) => r.key)).toEqual(["p1"]);
    expect(mala.ok && mala.catalog.items.map((i) => i.key)).toEqual(["p2"]);
  });
  it("catalogo-planes con los mismos datos: planes de serie con su precio, sin rechazos inesperados", () => {
    const plans = projectPlans(real);
    const keys = plans.plans.map((x) => x.key);
    for (const k of ["essential", "business", "enterprise"]) expect(keys).toContain(k);
    expect(plans.rejected.filter((r) => ["essential", "business", "enterprise"].includes(r.key))).toEqual([]);
  });
});
