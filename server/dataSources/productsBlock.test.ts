import { describe, it, expect } from "vitest";
import { collectProductsBlocks, attachBlockStates } from "./attachBlockStates";
import { productsBlockLimit, selectProductsForBlock, PRODUCTS_BLOCK_QUERY } from "./productsBlock";

type P = { id: number; slug: string; categoryId: number | null; isPublished: boolean; tenantId?: string | null };
const P = (id: number, o: Partial<P> = {}): P => ({ id, slug: `p${id}`, categoryId: 1, isPublished: true, tenantId: "t1", ...o });
const i18n = { defaultLocale: "de", locales: [{ locale: "de", isDefault: true, status: "validated" as const, sortOrder: 0 }, { locale: "es", isDefault: false, status: "validated" as const, sortOrder: 1 }] };
const blk = (id: string, data: Record<string, string> = {}) => ({ id, type: "products", data });
const mk = (listing: (a: any) => Promise<P[]>, cats = [{ id: 1, slug: "cursos" }]) => ({ tenantId: () => "t1", i18n: async () => i18n, listing, categories: async () => cats });

describe("productsBlock — misma selección que el bloque del cliente", () => {
  it("límite: 4 por defecto; «all» o ilegible no es entero", () => {
    expect(productsBlockLimit({})).toBe(4);
    expect(productsBlockLimit({ limit: "8" })).toBe(8);
    expect(productsBlockLimit({ limit: "all" })).toBeNaN();
  });
  it("sin categoría: primeros N; con categoría: firstSlugs delante, sin repetir; categoría ausente: nada", () => {
    const l = [P(1), P(2, { categoryId: 2 }), P(3), P(4)];
    expect(selectProductsForBlock(l, {}, [], 2).map((p) => p.id)).toEqual([1, 2]);
    expect(selectProductsForBlock(l, { categorySlug: "cursos", firstSlugs: "p2, p3" }, [{ id: 1, slug: "cursos" }], 4).map((p) => p.id)).toEqual([2, 3, 1, 4]);
    expect(selectProductsForBlock(l, { categorySlug: "x" }, [{ id: 1, slug: "cursos" }], 4)).toEqual([]);
  });
  it("los bloques dentro de secciones y ventanas también se recogen", () => {
    const tree = [{ id: "s", type: "section", data: { columns: [{ blocks: [blk("a")] }, { blocks: [{ id: "m", type: "modal", data: { columns: [{ blocks: [blk("b")] }] } }] }] } }, blk("c")];
    expect(collectProductsBlocks(tree as never).map((b) => b.id)).toEqual(["a", "b", "c"]);
  });
});

describe("attachBlockStates", () => {
  it("usa la consulta del bloque con el locale de la petición (no htmlLang) y los mismos argumentos", async () => {
    const calls: any[] = [];
    const page = { slug: "x", blocks: [blk("b1")], i18n: { locale: "es", htmlLang: "de", fallback: true } };
    const out = await attachBlockStates(page, "es", mk(async (a) => { calls.push(a); return [P(1), P(2)]; }));
    expect(calls).toEqual([{ ...PRODUCTS_BLOCK_QUERY, locale: "es" }]);
    expect(out.blockStates).toEqual([{ blockId: "b1", state: "ready", count: 2 }]);
  });
  it("principal: la consulta va sin locale", async () => {
    const calls: any[] = [];
    await attachBlockStates({ blocks: [blk("b1")] }, undefined, mk(async (a) => { calls.push(a); return [P(1)]; }));
    expect(calls[0]).toEqual({ ...PRODUCTS_BLOCK_QUERY });
  });
  it("catálogo vacío → empty; fallo de la consulta → unavailable, nunca empty; otra empresa no cuenta", async () => {
    expect((await attachBlockStates({ blocks: [blk("b1")] }, "es", mk(async () => []))).blockStates).toEqual([{ blockId: "b1", state: "empty" }]);
    expect((await attachBlockStates({ blocks: [blk("b1")] }, "es", mk(async () => { throw new Error("db"); }))).blockStates).toEqual([{ blockId: "b1", state: "unavailable" }]);
    expect((await attachBlockStates({ blocks: [blk("b1")] }, "es", mk(async () => [P(1, { tenantId: "otra" })]))).blockStates).toEqual([{ blockId: "b1", state: "empty" }]);
  });
  it("borrador fuera; publicado e inactivo cuenta como agotado; límite recorta el recuento", async () => {
    const rows = [P(1), P(2, { isPublished: false }), P(3), P(4), P(5)];
    expect((await attachBlockStates({ blocks: [blk("b1", { limit: "4" })] }, "es", mk(async () => rows))).blockStates).toEqual([{ blockId: "b1", state: "ready", count: 3 }]); // la consulta real no devuelve borradores; si uno llegara, no cuenta
    expect((await attachBlockStates({ blocks: [blk("b1", { limit: "all" })] }, "es", mk(async () => rows))).blockStates).toEqual([{ blockId: "b1", state: "unavailable" }]);
  });
  it("sin bloques, o sin bloques de productos, o si falla el idioma: la página queda exactamente igual", async () => {
    const d = mk(async () => [P(1)]);
    const nul = { slug: "x", blocks: null };
    expect(await attachBlockStates(nul, "es", d)).toBe(nul);
    const txt = { blocks: [{ id: "t", type: "text", data: {} }] };
    expect(await attachBlockStates(txt, "es", d)).toBe(txt);
    const pg = { blocks: [blk("b1")] };
    expect(await attachBlockStates(pg, "es", { ...d, i18n: async () => { throw new Error("x"); } })).toBe(pg);
  });
});
