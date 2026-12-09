/**
 * Elephant Academy: la tarjeta del marketplace y su ficha salen del MISMO elemento del escaparate, con la ficha publicada de verdad
 * (revisión del 09/12). Con acceso: «Incluido en tu plan», «Abrir módulo» y sin «Próximamente». Sin acceso: «Próximamente», sin precio
 * ni contratación. Datos sintéticos en memoria.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { ACADEMY_KEY } from "./catalog/review20261129academy";
import { ACADEMY_CAPABILITY, REVIEW_ID_2026_12_09_ACADEMY, applyAcademyListing } from "./catalog/review20261209academy";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { panelCatalog } from "./commerce/panelCatalog";
import { buildConnectCatalog, INCLUDED_IN_PLAN_HEADLINES } from "./connectMarketplace";
import { connectAction } from "../shared/connectMarketplace";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const NOW = Date.UTC(2026, 11, 9, 12);
const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };

async function publishedItems() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
  await seedElephantSource(svc, store, { products: PRODUCTS.filter((p) => p.key !== ACADEMY_KEY) });
  const entries = (store as unknown as { entries: Map<number, { kind: string; key: string }> }).entries;
  for (const [id, e] of Array.from(entries)) if (e.kind === "capability" && e.key === ACADEMY_CAPABILITY) entries.delete(id);
  await applyAcademyListing(svc, store, { apply: true, author: `operacion:${REVIEW_ID_2026_12_09_ACADEMY}` });
  const site = await svc.publicSite("published");
  const panel = panelCatalog(quoteCatalogFromSite(site as never).products, { version: "t", purchasesEnabled: true, site: site as never, activation: new Map(), marketplace: { doc: null, plan: "business" } });
  return panel.items.filter((i) => i.key === ACADEMY_KEY);
}

const build = (items: Awaited<ReturnType<typeof publishedItems>>, o: { licensed: boolean }) =>
  buildConnectCatalog({ items: items as never }, [], NOW, "business", (caps) => (caps.includes("learning") && o.licensed ? "/admin/formacion" : null), { enforcing: true, licensedModules: o.licensed ? ["learning"] : [] })[0];

describe("Elephant Academy · tarjeta y ficha coinciden con y sin acceso", () => {
  it("con acceso: «Incluido en tu plan», abrir módulo, sin «Próximamente», sin precio ni oferta de implantación", async () => {
    const c = build(await publishedItems(), { licensed: true });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(true);
    expect(c.openPath).toBe("/admin/formacion");
    expect(c.sheet.headline).toBe(INCLUDED_IN_PLAN_HEADLINES[ACADEMY_KEY]);
    const visible = [c.sheet.headline, c.sheet.valueProposition, c.sheet.longDescription, c.tagline, c.description, ...c.requirements, ...c.reasons, c.sheet.offer].filter(Boolean).join(" | ");
    expect(visible).not.toMatch(/pr[óo]ximamente|todav[íi]a no se puede contratar/i);
    expect(c.sheet.offer).toBeNull();
    expect(c.prices).toEqual([]);
    expect(c.purchasable).toBe(false);
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true, interestEnabled: true })).toBe("none");
  });

  it("sin acceso: «Próximamente», sin precio ni botón de contratación", async () => {
    const c = build(await publishedItems(), { licensed: false });
    expect(c.state).toBe("coming_soon");
    expect(c.includedInPlan).toBe(false);
    expect(c.openPath).toBeNull();
    expect(c.sheet.headline).toMatch(/pr[óo]ximamente/i);
    expect(c.requirements.join(" ")).toMatch(/todav[íi]a no se puede contratar/i);
    expect(c.prices).toEqual([]);
    expect(c.purchasable).toBe(false);
    expect(c.checkoutVia).toBeNull();
    for (const canPurchase of [true, false]) expect(["purchase", "convert", "expand", "request"]).not.toContain(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase, interestEnabled: false }));
  });

  it("la tarjeta y la ficha usan un único elemento: el estado, el texto principal y la acción no pueden diferir", async () => {
    const items = await publishedItems();
    for (const licensed of [true, false]) {
      const c = build(items, { licensed });
      // La tarjeta lee `sheet.valueProposition ?? tagline ?? sheet.headline`; la ficha, `sheet.headline ?? tagline`: ambas del mismo objeto
      expect(c.includedInPlan).toBe(licensed);
      expect(c.state).toBe(licensed ? "active" : "coming_soon");
      expect(Boolean(c.openPath)).toBe(licensed);
    }
  });
});
