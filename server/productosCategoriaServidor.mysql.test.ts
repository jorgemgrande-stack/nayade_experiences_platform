/**
 * H-13 (opt-in, REGISTRY_TEST_DATABASE_URL): el bloque «Productos» pedía solo los 50 primeros del catálogo y filtraba la categoría
 * en el cliente, así que una categoría cuyos productos caían después del 50.º desaparecía. Ahora la categoría se filtra en el
 * servidor antes del límite. Catálogo sintético de 65 productos, en alemán (principal) y español (traducido).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Productos por categoría en el servidor (H-13, >50 productos, DE y ES)", () => {
  let ess: EssentialApp;
  const slugsB: string[] = [];
  const q = async (input: Record<string, unknown>) => data(await ess.q("a", "public.getExperiences", { offset: 0, includeSoldOut: true, ...input })) as Array<{ id: number; slug: string; title: string; categoryId: number }>;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "h13cat");
    const adm = await ess.login("a", "admin");
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('de', 1, 'validated', 0), ('es', 0, 'validated', 1)");
    await ess.m("a", "products.createCategory", { slug: "kurse", name: "Kurse" }, adm);
    await ess.m("a", "products.createCategory", { slug: "retiros", name: "Retiros" }, adm);
    await ess.m("a", "products.createLocation", { slug: "centro", name: "Centro" }, adm);
    const cats = await ess.sql("a", "SELECT id, slug FROM categories");
    const cA = cats.find((c: any) => c.slug === "kurse").id, cB = cats.find((c: any) => c.slug === "retiros").id;
    const loc = (await ess.sql("a", "SELECT id FROM locations LIMIT 1"))[0].id;
    // 55 productos de la categoría A primero y 10 de la B después: los de B quedan fuera de los 50 primeros del catálogo
    for (let i = 1; i <= 65; i++) {
      const b = i > 55, slug = `${b ? "ret" : "kur"}-${i}`;
      await ess.sql("a", "INSERT INTO experiences (slug, title, categoryId, locationId, basePrice, isPublished, isActive, sortOrder) VALUES (?,?,?,?,10.00,1,1,?)", [slug, `${slug} (DE)`, b ? cB : cA, loc, i]);
      if (b) slugsB.push(slug);
    }
    // Uno de la B sin publicar y otro publicado pero inactivo
    await ess.sql("a", "INSERT INTO experiences (slug, title, categoryId, locationId, basePrice, isPublished, isActive, sortOrder) VALUES ('ret-borrador','x',?,?,10.00,0,1,70), ('ret-agotado','Agotado (DE)',?,?,10.00,1,0,71)", [cB, loc, cB, loc]);
    for (const s of slugsB.slice(0, 3)) {
      const id = (await ess.sql("a", "SELECT id FROM experiences WHERE slug = ?", [s]))[0].id;
      const f = JSON.stringify({ title: `${s} (ES)`, shortDescription: "resumen" });
      await ess.sql("a", "INSERT INTO content_translations (entity_type, entity_key, locale, fields, slug, status, validated_at, validated_by, published_fields, published_slug) VALUES ('product', ?, 'es', ?, ?, 'validated', NOW(), 1, ?, ?)", [String(id), f, `${s}-es`, f, `${s}-es`]);
    }
  }, 300_000);
  afterAll(async () => { await ess?.close(); });

  it("reproducción del fallo: sin filtro, los 50 primeros del catálogo no incluyen ninguno de la categoría B", async () => {
    const all = await q({ limit: 50 });
    expect(all).toHaveLength(50);
    expect(all.some((p) => p.slug.startsWith("ret-"))).toBe(false);
  });
  it("con categoría, el servidor la filtra antes del límite: salen los 10 publicados de B (también el inactivo con includeSoldOut)", async () => {
    const r = await q({ limit: 50, categorySlug: "retiros" });
    expect(r.map((p) => p.slug)).toEqual([...slugsB, "ret-agotado"]);
    expect(r.every((p) => p.slug.startsWith("ret-"))).toBe(true);
    expect(r.some((p) => p.slug === "ret-borrador")).toBe(false);
  });
  it("sin includeSoldOut no salen los inactivos", async () => {
    const r = await q({ limit: 50, categorySlug: "retiros", includeSoldOut: false });
    expect(r.map((p) => p.slug)).toEqual(slugsB);
  });
  it("la paginación se hace dentro de la categoría", async () => {
    expect((await q({ limit: 4, categorySlug: "retiros" })).map((p) => p.slug)).toEqual(slugsB.slice(0, 4));
    expect((await q({ limit: 4, offset: 4, categorySlug: "retiros" })).map((p) => p.slug)).toEqual(slugsB.slice(4, 8));
    expect(await q({ limit: 50, offset: 11, categorySlug: "retiros" })).toEqual([]);
  });
  it("categoría de 55: la primera página son 50 y la segunda, los 5 restantes", async () => {
    const p1 = await q({ limit: 50, categorySlug: "kurse" });
    const p2 = await q({ limit: 50, offset: 50, categorySlug: "kurse" });
    expect(p1).toHaveLength(50);
    expect(p2.map((p) => p.slug)).toEqual(["kur-51", "kur-52", "kur-53", "kur-54", "kur-55"]);
  });
  it("categoría inexistente: vacío, nunca el catálogo entero", async () => {
    expect(await q({ limit: 50, categorySlug: "no-existe" })).toEqual([]);
  });
  it("en español sale el mismo conjunto, con el texto traducido solo donde hay traducción validada", async () => {
    const de = await q({ limit: 50, categorySlug: "retiros", withFromPrice: true });
    const es = await q({ limit: 50, categorySlug: "retiros", withFromPrice: true, locale: "es" });
    expect(es.map((p) => p.id)).toEqual(de.map((p) => p.id));
    const t = es.filter((p) => p.title.endsWith("(ES)"));
    expect(t).toHaveLength(3);
    expect(es.filter((p) => !p.title.endsWith("(ES)")).every((p) => p.title.endsWith("(DE)"))).toBe(true);
  });
  it("«poner primero»: por dirección, de cualquier categoría, en el orden pedido y solo publicados", async () => {
    const r = await q({ slugs: ["ret-60", "kur-3", "ret-borrador", "kur-3"] });
    expect(r.map((p) => p.slug)).toEqual(["ret-60", "kur-3"]);
  });
});
