/**
 * Revisión del 27/12/2026: preguntas frecuentes persistidas de Elephant WhatsApp AI.
 * Solo el texto de la ficha: ni estado, ni precios, ni licencias; nada se activa ni se envía.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { WHATSAPP_LISTING_2026_11_09 } from "./catalog/review20261109whatsapp";
import { WHATSAPP_LISTING_2026_12_11 } from "./catalog/review20261211whatsapp";
import { WHATSAPP_LISTING_2026_12_15 } from "./catalog/review20261215whatsappIa";
import { WHATSAPP_SALE_COPY } from "./catalog/review20261212whatsappSale";
import { REVIEW_ID_2026_12_27_WHATSAPP_FAQ, WHATSAPP_FAQ_2026_12_27 } from "./catalog/review20261227whatsappFaq";
import { COMMS_CONTENT, WHATSAPP_KEY } from "../shared/connectComms";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const KEY = "connect-whatsapp-ai";
const AUTHOR = `operacion:${REVIEW_ID_2026_12_27_WHATSAPP_FAQ}`;
type Faq = Array<{ q: string; a: string }>;

/** Como production: tras 11/12 y 12/12; `with1215` = la revisión del 15/12 sí llegó a aplicarse; `manualFaq` = alguien editó la FAQ en el CRM. */
async function production(o: { with1215: boolean; manualFaq?: Faq }) {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), cta: "contact" };
  for (const [f, v] of Object.entries(WHATSAPP_LISTING_2026_11_09[0].fields)) commercial[f] = v!.to;
  for (const [f, v] of Object.entries(WHATSAPP_LISTING_2026_12_11[0].fields)) commercial[f] = v!.to;
  const faq1211 = commercial.faq as Faq;
  commercial.faq = [...WHATSAPP_SALE_COPY.faq.map((x) => ({ ...x })), ...faq1211.filter((f) => !WHATSAPP_SALE_COPY.faq.some((q) => q.q === f.q) && !/implantaci[óo]n acompa|solicitud/i.test(`${f.q} ${f.a}`))];
  if (o.with1215) for (const [f, v] of Object.entries(WHATSAPP_LISTING_2026_12_15[0].fields)) commercial[f] = v!.to;
  if (o.manualFaq) commercial.faq = o.manualFaq;
  const draft = { ...d, technicalStatus: "available" as const, activation: { kind: "feature" as const, ref: null }, catalog: { ...d.catalog, commercialStatus: "available" as const, implementationLevel: 1, offer: { modality: "immediate" as const, trial: false, checkout: true, cta: "checkout" as const } }, commercial };
  const saved = await svc.save("product", KEY, { draft: productDraft.parse(draft), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}
const faqOf = async (store: MemoryWebStore) => productDraft.parse((await store.getEntry("product", KEY))!.draft).commercial!.faq as Faq;

describe("revisión del 27/12/2026: FAQ persistida de WhatsApp AI", () => {
  for (const with1215 of [true, false]) {
    it(`deja la FAQ de la fuente comercial (${with1215 ? "tras" : "sin"} la revisión del 15/12) sin tocar estado ni precios; idempotente`, async () => {
      const k = await production({ with1215 });
      const prices = JSON.stringify(await k.store.listPrices());
      const before = productDraft.parse((await k.store.getEntry("product", KEY))!.draft);
      const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_FAQ_2026_12_27 });
      expect(r.conflicts.join(" | ")).toBe("");
      expect(r.changed).toHaveLength(1);
      const after = productDraft.parse((await k.store.getEntry("product", KEY))!.draft);
      expect(after.catalog.commercialStatus).toBe(before.catalog.commercialStatus);
      expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
      expect(after.commercial!.excludes).toEqual(before.commercial!.excludes);
      const faq = await faqOf(k.store);
      expect(faq).toEqual(COMMS_CONTENT[WHATSAPP_KEY].faq.map((f) => ({ q: f.q, a: f.a })));
      expect(JSON.stringify(faq)).toMatch(/forman parte de Elephant Connect/);expect(faq.length).toBeLessThanOrEqual(10);
      expect(JSON.stringify(faq)).toMatch(/disponible para tu empresa, configurada y habilitada/);
      const v = (await k.store.getEntry("product", KEY))!.draftVersion;
      expect((await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_FAQ_2026_12_27 })).changed).toEqual([]);
      expect((await k.store.getEntry("product", KEY))!.draftVersion).toBe(v);
    });
  }
  it("una FAQ editada a mano en el CRM no se sobrescribe: conflicto y sin cambios", async () => {
    const manual: Faq = [{ q: "Pregunta propia", a: "Respuesta propia" }];
    const k = await production({ with1215: true, manualFaq: manual });
    const v = (await k.store.getEntry("product", KEY))!.draftVersion;
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_FAQ_2026_12_27 });
    expect(r.changed).toEqual([]);
    expect(r.conflicts.length).toBe(1);
    expect(await faqOf(k.store)).toEqual(manual);
    expect((await k.store.getEntry("product", KEY))!.draftVersion).toBe(v);
  });
  it("la simulación no escribe", async () => {
    const k = await production({ with1215: true });
    const v = (await k.store.getEntry("product", KEY))!.draftVersion;
    await applyListingReview(k.svc, k.store, { apply: false, author: AUTHOR, changes: WHATSAPP_FAQ_2026_12_27 });
    expect((await k.store.getEntry("product", KEY))!.draftVersion).toBe(v);
  });
});
