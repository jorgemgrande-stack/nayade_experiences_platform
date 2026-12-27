/**
 * Colecciones de Studio (CAP-03): modelo puro. Campos, validación de valores, direcciones, enlaces a campo de la plantilla,
 * datos estructurados, ordenación/listado y CSV.
 */
import { describe, expect, it } from "vitest";
import {
  bindEntryToBlocks, brokenFieldLinks, buildEntrySeo, defaultTemplateBlocks, entryPath, entrySlugProblem, entryToCsvRow, isCollectionTemplateSlug, listingItems, normalizeValue,
  parseCsv, planCsvImport, prefixProblem, slugify, sortRows, splitEntryPath, templateSlugFor, toCsv, validateEntry, validateFieldDefs, usedFieldKeys,
  type CollectionDef, type FieldDef, type ListRow,
} from "../shared/studio/collections";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks, safeImage, safeLink } from "./_core/pageBlocks";

const FIELDS: FieldDef[] = [
  { key: "cargo", label: "Cargo", type: "text", required: true },
  { key: "bio", label: "Biografía", type: "rich", required: false, role: "summary" },
  { key: "foto", label: "Foto", type: "image", required: false, role: "image" },
  { key: "nivel", label: "Nivel", type: "select", required: false, options: ["Junior", "Senior"] },
  { key: "inicio", label: "Inicio", type: "date", required: false, role: "date" },
  { key: "tarifa", label: "Tarifa", type: "price", required: false, role: "price" },
  { key: "web", label: "Web", type: "link", required: false },
  { key: "skills", label: "Habilidades", type: "features", required: false },
  { key: "faq", label: "Preguntas", type: "faq", required: false },
  { key: "fotos", label: "Galería", type: "gallery", required: false },
  { key: "edad", label: "Edad", type: "number", required: false },
  { key: "activo", label: "Activo", type: "boolean", required: false },
];
const DEF: CollectionDef = { slug: "equipo", name: "Equipo", prefix: "equipo", templateSlug: templateSlugFor("equipo"), categories: ["Dirección", "Técnica"], sort: "title", schemaType: "Person", fields: FIELDS };

describe("direcciones", () => {
  it("slugify quita tildes y símbolos", () => {
    expect(slugify("Ñandú & Ángel — ¡Hola!")).toBe("nandu-angel-hola");
    expect(slugify("Straße")).toBe("strasse");
  });
  it("valida direcciones de ficha y prefijos", () => {
    expect(entrySlugProblem("ana-lopez")).toBeNull();
    expect(entrySlugProblem("Ana")).not.toBeNull();
    expect(entrySlugProblem("")).not.toBeNull();
    expect(entrySlugProblem("a".repeat(81))).not.toBeNull();
    expect(prefixProblem("equipo")).toBeNull();
    for (const bad of ["admin", "blog", "tienda", "de", "es-es", "pagina", "API", "con espacio", ""]) expect(prefixProblem(bad), bad).not.toBeNull();
  });
  it("las plantillas tienen dirección reservada y no son un prefijo válido", () => {
    expect(templateSlugFor("equipo")).toBe("ficha-plantilla-equipo");
    expect(isCollectionTemplateSlug("ficha-plantilla-equipo")).toBe(true);
    expect(isCollectionTemplateSlug("equipo")).toBe(false);
    expect(prefixProblem("ficha-plantilla-x")).not.toBeNull();
  });
  it("separa /prefijo/slug", () => {
    expect(splitEntryPath("/equipo/ana?x=1")).toEqual({ prefix: "equipo", slug: "ana" });
    expect(splitEntryPath("/equipo")).toBeNull();
    expect(splitEntryPath("/a/b/c")).toBeNull();
    expect(entryPath("equipo", "ana")).toBe("/equipo/ana");
  });
});

describe("definición de campos", () => {
  it("acepta una definición completa y deduce la clave del nombre", () => {
    const r = validateFieldDefs([{ label: "Año de alta", type: "number", required: false }, { key: "sel", label: "Sel", type: "select", options: ["a", "a", " b "], required: true }]);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.fields[0].key).toBe("ano_de_alta"); expect(r.fields[1].options).toEqual(["a", "b"]); }
  });
  it("rechaza claves repetidas o reservadas, tipos desconocidos, select sin opciones y relaciones inexistentes", () => {
    expect(validateFieldDefs([{ key: "a", label: "A", type: "text" }, { key: "a", label: "B", type: "text" }]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "titulo", label: "T", type: "text" }]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "x", label: "X", type: "nope" }]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "x", label: "X", type: "select", options: [] }]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "x", label: "X", type: "relation", relation: "otra" }], ["equipo"]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "x", label: "X", type: "relation", relation: "equipo" }], ["equipo"]).ok).toBe(true);
    expect(validateFieldDefs(Array.from({ length: 41 }, (_, i) => ({ key: `k${i}`, label: "L", type: "text" }))).ok).toBe(false);
  });
  it("una función especial exige un tipo compatible y no se repite", () => {
    expect(validateFieldDefs([{ key: "a", label: "A", type: "image", role: "summary" }]).ok).toBe(false);
    expect(validateFieldDefs([{ key: "a", label: "A", type: "text", role: "summary" }, { key: "b", label: "B", type: "rich", role: "summary" }]).ok).toBe(false);
  });
});

