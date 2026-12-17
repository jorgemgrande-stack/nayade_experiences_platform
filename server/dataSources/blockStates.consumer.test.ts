/**
 * QA aislada del CONSUMO de `blockStateOf` (contrato #1429). Sin componentes de Studio: aquí vive un «consumidor simulado» que
 * aplica la tabla del contrato («empty → sin esqueleto; ready → reserva solo lo que pinta; unavailable → como hoy») y se comprueba
 * contra páginas simuladas. Cuando Studio enganche el estado real, estas mismas expectativas valen para su cliente.
 */
import { describe, it, expect } from "vitest";
import { computeBlockStates, withBlockStates, type DynamicBlockRef, type RowLoader } from "./blockStates";
import { resolveBlockLocale, type BlockState, type CatalogRowLike } from "./emptyState";

const row = (o: Partial<CatalogRowLike> = {}): CatalogRowLike => ({ isPublished: true, isActive: true, tenantId: "t1", translations: [], ...o });
const SKELETON_PX = 256; // el esqueleto acotado actual de Studio (documento #1429)
const CARD_PX = 320;

/** Lo que el contrato promete al cliente (no es el componente de Studio). */
function consume(state: BlockState | undefined, hasMessage: boolean) {
  if (!state || state.state === "unavailable") return { reservePx: SKELETON_PX, retry: true, showMessage: false };
  if (state.state === "empty") return { reservePx: 0, retry: false, showMessage: hasMessage };
  return { reservePx: Math.ceil((state.count ?? 0) / 3) * CARD_PX, retry: false, showMessage: false };
}

const blocks: DynamicBlockRef[] = [
  { id: "b-products", type: "products", limit: 6 },
  { id: "b-text", type: "text", limit: 0 },
  { id: "b-products2", type: "products", limit: 3 },
];
const i18n = { defaultLocale: "es", locales: [{ locale: "es", isDefault: true, status: "validated" as const, sortOrder: 0 }, { locale: "de", isDefault: false, status: "validated" as const, sortOrder: 1 }, { locale: "fr", isDefault: false, status: "draft" as never, sortOrder: 2 }] };
const ctx = { tenantId: "t1", requestedLocale: "es", i18n };

describe("QA: consumo del estado de bloque (simulado)", () => {
  it("solo se calculan los bloques dinámicos con cargador; el resto no aparece y la página sin estados queda igual que hoy", async () => {
    const loaders = { products: async () => [row()] } satisfies Record<string, RowLoader>;
    const states = await computeBlockStates(blocks, loaders, ctx);
    expect(states.map((s) => s.blockId)).toEqual(["b-products", "b-products2"]);
    const page = { slug: "inicio" };
    expect(withBlockStates(page, [])).toEqual({ slug: "inicio" });
    expect(withBlockStates(page, states)).toEqual({ slug: "inicio", blockStates: states });
  });
  it("catálogo vacío: el consumidor no reserva espacio (sin salto de diseño) y enseña el mensaje solo si el editor lo escribió", async () => {
    const [s] = await computeBlockStates([blocks[0]], { products: async () => [] }, ctx);
    expect(s).toEqual({ blockId: "b-products", state: "empty" });
    expect(consume(s, false)).toEqual({ reservePx: 0, retry: false, showMessage: false });
    expect(consume(s, true).showMessage).toBe(true);
  });
  it("unavailable ≠ empty: un fallo del cargador NO oculta el bloque; el cliente se comporta como hoy (esqueleto acotado y reintento)", async () => {
    const [s] = await computeBlockStates([blocks[0]], { products: async () => { throw new Error("base caída"); } }, ctx);
    expect(s.state).toBe("unavailable");
    expect(consume(s, true)).toEqual({ reservePx: SKELETON_PX, retry: true, showMessage: false });
    // y un cliente sin el campo (página antigua) hace exactamente lo mismo
    expect(consume(undefined, true)).toEqual(consume(s, true));
  });
  it("ready reserva solo lo que va a pintar (recortado al límite): 40 elementos con límite 6 → 2 filas, no 14", async () => {
    const [s] = await computeBlockStates([blocks[0]], { products: async () => Array.from({ length: 40 }, () => row()) }, ctx);
    expect(s).toEqual({ blockId: "b-products", state: "ready", count: 6 });
    expect(consume(s, false).reservePx).toBe(2 * CARD_PX);
  });
  it("un bloque que falla no contamina a los demás de la misma página", async () => {
    const states = await computeBlockStates(blocks, { products: async (b) => { if (b.id === "b-products") throw new Error("x"); return [row()]; } }, ctx);
    expect(states).toEqual([{ blockId: "b-products", state: "unavailable" }, { blockId: "b-products2", state: "ready", count: 1 }]);
  });
  it("borradores, retirados y otra empresa: el visitante ve vacío; el payload no filtra nada más", async () => {
    const rows = [row({ isPublished: false }), row({ isActive: false }), row({ tenantId: "t2" }), { ...row({ tenantId: "t2" }), name: "Secreto", price: 1 } as CatalogRowLike];
    const states = await computeBlockStates([blocks[0]], { products: async () => rows }, ctx);
    expect(states).toEqual([{ blockId: "b-products", state: "empty" }]);
    const page = withBlockStates({ slug: "inicio" }, states);
    expect(JSON.stringify(page)).not.toMatch(/Secreto|price/);
    const t2 = await computeBlockStates([blocks[0]], { products: async () => rows }, { ...ctx, tenantId: "t2" });
    expect(t2).toEqual([{ blockId: "b-products", state: "ready", count: 2 }]);
  });
  it("coherencia: si la consulta real discrepa del estado (caché), el cliente corrige con la real y no se queda con la pista", async () => {
    const [s] = await computeBlockStates([blocks[0]], { products: async () => [] }, ctx); // la caché dice vacío…
    const real = [row(), row()]; // …pero la consulta real trae 2
    const corrected: BlockState = real.length ? { blockId: s.blockId, state: "ready", count: Math.min(real.length, 6) } : s;
    expect(consume(corrected, false).reservePx).toBe(CARD_PX);
  });
  it("límite del bloque inválido → unavailable (nunca empty por defecto)", async () => {
    const [s] = await computeBlockStates([{ id: "b", type: "products", limit: 0 }], { products: async () => [] }, ctx);
    expect(s.state).toBe("unavailable");
  });
});

