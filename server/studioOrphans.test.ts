import { describe, expect, it } from "vitest";
import { collectInternalLinks, findOrphans, normalizeInternal } from "../shared/studio/orphans";

describe("ES-024 páginas huérfanas", () => {
  it("recoge enlaces internos de campos y de HTML, sin externos ni protocolo relativo", () => {
    const set = collectInternalLinks({ a: { buttonUrl: "/Servicios/X/?q=1#z" }, html: '<p><a href="/precios">p</a> <a href="https://e.com/x">e</a> <a href="//cdn.x/y">c</a></p>', list: [{ linkUrl: "/" }, { linkUrl: "mailto:a@b.c" }] });
    expect(Array.from(set).sort()).toEqual(["/", "/precios", "/servicios/x"]);
    expect(normalizeInternal("/a/b/")).toBe("/a/b");
  });
  it("detecta las que nadie enlaza; la portada y las exentas no cuentan; el autoenlace no vale", () => {
    const pages = [{ slug: "inicio" }, { slug: "servicios" }, { slug: "servicios/c" }, { slug: "suelta" }, { slug: "aviso-legal" }, { slug: "yo-mismo" }];
    const r = findOrphans({
      pages, home: "inicio", menuUrls: ["/servicios"],
      linksByPage: { inicio: new Set(["/servicios/c"]), "yo-mismo": new Set(["/yo-mismo"]), suelta: ["/"] },
      exempt: (s) => s === "aviso-legal",
    });
    expect(r).toEqual(["suelta", "yo-mismo"]);
  });
  it("sin páginas, sin huérfanas", () => {
    expect(findOrphans({ pages: [], home: "inicio", menuUrls: [], linksByPage: {} })).toEqual([]);
  });
});
