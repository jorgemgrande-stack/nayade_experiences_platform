/**
 * Revisión del 27/12/2026: retirada comercial reversible de la ficha histórica connect-phone.
 * Solo su estado; la capacidad phone, los identificadores, los precios y los demás productos no se tocan.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { PHONE_ALIAS_CATALOG_KEY, PHONE_RETIRADA_2026_12_27, REVIEW_ID_2026_12_27_PHONE_RETIRADA } from "./catalog/review20261227phone";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = `operacion:${REVIEW_ID_2026_12_27_PHONE_RETIRADA}`;
const read = async (store: MemoryWebStore, key: string) => productDraft.parse((await store.getEntry("product", key))!.draft);

/** Como production antes de la revisión: la ficha publicada «En preparación». */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", PHONE_ALIAS_CATALOG_KEY))!;
  const d = productDraft.parse(e.draft);
  const old = productDraft.parse({ ...d, catalog: { ...d.catalog, commercialStatus: "in_preparation" } });
  const saved = await svc.save("product", PHONE_ALIAS_CATALOG_KEY, { draft: old, expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", PHONE_ALIAS_CATALOG_KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}

describe("revisión del 27/12/2026: retirada de connect-phone", () => {
  it("la semilla ya nace sin publicar", async () => {
    const store = new MemoryWebStore();
    const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
    await seedElephantSource(svc, store);
    expect((await read(store, PHONE_ALIAS_CATALOG_KEY)).catalog.commercialStatus).toBe("unpublished");
  });
  it("pasa a «No publicado» conservando la capacidad phone, el nombre, los precios y los demás productos; idempotente", async () => {
    const k = await production();
    const before = await read(k.store, PHONE_ALIAS_CATALOG_KEY);
    const prices = JSON.stringify(await k.store.listPrices());
    const others = async () => JSON.stringify(await Promise.all(["connect-voice", "connect-reception-ai", "connect-whatsapp-ai", "connect-pack-communications", "enterprise"].map(async (x) => (await k.store.getEntry("product", x))?.draftVersion ?? null)));
    const o = await others();
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PHONE_RETIRADA_2026_12_27 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    const d = await read(k.store, PHONE_ALIAS_CATALOG_KEY);
    expect(d.catalog.commercialStatus).toBe("unpublished");
    expect(d.catalog.capabilities ?? before.catalog.capabilities).toEqual(before.catalog.capabilities);
    expect(d.name).toBe(before.name);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    expect(await others()).toBe(o);
    const v = (await k.store.getEntry("product", PHONE_ALIAS_CATALOG_KEY))!.draftVersion;
    const again = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PHONE_RETIRADA_2026_12_27 });
    expect(again.changed).toEqual([]);
    expect((await k.store.getEntry("product", PHONE_ALIAS_CATALOG_KEY))!.draftVersion).toBe(v);
  });
  it("la simulación no escribe", async () => {
    const k = await production();
    const v = (await k.store.getEntry("product", PHONE_ALIAS_CATALOG_KEY))!.draftVersion;
    await applyListingReview(k.svc, k.store, { apply: false, author: AUTHOR, changes: PHONE_RETIRADA_2026_12_27 });
    expect((await k.store.getEntry("product", PHONE_ALIAS_CATALOG_KEY))!.draftVersion).toBe(v);
  });
});
