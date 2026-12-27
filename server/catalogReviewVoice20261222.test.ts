/**
 * Revisión del 22/12/2026 de Elephant Voice: la ficha persistida pierde «Ninguna llamada sin atender» y «Netelip».
 * Solo textos: ni precios ni estado ni otros campos.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { REVIEW_ID_2026_12_22_VOICE_TEXTOS, VOICE_LISTING_2026_12_22 } from "./catalog/review20261222voiceTextos";
import { PANEL_TEXT_DE } from "../shared/i18n/panelTextDe";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const KEY = "connect-voice";
const AUTHOR = `operacion:${REVIEW_ID_2026_12_22_VOICE_TEXTOS}`;

/** Como production antes de la revisión: ficha publicada con los textos antiguos del catálogo persistido. */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial = { ...(d.commercial ?? {}), headline: "Tu centralita con IA.", benefits: ["Ninguna llamada sin atender", "Llamadas atendidas con IA"], integrations: ["VAPI", "Netelip"], cta: "contact" as const };
  const saved = await svc.save("product", KEY, { draft: productDraft.parse({ ...d, commercial }), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}

const read = async (store: MemoryWebStore) => productDraft.parse((await store.getEntry("product", KEY))!.draft);

describe("revisión del 22/12/2026: textos persistidos de Elephant Voice", () => {
  it("retira «Ninguna llamada sin atender» y «Netelip» sin tocar precios, estado ni el resto de la ficha", async () => {
    const k = await production();
    const prices = JSON.stringify(await k.store.listPrices());
    const before = await read(k.store);
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: VOICE_LISTING_2026_12_22 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    const d = await read(k.store);
    const text = JSON.stringify(d.commercial);
    expect(text).not.toMatch(/Ninguna llamada sin atender/);
    expect(text).not.toMatch(/Netelip/i);
    expect(d.commercial!.benefits).toEqual(["Atención telefónica inteligente con asistentes de IA mediante tu cuenta de Vapi"]);
    expect(d.commercial!.integrations).toEqual(["Vapi"]);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    expect(d.catalog).toEqual(before.catalog);
    expect(d.technicalStatus).toBe(before.technicalStatus);
    expect({ ...d.commercial, benefits: 0, integrations: 0 }).toEqual({ ...before.commercial, benefits: 0, integrations: 0 });
    expect(PANEL_TEXT_DE["Atención telefónica inteligente con asistentes de IA mediante tu cuenta de Vapi"]).toBeTruthy();
  });
  it("es idempotente: la segunda ejecución no cambia nada", async () => {
    const k = await production();
    await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: VOICE_LISTING_2026_12_22 });
    const version = (await k.store.getEntry("product", KEY))!.draftVersion;
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: VOICE_LISTING_2026_12_22 });
    expect(r.changed).toEqual([]);
    expect(r.already).toEqual([KEY]);
    expect((await k.store.getEntry("product", KEY))!.draftVersion).toBe(version);
  });
  it("en simulación no escribe y si el CRM ya cambió los beneficios lo respeta como conflicto", async () => {
    const k = await production();
    const v = (await k.store.getEntry("product", KEY))!.draftVersion;
    const sim = await applyListingReview(k.svc, k.store, { apply: false, author: AUTHOR, changes: VOICE_LISTING_2026_12_22 });
    expect(sim.changed).toHaveLength(1);
    expect((await k.store.getEntry("product", KEY))!.draftVersion).toBe(v);
    const e = (await k.store.getEntry("product", KEY))!;
    const d = productDraft.parse(e.draft);
    const s2 = await k.svc.save("product", KEY, { draft: productDraft.parse({ ...d, commercial: { ...d.commercial, benefits: ["Otro texto del CRM"] } }), expectedVersion: e.draftVersion }, "operator:1");
    await k.svc.publish("product", KEY, s2.draftVersion, "operator:1");
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: VOICE_LISTING_2026_12_22 });
    expect(r.changed).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect((await read(k.store)).commercial!.benefits).toEqual(["Otro texto del CRM"]);
  });
});
