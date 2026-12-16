import { writeFileSync } from "node:fs";
import { seedElephantSource } from "../server/catalog/seed";
import { quoteCatalogFromSite } from "../server/catalog/snapshot";
import { WebAdminService } from "../server/web/service";
import { MemoryWebStore } from "../server/web/store";
import { BUILTIN_MODULES } from "../server/_core/modules/builtin";
import { panelCatalog } from "../server/commerce/panelCatalog";
import { buildConnectCatalog } from "../server/connectMarketplace";
import { corporateChannelItems } from "../server/connectCorporateCatalog";
import { brandHeaders, parseMarketplaceHeaders } from "../shared/connectMarketplace";

const NOW = Date.UTC(2026, 11, 16, 12);
const webStore = new MemoryWebStore();
const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => NOW });
await seedElephantSource(web, webStore);
const products = quoteCatalogFromSite(await web.site("published")).products;
const published: any = panelCatalog(products, { version: "qa", purchasesEnabled: true });
const open = (_k: string) => null as any;
const mk = (corporate: boolean) => {
  const cat = corporate ? { ...published, items: corporateChannelItems(published.items) } : published;
  const items = buildConnectCatalog(cat, [], NOW, corporate ? null : "business", open as any, { enforcing: false, licensedModules: [] } as any);
  return {
    available: true,
    ...(corporate ? { corporate: { canManage: true } } : {}),
    purchasesEnabled: corporate ? false : true,
    canPurchase: !corporate,
    purchaseBlock: corporate ? "unavailable" : null,
    canRetryActivation: !corporate,
    plan: corporate ? null : { key: "business", name: "Business" },
    items: items.map((i: any) => ({ ...i, checkoutVia: null, conversionPlan: null })),
    requestsEnabled: !corporate,
    interestEnabled: !corporate,
    brands: brandHeaders(parseMarketplaceHeaders(published.marketplace)),
    slides: [],
    autoplayMs: 6000,
    conversion: null,
    upgradeUrl: null,
    supportEmail: null,
  };
};
writeFileSync("tmp-qa/commercial.json", JSON.stringify(mk(false)));
writeFileSync("tmp-qa/corporate.json", JSON.stringify(mk(true)));
console.log("ok", mk(false).items.length, mk(true).items.length);
