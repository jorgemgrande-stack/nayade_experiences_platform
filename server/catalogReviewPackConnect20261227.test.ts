/**
 * Revisión del 27/12/2026: Elephant Connect (pack) de «En preparación» a contratación asistida.
 * Solo estado comercial y nivel de implantación: ni precios, ni Stripe, ni otros productos.
 */
import { describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { applyListingReview } from "./catalog/review20261108fichas";
import { PACK_CONNECT_2026_12_27, PACK_CONNECT_KEY, PACK_CONNECT_NOMBRE_2026_12_27, REVIEW_ID_2026_12_27_PACK_CONNECT } from "./catalog/review20261227pack";
import { productDraft } from "./web/schemas";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const AUTHOR = `operacion:${REVIEW_ID_2026_12_27_PACK_CONNECT}`;

/** Como production antes de la revisión: el pack publicado «En preparación», nivel 3. */
async function production() {
  const store = new MemoryWebStore();
  const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
  await seedElephantSource(svc, store);
  const e = (await store.getEntry("product", PACK_CONNECT_KEY))!;
  const d = productDraft.parse(e.draft);
  const old = productDraft.parse({ ...d, catalog: { ...d.catalog, commercialStatus: "in_preparation", implementationLevel: 3 } });
  const saved = await svc.save("product", PACK_CONNECT_KEY, { draft: old, expectedVersion: e.draftVersion }, "operator:1");
  await svc.publish("product", PACK_CONNECT_KEY, saved.draftVersion, "operator:1");
  return { store, svc };
}
const read = async (store: MemoryWebStore, key = PACK_CONNECT_KEY) => productDraft.parse((await store.getEntry("product", key))!.draft);

describe("revisión del 27/12/2026: Elephant Connect bajo solicitud asistida", () => {
  it("la semilla ya nace como contratación asistida", async () => {
    const store = new MemoryWebStore();
    const svc = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => 1_797_000_000_000 });
    await seedElephantSource(svc, store);
    expect((await read(store)).catalog.commercialStatus).toBe("on_request");
  });
  it("pasa a on_request sin tocar precios, Stripe ni otros productos", async () => {
    const k = await production();
    const prices = JSON.stringify(await k.store.listPrices());
    const others = JSON.stringify(await Promise.all(["connect-voice", "connect-reception-ai", "connect-whatsapp-ai", "enterprise", "life-net", "connect-pack-ai"].map(async (x) => (await k.store.getEntry("product", x))?.draftVersion ?? null)));
    const before = await read(k.store);
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PACK_CONNECT_2026_12_27 });
    expect(r.conflicts.join(" | ")).toBe("");
    expect(r.changed).toHaveLength(1);
    expect(r.changed[0]).toContain(`${PACK_CONNECT_KEY}: in_preparation → on_request`);
    const d = await read(k.store);
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(d.catalog.implementationLevel).toBe(1);
    expect(d.catalog.stripePrepared).toBe(false);
    expect(d.catalog.bundleOf).toEqual(before.catalog.bundleOf);
    expect(d.technicalStatus).toBe(before.technicalStatus);
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    expect(JSON.stringify(await Promise.all(["connect-voice", "connect-reception-ai", "connect-whatsapp-ai", "enterprise", "life-net", "connect-pack-ai"].map(async (x) => (await k.store.getEntry("product", x))?.draftVersion ?? null)))).toBe(others);
  });
  it("es idempotente: la segunda ejecución no cambia nada", async () => {
    const k = await production();
    await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PACK_CONNECT_2026_12_27 });
    const version = (await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion;
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PACK_CONNECT_2026_12_27 });
    expect(r.changed).toEqual([]);
    expect(r.already).toEqual([PACK_CONNECT_KEY]);
    expect((await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion).toBe(version);
  });
  it("la simulación (sin apply) no escribe", async () => {
    const k = await production();
    const version = (await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion;
    await applyListingReview(k.svc, k.store, { apply: false, author: AUTHOR, changes: PACK_CONNECT_2026_12_27 });
    expect((await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion).toBe(version);
    expect((await read(k.store)).catalog.commercialStatus).toBe("in_preparation");
  });
});

describe("revisión del 27/12/2026: nombre público «Elephant Connect»", () => {
  it("cambia solo el nombre, desde «Paquete Communications»; sin tocar estado, precios ni otros productos; idempotente", async () => {
    const k = await production();
    const e = (await k.store.getEntry("product", PACK_CONNECT_KEY))!;
    const named = productDraft.parse({ ...(await read(k.store)), name: "Paquete Communications", catalog: { ...(await read(k.store)).catalog, commercialStatus: "on_request", implementationLevel: 1 } });
    const saved = await k.svc.save("product", PACK_CONNECT_KEY, { draft: named, expectedVersion: e.draftVersion }, "operator:1");
    await k.svc.publish("product", PACK_CONNECT_KEY, saved.draftVersion, "operator:1");
    const prices = JSON.stringify(await k.store.listPrices());
    const r = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PACK_CONNECT_NOMBRE_2026_12_27 });
    expect(r.conflicts.join(" | ")).toBe("");
    const d = await read(k.store);
    expect(d.name).toBe("Elephant Connect");
    expect(d.catalog.commercialStatus).toBe("on_request");
    expect(JSON.stringify(await k.store.listPrices())).toBe(prices);
    const v = (await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion;
    const again = await applyListingReview(k.svc, k.store, { apply: true, author: AUTHOR, changes: PACK_CONNECT_NOMBRE_2026_12_27 });
    expect(again.changed).toEqual([]);
    expect((await k.store.getEntry("product", PACK_CONNECT_KEY))!.draftVersion).toBe(v);
  });
});
