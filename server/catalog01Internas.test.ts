/**
 * CATALOG-01 (02/01/2027): las referencias internas (Elephant Studio y Catálogo y comercio) se editan desde la
 * administración con borrador y publicación, sin convertirse en productos ni salir a las empresas cliente.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { panelCatalog } from "./commerce/panelCatalog";
import { corporateChannelItems } from "./connectCorporateCatalog";
import { parseMarketplaceInternal } from "./connectCard";
import { buildConnectCatalog } from "./connectMarketplace";

const NOW = Date.UTC(2027, 0, 2, 12);
let web: WebAdminService;
let store: MemoryWebStore;

beforeAll(async () => {
  store = new MemoryWebStore();
  web = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => NOW });
  await seedElephantSource(web, store);
});

async function corporate() {
  const site = await web.site("published");
  const panel = panelCatalog(quoteCatalogFromSite(site).products, { version: "v", purchasesEnabled: true, site, marketplace: { doc: await web.marketplace("published"), plan: null } });
  const items = corporateChannelItems(panel.items, parseMarketplaceInternal(panel.marketplace));
  return buildConnectCatalog({ items }, [], NOW, null);
}
const studio = async () => (await corporate()).find((i) => i.key === "internal-studio")!;

describe("CATALOG-01 · referencias internas editables", () => {
  it("sin publicar, el texto autorizado; borrador no publica; publicar cambia tarjeta y ficha sin precio ni compra", async () => {
    const before = await studio();
    expect(before.sheet.headline).toBe("Tu página web, conectada con toda tu empresa.");
    expect(before.sheet.valueProposition).toContain("editor visual, sin necesidad de programar");

    const internal = { "internal-studio": { name: "Elephant Studio", sortOrder: 5, commercial: { headline: "Titular editado", valueProposition: "Propuesta editada", longDescription: "Descripción editada" } } };
    const cur = await store.getEntry("marketplace", "settings");
    const saved = cur
      ? await web.save("marketplace", "settings", { draft: { ...(cur.draft as object), internal }, expectedVersion: cur.draftVersion }, "operator:editorial")
      : await web.create({ kind: "marketplace", key: "settings", draft: { internal } }, "operator:editorial");
    expect((await studio()).sheet.headline).toBe(before.sheet.headline);

    await web.publish("marketplace", "settings", saved.draftVersion, "operator:editorial");
    const after = await studio();
    expect([after.sheet.headline, after.sheet.valueProposition, after.sheet.longDescription]).toEqual(["Titular editado", "Propuesta editada", "Descripción editada"]);
    expect([after.purchasable, after.assisted, after.monthly]).toEqual([false, null, null]);
    // No es un producto: no aparece en el catálogo público ni en la cotización
    expect((await web.publicSite()).catalog.products.map((p) => p.key)).not.toContain("internal-studio");
  });
});
