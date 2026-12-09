/**
 * Revisión del catálogo del 09/12/2026: Elephant Academy en «Amplía tu empresa». Solo crea/publica la capacidad `learning` y la
 * ficha `connect-academy` («Próximamente», sin precio); respeta lo existente y no toca ningún otro producto.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { ACADEMY_KEY } from "./catalog/review20261129academy";
import { ACADEMY_CAPABILITY, REVIEW_ID_2026_12_09_ACADEMY, applyAcademyListing } from "./catalog/review20261209academy";
import { panelCatalog } from "./commerce/panelCatalog";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const AUTHOR = `operacion:${REVIEW_ID_2026_12_09_ACADEMY}`;

/** Production del 09/12/2026: todo el catálogo MENOS Academy (ni la capacidad `learning` ni la ficha estaban publicadas). */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
  await seedElephantSource(svc, store, { products: PRODUCTS.filter((p) => p.key !== ACADEMY_KEY) });
  // La semilla siempre da de alta las capacidades; en production `learning` no estaba publicada (se comprobó en /cp/v1/public/site)
  const entries = (store as unknown as { entries: Map<number, { kind: string; key: string }> }).entries;
  for (const [id, e] of Array.from(entries)) if (e.kind === "capability" && e.key === ACADEMY_CAPABILITY) entries.delete(id);
  return { store, svc };
}
const fingerprint = async (store: MemoryWebStore, except: string[]) => {
  const out: Record<string, string> = {};
  for (const k of PRODUCTS.map((p) => p.key).filter((k) => !except.includes(k))) {
    const e = await store.getEntry("product", k);
    out[k] = JSON.stringify([e?.publication, e?.draftVersion, e?.publishedVersion, e?.draft]);
  }
  return out;
};
const pricesOf = async (store: MemoryWebStore) => JSON.stringify((await store.listPrices()).map((p) => [p.id, p.status, p.amountCents]));

describe("revisión 09/12/2026 — Elephant Academy en el escaparate", () => {
  it("la simulación informa del estado real y no escribe nada", async () => {
    const { store, svc } = await production();
    const before = await pricesOf(store);
    const rep = await applyAcademyListing(svc, store, { apply: false, author: AUTHOR });
    expect(rep.apply).toBe(false);
    expect(rep.before.product).toBe("ausente");
    expect(rep.created.join(" ")).toContain(`product:${ACADEMY_KEY}`);
    expect(await store.getEntry("product", ACADEMY_KEY)).toBeNull();
    expect(await pricesOf(store)).toBe(before);
  });

  it("aplica: crea y publica la capacidad y la ficha «Próximamente» sin precio; el resto queda idéntico", async () => {
    const { store, svc } = await production();
    expect(await store.getEntry("capability", ACADEMY_CAPABILITY)).toBeNull();
    const others = await fingerprint(store, [ACADEMY_KEY]);
    const prices = await pricesOf(store);
    const rep = await applyAcademyListing(svc, store, { apply: true, author: AUTHOR });
    expect(rep.conflicts).toEqual([]);
    expect(rep.published).toEqual([`capability:${ACADEMY_CAPABILITY}`, `product:${ACADEMY_KEY}`]);
    const e = (await store.getEntry("product", ACADEMY_KEY))!;
    expect(e.publication).toBe("published");
    expect(e.family).toBe("connect");
    const d = productDraft.parse(e.draft);
    expect(d.catalog.commercialStatus).toBe("coming_soon");
    expect(d.catalog.capabilities).toEqual([ACADEMY_CAPABILITY]);
    expect(d.commercial?.cta).toBe("waitlist");
    expect((await store.listPrices(e.id)).length).toBe(0);
    expect(await pricesOf(store)).toBe(prices);
    expect(await fingerprint(store, [ACADEMY_KEY])).toEqual(others);
  });

  it("repetirla no cambia nada", async () => {
    const { store, svc } = await production();
    await applyAcademyListing(svc, store, { apply: true, author: AUTHOR });
    const v = (await store.getEntry("product", ACADEMY_KEY))!.draftVersion;
    const rep = await applyAcademyListing(svc, store, { apply: true, author: AUTHOR });
    expect(rep.created).toEqual([]);
    expect(rep.published).toEqual([]);
    expect(rep.already).toContain(`product:${ACADEMY_KEY}`);
    expect((await store.getEntry("product", ACADEMY_KEY))!.draftVersion).toBe(v);
  });

  it("un borrador ajeno se respeta: ni se sobrescribe ni se publica", async () => {
    const { store, svc } = await production();
    const seed = PRODUCTS.find((p) => p.key === ACADEMY_KEY)!;
    await svc.create({ kind: "product", key: ACADEMY_KEY, family: seed.family, sortOrder: seed.sortOrder, draft: { ...seed.draft, name: "Academia de Dirección" } }, "operator:7");
    const rep = await applyAcademyListing(svc, store, { apply: true, author: AUTHOR });
    expect(rep.published).toEqual([`capability:${ACADEMY_CAPABILITY}`]);
    expect(rep.conflicts.join(" ")).toContain("operator:7");
    const e = (await store.getEntry("product", ACADEMY_KEY))!;
    expect(e.publication).not.toBe("published");
    expect(productDraft.parse(e.draft).name).toBe("Academia de Dirección");
  });

  it("una vez publicada, el escaparate la muestra en Connect como «Próximamente», sin contratación", async () => {
    const { store, svc } = await production();
    await applyAcademyListing(svc, store, { apply: true, author: AUTHOR });
    const site = await svc.publicSite("published");
    const panel = panelCatalog(quoteCatalogFromSite(site as never).products, { version: "t", purchasesEnabled: true, site: site as never, marketplace: { doc: null, plan: "business" } });
    const item = panel.items.find((i) => i.key === ACADEMY_KEY)!;
    expect(item).toBeTruthy();
    expect(item.family).toBe("connect");
    expect(item.commercialStatus).toBe("coming_soon");
    expect(item.purchasable).toBe(false);
    expect(item.monthly).toBeNull();
    expect(item.card).not.toBeNull();
  });
});
