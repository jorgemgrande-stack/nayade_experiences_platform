/**
 * Estado de bloques con un catálogo GRANDE (>50 productos) e idiomas, con la aplicación real sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL). El bloque «Productos» del cliente pide solo los 50 primeros (`limit: 50`); el estado debe coincidir con lo
 * que ese bloque PINTA, no con lo que hay en la base. Datos ficticios.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { selectProductsForBlock } from "./dataSources/productsBlock";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const products = (id: string, o: Record<string, string> = {}) => ({ id, type: "products", data: { title: "", intro: "", categorySlug: "", limit: "4", buttonLabel: "", layout: "grid", cardLabel: "", requestLabel: "", firstSlugs: "", ...o } });
const pad = (n: number) => String(n).padStart(2, "0");

describe.skipIf(!URL_)("Estado de bloques con catálogo grande e idiomas (aplicación real)", () => {
  let ess: EssentialApp;
  let adm: string;
  const m = (proc: string, input: unknown) => ess.m("a", proc, input, adm);
  const page = async (slug: string, locale?: string) => data(await ess.q("a", "public.getTenantPage", { slug, ...(locale ? { locale } : {}) })) ?? null;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "catgrande");
    adm = await ess.login("a", "admin");
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('de', 1, 'validated', 0), ('es', 0, 'validated', 1)");
    for (const [slug, name] of [["cursos", "Cursos"], ["talleres", "Talleres"]]) expect((await m("products.createCategory", { slug, name })).status).toBe(200);
    expect((await m("products.createLocation", { slug: "casa", name: "Casa" })).status).toBe(200);
    const cats = await ess.sql("a", "SELECT id, slug FROM categories");
    const cat = (s: string) => cats.find((c: any) => c.slug === s).id;
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    // 60 productos publicados y a la venta: 1-5 en «cursos», 55-60 en «talleres», el resto sin categoría útil (cursos)
    for (let i = 1; i <= 60; i++) {
      const c = i >= 55 ? cat("talleres") : cat("cursos");
      await ess.sql("a", "INSERT INTO experiences (slug, title, categoryId, locationId, basePrice, isActive, isPublished, sortOrder) VALUES (?, ?, ?, ?, 20.00, 1, 1, ?)", [`p-${pad(i)}`, `Kurs ${pad(i)}`, c, l.id, i]);
    }
    const [p1] = await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'p-01'");
    await ess.sql("a", "INSERT INTO content_translations (entity_type, entity_key, locale, fields, status) VALUES ('product', ?, 'es', ?, 'validated')", [String(p1.id), JSON.stringify({ title: "Curso 01" })]);
    data(await ess.q("a", "cms.sitePages", undefined, adm));
    for (const [slug, blocks] of [
      ["todo", [products("b-todo", { limit: "12" })]],
      ["cursos", [products("b-cursos", { categorySlug: "cursos", limit: "8" })]],
      ["talleres", [products("b-talleres", { categorySlug: "talleres", limit: "4" })]],
      ["todos", [products("b-all", { limit: "all" })]],
    ] as const) {
      expect((await m("cms.createSitePage", { title: slug, slug, template: "blank", addToMenu: false })).status).toBe(200);
      expect((await m("cms.publishPage", { slug, blocks })).status).toBe(200);
    }
    ess.refreshTenant("a");
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("más de 50 productos: el recuento se recorta al límite del bloque y no depende del tamaño del catálogo", async () => {
    expect((await page("todo")).blockStates).toEqual([{ blockId: "b-todo", state: "ready", count: 12 }]);
    expect((await page("cursos")).blockStates).toEqual([{ blockId: "b-cursos", state: "ready", count: 8 }]);
  });

  it("HALLAZGO de paridad: una categoría cuyos productos quedan después del puesto 50 se ve vacía en el cliente actual, y el estado coincide (empty)", async () => {
    // El cliente pide 50 y filtra la categoría en el navegador: «talleres» (55-60) no aparece. El estado refleja lo que el bloque pinta.
    const first50 = data(await ess.q("a", "public.getExperiences", { limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true }));
    expect(first50).toHaveLength(50);
    const cats = data(await ess.q("a", "public.getCategories"));
    const pintados = selectProductsForBlock(first50, { categorySlug: "talleres" }, cats, 4);
    expect(pintados).toHaveLength(0);
    expect((await page("talleres")).blockStates).toEqual([{ blockId: "b-talleres", state: "empty" }]);
    // Y los 10 restantes existen en la segunda página: el hueco es del cliente (pide solo la primera), no del catálogo
    expect(data(await ess.q("a", "public.getExperiences", { limit: 50, offset: 50, includeSoldOut: true }))).toHaveLength(10);
  });

  it("«todo» con catálogo grande: indisponible (no hay tope entero), nunca vacío", async () => {
    expect((await page("todos")).blockStates).toEqual([{ blockId: "b-all", state: "unavailable" }]);
  });

  it("idiomas: el mismo CONJUNTO en alemán y español; el estado no cambia con la traducción", async () => {
    expect((await ess.q("a", "public.getExperiences", { limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true, locale: "es" })).status).toBe(200);
    const es = data(await ess.q("a", "public.getExperiences", { limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true, locale: "es" }));
    const de = data(await ess.q("a", "public.getExperiences", { limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true }));
    expect(es.map((p: any) => p.id)).toEqual(de.map((p: any) => p.id));
    expect(es[0].title).toBe("Curso 01");
    expect(de[0].title).toBe("Kurs 01");
    expect((await m("cms.i18nSettings", { fallback: "default" })).status).toBe(200);
    const fb = await page("todo", "es");
    expect(fb.i18n).toMatchObject({ locale: "es", htmlLang: "de", fallback: true });
    expect(fb.blockStates).toEqual([{ blockId: "b-todo", state: "ready", count: 12 }]);
  });
});
