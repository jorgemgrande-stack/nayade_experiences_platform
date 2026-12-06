/**
 * Blog por idioma, de extremo a extremo con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL), dos empresas
 * nuevas. Una entrada bilingüe (español principal + alemán con dirección propia) recorre el circuito completo: crear y
 * publicar la entrada, traducirla, validarla, servirla en cada URL, selector de idioma (`getPageAlternates`), `hreflang`,
 * sitemap y retirada. Política vigente: una entrada sin versión publicada en un idioma da 404 en ese idioma.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startEssentialApp, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const unwrap = (r: { json: any }) => r.json?.result?.data?.json;

describe.skipIf(!URL_)("Blog por idioma (aplicación real, entrada bilingüe, dos empresas nuevas)", () => {
  let ess: EssentialApp;
  let adm: string;
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "blog-multidioma-mysql-"));
  const m = (p: string, input?: unknown) => ess.m("a", p, input, adm);
  const q = (p: string, input?: unknown) => ess.q("a", p, input, adm);
  const get = (p: string) => ess.call("a", "GET", p);
  const pub = async (proc: string, input?: unknown) => unwrap(await ess.q("a", proc, input));
  let bilingual = 0;
  let onlyPrincipal = 0;

  const attr = (html: string, re: RegExp) => re.exec(html)?.[1] ?? null;
  const canonical = (html: string) => attr(html, /<link rel="canonical" href="([^"]+)"/);
  const alternates = (html: string) => [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((x) => [x[1], new URL(x[2]).pathname] as const);

  beforeAll(async () => {
    fs.copyFileSync(path.join(__dirname, "..", "client", "index.html"), path.join(dist, "index.html"));
    ess = await startEssentialApp(URL_!, "blogidioma", { webDist: dist });
    adm = await ess.login("a", "admin");
    // Alemán como idioma público validado de la empresa A (la B queda solo en español)
    expect((await m("cms.i18nAddLocale", { locale: "de" })).status).toBe(200);
    expect((await m("cms.i18nSetLocaleValidated", { locale: "de", validated: true })).status).toBe(200);
    const create = async (slug: string, title: string, status: "draft" | "published") => {
      const r = await m("blog.create", { title, slug, excerpt: `Resumen de ${title}`, content: `<p>Cuerpo de ${title}</p>`, authorName: "Ana", category: "Guías", status, metaTitle: `SEO ${title}`, metaDescription: `Descripción de ${title}` });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      return Number(unwrap(r).id);
    };
    bilingual = await create("primeros-pasos", "Primeros pasos", "published");
    onlyPrincipal = await create("sin-traducir", "Sin traducir", "published");
    await create("borrador-oculto", "Borrador oculto", "draft");
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  const translate = (fields: Record<string, string>, slug = "erste-schritte") =>
    m("cms.saveContentTranslation", { entityType: "blog", entityKey: String(bilingual), locale: "de", slug, fields });
  const validate = () => m("cms.validateContentTranslation", { entityType: "blog", entityKey: String(bilingual), locale: "de" });

  it("sin versión alemana publicada: la entrada solo existe en el idioma principal y el alemán da 404", async () => {
    const es = await get("/blog/primeros-pasos");
    expect(es.status).toBe(200);
    expect(es.text).toContain('<html lang="es"');
    expect(canonical(es.text)).toContain("/blog/primeros-pasos");
    // Un borrador de traducción tampoco se sirve
    expect((await translate({ title: "Erste Schritte", excerpt: "Kurz", content: "<p>Hallo Welt</p>", metaTitle: "SEO Erste Schritte", metaDescription: "Beschreibung" })).status).toBe(200);
    for (const p of ["/de/blog/erste-schritte", "/de/blog/primeros-pasos", "/de/blog"]) expect((await get(p)).status, p).toBe(404);
    expect(await pub("blog.publicGet", { slug: "primeros-pasos", locale: "de" })).toBeNull();
    // Sin otra versión publicada, el selector no ofrece el alemán como destino
    const alt = await pub("public.getPageAlternates", { path: "/blog/primeros-pasos" });
    expect((alt.alternates as { hreflang: string }[]).some((a) => a.hreflang === "de" && !("unavailable" in a))).toBe(false);
  });

  it("al validar la traducción: la entrada se publica en alemán con su URL, SEO y hreflang entre las dos versiones", async () => {
    expect((await validate()).status).toBe(200);
    const de = await get("/de/blog/erste-schritte");
    expect(de.status).toBe(200);
    expect(de.text).toContain('<html lang="de"');
    expect(de.text).toContain("Erste Schritte");
    expect(canonical(de.text)).toContain("/de/blog/erste-schritte");
    expect(alternates(de.text)).toEqual(expect.arrayContaining([["es", "/blog/primeros-pasos"], ["de", "/de/blog/erste-schritte"]]));
    // La versión principal sigue igual y declara la alemana
    const es = await get("/blog/primeros-pasos");
    expect(es.status).toBe(200);
    expect(es.text).toContain('<html lang="es"');
    expect(canonical(es.text)).toContain("/blog/primeros-pasos");
    expect(alternates(es.text)).toEqual(expect.arrayContaining([["es", "/blog/primeros-pasos"], ["de", "/de/blog/erste-schritte"]]));
  });

  it("URLs: la dirección del principal en alemán y la traducida sin prefijo redirigen (301) a la buena", async () => {
    const a = await get("/de/blog/primeros-pasos");
    expect([a.status, new URL(a.location ?? "http://x/", "http://x").pathname]).toEqual([301, "/de/blog/erste-schritte"]);
    const b = await get("/blog/erste-schritte");
    expect([b.status, new URL(b.location ?? "http://x/", "http://x").pathname]).toEqual([301, "/de/blog/erste-schritte"]);
  });

  it("listado: /de/blog muestra solo lo traducido y /blog todo lo publicado; las entradas sin versión dan 404 en alemán", async () => {
    const list = await get("/de/blog");
    expect(list.status).toBe(200);
    expect(list.text).toContain('<html lang="de"');
    const items = (await pub("blog.publicList", { locale: "de" })) as { items: { slug: string; title: string }[]; total: number };
    expect(items.total).toBe(1);
    expect(items.items.map((i) => [i.slug, i.title])).toEqual([["erste-schritte", "Erste Schritte"]]);
    const principal = (await pub("blog.publicList", {})) as { items: { slug: string }[]; total: number };
    expect(principal.items.map((i) => i.slug).sort()).toEqual(["primeros-pasos", "sin-traducir"]);
    // Entrada sin traducir: existe en español, no en alemán; el borrador no existe en ninguno
    expect((await get("/blog/sin-traducir")).status).toBe(200);
    expect((await get("/de/blog/sin-traducir")).status).toBe(404);
    expect((await get("/blog/borrador-oculto")).status).toBe(404);
    expect((await get("/de/blog/borrador-oculto")).status).toBe(404);
  });

  it("API pública: la entrada alemana devuelve solo lo traducido y marca su idioma", async () => {
    const de = await pub("blog.publicGet", { slug: "erste-schritte", locale: "de" });
    expect(de).toMatchObject({ slug: "erste-schritte", title: "Erste Schritte", excerpt: "Kurz", contentLocale: "de", metaTitle: "SEO Erste Schritte" });
    expect(de.html).toContain("Hallo Welt");
    // Lo no traducido (categoría, texto alternativo) no se rellena con el español
    expect(de.category).toBeNull();
    const es = await pub("blog.publicGet", { slug: "primeros-pasos", locale: "es" });
    expect(es).toMatchObject({ slug: "primeros-pasos", title: "Primeros pasos", contentLocale: null, category: "Guías" });
  });

  it("selector de idioma: cada versión ofrece a la otra con su URL real; la entrada sin traducir no ofrece alemán", async () => {
    const hrefs = (r: any) => Object.fromEntries((r.alternates as { hreflang: string; href: string }[]).map((a) => [a.hreflang, new URL(a.href, "http://x").pathname]));
    for (const from of ["/blog/primeros-pasos", "/de/blog/erste-schritte"]) {
      const r = await pub("public.getPageAlternates", { path: from });
      expect(hrefs(r), from).toMatchObject({ es: "/blog/primeros-pasos", de: "/de/blog/erste-schritte" });
    }
    const only = await pub("public.getPageAlternates", { path: "/blog/sin-traducir" });
    expect(hrefs(only).de).toBeUndefined();
    // El listado: ambas versiones
    expect(hrefs(await pub("public.getPageAlternates", { path: "/blog" }))).toMatchObject({ es: "/blog", de: "/de/blog" });
  });

  it("sitemap: la entrada bilingüe lleva sus dos versiones y la no traducida solo la principal", async () => {
    const sm = await get("/sitemap.xml");
    expect(sm.status).toBe(200);
    expect(sm.text).toContain("/blog/primeros-pasos");
    expect(sm.text).toContain("/de/blog/erste-schritte");
    expect(sm.text).toContain("/blog/sin-traducir");
    expect(sm.text).not.toContain("/de/blog/sin-traducir");
    expect(sm.text).not.toContain("borrador-oculto");
  });

  it("aislamiento: la otra empresa no ve la entrada ni su traducción", async () => {
    for (const p of ["/blog/primeros-pasos", "/de/blog/erste-schritte", "/blog/sin-traducir"]) expect((await ess.call("b", "GET", p)).status, p).toBe(404);
    const sm = await ess.call("b", "GET", "/sitemap.xml");
    expect(sm.text).not.toContain("primeros-pasos");
  });

  it("retirar la traducción: el alemán vuelve a 404, el español sigue, el selector deja de ofrecer el alemán y el sitemap lo quita", async () => {
    expect((await m("cms.unvalidateContentTranslation", { entityType: "blog", entityKey: String(bilingual), locale: "de" })).status).toBe(200);
    for (const p of ["/de/blog/erste-schritte", "/de/blog/primeros-pasos", "/de/blog"]) expect((await get(p)).status, p).toBe(404);
    const es = await get("/blog/primeros-pasos");
    expect(es.status).toBe(200);
    expect(alternates(es.text).some(([l]) => l === "de")).toBe(false);
    const alt = await pub("public.getPageAlternates", { path: "/blog/primeros-pasos" });
    expect((alt.alternates as { hreflang: string }[]).some((a) => a.hreflang === "de" && !("unavailable" in a))).toBe(false);
    expect((await get("/sitemap.xml")).text).not.toContain("/de/blog/");
    expect(await q("blog.list")).toBeTruthy();
    expect(onlyPrincipal).toBeGreaterThan(0);
  });
});
