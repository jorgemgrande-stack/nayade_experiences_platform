/**
 * CATALOG-01 (02/01/2027): el orden y las familias del escaparate los decide la administración. Sin prioridades escritas
 * en el código; el orden solo cambia al publicar y vale igual tras filtrar. Datos sintéticos.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { panelCatalog } from "./commerce/panelCatalog";
import { buildConnectCatalog } from "./connectMarketplace";
import { compareShowcase, OTHER_SHELF, resolveShelves, shelfOf } from "../shared/connectShelves";

const NOW = Date.UTC(2027, 0, 2, 12);
const COMMS = ["connect-whatsapp-ai", "connect-voice", "connect-reception-ai"];
let web: WebAdminService;
let store: MemoryWebStore;

beforeAll(async () => {
  store = new MemoryWebStore();
  web = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => NOW });
  await seedElephantSource(web, store);
});

async function catalog() {
  const site = await web.site("published");
  const items = panelCatalog(quoteCatalogFromSite(site).products, { version: "v", purchasesEnabled: true, site }).items;
  return buildConnectCatalog({ items }, [], NOW, "essential");
}
const commsOrder = async () => (await catalog()).map((i) => i.key).filter((k) => COMMS.includes(k));

async function save(key: string, sortOrder: number, patch: (d: Record<string, any>) => void = () => {}) {
  const cur = (await store.getEntry("product", key))!;
  const draft = structuredClone(cur.draft) as Record<string, any>;
  patch(draft);
  return web.save("product", key, { draft, sortOrder, expectedVersion: cur.draftVersion }, "operator:editorial");
}
const publish = async (key: string, sortOrder: number, patch?: (d: Record<string, any>) => void) =>
  web.publish("product", key, (await save(key, sortOrder, patch)).draftVersion, "operator:editorial");

describe("CATALOG-01 · orden publicado", () => {
  it("manda la administración: guardar no reordena, publicar sí, sin prioridades fijas para ningún producto", async () => {
    for (const [i, key] of COMMS.entries()) await publish(key, 300 + i * 10);
    expect(await commsOrder()).toEqual(COMMS);

    // Borrador con otro orden: la empresa sigue viendo el publicado
    const draft = await save("connect-reception-ai", 290);
    expect(await commsOrder()).toEqual(COMMS);

    await web.publish("product", "connect-reception-ai", draft.draftVersion, "operator:editorial");
    expect(await commsOrder()).toEqual(["connect-reception-ai", "connect-whatsapp-ai", "connect-voice"]);

    // Filtrar no reordena: la lista filtrada respeta el orden relativo
    const all = await catalog();
    const filtered = all.filter((i) => COMMS.includes(i.key) && i.state !== "active");
    expect(filtered.map((i) => i.key)).toEqual(all.map((i) => i.key).filter((k) => filtered.some((f) => f.key === k)));
    expect([...all].sort(compareShowcase).map((i) => i.key)).toEqual(all.map((i) => i.key));
  });

  it("la familia del escaparate se publica con la ficha y no depende de la clave técnica", async () => {
    await publish("connect-voice", 310, (d) => { d.presentation = { ...(d.presentation ?? {}), shelf: "sales" }; });
    const voice = (await catalog()).find((i) => i.key === "connect-voice")!;
    expect(voice.shelf).toBe("sales");
    expect(shelfOf("connect-voice", "communications", voice.shelf)).toBe("sales");
  });

  it("familias: nombre y orden publicados; sin publicar, las de fábrica; lo desconocido no se pierde", () => {
    const own = [{ key: "sales", title: "Vender" }, { key: "communications", title: "Atender" }];
    expect(resolveShelves(own).slice(0, 2)).toEqual(own);
    expect(resolveShelves(null)[0]!.key).toBe("communications");
    expect(shelfOf("producto-nuevo", "desconocida", null)).toBe(OTHER_SHELF);
  });
});
