/**
 * Revisión del 28/12/2026: textos persistidos del pack Elephant Connect, Elephant Voice y Elephant Reception AI.
 * Solo texto de ficha: ni estado, ni precios, ni licencias. Una edición manual del CRM no se sobrescribe.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview, type ListingChange } from "./catalog/review20261108fichas";
import { TEXTOS_PACK_2026_12_28, TEXTOS_RECEPTION_2026_12_28, TEXTOS_VOICE_2026_12_28, TEXTOS_VOICE_BENEFICIOS_2026_12_28 } from "./catalog/review20261228textos";
import { COMMS_CONTENT, PACK_CONTENT, PACK_KEY, RECEPTION_KEY, VOICE_KEY } from "../shared/connectComms";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = "operacion:revision-catalogo-2026-12-28-textos";
const CASES: Array<[string, readonly ListingChange[]]> = [
  [PACK_KEY, TEXTOS_PACK_2026_12_28],
  [VOICE_KEY, TEXTOS_VOICE_2026_12_28],
  [RECEPTION_KEY, TEXTOS_RECEPTION_2026_12_28],
  [VOICE_KEY, TEXTOS_VOICE_BENEFICIOS_2026_12_28],
];

/** Como production: la ficha con los textos de partida de la revisión y el resto como en la semilla. */
async function production(key: string, changes: readonly ListingChange[], edit?: (c: Record<string, unknown>) => void) {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", key))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), cta: "contact" };
  for (const [f, v] of Object.entries(changes[0].fields)) commercial[f] = v!.from;
  edit?.(commercial);
  const saved = await svc.save("product", key, { draft: productDraft.parse({ ...d, commercial }), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", key, saved.draftVersion, "operator:1");
  return { store, svc };
}
const read = async (store: MemoryWebStore, key: string) => productDraft.parse((await store.getEntry("product", key))!.draft);

describe("revisión del 28/12/2026: textos de las fichas de Connect", () => {
  for (const [key, changes] of CASES) {
    it(`${key}: pone los textos de la fuente comercial sin tocar estado ni precios; idempotente; simulación sin escritura`, async () => {
      const k = await production(key, changes);
      const prices = JSON.stringify(await k.store.listPrices());
      const before = await read(k.store, key);
      const v0 = (await k.store.getEntry("product", key))!.draftVersion;
      await applyListingReview(k.svc, k.store, { apply: false, author: AUTHOR, changes });
      expect((await k.store.getEntry("product", key))!.draftVersion).toBe(v0);
      const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes });
      expect(r.conflicts.join(" | ")).toBe("");
      expect(r.changed).toHaveLength(1);
      const after = await read(k.store, key);
      expect(after.catalog.commercialStatus).toBe(before.catalog.commercialStatus);
      expect(after.name).toBe(before.name);
      expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
      for (const [f, v] of Object.entries(changes[0].fields)) expect((after.commercial as Record<string, unknown>)[f], f).toEqual(v!.to);
      const v1 = (await k.store.getEntry("product", key))!.draftVersion;
      expect((await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes })).changed).toEqual([]);
      expect((await k.store.getEntry("product", key))!.draftVersion).toBe(v1);
    });
  }
  it("el pack ya no promete «Próximamente», ni «Me interesa», ni «Paquete Communications»; la FAQ de Reception tampoco", async () => {
    const all = JSON.stringify([PACK_CONTENT, COMMS_CONTENT[VOICE_KEY], COMMS_CONTENT[RECEPTION_KEY]].map((c) => [c.headline, c.valueProposition, c.faq, c.terms, c.howItWorks]));
    expect(all).not.toMatch(/Próximamente|Me interesa|Paquete Communications|Todavía no se puede contratar|qué incluirá/i);
    expect(JSON.stringify(PACK_CONTENT.faq)).toMatch(/500 créditos/);expect(JSON.stringify(TEXTOS_PACK_2026_12_28[0].fields.faq!.to)).toMatch(/500 créditos/);
    expect(JSON.stringify(TEXTOS_RECEPTION_2026_12_28[0].fields.faq!.from)).toMatch(/Paquete Communications/);
  });
  it("una ficha editada a mano en el CRM no se sobrescribe: conflicto y sin cambios", async () => {
    const k = await production(PACK_KEY, TEXTOS_PACK_2026_12_28, (c) => { c.headline = "Titular propio"; });
    const v = (await k.store.getEntry("product", PACK_KEY))!.draftVersion;
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: TEXTOS_PACK_2026_12_28 });
    expect(r.changed).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect((await read(k.store, PACK_KEY)).commercial!.headline).toBe("Titular propio");
    expect((await k.store.getEntry("product", PACK_KEY))!.draftVersion).toBe(v);
  });
});
