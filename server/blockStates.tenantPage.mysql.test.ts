/**
 * Estado de los bloques dinámicos en `public.getTenantPage` (contrato Core #1429), con la aplicación real sobre MySQL
 * (opt-in, REGISTRY_TEST_DATABASE_URL). Empresa A: alemán principal y español validado, con 4 productos (1 traducido, 2 sin traducir,
 * 3 en borrador, 4 publicado e inactivo). Empresa B: un solo idioma y sin productos visibles. Datos ficticios.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const products = (id: string, o: Record<string, string> = {}) => ({ id, type: "products", data: { title: "", intro: "", categorySlug: "", limit: "4", buttonLabel: "", layout: "grid", cardLabel: "", requestLabel: "", firstSlugs: "", ...o } });
const text = (id: string, title: string) => ({ id, type: "text", data: { title, html: `<p>${title}</p>`, align: "left" } });

describe.skipIf(!URL_)("Estado de bloques en getTenantPage (aplicación real)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  const m = (proc: string, input: unknown, cookie = admA, co: "a" | "b" = "a") => ess.m(co, proc, input, cookie);
  const page = async (slug: string, locale?: string, co: "a" | "b" = "a") => data(await ess.q(co, "public.getTenantPage", { slug, ...(locale ? { locale } : {}) })) ?? null;
  const exp = (co: "a" | "b", slug: string, title: string, cat: number, loc: number, flags: { pub: number; act: number }) =>
    ess.sql(co, "INSERT INTO experiences (slug, title, categoryId, locationId, basePrice, isActive, isPublished) VALUES (?, ?, ?, ?, 20.00, ?, ?)", [slug, title, cat, loc, flags.act, flags.pub]);

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "estadobloques");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('de', 1, 'validated', 0), ('es', 0, 'validated', 1)");
    for (const [co, adm] of [["a", admA], ["b", admB]] as const) {
      expect((await ess.m(co, "products.createCategory", { slug: "cursos", name: "Cursos" }, adm)).status).toBe(200);
      expect((await ess.m(co, "products.createLocation", { slug: "casa", name: "Casa" }, adm)).status).toBe(200);
    }
    const [c] = await ess.sql("a", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    await exp("a", "kurs-1", "Kurs eins", c.id, l.id, { pub: 1, act: 1 });
    await exp("a", "kurs-2", "Kurs zwei", c.id, l.id, { pub: 1, act: 1 });
    await exp("a", "kurs-3", "Kurs drei (borrador)", c.id, l.id, { pub: 0, act: 1 });
    await exp("a", "kurs-4", "Kurs vier (inactivo)", c.id, l.id, { pub: 1, act: 0 });
    const [p1] = await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'kurs-1'");
    await ess.sql("a", "INSERT INTO content_translations (entity_type, entity_key, locale, fields, status) VALUES ('product', ?, 'es', ?, 'validated')", [String(p1.id), JSON.stringify({ title: "Curso uno" })]);
    data(await ess.q("a", "cms.sitePages", undefined, admA));
    data(await ess.q("b", "cms.sitePages", undefined, admB));
    for (const [slug, blocks] of [
      ["tienda-qa", [text("t1", "Tienda"), products("p1")]],
      ["limite-todo", [products("pall", { limit: "all" })]],
      ["cat-ausente", [products("pcat", { categorySlug: "no-existe" })]],
      ["cat-cursos", [products("pcurs", { categorySlug: "cursos", firstSlugs: "kurs-2" })]],
      ["sin-bloques", [text("x1", "Solo texto")]],
    ] as const) {
      expect((await m("cms.createSitePage", { title: slug, slug, template: "blank", addToMenu: false })).status).toBe(200);
      expect((await m("cms.publishPage", { slug, blocks })).status).toBe(200);
    }
    expect((await ess.m("b", "cms.createSitePage", { title: "tienda-qa", slug: "tienda-qa", template: "blank", addToMenu: false }, admB)).status).toBe(200);
    expect((await ess.m("b", "cms.publishPage", { slug: "tienda-qa", blocks: [products("pb")] }, admB)).status).toBe(200);
    for (const co of ["a", "b"] as const) ess.refreshTenant(co);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("principal: cuenta los publicados (también el inactivo, que se pinta como agotado) y nunca el borrador; solo blockId, state y count", async () => {
    const p = await page("tienda-qa");
    expect(p.blockStates).toEqual([{ blockId: "p1", state: "ready", count: 3 }]);
    expect(Object.keys(p.blockStates[0]).sort()).toEqual(["blockId", "count", "state"]);
    expect(p.i18n).toBeUndefined();
  });

  it("idiomas distintos: la página en español y el alemán dan el mismo CONJUNTO; el idioma solo cambia el texto", async () => {
    // El español sin versión propia: con fallback = hide no hay página ni estados
    expect(await page("tienda-qa", "es")).toBeNull();
    expect((await m("cms.i18nSettings", { fallback: "default" })).status).toBe(200);
    const fb = await page("tienda-qa", "es");
    expect(fb.i18n).toMatchObject({ locale: "es", htmlLang: "de", fallback: true });
    expect(fb.blockStates).toEqual([{ blockId: "p1", state: "ready", count: 3 }]);
    // El prefijo del idioma principal redirige a la URL sin prefijo: la redirección no lleva estados
    const pm = await page("tienda-qa", "de");
    expect(pm.redirectTo).toBeTruthy();
    expect("blockStates" in pm).toBe(false);
  });

  it("página traducida y publicada: los estados salen en la respuesta traducida, con el idioma de la petición", async () => {
    expect(data(await m("cms.createPageVersion", { slug: "tienda-qa", locale: "es", mode: "copy" })).created).toBe(true);
    expect((await m("cms.savePageTranslation", { slug: "tienda-qa", locale: "es", translatedSlug: "tienda-es", title: "Tienda" })).status).toBe(200);
    expect((await m("cms.publishPageTranslation", { slug: "tienda-qa", locale: "es" })).status).toBe(200);
    const t = await page("tienda-es", "es");
    expect(t.i18n).toMatchObject({ locale: "es", htmlLang: "es", fallback: false });
    expect(t.blockStates).toEqual([{ blockId: "p1", state: "ready", count: 3 }]);
  });

  it("indisponible: límite «todo» no tiene tope entero → unavailable (nunca empty); categoría inexistente → empty; categoría con firstSlugs → ready", async () => {
    expect((await page("limite-todo")).blockStates).toEqual([{ blockId: "pall", state: "unavailable" }]);
    expect((await page("cat-ausente")).blockStates).toEqual([{ blockId: "pcat", state: "empty" }]);
    expect((await page("cat-cursos")).blockStates).toEqual([{ blockId: "pcurs", state: "ready", count: 3 }]);
  });

  it("sin bloques dinámicos la respuesta no lleva el campo", async () => {
    const p = await page("sin-bloques");
    expect(p.blocks).toHaveLength(1);
    expect("blockStates" in p).toBe(false);
  });

  it("aislamiento: la otra empresa, sin productos visibles, ve empty; y sus productos no cuentan en la primera", async () => {
    expect((await page("tienda-qa", undefined, "b")).blockStates).toEqual([{ blockId: "pb", state: "empty" }]);
    const [cb] = await ess.sql("b", "SELECT id FROM categories LIMIT 1");
    const [lb] = await ess.sql("b", "SELECT id FROM locations LIMIT 1");
    await exp("b", "b-borrador", "Solo borrador B", cb.id, lb.id, { pub: 0, act: 1 });
    expect((await page("tienda-qa", undefined, "b")).blockStates).toEqual([{ blockId: "pb", state: "empty" }]);
    expect((await page("tienda-qa")).blockStates).toEqual([{ blockId: "p1", state: "ready", count: 3 }]);
  });

  it("no hay estados en página inexistente, ni en la vista previa del equipo", async () => {
    expect(await page("no-existe")).toBeNull();
    const preview = data(await ess.q("a", "cms.pagePreview", { slug: "tienda-qa" }, admA));
    expect("blockStates" in preview).toBe(false);
  });
});
