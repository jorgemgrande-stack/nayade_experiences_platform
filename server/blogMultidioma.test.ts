/**
 * Blog por idioma: una sola identidad de entrada con una representación por idioma (traducción validada y dirección
 * propia), rutas `/blog` y `/<idioma>/blog/<slug>`, redirección desde la dirección del principal, ausencia (404) de la
 * entrada sin traducir, SEO e `hreflang` solo entre versiones que existen, y sitemap. Todo en memoria (sin BD).
 */
import { describe, expect, it } from "vitest";
import { blogRest, blogSlugOfPath, isBlogListPath } from "../shared/i18n";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import {
  I18nError, addLocale, blogRequestLocale, blogTranslationsByPost, resolveBlogLocale, resolveRequest, saveContentTranslationDraft,
  sitemapAlternates, unvalidateContentTranslation, validateContentTranslation, validateLocale, type PrincipalPost,
} from "./i18nService";

const ORIGIN = "https://ejemplo.test";
const pages = [{ id: 1, slug: "inicio", title: "Inicio", isPublished: true }];
const posts: PrincipalPost[] = [
  { id: 3, slug: "primeros-pasos", isPublished: true, updatedAt: new Date("2026-11-10T10:00:00Z") },
  { id: 4, slug: "sin-traducir", isPublished: true },
  { id: 5, slug: "borrador-oculto", isPublished: false },
];

/** Empresa con alemán validado y la entrada 3 traducida y publicada en alemán (dirección propia). */
async function blog(opts: { translate?: boolean } = {}) {
  const repo = memoryI18nRepo({ pages, home: "inicio", posts });
  await addLocale(repo, "de", "ana");
  await validateLocale(repo, "de", "ana");
  if (opts.translate !== false) {
    await saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "3", locale: "de", slug: "erste-schritte", fields: { title: "Erste Schritte", excerpt: "Kurz", content: "<p>Hallo</p>", metaDescription: "Beschreibung" } });
    await validateContentTranslation(repo, "blog", "3", "de", "ana");
  }
  return repo;
}

describe("rutas del blog", () => {
  it("lee la dirección y el listado", () => {
    expect(blogSlugOfPath("/blog/primeros-pasos")).toBe("primeros-pasos");
    expect(blogSlugOfPath("/blog/primeros-pasos?x=1#a")).toBe("primeros-pasos");
    expect([blogSlugOfPath("/blog"), blogSlugOfPath("/blog/a/b"), blogSlugOfPath("/tienda/x")]).toEqual([null, null, null]);
    expect([isBlogListPath("/blog"), isBlogListPath("/blog/"), isBlogListPath("/blog?pagina=2"), isBlogListPath("/blogs")]).toEqual([true, true, true, false]);
    expect(blogRest("a b")).toBe("/blog/a%20b");
  });
});

describe("traducción de una entrada", () => {
  it("solo admite los campos del blog y una dirección propia sin choques", async () => {
    const repo = await blog();
    await expect(saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "4", locale: "de", fields: { price: "3" } })).rejects.toBeInstanceOf(I18nError);
    await expect(saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "abc", locale: "de", fields: { title: "x" } })).rejects.toBeInstanceOf(I18nError);
    // La dirección de otra entrada traducida en este idioma, y la del principal de otra entrada
    await expect(saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "4", locale: "de", slug: "erste-schritte", fields: { title: "x" } })).rejects.toThrow(/Otra entrada/);
    await expect(saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "4", locale: "de", slug: "primeros-pasos", fields: { title: "x" } })).rejects.toThrow(/Otra entrada/);
    // La propia dirección del principal sí vale para su entrada
    await saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "4", locale: "de", slug: "sin-traducir", fields: { title: "Ohne" } });
  });
  it("editar una traducción publicada la devuelve a borrador (no se sirve a medias)", async () => {
    const repo = await blog();
    expect((await resolveBlogLocale(repo, "de", "erste-schritte")).kind).toBe("post");
    await saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "3", locale: "de", slug: "erste-schritte", fields: { title: "Erste Schritte 2" } });
    expect((await resolveBlogLocale(repo, "de", "erste-schritte")).kind).toBe("notFound");
  });
});

