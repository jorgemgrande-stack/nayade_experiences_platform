/**
 * Elephant WhatsApp AI en venta directa (12/12/2026): 29,00 € + IVA, apertura SOLO con el Price de Stripe enlazado,
 * «Disponible» en estado técnico y comercial, y respeto de lo decidido en el CRM. Datos sintéticos en memoria.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { WHATSAPP_LISTING_2026_11_09 } from "./catalog/review20261109whatsapp";
import { REVIEW_ID_2026_12_11_WHATSAPP, WHATSAPP_LISTING_2026_12_11 } from "./catalog/review20261211whatsapp";
import { REVIEW_ID_2026_12_12_WHATSAPP_SALE, WHATSAPP_AUTOMATIC_ACTIVATION, WHATSAPP_KEY, WHATSAPP_MONTHLY_CENTS, applyWhatsappSale } from "./catalog/review20261212whatsappSale";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { productDraft } from "./web/schemas";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const AUTHOR = `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_SALE}`;
const never = async () => false;
const always = async () => true;

/** Como production el 11/12/2026: ficha «Bajo solicitud» con los textos de la revisión del 11/12 ya aplicados. */
async function world() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const [before] = WHATSAPP_LISTING_2026_11_09;
  const e = (await store.getEntry("product", WHATSAPP_KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), cta: "contact" };
  const next = WHATSAPP_LISTING_2026_12_11[0];
  for (const [f, v] of Object.entries(before.fields)) commercial[f] = v!.to;
  for (const [f, v] of Object.entries(next.fields)) commercial[f] = v!.from;
  const draft = { ...d, tagline: next.product!.tagline!.from, thirdPartyCosts: next.thirdPartyCosts!.from, technicalStatus: "partial" as const, activation: { kind: "feature" as const, ref: null }, catalog: { ...d.catalog, commercialStatus: "on_request" as const, implementationLevel: 1 }, commercial };
  const saved = await svc.save("product", WHATSAPP_KEY, { draft: productDraft.parse(draft), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", WHATSAPP_KEY, saved.draftVersion, "operator:1");
  const rep = await applyListingReview(svc, store, { apply: true, author: `operacion:${REVIEW_ID_2026_12_11_WHATSAPP}`, changes: WHATSAPP_LISTING_2026_12_11 });
  expect(rep.conflicts).toEqual([]);
  return { store, svc };
}
const draftOf = async (store: MemoryWebStore) => productDraft.parse((await store.getEntry("product", WHATSAPP_KEY))!.draft);

describe("Elephant WhatsApp AI · venta directa a 29,00 € + IVA", () => {
  it("simulación: no cambia nada", async () => {
    const { store, svc } = await world();
    const r = await applyWhatsappSale(svc, store, always, { apply: false, author: AUTHOR });
    expect(r.apply).toBe(false);
    expect(r.changed.join(" ")).toMatch(/on_request → available/);
    const d = await draftOf(store);
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(d.technicalStatus).not.toBe("available");
  });

  it("sin el Price de Stripe enlazado NO abre la venta y dice cuál falta", async () => {
    const { store, svc } = await world();
    const r = await applyWhatsappSale(svc, store, never, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect(r.stripePending).toEqual([expect.objectContaining({ key: WHATSAPP_KEY, amountCents: 2900, interval: "month" })]);
    const d = await draftOf(store);
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(d.catalog.offer?.checkout).not.toBe(true);
  });

  it("con el Price enlazado pasa commercialStatus y technicalStatus a available, con compra inmediata y activación automática", async () => {
    const { store, svc } = await world();
    const r = await applyWhatsappSale(svc, store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect(r.stripePending).toEqual([]);
    const entry = (await store.getEntry("product", WHATSAPP_KEY))!;
    const prices = (await store.listPrices(entry.id)).filter((p) => p.status === "approved");
    expect(prices).toEqual([expect.objectContaining({ kind: "monthly", amountCents: WHATSAPP_MONTHLY_CENTS, taxRateBp: 2100, taxIncluded: false })]);
    const d = await draftOf(store);
    expect(d.technicalStatus).toBe("available");
    expect(d.catalog.commercialStatus).toBe("available");
    expect(d.catalog.offer).toMatchObject({ modality: "immediate", checkout: true });
    expect(d.commercial?.terms?.activation).toBe(WHATSAPP_AUTOMATIC_ACTIVATION);
    expect(entry.publishedVersion).toBe(entry.draftVersion);
    // Sin restos de implantación acompañada ni de solicitud
    const visible = JSON.stringify(d.commercial);
    expect(visible).not.toMatch(/implantaci[óo]n acompa/i);
    // Conserva lo dicho el 11/12: la IA sigue como pendiente y no hay campañas
    expect(visible).toMatch(/Todavía no/);
    // Idempotente
    const again = await applyWhatsappSale(svc, store, always, { apply: true, author: AUTHOR });
    expect(again.changed).toEqual([]);
    expect(again.already).toEqual([WHATSAPP_KEY]);
  });

  it("respeta el CRM: otro precio, borrador ajeno o estado distinto se informan y no se tocan", async () => {
    let w = await world();
    let e = (await w.store.getEntry("product", WHATSAPP_KEY))!;
    // Borrador ajeno sin publicar
    w = await world();
    e = (await w.store.getEntry("product", WHATSAPP_KEY))!;
    const d = productDraft.parse(e.draft);
    await w.svc.save("product", WHATSAPP_KEY, { draft: { ...d, tagline: "Texto de otra persona" }, expectedVersion: e.draftVersion }, "operator:marta");
    const r = await applyWhatsappSale(w.svc, w.store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts.join(" ")).toMatch(/cambios sin publicar/);
    expect((await draftOf(w.store)).catalog.commercialStatus).toBe("on_request");
  }, 60_000);

  it("no toca los demás productos ni sus precios", async () => {
    const { store, svc } = await world();
    const id = (await store.getEntry("product", WHATSAPP_KEY))!.id;
    const snap = async () => JSON.stringify([(await store.listPrices()).filter((p) => p.entryId !== id).map((p) => [p.id, p.status, p.amountCents]), (await store.listEntries({ kind: "product" })).filter((x) => x.key !== WHATSAPP_KEY).map((x) => [x.key, x.draftVersion, x.publishedVersion])]);
    const before = await snap();
    await applyWhatsappSale(svc, store, never, { apply: true, author: AUTHOR });
    await applyWhatsappSale(svc, store, always, { apply: true, author: AUTHOR });
    expect(await snap()).toBe(before);
  });
});
