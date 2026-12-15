/**
 * Alineación de la ficha de WhatsApp AI en el entorno de pruebas (live, 12/12/2026): el catálogo sembrado se lleva al estado final
 * de production y, con el Price de Stripe enlazado, la venta se abre. Datos sintéticos en memoria; la ficha es la SEMBRADA (sin editar).
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { WHATSAPP_LISTING_2026_11_09 } from "./catalog/review20261109whatsapp";
import { REVIEW_ID_2026_12_12_WHATSAPP_ALIGN, alignWhatsappSeed } from "./catalog/review20261212whatsappLiveAlign";
import { REVIEW_ID_2026_12_12_WHATSAPP_SALE, WHATSAPP_KEY, applyWhatsappSale } from "./catalog/review20261212whatsappSale";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { productDraft } from "./web/schemas";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const ALIGN = `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_ALIGN}`;
const SALE = `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_SALE}`;

/** Como live: catálogo sembrado, ficha «En preparación» de nivel 3 con su ficha comercial importada (textos de partida distintos de los de production). */
async function seeded() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", WHATSAPP_KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), headline: "Responde por WhatsApp también cuando no estás.", cta: "contact" };
  for (const [k, v] of Object.entries(WHATSAPP_LISTING_2026_11_09[0].fields)) if (v!.from !== undefined) commercial[k] = v!.from;
  commercial.valueProposition = "Texto de la ficha importada en live, distinto del de production.";
  const draft = productDraft.parse({ ...d, catalog: { ...d.catalog, commercialStatus: "in_preparation", implementationLevel: 3 }, commercial });
  // Como la siembra: se guarda y publica con el autor del catálogo sembrado
  const saved = await svc.save("product", WHATSAPP_KEY, { draft, expectedVersion: e.draftVersion }, e.updatedBy);
  await svc.publish("product", WHATSAPP_KEY, saved.draftVersion, e.updatedBy);
  return { store, svc };
}
const draftOf = async (store: MemoryWebStore) => productDraft.parse((await store.getEntry("product", WHATSAPP_KEY))!.draft);

describe("alineación de WhatsApp AI en live", () => {
  it("la ficha sembrada pasa a «Bajo solicitud», nivel 1 y los textos del 11/12; no toca precios ni otros productos", async () => {
    const { store, svc } = await seeded();
    const prices = JSON.stringify(await store.listPrices());
    const others = new Map((await store.listEntries({ kind: "product" })).filter((e) => e.key !== WHATSAPP_KEY).map((e) => [e.key, e.draftVersion]));
    const sim = await alignWhatsappSeed(svc, store, { author: ALIGN });
    expect(sim.conflicts).toEqual([]);
    expect(sim.changed.length).toBe(1);
    expect((await draftOf(store)).catalog.commercialStatus).toBe("in_preparation");
    const r = await alignWhatsappSeed(svc, store, { apply: true, author: ALIGN });
    expect(r.conflicts).toEqual([]);
    const d = await draftOf(store);
    expect(d.catalog).toMatchObject({ commercialStatus: "on_request", implementationLevel: 1 });
    expect(d.internal.functionalGrade).toBe("in_use");
    expect(d.tagline).toBe("La bandeja de WhatsApp Business de todo tu equipo.");
    expect(d.thirdPartyCosts).toBe("Las conversaciones de WhatsApp las factura Meta a tu empresa según su tarifa.");
    expect(JSON.stringify(await store.listPrices())).toBe(prices);
    for (const e of await store.listEntries({ kind: "product" })) if (e.key !== WHATSAPP_KEY) expect(e.draftVersion, e.key).toBe(others.get(e.key));
    // Idempotente
    const again = await alignWhatsappSeed(svc, store, { apply: true, author: ALIGN });
    expect(again).toMatchObject({ changed: [], conflicts: [], already: [WHATSAPP_KEY] });
  });

  it("con el Price enlazado, la venta se abre después de la alineación; sin él, solo se prepara", async () => {
    const { store, svc } = await seeded();
    await alignWhatsappSeed(svc, store, { apply: true, author: ALIGN });
    const pending = await applyWhatsappSale(svc, store, async () => false, { apply: true, author: SALE });
    expect(pending.conflicts).toEqual([]);
    expect(pending.stripePending.length).toBe(1);
    expect((await draftOf(store)).catalog).toMatchObject({ commercialStatus: "on_request", stripePrepared: true });
    const open = await applyWhatsappSale(svc, store, async () => true, { apply: true, author: SALE });
    expect(open.conflicts).toEqual([]);
    const d = await draftOf(store);
    expect(d.catalog.commercialStatus).toBe("available");
    expect(d.technicalStatus).toBe("available");
    expect(d.catalog.offer).toMatchObject({ modality: "immediate", checkout: true });
  });

  it("una ficha editada en el CRM no se pisa", async () => {
    const { store, svc } = await seeded();
    const e = (await store.getEntry("product", WHATSAPP_KEY))!;
    const d = productDraft.parse(e.draft);
    const saved = await svc.save("product", WHATSAPP_KEY, { draft: productDraft.parse({ ...d, tagline: "Texto decidido en el CRM" }), expectedVersion: e.draftVersion }, "operator:1");
    await svc.publish("product", WHATSAPP_KEY, saved.draftVersion, "operator:1");
    const r = await alignWhatsappSeed(svc, store, { apply: true, author: ALIGN });
    expect(r.changed).toEqual([]);
    expect(r.conflicts[0]).toMatch(/ya no es la sembrada/);
    expect((await draftOf(store)).tagline).toBe("Texto decidido en el CRM");
  });
});
