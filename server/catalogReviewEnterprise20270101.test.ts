/**
 * Revisión del 01/01/2027: Enterprise solo con lo que funciona hoy. Textos, límites de presentación y `audit-advanced`;
 * ni cupos ni precios. Una edición manual del CRM no se sobrescribe ni se publica.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { TPV_LISTINGS_2026_11_09 } from "./catalog/review20261109tpv";
import {
  ENTERPRISE_AUDIT_CAPABILITY,
  ENTERPRISE_DESCRIPTION,
  ENTERPRISE_FROM_DESCRIPTIONS,
  applyEnterpriseReview,
} from "./catalog/review20270101enterprise";
import { capabilityDraft, productDraft, type ProductDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = "operacion:revision-catalogo-2027-01-01-enterprise";
const OLD_LIMITS: Record<string, string> = { "Entidades fiscales": "Varias", "Webs gestionadas": "Configurable", Roles: "Avanzados" };

/** Como production: Enterprise publicado con los textos de partida y `audit-advanced` en «partial». */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_798_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", "enterprise"))!;
  const d = productDraft.parse(e.draft);
  const old: ProductDraft = {
    ...d,
    tagline: "Varias entidades fiscales, API e integraciones a medida y trazabilidad avanzada.",
    description: ENTERPRISE_FROM_DESCRIPTIONS[0],
    presentation: { ...d.presentation, forWho: "Grupos empresariales con varias sociedades o necesidades de integración propias." },
    limits: d.limits.map((l) => ({ ...l, value: OLD_LIMITS[l.label] ?? l.value })),
  };
  const saved = await svc.save("product", "enterprise", { draft: old, expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", "enterprise", saved.draftVersion, "operator:1");
  const cap = (await store.getEntry("capability", ENTERPRISE_AUDIT_CAPABILITY))!;
  const partial = await svc.save("capability", ENTERPRISE_AUDIT_CAPABILITY, { draft: { ...capabilityDraft.parse(cap.draft), technicalStatus: "partial" }, expectedVersion: cap.draftVersion }, "operator:1");
  await svc.publish("capability", ENTERPRISE_AUDIT_CAPABILITY, partial.draftVersion, "operator:1");
  return { store, svc };
}
const entry = async (store: MemoryWebStore) => (await store.getEntry("product", "enterprise"))!;
const published = async (store: MemoryWebStore) => (await entry(store)).published as { description: string };

describe("revisión del 01/01/2027: Enterprise solo con lo disponible", () => {
  it("publica textos y límites sin tocar cupos ni precios; simulación sin escritura; idempotente", async () => {
    const k = await production();
    const contractual = async () => JSON.stringify([await k.store.listPrices(), productDraft.parse((await entry(k.store)).draft).catalog]);
    const before = await contractual();
    const v0 = (await entry(k.store)).draftVersion;
    expect((await applyEnterpriseReview(k.svc, k.store, { apply: false, author: AUTHOR })).changed).toHaveLength(2);
    expect((await entry(k.store)).draftVersion).toBe(v0);

    const r = await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect((await published(k.store)).description).toBe(ENTERPRISE_DESCRIPTION);
    const d = productDraft.parse((await entry(k.store)).draft);
    expect(`${d.tagline} ${d.description} ${d.presentation.forWho}`).not.toMatch(/sociedades|entidades|\bAPI\b|auditor/i);
    const cap = (await k.store.getEntry("capability", ENTERPRISE_AUDIT_CAPABILITY))!;
    expect(capabilityDraft.parse(cap.draft).technicalStatus).toBe("planned");
    expect(await contractual()).toBe(before);

    const again = await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(again.changed).toEqual([]);
    expect(again.conflicts).toEqual([]);
  });

  it("con un borrador ajeno, publica sobre lo publicado y el borrador conserva su cambio", async () => {
    const k = await production();
    const e = await entry(k.store);
    await k.svc.save("product", "enterprise", { draft: { ...productDraft.parse(e.draft), billingNote: "Nota sin publicar" }, expectedVersion: e.draftVersion }, "operator:1");
    const r = await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect((await published(k.store)).description).toBe(ENTERPRISE_DESCRIPTION);
    expect((await entry(k.store)).published as Record<string, unknown>).not.toMatchObject({ billingNote: "Nota sin publicar" });
    expect(productDraft.parse((await entry(k.store)).draft).billingNote).toBe("Nota sin publicar");
  });

  it("una descripción editada en el CRM se respeta", async () => {
    const k = await production();
    const e = await entry(k.store);
    const saved = await k.svc.save("product", "enterprise", { draft: { ...productDraft.parse(e.draft), description: "Texto propio" }, expectedVersion: e.draftVersion }, "operator:1");
    await k.svc.publish("product", "enterprise", saved.draftVersion, "operator:1");
    const r = await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR });
    expect(r.conflicts).toHaveLength(1);
    expect((await published(k.store)).description).toBe("Texto propio");
  });

  it("catalog-review repetido: la estrategia del TPV no da conflicto por la descripción nueva, con y sin borrador", async () => {
    for (const withDraft of [false, true]) {
      const k = await production();
      const tpv = () => applyListingReview(k.svc, k.store, { apply: true, author: "operacion:tpv", changes: TPV_LISTINGS_2026_11_09.filter((c) => c.key === "enterprise"), overDraft: true });
      if (withDraft) {
        const e = await entry(k.store);
        await k.svc.save("product", "enterprise", { draft: { ...productDraft.parse(e.draft), billingNote: "Nota sin publicar" }, expectedVersion: e.draftVersion }, "operator:1");
      }
      expect((await tpv()).conflicts).toEqual([]);
      expect((await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR })).conflicts).toEqual([]);
      const again = await tpv();
      expect(again.conflicts).toEqual([]);
      expect(again.changed).toEqual([]);
      expect((await applyEnterpriseReview(k.svc, k.store, { apply: true, author: AUTHOR })).changed).toEqual([]);
      expect((await published(k.store)).description).toBe(ENTERPRISE_DESCRIPTION);
    }
  });
});