describe("QA: idioma efectivo de la consulta que renderiza el bloque (página y visitante en idiomas distintos)", () => {
  const sinTraducir = [row(), row()]; // fichas del principal (es) sin traducción
  const traducidas = [row({ translations: ["de"] }), row({ translations: ["de"] }), row()];
  it("resolveBlockLocale: mismas reglas que la consulta (principal, validado, no validado, desconocido, una sola lengua)", () => {
    expect(resolveBlockLocale(i18n, "de")).toBe("de");
    expect(resolveBlockLocale(i18n, "DE_")).toBe("es"); // código no válido → principal
    expect(resolveBlockLocale(i18n, "fr")).toBe("es"); // adicional NO validado → principal
    expect(resolveBlockLocale(i18n, "xx")).toBe("es"); // desconocido
    expect(resolveBlockLocale(i18n, undefined)).toBe("es");
    expect(resolveBlockLocale(i18n, "es")).toBe("es");
    expect(resolveBlockLocale({ defaultLocale: "es", locales: [] }, "de")).toBe("es"); // empresa de un solo idioma
  });
  it("página en alemán con fichas solo en el principal: el listado las muestra con el principal (fallback), NO es vacío ni cambia el recuento", async () => {
    const [es] = await computeBlockStates([blocks[0]], { products: async () => sinTraducir }, ctx);
    const [de] = await computeBlockStates([blocks[0]], { products: async () => sinTraducir }, { ...ctx, requestedLocale: "de" });
    expect(de).toEqual(es);
    expect(de).toEqual({ blockId: "b-products", state: "ready", count: 2 });
  });
  it("visitante y página en idiomas distintos: manda el idioma de la CONSULTA del bloque, no el del visitante", async () => {
    // El visitante acepta «fr» (no validado) pero la página se sirve en «de»: la consulta usa «de»
    const rl = resolveBlockLocale(i18n, "de");
    const [s] = await computeBlockStates([{ ...blocks[0], translationRule: "translated_only" }], { products: async () => traducidas }, { ...ctx, requestedLocale: rl });
    expect(s).toEqual({ blockId: "b-products", state: "ready", count: 2 }); // solo las traducidas a «de»
    // y con la petición «fr» (no validado) la consulta cae al principal: ve las 3
    const [f] = await computeBlockStates([{ ...blocks[0], translationRule: "translated_only" }], { products: async () => traducidas }, { ...ctx, requestedLocale: "fr" });
    expect(f).toEqual({ blockId: "b-products", state: "ready", count: 3 });
  });
  it("regla «solo traducidas»: sin ninguna traducción validada a ese idioma → empty (la consulta tampoco las mostraría)", async () => {
    const [s] = await computeBlockStates([{ ...blocks[0], translationRule: "translated_only" }], { products: async () => sinTraducir }, { ...ctx, requestedLocale: "de" });
    expect(s).toEqual({ blockId: "b-products", state: "empty" });
  });
  it("en el idioma principal la regla «solo traducidas» no excluye nada", async () => {
    const [s] = await computeBlockStates([{ ...blocks[0], translationRule: "translated_only" }], { products: async () => sinTraducir }, ctx);
    expect(s).toEqual({ blockId: "b-products", state: "ready", count: 2 });
  });
  it("el consumidor reserva lo mismo en es y en de cuando el listado muestra las mismas fichas (sin salto de diseño al cambiar de idioma)", async () => {
    const [es] = await computeBlockStates([blocks[0]], { products: async () => sinTraducir }, ctx);
    const [de] = await computeBlockStates([blocks[0]], { products: async () => sinTraducir }, { ...ctx, requestedLocale: "de" });
    expect(consume(de, false)).toEqual(consume(es, false));
  });
});
