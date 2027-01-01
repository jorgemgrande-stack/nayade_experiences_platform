/**
 * Revisión del 01/01/2027: varias webs previstas. Capacidad `multi-websites` y textos de Essential y Business; ni cupos,
 * ni límites, ni precios. Una edición manual del CRM no se sobrescribe.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { BUSINESS_LONG_DESCRIPTIONS, WEBS_CAPABILITY, applyWebsCapabilityReview, applyWebsTextReview, websTextos } from "./catalog/review20270101webs";
import { capabilityDraft, productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = "operacion:revision-catalogo-2027-01-01-webs";

/** Como production: las fichas de Essential y Business publicadas con los textos de partida de la revisión. */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_798_000_000_000 });
  await seedElephantSource(svc, store);
  for (const c of websTextos(BUSINESS_LONG_DESCRIPTIONS[0])) {
    const e = (await store.getEntry("product", c.key))!;
    const d = productDraft.parse(e.draft);
    const commercial: Record<string, unknown> = { ...(d.commercial ?? {}) };
    for (const [f, v] of Object.entries(c.fields)) commercial[f] = v!.from;
    const saved = await svc.save("product", c.key, { draft: productDraft.parse({ ...d, commercial }), expectedVersion: e.draftVersion }, "operator:1");
    await svc.publish("product", c.key, saved.draftVersion, "operator:1");
  }
  const cap = (await store.getEntry("capability", WEBS_CAPABILITY))!;
  if (cap.publication !== "published") await svc.publish("capability", WEBS_CAPABILITY, cap.draftVersion, "operator:1");
  return { store, svc };
}
const capability = async (store: MemoryWebStore) => (await store.getEntry("capability", WEBS_CAPABILITY))!;
const product = async (store: MemoryWebStore, key: string) => productDraft.parse((await store.getEntry("product", key))!.draft);

describe("revisión del 01/01/2027: varias webs previstas", () => {
  it("la capacidad queda prevista y publicada; simulación sin escritura; idempotente", async () => {
    const k = await production();
    const v0 = (await capability(k.store)).draftVersion;
    expect((await applyWebsCapabilityReview(k.svc, k.store, { apply: false, author: AUTHOR })).changed).toHaveLength(1);
    expect((await capability(k.store)).draftVersion).toBe(v0);
    const r = await applyWebsCapabilityReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    const after = await capability(k.store);
    expect(capabilityDraft.parse(after.draft).technicalStatus).toBe("planned");
    expect(after.publishedVersion).toBe(after.draftVersion);
    expect((after.published as { technicalStatus: string }).technicalStatus).toBe("planned");
    expect((await applyWebsCapabilityReview(k.svc, k.store, { apply: true, author: AUTHOR })).changed).toEqual([]);
    expect((await capability(k.store)).draftVersion).toBe(after.draftVersion);
  });

  it("los textos dejan de prometer varias webs sin tocar cupos, límites ni precios", async () => {
    const k = await production();
    const keys = ["essential", "business", "enterprise"];
    const contractual = async () => JSON.stringify([await k.store.listPrices(), await Promise.all(keys.map(async (key) => product(k.store, key).then((d) => [d.catalog.quotas, d.limits])))]);
    const before = await contractual();
    const r = await applyWebsTextReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect(r.changed).toHaveLength(2);
    expect(await contractual()).toBe(before);
    expect((await product(k.store, "essential")).commercial!.capacityRules).toContain("Contactos y pedidos por encima del cupo: subir de plan");
    expect((await product(k.store, "business")).commercial!.longDescription).not.toMatch(/varias webs/);
    expect((await applyWebsTextReview(k.svc, k.store, { apply: true, author: AUTHOR })).changed).toEqual([]);
  });

  it("un borrador ajeno de la capacidad no se publica", async () => {
    const k = await production();
    const e = await capability(k.store);
    await k.svc.save("capability", WEBS_CAPABILITY, { draft: { ...capabilityDraft.parse(e.draft), name: "Nombre propio" }, expectedVersion: e.draftVersion }, "operator:1");
    const r = await applyWebsCapabilityReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.changed).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect((await capability(k.store)).publishedVersion).toBe(e.publishedVersion);
  });
});
