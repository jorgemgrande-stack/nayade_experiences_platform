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