describe("valores de campo", () => {
  const f = (type: FieldDef["type"], extra: Partial<FieldDef> = {}): FieldDef => ({ key: "k", label: "K", type, required: false, ...extra });
  const ok = (field: FieldDef, v: unknown) => { const r = normalizeValue(field, v); if (!r.ok) throw new Error(r.error); return r.value; };
  const bad = (field: FieldDef, v: unknown) => { const r = normalizeValue(field, v); expect(r.ok, JSON.stringify(v)).toBe(false); };
  it("texto, número, fecha, selección y booleano", () => {
    expect(ok(f("text"), "  hola ")).toBe("hola");
    bad(f("text"), "x".repeat(501));
    expect(ok(f("number"), "3,5")).toBe(3.5);
    bad(f("number"), "abc");
    expect(ok(f("date"), "2026-02-28")).toBe("2026-02-28");
    bad(f("date"), "2026-02-30");
    bad(f("date"), "28/02/2026");
    expect(ok(f("select", { options: ["a", "b"] }), "a")).toBe("a");
    bad(f("select", { options: ["a", "b"] }), "c");
    expect(ok(f("boolean"), "sí")).toBe(true);
    expect(ok(f("boolean"), undefined)).toBe(false);
  });
  it("obligatorio: vacío falla, con valor pasa", () => {
    bad(f("text", { required: true }), "");
    bad(f("text", { required: true }), null);
    bad(f("image", { required: true }), { url: "", alt: "" });
    bad(f("features", { required: true }), []);
    expect(ok(f("text"), "")).toBeNull();
  });
  it("imágenes y enlaces solo https o rutas propias", () => {
    expect(ok(f("image"), { url: "/files/1/a.png", alt: "x" })).toEqual({ url: "/files/1/a.png", alt: "x" });
    bad(f("image"), { url: "javascript:alert(1)", alt: "" });
    bad(f("image"), { url: "//evil.test/a.png", alt: "" });
    bad(f("image"), { url: "data:image/png;base64,AAA", alt: "" });
    expect(ok(f("link"), { url: "https://a.test", label: "Ir" })).toEqual({ url: "https://a.test", label: "Ir" });
    expect(ok(f("link"), { url: "mailto:a@b.test", label: "" })).toEqual({ url: "mailto:a@b.test", label: "" });
    bad(f("link"), { url: "javascript:alert(1)", label: "" });
    bad(f("gallery"), [{ url: "ftp://x", alt: "" }]);
    bad(f("gallery"), Array.from({ length: 25 }, () => ({ url: "/a.png", alt: "" })));
  });
  it("listas y preguntas se limpian; el HTML se pasa por el saneador del servidor", () => {
    expect(ok(f("features"), [" a ", "", "b"])).toEqual(["a", "b"]);
    expect(ok(f("faq"), [{ q: "¿?", a: "Sí" }, { q: "", a: "x" }])).toEqual([{ q: "¿?", a: "Sí" }]);
    const r = normalizeValue(f("rich"), "<p>hola</p><script>x</script>", (h) => h.replace(/<script>.*<\/script>/g, ""));
    expect(r.ok && r.value).toBe("<p>hola</p>");
  });
  it("el precio es solo una referencia al catálogo (nunca un importe)", () => {
    expect(ok(f("price"), { ref: "product:12" })).toEqual({ ref: "product:12" });
    expect(ok(f("price"), "plan:starter")).toEqual({ ref: "plan:starter" });
    bad(f("price"), { ref: "12.50" });
    expect(ok(f("price"), { amount: 100 })).toBeNull();
    bad(f("price"), { ref: "product:1; DROP" });
  });
});

