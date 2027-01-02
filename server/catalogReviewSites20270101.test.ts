/**
 * Revisión del 01/01/2027: varias sedes e inventario de Business disponibles. Capacidades y descripción; ni cupos ni
 * precios. Una edición manual del CRM no se sobrescribe, y la estrategia del TPV no lo ve como conflicto.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { TPV_LISTINGS_2026_11_09 } from "./catalog/review20261109tpv";
import { BUSINESS_FROM_DESCRIPTION, BUSINESS_SITES_DESCRIPTION, SITES_APPROVED_TEXT, SITES_CAPABILITIES, applySitesReview } from "./catalog/review20270101sedes";
import { capabilityDraft, productDraft, publishedContent } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = "operacion:revision-catalogo-2027-01-01-sedes";

/** Como production: Business con la descripción de la estrategia del TPV y las dos capacidades en «planned». */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_798_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", "business"))!;
  const saved = await svc.save("product", "business", { draft: { ...productDraft.parse(e.draft), description: BUSINESS_FROM_DESCRIPTION }, expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", "business", saved.draftVersion, "operator:1");
  for (const key of SITES_CAPABILITIES) {
    const c = (await store.getEntry("capability", key))!;
    const planned = await svc.save("capability", key, { draft: { ...capabilityDraft.parse(c.draft), technicalStatus: "planned" }, expectedVersion: c.draftVersion }, "operator:1");
    await svc.publish("capability", key, planned.draftVersion, "operator:1");
  }
  return { store, svc };
}
const business = async (store: MemoryWebStore) => (await store.getEntry("product", "business"))!;
const statuses = async (store: MemoryWebStore) => Promise.all(SITES_CAPABILITIES.map(async (k) => capabilityDraft.parse((await store.getEntry("capability", k))!.published).technicalStatus));

describe("revisión del 01/01/2027: varias sedes disponibles", () => {
  it("publica la redacción aprobada sin tocar cupos ni precios; simulación sin escritura; idempotente", async () => {
    const k = await production();
    const contractual = async () => JSON.stringify([await k.store.listPrices(), productDraft.parse((await business(k.store)).draft).catalog]);
    const before = await contractual();
    expect((await applySitesReview(k.svc, k.store, { apply: false, author: AUTHOR })).changed).toHaveLength(3);
    expect(await statuses(k.store)).toEqual(["planned", "planned"]);

    const r = await applySitesReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect(await statuses(k.store)).toEqual(["partial", "partial"]);
    const text = productDraft.parse(publishedContent((await business(k.store)).published)).description;
    expect(text).toBe(BUSINESS_SITES_DESCRIPTION);
    expect(text).toContain(SITES_APPROVED_TEXT);
    expect(text).not.toMatch(/permisos (independientes |propios )?por sede|reservas descuentan/i);
    expect(await contractual()).toBe(before);

    const again = await applySitesReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect([again.changed, again.conflicts]).toEqual([[], []]);
    // La estrategia del TPV, que corre antes en la operación, no lo considera un conflicto
    const tpv = await applyListingReview(k.svc, k.store, { apply: false, author: "operacion:tpv", changes: TPV_LISTINGS_2026_11_09.filter((c) => c.key === "business") });
    expect(tpv.conflicts).toEqual([]);
  });

  it("una descripción editada en el CRM se respeta", async () => {
    const k = await production();
    const e = await business(k.store);
    const saved = await k.svc.save("product", "business", { draft: { ...productDraft.parse(e.draft), description: "Texto del CRM." }, expectedVersion: e.draftVersion }, "operator:1");
    await k.svc.publish("product", "business", saved.draftVersion, "operator:1");
    const r = await applySitesReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toHaveLength(1);
    expect(productDraft.parse(publishedContent((await business(k.store)).published)).description).toBe("Texto del CRM.");
  });
});
