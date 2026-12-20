import { describe, it, expect } from "vitest";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { TariffError } from "./planCatalogProjection";

type Site = Awaited<ReturnType<ConstructorParameters<typeof PlanCatalogAuthority>[0]>>;
const price = (kind: string, amountCents: number) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false });
const plan = (key: string, prices: unknown[], status = "available") => ({ key, family: "core_plan", sortOrder: 1, name: key, prices, catalog: { commercialStatus: status } });
const site = (version: string, products: unknown[]): Site => ({ version, generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] } });

/** «Base de datos» compartida: lo único persistente. Cada réplica es una autoridad con su propia caché. */
class SharedDb {
  doc: Site = site("v1", [plan("essential", [price("monthly", 2900), price("yearly", 27900)]), plan("business", [price("monthly", 7900)])]);
  reads = 0;
  loader = async () => { this.reads++; return this.doc; };
}

describe("D2: autoridad persistente con caché invalidable (dos réplicas y reinicio)", () => {
  it("dos réplicas ven lo mismo y una retirada publicada en la base invalida la tarifa en ambas al contratar", async () => {
    const db = new SharedDb();
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    const b = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    expect((await a.tariffForContract("business", "monthly")).amountCents).toBe(7900);
    expect((await b.tariffForContract("business", "monthly")).amountCents).toBe(7900);
    db.doc = site("v2", [plan("essential", [price("monthly", 2900)])]); // se retira business y la tarifa anual
    // La caché tolerante de B sigue sirviendo v1 (listados)…
    expect((await b.read()).version).toBe("v1");
    // …pero contratar relee SIEMPRE de la base, en cualquier réplica
    for (const r of [a, b]) {
      await expect(r.tariffForContract("business", "monthly")).rejects.toBeInstanceOf(TariffError);
      await expect(r.tariffForContract("essential", "yearly")).rejects.toThrow(/retirad|tarifa/);
      expect((await r.tariffForContract("essential", "monthly")).amountCents).toBe(2900);
    }
  });
  it("tras reiniciar (réplica nueva, sin memoria) la autoridad es la base, no el proceso", async () => {
    const db = new SharedDb();
    db.doc = site("v7", [plan("essential", [price("monthly", 3100)])]);
    const reiniciada = new PlanCatalogAuthority(db.loader);
    const t = await reiniciada.tariffForContract("essential", "monthly");
    expect(t).toMatchObject({ amountCents: 3100, catalogVersion: "v7" });
  });
  it("un cambio de importe se ve al contratar aunque la caché tolerante no haya caducado; quien vio la versión anterior debe reconfirmar", async () => {
    const db = new SharedDb();
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    const seen = (await a.read()).version;
    db.doc = site("v3", [plan("essential", [price("monthly", 3300)])]);
    await expect(a.tariffForContract("essential", "monthly", { seenVersion: seen })).rejects.toMatchObject({ code: "stale_version" });
    expect((await a.tariffForContract("essential", "monthly", { seenVersion: "v3" })).amountCents).toBe(3300);
  });
  it("la caché evita lecturas repetidas y se invalida con invalidate() o por tiempo", async () => {
    const db = new SharedDb();
    let t = 0;
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 1000, now: () => t });
    await a.read(); await a.read();
    expect(db.reads).toBe(1);
    a.invalidate(); await a.read();
    expect(db.reads).toBe(2);
    t = 5000; await a.read();
    expect(db.reads).toBe(3);
  });
  it("«bajo solicitud» no se contrata nunca por defecto", async () => {
    const db = new SharedDb();
    db.doc = site("v4", [plan("hotel", [price("monthly", 5900)], "on_request")]);
    await expect(new PlanCatalogAuthority(db.loader).tariffForContract("hotel", "monthly")).rejects.toThrow(/todavía/);
  });
  it("si la base devuelve una vista previa, se rechaza (nunca contrata con borradores)", async () => {
    const a = new PlanCatalogAuthority(async () => ({ ...site("p", []), preview: true }));
    await expect(a.fresh()).rejects.toThrow(/PUBLICADO/);
  });
});
