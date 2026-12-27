import { describe, it, expect } from "vitest";
import { blockStateOf, resolveBlockLocale, safeBlockState, type CatalogRowLike } from "./emptyState";

const row = (o: Partial<CatalogRowLike> = {}): CatalogRowLike => ({ isPublished: true, isActive: true, tenantId: "t1", translations: [], ...o });
const ctx = { tenantId: "t1", locale: "es", defaultLocale: "es", limit: 6 };

describe("Web: estado de bloque dinámico según el contrato de Studio (#1429)", () => {
  it("1. catálogo con 0, 1 y N elementos visibles → empty, ready(1), ready(min(N, límite))", () => {
    expect(blockStateOf("b1", [], ctx)).toEqual({ blockId: "b1", state: "empty" });
    expect(blockStateOf("b1", [row()], ctx)).toEqual({ blockId: "b1", state: "ready", count: 1 });
    expect(blockStateOf("b1", Array.from({ length: 40 }, () => row()), ctx)).toEqual({ blockId: "b1", state: "ready", count: 6 });
  });
  it("2. borradores y retirados (inactivos) cuentan como vacío para el visitante", () => {
    expect(blockStateOf("b", [row({ isPublished: false }), row({ isActive: false })], ctx).state).toBe("empty");
    expect(blockStateOf("b", [row({ isPublished: false }), row()], ctx)).toMatchObject({ state: "ready", count: 1 });
  });
  it("3. dos empresas: el estado de una no depende de la otra", () => {
    const rows = [row({ tenantId: "t2" }), row({ tenantId: "t2" })];
    expect(blockStateOf("b", rows, ctx).state).toBe("empty");
    expect(blockStateOf("b", rows, { ...ctx, tenantId: "t2" })).toMatchObject({ state: "ready", count: 2 });
  });
  it("4. fallo del cálculo → unavailable, nunca empty", async () => {
    expect(await safeBlockState("b", async () => { throw new Error("db caída"); }, ctx)).toEqual({ blockId: "b", state: "unavailable" });
    expect(await safeBlockState("b", async () => undefined, ctx)).toEqual({ blockId: "b", state: "unavailable" });
    expect(await safeBlockState("b", async () => null, ctx)).toEqual({ blockId: "b", state: "unavailable" });
    expect(blockStateOf("b", [], { ...ctx, limit: 0 }).state).toBe("unavailable");
  });
  it("5. el payload no contiene nada del catálogo salvo blockId, state y count (recortado)", () => {
    const secret = { ...row(), name: "Secreto", price: 999, id: 7 } as CatalogRowLike;
    const out = blockStateOf("b", [secret, secret, secret], { ...ctx, limit: 2 });
    expect(Object.keys(out).sort()).toEqual(["blockId", "count", "state"]);
    expect(out.count).toBe(2);
    expect(JSON.stringify(out)).not.toMatch(/Secreto|999/);
    expect(Object.keys(blockStateOf("b", [], ctx)).sort()).toEqual(["blockId", "state"]);
  });
  it("usa el mismo filtro de visibilidad pública que el contrato de D2 (no el de vista privada)", async () => {
    const ok = await safeBlockState("b", async () => [row({ isPublished: false })], ctx);
    expect(ok.state).toBe("empty");
  });
});
