/**
 * Revisión del 11/12/2026 de Elephant WhatsApp AI: se aplica sobre lo publicado sin conflictos, no toca precios ni
 * estado comercial y la ficha deja de anunciar la IA como disponible.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { WHATSAPP_LISTING_2026_11_09 } from "./catalog/review20261109whatsapp";
import { REVIEW_ID_2026_12_11_WHATSAPP, WHATSAPP_LISTING_2026_12_11 } from "./catalog/review20261211whatsapp";
import { netAvailabilitySplit } from "../shared/netOffer";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const KEY = "connect-whatsapp-ai";
const AUTHOR = `operacion:${REVIEW_ID_2026_12_11_WHATSAPP}`;

/** Como production el 11/12/2026 (https://admin.bigelephant.es/cp/v1/public/site). */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const [before] = WHATSAPP_LISTING_2026_11_09;
  const [next] = WHATSAPP_LISTING_2026_12_11;
  const e = (await store.getEntry("product", KEY))!;
  const d = productDraft.parse(e.draft);
  const commercial: Record<string, unknown> = { ...(d.commercial ?? {}), cta: "contact" };
  for (const [f, v] of Object.entries(before.fields)) commercial[f] = v!.to;
  for (const [f, v] of Object.entries(next.fields)) commercial[f] = v!.from;
  const draft = {
    ...d,
    tagline: next.product!.tagline!.from,
    thirdPartyCosts: next.thirdPartyCosts!.from,
    technicalStatus: "partial" as const,
    activation: { kind: "feature" as const, ref: null },
    catalog: { ...d.catalog, commercialStatus: "on_request" as const, implementationLevel: 1 },
    commercial,
  };
  const saved = await svc.save("product", KEY, { draft: productDraft.parse(draft), expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}

describe("revisión del 11/12/2026: Elephant WhatsApp AI", () => {
  it("cambia solo textos de WhatsApp AI, sin conflictos y sin tocar precios ni estado", async () => {
    const k = await production();
    const prices = JSON.stringify(await k.store.listPrices());
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_LISTING_2026_12_11 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    const d = productDraft.parse((await k.store.getEntry("product", KEY))!.draft);
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(d.commercial!.benefits!.join(" ")).not.toMatch(/\bIA\b/);
    expect(d.thirdPartyCosts).not.toMatch(/\bIA\b/);
    // Repetirla no cambia nada
    expect((await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: WHATSAPP_LISTING_2026_12_11 })).changed).toEqual([]);
  });

  it("la lista de funciones del panel y la web no da la IA por disponible", () => {
    const { available } = netAvailabilitySplit(KEY);
    expect(available.join(" ")).not.toMatch(/\bIA\b|automática/);
    expect(available.length).toBeGreaterThan(0);
  });
});
