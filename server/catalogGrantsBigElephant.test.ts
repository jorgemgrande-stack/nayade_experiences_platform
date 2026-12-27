/**
 * Concesiones del catálogo publicado a big-elephant (server/dataSources/catalogGrantsBigElephant.ts), con el almacén en memoria:
 * simulación por defecto, idempotencia, reversión y que otra empresa no recibe nada. La prueba con MySQL real está en
 * catalogGrantsBigElephant.mysql.test.ts.
 */
import { describe, expect, it } from "vitest";
import { MemoryDataGrantStore } from "./dataSources/store";
import { DataGrantService } from "./dataSources/service";
import { SOURCE_DESCRIPTORS, type SourceDescriptor } from "./dataSources/descriptors";
import { BIG_ELEPHANT_GRANT_TARGETS, BIG_ELEPHANT_TENANT, publicFieldsFor, runBigElephantGrants, type CatalogGrantDeps } from "./dataSources/catalogGrantsBigElephant";
import { isGrantActive } from "./dataSources/model";
import { planCatalogDescriptor } from "./dataSources/planCatalogDescriptor";

const mk = (over: Partial<CatalogGrantDeps> = {}) => {
  const store = new MemoryDataGrantStore();
  const audit: Array<{ tenant: string; action: string }> = [];
  const deps: CatalogGrantDeps = {
    store, service: new DataGrantService(store), sources: SOURCE_DESCRIPTORS, tenantExists: async (id) => id === BIG_ELEPHANT_TENANT,
    audit: (tenant, action) => void audit.push({ tenant, action }), actor: "operator:prueba", ...over,
  };
  return { store, deps, audit };
};

describe("concesiones de big-elephant", () => {
  it("la lista cerrada son exactamente cuatro pares fuente+colección", () => {
    expect(BIG_ELEPHANT_GRANT_TARGETS.map((t) => `${t.sourceKey}/${t.collection}`)).toEqual(["catalogo-planes/planes", "catalogo-planes/tarifas", "catalogo-cotizador/items", "catalogo-cotizador/resumen"]);
    expect(BIG_ELEPHANT_GRANT_TARGETS.some((t) => t.collection === "*")).toBe(false);
  });
  it("simulación por defecto: no escribe nada", async () => {
    const { store, deps, audit } = mk();
    const rows = await runBigElephantGrants(deps, { mode: "grant", apply: false });
    expect(rows.map((r) => r.action)).toEqual(["would_grant", "would_grant", "would_grant", "would_grant"]);
    expect(await store.list()).toEqual([]);
    expect(audit).toEqual([]);
  });
  it("concede las cuatro con solo campos públicos, vencimiento y rastro; es idempotente", async () => {
    const { store, deps, audit } = mk();
    const rows = await runBigElephantGrants(deps, { mode: "grant", apply: true });
    expect(rows.map((r) => r.action)).toEqual(["granted", "granted", "granted", "granted"]);
    const grants = await store.listForGrantee("tenant", BIG_ELEPHANT_TENANT);
    expect(grants).toHaveLength(4);
    for (const g of grants) {
      expect(g.endsAt).not.toBeNull();
      expect(g.limits.fields?.length).toBeGreaterThan(0);
      expect(g.createdBy).toBe("operator:prueba");
      expect(isGrantActive(g, Date.now())).toBe(true);
    }
    // planes: sin los campos no públicos (límites, qué incluye)
    const planes = grants.find((g) => g.collection === "planes")!;
    expect(planes.limits.fields).not.toContain("limits");
    expect(planes.limits.fields).not.toContain("includes");
    expect(audit.map((a) => a.action)).toEqual(Array(4).fill("data_source.granted"));
    const again = await runBigElephantGrants(deps, { mode: "grant", apply: true });
    expect(again.map((r) => r.action)).toEqual(["exists", "exists", "exists", "exists"]);
    expect(await store.list()).toHaveLength(4);
  });
  it("otra empresa no tiene concesión", async () => {
    const { store, deps } = mk();
    await runBigElephantGrants(deps, { mode: "grant", apply: true });
    expect(await store.listForGrantee("tenant", "quantum-soulrise")).toEqual([]);
  });
  it("la reversión revoca solo esas cuatro y deja el resto; simulación por defecto", async () => {
    const { store, deps } = mk();
    await runBigElephantGrants(deps, { mode: "grant", apply: true });
    const ajena = await deps.service.grant({ actor: "operator:x", granteeId: "otra", sourceKey: "catalogo-planes", collection: "planes", reason: "ajena a esta orden" });
    const sim = await runBigElephantGrants(deps, { mode: "revoke", apply: false });
    expect(sim.map((r) => r.action)).toEqual(Array(4).fill("would_revoke"));
    expect((await store.list({ status: "active" })).length).toBe(5);
    const done = await runBigElephantGrants(deps, { mode: "revoke", apply: true });
    expect(done.map((r) => r.action)).toEqual(Array(4).fill("revoked"));
    expect((await store.list({ status: "active" })).map((g) => g.id)).toEqual([ajena.id]);
    expect((await runBigElephantGrants(deps, { mode: "revoke", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("absent"));
    // se puede volver a conceder
    expect((await runBigElephantGrants(deps, { mode: "grant", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("granted"));
  });
  it("las validaciones de la API se mantienen: fuente no autorizada, colección o empresa inexistente, campo interno", async () => {
    const prov = SOURCE_DESCRIPTORS.map((s) => (s.key === "catalogo-planes" ? planCatalogDescriptor("provisional") : s));
    await expect(runBigElephantGrants(mk({ sources: prov }).deps, { mode: "grant", apply: true })).rejects.toMatchObject({ code: "source_not_authorized" });
    await expect(runBigElephantGrants(mk({ tenantExists: async () => false }).deps, { mode: "grant", apply: true })).rejects.toMatchObject({ code: "tenant_not_found" });
    await expect(runBigElephantGrants(mk({ sources: [] }).deps, { mode: "grant", apply: true })).rejects.toMatchObject({ code: "unknown_source" });
    const noCol: SourceDescriptor[] = SOURCE_DESCRIPTORS.map((s) => (s.key === "catalogo-cotizador" ? { ...s, collections: s.collections.filter((c) => c.key !== "resumen") } : s));
    const m = mk({ sources: noCol });
    await expect(runBigElephantGrants(m.deps, { mode: "grant", apply: true })).rejects.toMatchObject({ code: "unknown_collection" });
    // fallo en la validación: no se concedió ninguna
    expect(await m.store.list()).toEqual([]);
    expect(() => publicFieldsFor(SOURCE_DESCRIPTORS, { sourceKey: "catalogo-planes", collection: "planes", maxItems: 1 })).not.toThrow();
  });
});
