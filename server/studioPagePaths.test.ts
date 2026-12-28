import { describe, expect, it } from "vitest";
import { ancestorPaths, descendantsOf, isPagePath, parentPath, pathCrumbs, pathProblem, planPageMove, publicPathOf, slugifyPath } from "../shared/studio/pagePaths";

describe("ES-023 direcciones jerárquicas", () => {
  it("valida de 1 a 3 niveles y rechaza el resto", () => {
    for (const ok of ["a", "servicios/consultoria", "a/b/c", "a-1/b-2"]) expect(isPagePath(ok)).toBe(true);
    for (const bad of ["", "/a", "a/", "a//b", "a/b/c/d", "A/b", "a/b c", "a/-b", "a/../b", "a\\b"]) expect(isPagePath(bad)).toBe(false);
  });
  it("normaliza lo que escribe la persona", () => {
    expect(slugifyPath("Servicios / Consultoría Ágil/")).toBe("servicios/consultoria-agil");
    expect(slugifyPath("a/b/c/d/e")).toBe("a/b/c");
  });
  it("madre, ancestros y descendientes", () => {
    expect(parentPath("a/b/c")).toBe("a/b");
    expect(parentPath("a")).toBe("");
    expect(ancestorPaths("a/b/c")).toEqual(["a", "a/b"]);
    expect(descendantsOf("a", ["a", "a/b", "a/b/c", "ab", "ab/c", "x"])).toEqual(["a/b", "a/b/c"]);
  });
  it("evita colisiones con reservas, idiomas y colecciones solo en direcciones con niveles", () => {
    const ctx = { reserved: ["tienda"], locales: ["de"], collectionPrefixes: ["casos"] };
    expect(pathProblem("tienda/x", ctx)).toMatch(/otra parte/);
    expect(pathProblem("de/x", ctx)).toMatch(/idioma/);
    expect(pathProblem("casos/x", ctx)).toMatch(/colecci/);
    expect(pathProblem("servicios/x", ctx)).toBeNull();
    expect(pathProblem("de", ctx)).toBeNull();
    expect(pathProblem("a/b/c/d", ctx)).toMatch(/3 niveles/);
  });
  it("mover una página arrastra sus descendientes y detecta choques y ciclos", () => {
    const all = ["serv", "serv/a", "serv/a/x", "otra"];
    expect(planPageMove("serv", "servicios", all)).toEqual([{ from: "serv", to: "servicios" }, { from: "serv/a", to: "servicios/a" }, { from: "serv/a/x", to: "servicios/a/x" }]);
    expect(planPageMove("serv", "serv", all)).toBeNull();
    expect(() => planPageMove("serv", "serv/a/z", all)).toThrow(/subpáginas/);
    expect(() => planPageMove("serv/a", "otra", all)).toThrow(/ya la usa/);
    expect(() => planPageMove("serv", "m/n", all)).toThrow(/niveles/); // serv/a/x → m/n/a/x = 4 niveles
  });
  it("migas y URL pública", () => {
    expect(pathCrumbs("a/b", { a: "Servicios" })).toEqual([{ path: "a", label: "Servicios" }, { path: "a/b", label: "B" }]);
    expect(publicPathOf("inicio")).toBe("/");
    expect(publicPathOf("a/b", { locale: "de", defaultLocale: "es" })).toBe("/de/a/b");
    expect(publicPathOf("inicio", { locale: "de", defaultLocale: "es" })).toBe("/de");
  });
});

import { pageSlugProblem } from "../shared/pageBlocks";
import { buildCrumbs, sanitizePageSeoEntry } from "../shared/studio/pageSeo";

