/**
 * Elephant Academy en venta directa (10/12/2026): precio mensual de 29,00 € + IVA, apertura de la venta SOLO con el Price de Stripe
 * enlazado, textos coherentes en tarjeta y ficha con y sin acceso, y respeto de lo decidido en el CRM. Datos sintéticos en memoria.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { ACADEMY_KEY } from "./catalog/review20261129academy";
import { ACADEMY_CAPABILITY, REVIEW_ID_2026_12_09_ACADEMY, applyAcademyListing } from "./catalog/review20261209academy";
import { ACADEMY_AUTOMATIC_ACTIVATION, ACADEMY_MONTHLY_CENTS, REVIEW_ID_2026_12_10_ACADEMY_SALE, applyAcademySale } from "./catalog/review20261210academySale";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { desiredCatalog } from "./stripe/catalog";
import { catalogFromWebStore } from "./subscriptions/ports";
import { panelCatalog } from "./commerce/panelCatalog";
import { buildConnectCatalog, INCLUDED_IN_PLAN_HEADLINES } from "./connectMarketplace";
import { connectAction } from "../shared/connectMarketplace";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { productDraft } from "./web/schemas";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const NOW = Date.UTC(2026, 11, 10, 12);
const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const AUTHOR = `operacion:${REVIEW_ID_2026_12_10_ACADEMY_SALE}`;

async function world() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
  await seedElephantSource(svc, store, { products: PRODUCTS.filter((p) => p.key !== ACADEMY_KEY) });
  const entries = (store as unknown as { entries: Map<number, { kind: string; key: string }> }).entries;
  for (const [id, e] of Array.from(entries)) if (e.kind === "capability" && e.key === ACADEMY_CAPABILITY) entries.delete(id);
  await applyAcademyListing(svc, store, { apply: true, author: `operacion:${REVIEW_ID_2026_12_09_ACADEMY}` });
  return { store, svc };
}

async function items(store: MemoryWebStore, svc: WebAdminService) {
  const site = await svc.publicSite("published");
  const panel = panelCatalog(quoteCatalogFromSite(site as never).products, { version: "t", purchasesEnabled: true, site: site as never, activation: new Map(), marketplace: { doc: null, plan: "business" } });
  return panel.items.filter((i) => i.key === ACADEMY_KEY);
}
const build = (its: Awaited<ReturnType<typeof items>>, o: { licensed: boolean }) =>
  buildConnectCatalog({ items: its as never }, [], NOW, "business", (caps) => (caps.includes("learning") && o.licensed ? "/admin/formacion" : null), { enforcing: true, licensedModules: o.licensed ? ["learning"] : [] })[0];

const never = async () => false;
const always = async () => true;

describe("Elephant Academy · venta directa a 29,00 € + IVA", () => {
  it("simulación: no cambia nada y dice qué haría", async () => {
    const { store, svc } = await world();
    const r = await applyAcademySale(svc, store, never, { apply: false, author: AUTHOR });
    expect(r.apply).toBe(false);
    expect(r.changed.join(" ")).toMatch(/precio mensual/);
    expect(await store.listPrices((await store.getEntry("product", ACADEMY_KEY))!.id)).toEqual([]);
    expect((await items(store, svc))[0].commercialStatus).toBe("coming_soon");
  });

  it("fase 1: crea y aprueba el precio, prepara el Price de Stripe y NO abre la venta mientras no esté enlazado", async () => {
    const { store, svc } = await world();
    // Antes: «Próximamente» sin marca ni precio: Stripe no pide nada para Academy
    expect((await desiredCatalog(catalogFromWebStore(store))).some((x) => x.productKey === ACADEMY_KEY)).toBe(false);
    const r = await applyAcademySale(svc, store, never, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    const entry = (await store.getEntry("product", ACADEMY_KEY))!;
    const prices = await store.listPrices(entry.id);
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({ kind: "monthly", amountCents: ACADEMY_MONTHLY_CENTS, currency: "EUR", taxRateBp: 2100, taxIncluded: false, status: "approved" });
    expect(r.stripePending).toEqual([expect.objectContaining({ key: ACADEMY_KEY, webPriceId: prices[0].id, amountCents: 2900, interval: "month", lookupKey: `es:${ACADEMY_KEY}:monthly:eur:v${prices[0].id}` })]);
    const d = productDraft.parse((await store.getEntry("product", ACADEMY_KEY))!.draft);
    expect(d.catalog.commercialStatus).toBe("coming_soon");
    expect(d.catalog.stripePrepared).toBe(true);
    // Sin el Price enlazado nadie puede contratar: sigue «Próximamente»
    const c = build(await items(store, svc), { licensed: false });
    expect(c.state).toBe("coming_soon");
    expect(c.purchasable).toBe(false);
    // El catálogo de Stripe ya pide su Price (no vendible todavía): una persona lo crea y se sincroniza
    const wanted = (await desiredCatalog(catalogFromWebStore(store))).find((x) => x.productKey === ACADEMY_KEY);
    expect(wanted).toMatchObject({ amountCents: 2900, interval: "month", sellable: false, webPriceId: prices[0].id });
    // Repetirla no duplica nada
    const again = await applyAcademySale(svc, store, never, { apply: true, author: AUTHOR });
    expect(await store.listPrices(entry.id)).toHaveLength(1);
    expect(again.changed).toEqual([]);
  });

  it("fase 2: con el Price enlazado abre la venta; tarjeta y ficha muestran 29,00 € + IVA y «Contratar», sin «Próximamente»", async () => {
    const { store, svc } = await world();
    await applyAcademySale(svc, store, never, { apply: true, author: AUTHOR });
    const r = await applyAcademySale(svc, store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts).toEqual([]);
    expect(r.stripePending).toEqual([]);
    expect(r.changed.join(" ")).toMatch(/coming_soon → available/);
    const c = build(await items(store, svc), { licensed: false });
    expect(c.state).toBe("available");
    expect(c.purchasable).toBe(true);
    expect(c.includedInPlan).toBe(false);
    expect(c.prices).toEqual([expect.objectContaining({ kind: "monthly", amountCents: 2900, currency: "EUR", taxIncluded: false, taxRateBp: 2100 })]);
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true, interestEnabled: false })).toBe("purchase");
    const visible = [c.sheet.headline, c.sheet.valueProposition, c.sheet.longDescription, c.tagline, c.description, ...c.requirements, ...c.reasons, ...c.sheet.benefits, ...c.sheet.faq.map((f) => `${f.q} ${f.a}`), c.sheet.terms.activation, c.sheet.terms.cancellation].filter(Boolean).join(" | ");
    expect(visible).not.toMatch(/pr[óo]ximamente|todav[íi]a no se puede contratar|precio a consultar/i);
    expect(c.sheet.terms.activation).toBe(ACADEMY_AUTOMATIC_ACTIVATION);
    expect(c.sheet.faq.map((f) => f.q)).toContain("¿Cuánto cuesta?");
    // La ficha describe los límites reales: 10 GB por empresa y 2 GB por fichero; al llegar al límite no se sube más y lo existente se conserva
    const limits = c.sheet.faq.find((f) => /subir/.test(f.q))!.a;
    expect(limits).toMatch(/10 GB/);
    expect(limits).toMatch(/2 GB/);
    expect(limits).toMatch(/sigue disponible/);
    expect(c.sheet.benefits).toContain("10 GB para vídeo, audio y PDF");
    const pub = productDraft.parse((await store.getEntry("product", ACADEMY_KEY))!.draft);
    expect(pub.catalog.quotas).toEqual([expect.objectContaining({ metric: "learning_storage_gb", included: 10, unit: "GB" })]);
    // La portada y el resto de la ficha se conservan
    expect(c.sheet.excludes).toEqual(expect.arrayContaining(["Certificados y SCORM (no incluidos)"]));
    // Idempotente
    const again = await applyAcademySale(svc, store, always, { apply: true, author: AUTHOR });
    expect(again.changed).toEqual([]);
    expect(again.already).toEqual([ACADEMY_KEY]);
  });

  it("con acceso previo (Quantum): «Incluido en tu plan» y «Abrir módulo», sin precio, sin contratar y sin textos de compra", async () => {
    const { store, svc } = await world();
    await applyAcademySale(svc, store, never, { apply: true, author: AUTHOR });
    await applyAcademySale(svc, store, always, { apply: true, author: AUTHOR });
    const c = build(await items(store, svc), { licensed: true });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(true);
    expect(c.openPath).toBe("/admin/formacion");
    expect(c.purchasable).toBe(false);
    expect(c.prices).toEqual([]);
    expect(c.sheet.headline).toBe(INCLUDED_IN_PLAN_HEADLINES[ACADEMY_KEY]);
    expect(c.sheet.offer).toBeNull();
    expect(c.sheet.terms).toEqual({ commitment: null, cancellation: null, activation: null });
    expect(c.sheet.howItWorks.map((x) => x.title)).not.toContain("Contratación");
    expect(c.sheet.faq.map((f) => f.q)).not.toContain("¿Cuánto cuesta?");
    expect(c.sheet.faq.map((f) => f.q)).not.toContain("¿Cómo me doy de baja?");
    expect(c.sheet.faq.map((f) => f.q).join(" ")).not.toMatch(/subir/);
    expect([...c.sheet.benefits, ...c.sheet.excludes].join(" ")).not.toMatch(/GB/);
    const visible = [c.sheet.headline, c.tagline, c.description, ...c.requirements, ...c.reasons, ...c.sheet.faq.map((f) => f.q)].filter(Boolean).join(" | ");
    expect(visible).not.toMatch(/pr[óo]ximamente|todav[íi]a no se puede contratar|cu[áa]nto cuesta/i);
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true, interestEnabled: false })).toBe("none");
  });

  it("respeta el CRM: otro precio mensual, precio anual, borrador ajeno o estado distinto se informan y no se tocan", async () => {
    // Otro precio mensual aprobado
    let w = await world();
    let e = (await w.store.getEntry("product", ACADEMY_KEY))!;
    const p = await w.svc.addPrice(ACADEMY_KEY, { kind: "monthly", amountCents: 3500, taxRateBp: 2100 }, "operator:crm");
    await w.svc.approvePrice(p.id, "operator:crm");
    let r = await applyAcademySale(w.svc, w.store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts.join(" ")).toMatch(/no es 2900/);
    expect((await w.store.listPrices(e.id)).map((x) => x.amountCents)).toEqual([3500]);
    expect(productDraft.parse((await w.store.getEntry("product", ACADEMY_KEY))!.draft).catalog.commercialStatus).toBe("coming_soon");
    // Precio anual aprobado
    w = await world();
    e = (await w.store.getEntry("product", ACADEMY_KEY))!;
    const y = await w.svc.addPrice(ACADEMY_KEY, { kind: "yearly", amountCents: 29000, taxRateBp: 2100 }, "operator:crm");
    await w.svc.approvePrice(y.id, "operator:crm");
    r = await applyAcademySale(w.svc, w.store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts.join(" ")).toMatch(/otros precios aprobados/);
    // Borrador ajeno sin publicar
    w = await world();
    e = (await w.store.getEntry("product", ACADEMY_KEY))!;
    const d = productDraft.parse(e.draft);
    await w.svc.save("product", ACADEMY_KEY, { draft: { ...d, tagline: "Texto de otra persona" }, expectedVersion: e.draftVersion }, "operator:marta");
    r = await applyAcademySale(w.svc, w.store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts.join(" ")).toMatch(/cambios sin publicar/);
    expect(await w.store.listPrices(e.id)).toEqual([]);
    // Despublicado
    w = await world();
    await w.svc.unpublish("product", ACADEMY_KEY, "operator:marta");
    r = await applyAcademySale(w.svc, w.store, always, { apply: true, author: AUTHOR });
    expect(r.conflicts.join(" ")).toMatch(/no está publicado/);
  }, 60_000);

  it("no toca los demás productos: la huella de sus precios y estados es la misma antes y después", async () => {
    const { store, svc } = await world();
    const academyId = (await store.getEntry("product", ACADEMY_KEY))!.id;
    const snap = async () => JSON.stringify([(await store.listPrices()).filter((p) => p.entryId !== academyId).map((p) => [p.id, p.status, p.amountCents]), (await store.listEntries({ kind: "product" })).filter((x) => x.key !== ACADEMY_KEY).map((x) => [x.key, x.draftVersion, x.publishedVersion])]);
    const before = await snap();
    await applyAcademySale(svc, store, never, { apply: true, author: AUTHOR });
    await applyAcademySale(svc, store, always, { apply: true, author: AUTHOR });
    expect(await snap()).toBe(before);
  });
});
