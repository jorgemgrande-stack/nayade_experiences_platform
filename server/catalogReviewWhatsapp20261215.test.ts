/**
 * Revisión del 15/12/2026 de Elephant WhatsApp AI: la ficha deja de decir que la IA no está disponible y la pregunta
 * frecuente explica el consumo de créditos. Solo textos: ni estado comercial ni precios.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { WHATSAPP_LISTING_2026_11_09 } from "./catalog/review20261109whatsapp";
import { WHATSAPP_LISTING_2026_12_11 } from "./catalog/review20261211whatsapp";
import { REVIEW_ID_2026_12_15_WHATSAPP_IA, WHATSAPP_LISTING_2026_12_15 } from "./catalog/review20261215whatsappIa";
import { WHATSAPP_SALE_COPY } from "./catalog/review20261212whatsappSale";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const KEY = "connect-whatsapp-ai";
const AUTHOR = `operacion:${REVIEW_ID_2026_12_15_WHATSAPP_IA}`;

/** Como production tras la revisión del 11/12/2026. */
async function production(directSale = false) {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), cta: "contact" };
  for (const [f, v] of Object.entries(WHATSAPP_LISTING_2026_11_09[0].fields)) commercial[f] = v!.to;
  for (const [f, v] of Object.entries(WHATSAPP_LISTING_2026_12_11[0].fields)) commercial[f] = v!.to;
  // La venta del 12/12 (applyWhatsappSale) cambia las primeras preguntas: sus tres y, detrás, las del 11/12 que no son de implantación acompañada
  const faq1211 = commercial.faq as Array<{ q: string; a: string }>;
  commercial.faq = [
    ...WHATSAPP_SALE_COPY.faq.map((x) => ({ ...x })),
    ...faq1211.filter((f) => !WHATSAPP_SALE_COPY.faq.some((q) => q.q === f.q) && !/implantaci[óo]n acompa|solicitud/i.test(`${f.q} ${f.a}`)),
  ];
  const draft = {
    ...d,
    technicalStatus: directSale ? ("available" as const) : ("partial" as const),
    activation: { kind: "feature" as const, ref: null },
    catalog: directSale
      ? { ...d.catalog, commercialStatus: "available" as const, implementationLevel: 1, offer: { modality: "immediate" as const, trial: false, checkout: true, cta: "checkout" as const } }
      : { ...d.catalog, commercialStatus: "on_request" as const, implementationLevel: 1 },
    commercial,
  };
  const saved = await svc.save("product", KEY, { draft: productDraft.parse(draft), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}

describe("revisión del 15/12/2026: Elephant WhatsApp AI y la IA", () => {
  it("quita la frase obsoleta y responde que sí, sin tocar precios ni estado", async () => {
    const k = await production();
    const prices = JSON.stringify(await k.store.listPrices());
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_LISTING_2026_12_15 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    const d = productDraft.parse((await k.store.getEntry("product", KEY))!.draft);
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(d.commercial!.excludes!.join(" ")).not.toMatch(/Respuestas con IA/);
    expect(d.commercial!.excludes).toHaveLength(4);
    const faq = d.commercial!.faq!.find((f) => f.q === "¿Responde la inteligencia artificial?")!;
    expect(faq.a).toBe(
      "Sí. Si tu empresa tiene activada Elephant IA y dispone de créditos, WhatsApp AI puede responder automáticamente. Cada respuesta consume créditos del saldo mensual de tu empresa",
    );
    expect(d.commercial!.faq).toHaveLength(7);
    expect((await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_LISTING_2026_12_15 })).changed).toEqual([]);
  });
  it("también la aplica con la ficha ya en venta directa, sin tocar estado ni precios", async () => {
    const k = await production(true);
    const prices = JSON.stringify(await k.store.listPrices());
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_LISTING_2026_12_15 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    const d = productDraft.parse((await k.store.getEntry("product", KEY))!.draft);
    expect(d.catalog.commercialStatus).toBe("available");
    expect(d.catalog.offer?.modality).toBe("immediate");
    expect(d.commercial!.excludes!.join(" ")).not.toMatch(/Respuestas con IA/);
    expect(d.commercial!.faq!.find((f) => f.q === "¿Responde la inteligencia artificial?")!.a).toMatch(/^Sí\. Si tu empresa tiene activada Elephant IA/);
  });
});