describe("ES-023 integración con el resto", () => {
  it("pageSlugProblem acepta niveles, sigue rechazando reservas y no cambia las direcciones de un tramo", () => {
    expect(pageSlugProblem("servicios/consultoria")).toBeNull();
    expect(pageSlugProblem("tienda/x")).toMatch(/otra parte/);
    expect(pageSlugProblem("a/b/c/d")).toMatch(/3 niveles/);
    expect(pageSlugProblem("quienes-somos")).toBeNull();
    expect(pageSlugProblem("tienda")).toMatch(/otra parte/);
    expect(pageSlugProblem("Quienes Somos")).toMatch(/minúsculas/);
  });
  it("migas: una página con niveles muestra sus madres publicadas; las que faltan no salen", () => {
    const pages: Record<string, { title: string; urlSlug: string }> = { servicios: { title: "Servicios", urlSlug: "servicios" }, "servicios/c": { title: "Consultoría", urlSlug: "servicios/c" }, "servicios/c/p": { title: "Precios", urlSlug: "servicios/c/p" } };
    const mk = (slug: string, p = pages) => buildCrumbs({ slug, isHome: false, locale: "es", page: (s) => p[s] ?? null, map: {}, site: { breadcrumbsDefault: true } });
    expect(mk("servicios/c/p")?.map((c) => c.path)).toEqual(["/", "/servicios", "/servicios/c", "/servicios/c/p"]);
    const { servicios: _omit, ...sinMadre } = pages;
    expect(mk("servicios/c/p", sinMadre)?.map((c) => c.path)).toEqual(["/", "/servicios/c", "/servicios/c/p"]);
    expect(mk("suelta")?.map((c) => c.path)).toEqual(["/", "/suelta"]);
  });
  it("el superior elegido a mano admite direcciones con niveles", () => {
    expect(sanitizePageSeoEntry({ breadcrumb: { parentSlug: "servicios/c" } }).breadcrumb?.parentSlug).toBe("servicios/c");
    expect(sanitizePageSeoEntry({ breadcrumb: { parentSlug: "../x" } }).breadcrumb?.parentSlug).toBeUndefined();
  });
});

import { pageSlugFromPathname } from "../shared/studio/pagePaths";
import { sanitizeSvg as sanSvg, svgDataUri as dataUri } from "../shared/studio/svgSafe";

describe("ES-023 revisión: slug actual, reservas y SVG", () => {
  it("la página actual conserva todos los niveles y descarta el idioma", () => {
    expect(pageSlugFromPathname("/")).toBe("inicio");
    expect(pageSlugFromPathname("/contacto")).toBe("contacto");
    expect(pageSlugFromPathname("/servicios/consultoria")).toBe("servicios/consultoria");
    expect(pageSlugFromPathname("/servicios/a/b")).toBe("servicios/a/b");
    // sin adivinar idiomas: se manda la ruta completa y el servidor la resuelve con los idiomas configurados
    expect(pageSlugFromPathname("/de/servicios/consultoria/")).toBe("de/servicios/consultoria");
    expect(pageSlugFromPathname("/de/ueber-uns?x=1#y")).toBe("de/ueber-uns");
    expect(pageSlugFromPathname("/ai")).toBe("ai");
    expect(pageSlugFromPathname("/faq/envios")).toBe("faq/envios");
    expect(pageSlugFromPathname("/a/b/c/d/e")).toBe("inicio");
  });
  it("solo los idiomas configurados y las colecciones reservan el primer nivel, no la longitud de la palabra", () => {
    for (const p of ["faq/envios", "web/diseno", "seo/posicionamiento", "ia/asistentes", "crm/clientes", "app/descargas", "spa/tratamientos", "ski/alquiler", "bar/carta", "gym/actividades", "pro/servicios", "de/x", "servicios/blog", "servicios/tienda", "servicios/blog/x"]) {
      expect(pathProblem(p), p).toBeNull();
    }
    expect(pathProblem("de/x", { locales: ["es", "de"] })).toMatch(/idioma/);
    expect(pathProblem("fil/x", { locales: ["es", "fil"] })).toMatch(/idioma/);
    expect(pathProblem("faq/x", { locales: ["es", "de"] })).toBeNull();
    expect(pathProblem("servicios/precios")).toBeNull();
  });
  it("comunidad y mi-formacion están reservadas", () => {
    expect(pageSlugProblem("comunidad")).toMatch(/otra parte/);
    expect(pageSlugProblem("mi-formacion/x")).toMatch(/otra parte/);
  });
  it("SVG con sustituto UTF suelto se rechaza y el data URI nunca lanza", () => {
    expect(sanSvg('<svg viewBox="0 0 1 1"><path d="M0 0"/><title>\uD800</title></svg>').ok).toBe(false);
    expect(dataUri("\uD800<svg/>")).toBe("");
    expect(dataUri('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>')).toMatch(/^data:/);
  });
});