describe("ficha completa", () => {
  it("valida todo a la vez y rechaza campos desconocidos, categorías ajenas y obligatorios", () => {
    const r = validateEntry(DEF, { title: "", category: "Otra", data: { inventado: 1, cargo: "" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join("|")).toMatch(/título/i), expect(r.errors.join("|")).toMatch(/categoría/i), expect(r.errors.join("|")).toMatch(/inventado/), expect(r.errors.join("|")).toMatch(/Cargo/);
  });
  it("una ficha válida se normaliza", () => {
    const r = validateEntry(DEF, { title: " Ana ", category: "Técnica", data: { cargo: "CTO", nivel: "Senior" }, seoTitle: "Ana López", socialImage: "/files/1/a.png" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.content).toMatchObject({ title: "Ana", category: "Técnica", seoTitle: "Ana López", data: { cargo: "CTO", nivel: "Senior" } });
    expect(validateEntry(DEF, { title: "x", data: { cargo: "a" }, socialImage: "javascript:1" }).ok).toBe(false);
  });
});

describe("enlazar con campo (plantilla)", () => {
  const ctx = (data: Record<string, unknown> = {}, extra = {}) => ({ def: DEF, title: "Ana <b>", category: "Técnica", slug: "ana", url: "/equipo/ana", data: { cargo: "CTO", ...data } as never, ...extra });
  it("sustituye texto, títulos y html con escape", () => {
    const blocks: PageBlock[] = [
      createBlock("text", { title: "{{campo.titulo}}", html: "<p>{{campo.cargo}} — {{campo.categoria}}</p>" }),
      createBlock("hero", { title: "{{campo.titulo}}", subtitle: "{{campo.cargo}}", imageUrl: "{{campo.foto.url}}", imageAlt: "{{campo.foto.alt}}" }),
    ];
    const out = bindEntryToBlocks(blocks, ctx({ foto: { url: "https://x.test/a.png", alt: "Ana" } }));
    expect((out[0].data as { title: string }).title).toBe("Ana <b>");
    expect((out[0].data as { html: string }).html).toBe("<p>CTO — Técnica</p>");
    expect(out[1].data).toMatchObject({ title: "Ana <b>", subtitle: "CTO", imageUrl: "https://x.test/a.png", imageAlt: "Ana" });
    const xss = bindEntryToBlocks([createBlock("text", { title: "", html: "<p>{{campo.cargo}}</p>" })], ctx({ cargo: "<img src=x onerror=alert(1)>" }));
    expect((xss[0].data as { html: string }).html).not.toContain("<img");
    expect((xss[0].data as { html: string }).html).toContain("&lt;img");
  });
  it("una dirección enlazada solo se acepta si es segura", () => {
    const b = [createBlock("button", { label: "{{campo.web.label}}", url: "{{campo.web.url}}" })];
    // el normalizador del servidor ya impide guardarla mal; aquí se comprueba además al servir
    const out = bindEntryToBlocks(b, ctx({ web: { url: "javascript:alert(1)", label: "x" } }));
    expect(out.length === 0 || (out[0].data as { url: string }).url === "").toBe(true);
    const good = bindEntryToBlocks(b, ctx({ web: { url: "https://ok.test", label: "Ir" } }));
    expect(good[0].data).toMatchObject({ url: "https://ok.test", label: "Ir" });
  });
  it("un bloque cuyo campo está vacío no se muestra; los demás sí", () => {
    const b = [createBlock("text", { title: "Bio", html: "{{campo.bio}}" }), createBlock("text", { title: "Fijo", html: "<p>Texto fijo</p>" })];
    const out = bindEntryToBlocks(b, ctx());
    expect(out).toHaveLength(1);
    expect((out[0].data as { title: string }).title).toBe("Fijo");
    const full = bindEntryToBlocks(b, ctx({ bio: "<p>Hola</p>" }));
    expect(full).toHaveLength(2);
  });
  it("listas, preguntas y galerías se pintan como HTML escapado; precio y fecha con formato", () => {
    const b = [createBlock("text", { title: "", html: "{{campo.skills}}{{campo.faq}}{{campo.fotos}}" }), createBlock("text", { title: "", html: "<p>{{campo.tarifa}} {{campo.inicio}} {{campo.activo}} {{campo.edad}}</p>" })];
    const out = bindEntryToBlocks(b, ctx({ skills: ["a<b", "c"], faq: [{ q: "¿Q?", a: "R" }], fotos: [{ url: "/a.png", alt: "x\"y" }], inicio: "2026-03-05", activo: true, edad: 41, tarifa: { ref: "product:1" } }, { prices: { tarifa: { amountCents: 12345, currency: "EUR" } } }));
    const h1 = (out[0].data as { html: string }).html;
    expect(h1).toContain("<li>a&lt;b</li>");
    expect(h1).toContain("<dt>¿Q?</dt><dd>R</dd>");
    expect(h1).toContain("alt=\"x&quot;y\"");
    const h2 = (out[1].data as { html: string }).html;
    expect(h2).toContain("123,45");
    expect(h2).toContain("2026");
    expect(h2).toContain("Sí");
    expect(h2).toContain("41");
  });
  it("entra también en secciones con columnas", () => {
    const sec = createBlock("section", { columns: [{ blocks: [createBlock("heading", { text: "{{campo.titulo}}" } as never)] }] } as never);
    const out = bindEntryToBlocks([sec], ctx());
    expect(JSON.stringify(out)).toContain("Ana <b>");
  });
  it("detecta enlaces rotos y campos usados", () => {
    const b = [createBlock("text", { title: "{{campo.fantasma}}", html: "{{campo.cargo}}" })];
    expect(usedFieldKeys(b).sort()).toEqual(["cargo", "fantasma"]);
    expect(brokenFieldLinks(b, FIELDS)).toEqual(["fantasma"]);
  });
  it("la maqueta automática enlaza todos los campos y sobrevive al normalizador del servidor", () => {
    const blocks = defaultTemplateBlocks(DEF);
    expect(blocks[0].type).toBe("hero");
    expect(brokenFieldLinks(blocks, FIELDS)).toEqual([]);
    expect(usedFieldKeys(blocks)).toEqual(expect.arrayContaining(["titulo", "foto", "cargo", "skills", "faq", "web"]));
    const normalized = normalizeBlocks(blocks);
    expect(usedFieldKeys(normalized)).toEqual(expect.arrayContaining(["titulo", "foto", "cargo", "web"]));
    const hero = normalized[0].data as { imageUrl: string };
    expect(hero.imageUrl).toBe("{{campo.foto.url}}");
  });
  it("el normalizador solo acepta un enlace a campo exacto como dirección", () => {
    expect(safeImage("{{campo.foto.url}}")).toBe("{{campo.foto.url}}");
    expect(safeLink("{{campo.web.url}}")).toBe("{{campo.web.url}}");
    expect(safeLink("javascript:{{campo.web.url}}")).toBe("");
    expect(safeImage("x{{campo.foto.url}}")).toBe("");
  });
});

describe("datos estructurados y SEO", () => {
  const base = { def: DEF, slug: "ana", origin: "https://acme.test/", brand: "Acme", publishedAt: Date.parse("2026-01-02"), updatedAt: Date.parse("2026-01-03") };
  const content = { title: "Ana López", category: "Técnica", data: { cargo: "CTO", bio: "<p>Resumen <b>largo</b></p>", foto: { url: "/files/1/a.png", alt: "Ana" }, faq: [{ q: "¿Q?", a: "R" }] }, seoTitle: "", seoDescription: "", socialImage: "", noindex: false } as never;
  it("construye título, descripción, canonical e imagen absoluta", () => {
    const s = buildEntrySeo({ ...base, content });
    expect(s.title).toBe("Ana López | Acme");
    expect(s.description).toBe("Resumen largo");
    expect(s.canonical).toBe("https://acme.test/equipo/ana");
    expect(s.image).toBe("https://acme.test/files/1/a.png");
  });
  it("SEO propio y la imagen social mandan sobre los automáticos", () => {
    const s = buildEntrySeo({ ...base, content: { ...(content as object), seoTitle: "Título propio", seoDescription: "Desc propia", socialImage: "https://cdn.test/s.png", noindex: true } as never });
    expect(s).toMatchObject({ title: "Título propio", description: "Desc propia", image: "https://cdn.test/s.png", noindex: true });
  });
  it("JSON-LD según el tipo, con FAQ y sin romper el script", () => {
    const person = JSON.parse(buildEntrySeo({ ...base, content }).jsonLd!);
    expect(Array.isArray(person)).toBe(true);
    expect(person[0]["@type"]).toBe("Person");
    expect(person[1]["@type"]).toBe("FAQPage");
    const product = JSON.parse(buildEntrySeo({ ...base, def: { ...DEF, schemaType: "Product" }, content: { ...(content as object), data: { cargo: "x", tarifa: { ref: "product:1" } } } as never, prices: { tarifa: { amountCents: 9900, currency: "EUR" } } }).jsonLd!);
    expect(product["@type"]).toBe("Product");
    expect(product.offers).toMatchObject({ price: "99.00", priceCurrency: "EUR" });
    // Evento sin fecha: no se emite
    expect(buildEntrySeo({ ...base, def: { ...DEF, schemaType: "Event" }, content: { ...(content as object), data: { cargo: "x" } } as never }).jsonLd).toBeNull();
    const ev = JSON.parse(buildEntrySeo({ ...base, def: { ...DEF, schemaType: "Event" }, content: { ...(content as object), data: { cargo: "x", inicio: "2026-05-01" } } as never }).jsonLd!);
    expect(ev.startDate).toBe("2026-05-01");
    expect(buildEntrySeo({ ...base, def: { ...DEF, schemaType: "none" }, content }).jsonLd).toBeNull();
    const hostile = buildEntrySeo({ ...base, content: { ...(content as object), title: "</script><script>alert(1)</script>" } as never }).jsonLd!;
    expect(hostile).not.toContain("</script>");
    expect(hostile).not.toContain("<");
  });
});

describe("orden y listado", () => {
  const rows: ListRow[] = [
    { slug: "b", title: "Beta", category: "A", sortOrder: 2, publishedAt: 20, data: { inicio: "2026-02-01", nivel: "Senior" } },
    { slug: "a", title: "Álamo", category: "B", sortOrder: 3, publishedAt: 30, data: { inicio: "2026-01-01", nivel: "Junior" } },
    { slug: "c", title: "Cedro", category: "A", sortOrder: 1, publishedAt: 10, data: {} },
  ];
  it("ordena por modo", () => {
    expect(sortRows(rows, "manual").map((r) => r.slug)).toEqual(["c", "b", "a"]);
    expect(sortRows(rows, "title").map((r) => r.slug)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, "title_desc").map((r) => r.slug)).toEqual(["c", "b", "a"]);
    expect(sortRows(rows, "newest").map((r) => r.slug)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, "oldest").map((r) => r.slug)).toEqual(["c", "b", "a"]);
    expect(sortRows(rows, "date_asc", "inicio").map((r) => r.slug)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, "date_desc", "inicio").map((r) => r.slug)).toEqual(["b", "a", "c"]);
  });
  it("el listado reutiliza los elementos de la lista filtrable (tipo, modalidad, grupo y enlace a la ficha)", () => {
    const items = listingItems(DEF, rows, { typeField: "nivel", groupByCategory: true, buttonLabel: "Ver", sort: "title" });
    expect(items.map((i) => i.title)).toEqual(["Álamo", "Beta", "Cedro"]);
    expect(items[0]).toMatchObject({ group: "B", type: "Junior", linkUrl: "/equipo/a", linkLabel: "Ver" });
    expect(listingItems(DEF, rows, { maxItems: 2 })).toHaveLength(2);
    // sin campo de tipo, el filtro es la categoría
    expect(listingItems(DEF, rows)[0].type).not.toBe("");
  });
});

