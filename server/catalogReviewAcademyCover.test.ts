/**
 * Portada de Elephant Academy (revisión del 09/12/2026): sube tres recortes WebP y los referencia en la ficha, y nada más.
 * Datos sintéticos en memoria; el codificador de imágenes es el real (sharp).
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { ACADEMY_KEY } from "./catalog/review20261129academy";
import { ACADEMY_CAPABILITY, REVIEW_ID_2026_12_09_ACADEMY, applyAcademyListing } from "./catalog/review20261209academy";
import { REVIEW_ID_2026_12_09_ACADEMY_COVER, applyAcademyCover } from "./catalog/review20261209academyCover";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { panelCatalog } from "./commerce/panelCatalog";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { MediaService, MemoryMediaStore } from "./web/media";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const AUTHOR = `operacion:${REVIEW_ID_2026_12_09_ACADEMY_COVER}`;

async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
  await seedElephantSource(svc, store, { products: PRODUCTS.filter((p) => p.key !== ACADEMY_KEY) });
  const entries = (store as unknown as { entries: Map<number, { kind: string; key: string }> }).entries;
  for (const [id, e] of Array.from(entries)) if (e.kind === "capability" && e.key === ACADEMY_CAPABILITY) entries.delete(id);
  await applyAcademyListing(svc, store, { apply: true, author: `operacion:${REVIEW_ID_2026_12_09_ACADEMY}` });
  const mediaStore = new MemoryMediaStore();
  const media = new MediaService({ store: mediaStore, web: store });
  return { store, svc, media, mediaStore };
}
const fingerprint = async (store: MemoryWebStore) => {
  const out: Record<string, string> = {};
  for (const p of PRODUCTS) if (p.key !== ACADEMY_KEY) { const e = await store.getEntry("product", p.key); out[p.key] = JSON.stringify([e?.publication, e?.draftVersion, e?.publishedVersion, e?.draft]); }
  return out;
};

// La codificación real (WebP y AVIF a cuatro anchos por imagen) tarda varios segundos
const SLOW = 60_000;
describe("portada de Elephant Academy", () => {
  it("la simulación informa y no sube ni cambia nada", async () => {
    const { store, svc, media, mediaStore } = await production();
    const v = (await store.getEntry("product", ACADEMY_KEY))!.draftVersion;
    const rep = await applyAcademyCover(svc, store, media, { apply: false, author: AUTHOR });
    expect(rep.before).toBe("sin portada");
    expect(new Set(Object.values(rep.images).map((i) => i.id)).size).toBe(3);
    expect(rep.uploaded).toEqual([]);
    expect(rep.conflicts).toEqual([]);
    expect((await mediaStore.list()).length).toBe(0);
    expect((await store.getEntry("product", ACADEMY_KEY))!.draftVersion).toBe(v);
  });

  it("aplica: sube los tres recortes con la forma de Campaigns y cambia solo la imagen de la ficha", async () => {
    const { store, svc, media, mediaStore } = await production();
    const others = await fingerprint(store);
    const before = productDraft.parse((await store.getEntry("product", ACADEMY_KEY))!.draft);
    const rep = await applyAcademyCover(svc, store, media, { apply: true, author: AUTHOR });
    expect(rep.conflicts).toEqual([]);
    expect(rep.uploaded.length).toBe(3);
    expect(rep.published).toEqual([`product:${ACADEMY_KEY}`]);
    // Tamaños: tarjeta 16:9, cabecera 2,4:1 y cabecera móvil 4:5, como Campaigns
    const dims = Object.fromEntries((await mediaStore.list()).map((m) => [`${m.width}x${m.height}`, m.alt]));
    expect(Object.keys(dims).sort()).toEqual(["1080x1350", "1600x667", "1600x900"]);
    expect(Object.values(dims).every((a) => a.length > 20 && a.length <= 160)).toBe(true);
    const e = (await store.getEntry("product", ACADEMY_KEY))!;
    expect(e.publication).toBe("published");
    expect(e.publishedVersion).toBe(e.draftVersion);
    const after = productDraft.parse(e.draft);
    expect(after.commercial?.media?.card?.src).toMatch(/^https:\/\/admin\.bigelephant\.es\/cp\/v1\/public\/media\/[a-f0-9]{32}\/w1600\.webp$/);
    expect(after.commercial?.media?.hero?.src).toMatch(/\/w1600\.webp$/);
    expect(after.commercial?.media?.hero?.mobileSrc).toMatch(/\/w1600\.webp$/);
    // Todo lo demás de la ficha, idéntico
    const strip = (d: typeof after) => JSON.stringify({ ...d, commercial: { ...d.commercial, media: undefined } });
    expect(strip(after)).toBe(strip(before));
    expect(await fingerprint(store)).toEqual(others);
    // y el escaparate la recibe
    const site = await svc.publicSite("published");
    const panel = panelCatalog(quoteCatalogFromSite(site as never).products, { version: "t", purchasesEnabled: true, site: site as never, marketplace: { doc: null, plan: "business" } });
    const item = panel.items.find((i) => i.key === ACADEMY_KEY)!;
    expect(item.commercialStatus).toBe("coming_soon");
    expect(item.monthly).toBeNull();
    expect(JSON.stringify(item.card)).toContain(after.commercial!.media!.card!.src);
  }, SLOW);

  it("repetirla no cambia nada y una portada existente se respeta", async () => {
    const { store, svc, media, mediaStore } = await production();
    await applyAcademyCover(svc, store, media, { apply: true, author: AUTHOR });
    const v = (await store.getEntry("product", ACADEMY_KEY))!.draftVersion;
    const rep = await applyAcademyCover(svc, store, media, { apply: true, author: AUTHOR });
    expect(rep.uploaded).toEqual([]);
    expect(rep.published).toEqual([]);
    expect(rep.conflicts.join(" ")).toContain("ya tiene portada");
    expect((await store.getEntry("product", ACADEMY_KEY))!.draftVersion).toBe(v);
    expect((await mediaStore.list()).length).toBe(3);
  }, SLOW);

  it("un borrador pendiente de otra persona no se sobrescribe ni se publica", async () => {
    const { store, svc, media, mediaStore } = await production();
    const e = (await store.getEntry("product", ACADEMY_KEY))!;
    const d = productDraft.parse(e.draft);
    await svc.save("product", ACADEMY_KEY, { draft: { ...d, tagline: "Texto pendiente de Dirección" }, expectedVersion: e.draftVersion }, "operator:7");
    const rep = await applyAcademyCover(svc, store, media, { apply: true, author: AUTHOR });
    expect(rep.conflicts.join(" ")).toContain("operator:7");
    expect(rep.published).toEqual([]);
    expect((await mediaStore.list()).length).toBe(0);
    expect(productDraft.parse((await store.getEntry("product", ACADEMY_KEY))!.draft).tagline).toBe("Texto pendiente de Dirección");
  });
});
