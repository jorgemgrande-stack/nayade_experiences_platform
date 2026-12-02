/**
 * Salida pública del catálogo y capacidades: una capacidad que SOLO nombran productos ocultos (internos o «No publicado»)
 * no sale en `publicSite`. Todo lo demás se conserva: con el catálogo semilla no desaparece ninguna capacidad y la
 * versión del documento es la misma que sin el filtro.
 */
import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { WebAdminService, withoutInternal, withoutUnpublished, type SiteDocument } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { seedElephantSource } from "./catalog/seed";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const NOW = Date.UTC(2026, 9, 20, 9);
const setup = async () => {
  const store = new MemoryWebStore();
  const web = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => NOW });
  await seedElephantSource(web, store);
  return web;
};
const mark = async (web: WebAdminService, key: string, catalog: Record<string, unknown>) => {
  const { entry: e } = await web.get("product", key);
  const draft = structuredClone(e.draft) as Record<string, unknown> & { catalog?: Record<string, unknown> };
  draft.catalog = { ...(draft.catalog ?? {}), ...catalog };
  const saved = await web.save("product", key, { draft, expectedVersion: e.draftVersion }, "operator:test");
  await web.publish("product", key, saved.draftVersion, "operator:test");
};
const caps = (s: SiteDocument) => s.catalog.capabilities.map((c) => c.key);
/** Capacidades que nombra algún producto del documento. */
const named = (s: SiteDocument) => new Set(s.catalog.products.flatMap((p) => (p as { catalog?: { capabilities?: string[] } }).catalog?.capabilities ?? []));

type P = { key: string; capabilities: string[]; internalOnly?: boolean; unpublished?: boolean };
const doc = (products: P[], capabilities: string[]): SiteDocument =>
  ({
    version: "v",
    generatedAt: NOW,
    preview: false,
    content: {},
    catalog: {
      products: products.map((p) => ({
        key: p.key,
        catalog: { capabilities: p.capabilities, ...(p.internalOnly ? { internalOnly: true } : {}), ...(p.unpublished ? { commercialStatus: "unpublished" } : {}) },
      })),
      promotions: [],
      capabilities: capabilities.map((key, i) => ({ key, sortOrder: i })),
    },
  }) as unknown as SiteDocument;
const publicOf = (s: SiteDocument) => withoutUnpublished(withoutInternal(s));

describe("capacidades de productos ocultos en la salida pública", () => {
  it("catálogo semilla: no desaparece ninguna capacidad y la versión es la misma que sin el filtro", async () => {
    const web = await setup();
    const full = await web.site("published");
    const pub = await web.publicSite("published");
    expect(caps(pub)).toEqual(caps(full));
    expect(caps(pub)).toContain("learning");
    // La versión que daba el filtro anterior (mismos productos y promociones, TODAS las capacidades)
    const before = crypto
      .createHash("sha256")
      .update(JSON.stringify({ catalog: { products: pub.catalog.products, promotions: pub.catalog.promotions, capabilities: full.catalog.capabilities }, content: pub.content, preview: pub.preview }))
      .digest("hex")
      .slice(0, 16);
    expect(pub.version).toBe(before);
  });

  it.each([
    ["«No publicado»", { commercialStatus: "unpublished" }],
    ["interno", { internalOnly: true }],
  ])("Academy como producto %s: `learning` no sale en lo público, sigue en el documento interno y nada más desaparece", async (_n, flag) => {
    const web = await setup();
    const before = await web.publicSite("published");
    await mark(web, "connect-academy", flag);
    expect(caps(await web.site("published"))).toContain("learning");
    const pub = await web.publicSite("published");
    expect(caps(before).filter((c) => !caps(pub).includes(c))).toEqual(["learning"]);
    expect(JSON.stringify(pub.catalog)).not.toContain("Elephant Academy");
    expect(pub.version).not.toBe(before.version);
    expect(caps(await web.publicSite("preview"))).not.toContain("learning");
  });

  it("una capacidad compartida con un producto visible se conserva", async () => {
    const web = await setup();
    const full = await web.site("published");
    await mark(web, "connect-tax", { commercialStatus: "unpublished" });
    const pub = await web.publicSite("published");
    for (const c of caps(full)) if (named(pub).has(c)) expect(caps(pub)).toContain(c);
    expect(caps(publicOf(doc([{ key: "oculto", capabilities: ["a", "b"], unpublished: true }, { key: "visible", capabilities: ["b"] }], ["a", "b"])))).toEqual(["b"]);
  });

  it("una capacidad que no nombra ningún producto no cambia", () => {
    const s = publicOf(doc([{ key: "oculto", capabilities: ["a"], internalOnly: true }, { key: "visible", capabilities: ["b"] }], ["a", "b", "suelta"]));
    expect(caps(s)).toEqual(["b", "suelta"]);
  });

  it("repartida entre un interno y un «No publicado», sin ninguno visible, tampoco sale", () => {
    const s = publicOf(doc([{ key: "i", capabilities: ["a"], internalOnly: true }, { key: "u", capabilities: ["a"], unpublished: true }, { key: "v", capabilities: ["b"] }], ["a", "b"]));
    expect(caps(s)).toEqual(["b"]);
  });

  it("si toda capacidad la nombra un producto visible, ocultar otros productos nunca la retira", () => {
    const s = doc([{ key: "v", capabilities: ["a", "b"] }, { key: "i", capabilities: ["a"], internalOnly: true }, { key: "u", capabilities: ["b"], unpublished: true }], ["a", "b"]);
    expect(caps(publicOf(s))).toEqual(["a", "b"]);
  });
});