describe("CSV", () => {
  it("lee comillas, saltos y separador ;", () => {
    expect(parseCsv('a;b\n"x;1";"y ""q"""\n')).toEqual([["a", "b"], ["x;1", 'y "q"']]);
    expect(parseCsv("a,b\r\n1,2\r\n\r\n3,4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
  });
  it("plan de importación: cabeceras, errores por fila y direcciones repetidas", () => {
    const csv = ["título,dirección,categoría,cargo,nivel,skills", "Ana,,Técnica,CTO,Senior,a|b", "Ana,,Técnica,CTO,Senior,", "Luis,luis,Nada,CTO,Raro,", "Eva,eva,Dirección,,Senior,"].join("\n");
    const p = planCsvImport(DEF, csv);
    expect(p.headerErrors).toEqual([]);
    expect(p.rows[0].errors).toEqual([]);
    expect(p.rows[0].raw.data).toMatchObject({ skills: ["a", "b"] });
    expect(p.rows[1].errors.join()).toMatch(/repetida/);
    expect(p.rows[2].errors.join()).toMatch(/categoría/i);
    expect(p.rows[2].errors.join()).toMatch(/opciones/);
    expect(p.rows[3].errors.join()).toMatch(/Cargo/);
    expect(planCsvImport(DEF, "nombre,x\nA,1").headerErrors.length).toBeGreaterThan(0);
    expect(planCsvImport(DEF, "cargo\nA").rows).toEqual([]);
  });
  it("exporta y neutraliza fórmulas", () => {
    const row = entryToCsvRow(DEF, { slug: "ana", title: "=HYPERLINK(1)", category: "", data: { cargo: "CTO", skills: ["a", "b"], activo: true } });
    expect(row.slice(0, 2)).toEqual(["=HYPERLINK(1)", "ana"]);
    expect(toCsv([row])).toContain("\"'=HYPERLINK(1)\"");
  });
});
