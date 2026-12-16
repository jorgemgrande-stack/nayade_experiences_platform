/**
 * Elephant IA · recorrido de venta (16/12/2026): la ficha madre se vende por sus tramos y la revisión corrige la frase
 * antigua sin pisar lo decidido en el CRM. Datos sintéticos en memoria.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { applyElephantIa } from "./catalog/review20261215elephantIa";
import { attachProductTiers, type PanelCatalogItem } from "./commerce/panelCatalog";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { productDraft } from "./web/schemas";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const refs = { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null };
const OLD = "La inteligencia artificial de tu empresa, medida en créditos: un crédito equivale a una respuesta corriente.";

const item = (key: string, commercialStatus: PanelCatalogItem["commercialStatus"], purchasable: boolean, monthly: number | null) =>
  ({ key, name: key, commercialStatus, purchasable, monthly: monthly === null ? null : { amountCents: monthly, currency: "EUR", taxIncluded: false, unit: null } }) as unknown as PanelCatalogItem;

describe("Elephant IA · ficha madre y tramos en el panel", () => {
  it("con un tramo a la venta, la ficha madre deja de ser «Próximamente» y se contrata eligiendo tramo", () => {
    const items = [item("connect-ai", "coming_soon", false, null), item("connect-ai-3000", "available", true, 1900), item("connect-ai-10000", "available", true, 4900)];
    attachProductTiers(items);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: "connect-ai", commercialStatus: "available", purchasable: true });
    expect(items[0].tiers?.map((t) => [t.key, t.purchasable])).toEqual([["connect-ai-3000", true], ["connect-ai-10000", true]]);
  });

  it("sin ningún tramo a la venta, la ficha madre sigue como estaba", () => {
    const items = [item("connect-ai", "coming_soon", false, null), item("connect-ai-3000", "coming_soon", false, 1900)];
    attachProductTiers(items);
    expect(items[0]).toMatchObject({ commercialStatus: "coming_soon", purchasable: false });
  });
});

describe("Elephant IA · la revisión no reabre planes cerrados", () => {
  it("con precios aprobados y enlazados, solo abre los productos autorizados y respeta el resto", async () => {
    const store = new MemoryWebStore();
    const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
    await seedElephantSource(svc, store, { products: PRODUCTS });
    await applyElephantIa(svc, store, async () => false, { apply: true, author: "operacion:test" });
    for (const key of ["connect-ai-3000", "connect-ai-10000", "connect-ai-30000", "connect-ai-own"]) {
      const e = (await store.getEntry("product", key))!;
      for (const p of await store.listPrices(e.id)) if (p.status !== "approved") await svc.approvePrice(p.id, "operator:test");
    }
    const status = async (key: string) => productDraft.parse((await store.getEntry("product", key))!.draft).catalog.commercialStatus;
    const rep = await applyElephantIa(svc, store, async () => true, { apply: true, author: "operacion:test" });
    expect(await status("connect-ai-own")).toBe("available");
    for (const key of ["connect-ai-3000", "connect-ai-10000", "connect-ai-30000"]) expect(await status(key)).toBe("coming_soon");
    expect(rep.conflicts.filter((c) => c.includes("sigue cerrada"))).toHaveLength(3);
  });
});

describe("Elephant IA · corrección de la descripción", () => {
  async function world() {
    const store = new MemoryWebStore();
    const svc = new WebAdminService({ store, refs, now: () => 1_790_000_000_000 });
    await seedElephantSource(svc, store, { products: PRODUCTS });
    await applyElephantIa(svc, store, async () => false, { apply: true, author: "operacion:test" });
    return { store, svc };
  }
  const text = async (store: MemoryWebStore, key: string) => productDraft.parse((await store.getEntry("product", key))!.draft).description;

  it("sustituye solo la frase antigua y respeta cualquier otro texto del CRM", async () => {
    const { store, svc } = await world();
    for (const [key, description] of [["connect-ai-3000", OLD], ["connect-ai-own", "Texto propio decidido en el CRM"]] as const) {
      const cur = (await store.getEntry("product", key))!;
      await svc.save("product", key, { draft: { ...productDraft.parse(cur.draft), description }, expectedVersion: cur.draftVersion }, "operator:test");
    }
    const sim = await applyElephantIa(svc, store, async () => false, { apply: false, author: "operacion:test" });
    expect(sim.changed.filter((c) => c.includes("descripción"))).toEqual(["connect-ai-3000: descripción sin promesa de respuestas por crédito"]);
    expect(await text(store, "connect-ai-3000")).toBe(OLD);
    await applyElephantIa(svc, store, async () => false, { apply: true, author: "operacion:test" });
    expect(await text(store, "connect-ai-3000")).not.toMatch(/respuesta corriente/);
    expect(await text(store, "connect-ai-3000")).toMatch(/según su longitud/);
    expect(await text(store, "connect-ai-own")).toBe("Texto propio decidido en el CRM");
    const again = await applyElephantIa(svc, store, async () => false, { apply: true, author: "operacion:test" });
    expect(again.changed.filter((c) => c.includes("descripción"))).toEqual([]);
  });
});