describe("resolución de la entrada en un idioma", () => {
  it("slug traducido, redirección desde el del principal y alternativas solo entre versiones existentes", async () => {
    const repo = await blog();
    const de = await resolveBlogLocale(repo, "de", "erste-schritte");
    expect(de.kind === "post" && de.alternates).toEqual([{ locale: "es", path: "/blog/primeros-pasos" }, { locale: "de", path: "/de/blog/erste-schritte" }]);
    expect(await resolveBlogLocale(repo, "de", "primeros-pasos")).toEqual({ kind: "redirect", to: "/de/blog/erste-schritte" });
    expect((await resolveBlogLocale(repo, "es", "primeros-pasos")).kind).toBe("post");
  });
  it("sin traducción validada la entrada no existe en ese idioma; borrador y no publicada, tampoco", async () => {
    const repo = await blog();
    expect((await resolveBlogLocale(repo, "de", "sin-traducir")).kind).toBe("notFound");
    expect((await resolveBlogLocale(repo, "es", "borrador-oculto")).kind).toBe("notFound");
    await unvalidateContentTranslation(repo, "blog", "3", "de");
    expect((await resolveBlogLocale(repo, "de", "erste-schritte")).kind).toBe("notFound");
  });
  it("un idioma sin validar o desconocido nunca es público", async () => {
    const repo = await blog();
    await addLocale(repo, "fr", "ana");
    expect((await resolveBlogLocale(repo, "fr", "primeros-pasos")).kind).toBe("notFound");
    expect((await resolveBlogLocale(repo, "xx", "primeros-pasos")).kind).toBe("notFound");
    expect(await blogRequestLocale(repo, "fr")).toEqual({ kind: "none" });
    expect(await blogRequestLocale(repo, "de")).toEqual({ kind: "locale", locale: "de" });
    expect(await blogRequestLocale(repo, "es")).toEqual({ kind: "principal" });
    expect(await blogRequestLocale(repo, undefined)).toEqual({ kind: "principal" });
  });
  it("traducciones validadas por entrada (solo con título)", async () => {
    const repo = await blog();
    await saveContentTranslationDraft(repo, { entityType: "blog", entityKey: "4", locale: "de", fields: { excerpt: "solo extracto" } });
    await validateContentTranslation(repo, "blog", "4", "de", "ana");
    expect(Array.from((await blogTranslationsByPost(repo, "de")).keys())).toEqual([3]);
  });
});

describe("resolveRequest del blog", () => {
  it("entrada en alemán: SEO del idioma, hreflang entre versiones existentes y selector", async () => {
    const repo = await blog();
    const r = await resolveRequest(repo, "/de/blog/erste-schritte", ORIGIN);
    expect(r.kind).toBe("blogPost");
    if (r.kind !== "blogPost") return;
    expect(r.principalSlug).toBe("primeros-pasos");
    expect(r.meta).toMatchObject({ title: "Erste Schritte", metaDescription: "Beschreibung" });
    expect(r.seo.htmlLang).toBe("de");
    expect(r.seo.canonical).toBe(`${ORIGIN}/de/blog/erste-schritte`);
    expect(r.switcher.map((a) => a.href)).toEqual(["/blog/primeros-pasos", "/de/blog/erste-schritte"]);
    expect(r.seo.robots ?? "").not.toMatch(/noindex/);
  });
  it("la dirección del principal en la URL alemana redirige; la entrada sin traducir es 404", async () => {
    const repo = await blog();
    expect(await resolveRequest(repo, "/de/blog/primeros-pasos", ORIGIN)).toEqual({ kind: "redirect", to: "/de/blog/erste-schritte", status: 301 });
    expect((await resolveRequest(repo, "/de/blog/sin-traducir", ORIGIN)).kind).toBe("notFound");
  });
  it("en el principal: la entrada traducida declara su alternativa; la dirección alemana sin prefijo redirige", async () => {
    const repo = await blog();
    const r = await resolveRequest(repo, "/blog/primeros-pasos", ORIGIN);
    expect(r.kind).toBe("blogPost");
    if (r.kind === "blogPost") expect(r.switcher.map((a) => a.href)).toEqual(["/blog/primeros-pasos", "/de/blog/erste-schritte"]);
    expect(await resolveRequest(repo, "/blog/erste-schritte", ORIGIN)).toEqual({ kind: "redirect", to: "/de/blog/erste-schritte", status: 301 });
    // Una entrada sin traducir se sirve como siempre
    const sin = await resolveRequest(repo, "/blog/sin-traducir", ORIGIN);
    expect(sin.kind).toBe("blogPost");
    if (sin.kind === "blogPost") expect(sin.switcher).toEqual([]);
  });
  it("listado: solo existe en los idiomas con entradas traducidas", async () => {
    const repo = await blog();
    const de = await resolveRequest(repo, "/de/blog", ORIGIN);
    expect(de.kind).toBe("blog");
    if (de.kind === "blog") expect(de.switcher.map((a) => a.href)).toEqual(["/blog", "/de/blog"]);
    const vacio = await blog({ translate: false });
    expect((await resolveRequest(vacio, "/de/blog", ORIGIN)).kind).toBe("notFound");
    expect((await resolveRequest(vacio, "/blog", ORIGIN)).kind).toBe("blog");
  });
  it("una empresa de un solo idioma sigue igual", async () => {
    const repo = memoryI18nRepo({ pages, home: "inicio", posts });
    expect((await resolveRequest(repo, "/blog/primeros-pasos", ORIGIN)).kind).toBe("passthrough");
  });
});

describe("sitemap del blog", () => {
  it("la entrada y el listado salen con sus versiones; la no traducida no", async () => {
    const repo = await blog();
    const { entries } = await sitemapAlternates(repo, [], { posts });
    const byRest = new Map(entries.map((e) => [e.rest, e.versions.map((v) => `${v.locale}:${v.rest}`)]));
    expect(byRest.get("/blog/primeros-pasos")).toEqual(["es:/blog/primeros-pasos", "de:/blog/erste-schritte"]);
    expect(byRest.get("/blog")).toEqual(["es:/blog", "de:/blog"]);
    expect(byRest.has("/blog/sin-traducir")).toBe(false);
    expect(byRest.has("/blog/borrador-oculto")).toBe(false);
  });
});
