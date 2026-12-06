import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SITE_UI_TEXT } from "../shared/siteUiText";
import { STUDIO_DE } from "../shared/i18n/studioLabels";

/** Blog por idioma, lado cliente: rutas, textos de interfaz y etiquetas del panel (pruebas estáticas). */
const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("blog por idioma (cliente)", () => {
  it("las rutas /:locale/blog van antes que /:locale/:slug y pasan por el guardián de idioma", () => {
    const app = read("client/src/App.tsx");
    const list = app.indexOf('path="/:locale/blog"');
    const post = app.indexOf('path="/:locale/blog/:slug"');
    const generic = app.indexOf('path="/:locale/:slug"');
    expect(list).toBeGreaterThan(0);
    expect(post).toBeGreaterThan(list);
    expect(generic).toBeGreaterThan(post);
    expect(app).toContain("LocaleBlogGate");
    expect(read("client/src/components/TenantTheme.tsx")).toContain("export function LocaleBlogGate");
  });

  it("las páginas del blog envían el idioma de la ruta y enlazan con su prefijo", () => {
    const list = read("client/src/pages/Blog.tsx");
    const post = read("client/src/pages/BlogPost.tsx");
    expect(list).toContain("publicList.useQuery({ page, category, ...localeArg }");
    expect(post).toContain("publicGet.useQuery({ slug, ...localeArg }");
    expect(list).not.toContain('href="/blog');
    expect(post).not.toContain('href="/blog');
    expect(list).toContain("blogBase(routeLocale)");
  });

  it("los textos de interfaz del blog existen en es, de y en", () => {
    const keys = ["blogTitle", "blogAll", "blogLoading", "blogLoadError", "blogEmpty", "blogSeeAll", "blogPrev", "blogNext", "blogPage", "blogPagination", "blogCategories", "blogBack", "blogEntryLoading", "blogEntryError", "blogCategoryOf", "blogNewsOf", "blogNews"];
    for (const l of ["es", "de", "en"] as const) for (const k of keys) expect((SITE_UI_TEXT[l] as Record<string, string>)[k], `${l}.${k}`).toBeTruthy();
    expect(SITE_UI_TEXT.de.blogPage).toContain("{page}");
    expect(SITE_UI_TEXT.de.blogCategoryOf).toContain("{category}");
  });

  it("el panel de traducciones del blog tiene sus etiquetas en alemán", () => {
    const src = read("client/src/components/admin/content/BlogTranslations.tsx");
    const labels = src.split('tx("').slice(1).map((p) => p.slice(0, p.indexOf('"')));
    expect(labels.length).toBeGreaterThan(8);
    for (const k of labels) expect(STUDIO_DE[k], k).toBeTruthy();
    expect(read("client/src/pages/admin/cms/BlogManager.tsx")).toContain("<BlogTranslations");
  });
});
