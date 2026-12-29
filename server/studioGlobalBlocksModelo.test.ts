/** CAP-20 · modelo: bloque `global_ref`, expansión (web / lienzo), acento, desvincular, alcance y sellado de importaciones. */
import { describe, it, expect } from "vitest";
import { BLOCK_TYPES, NOT_NESTABLE, createBlock, type PageBlock } from "../shared/pageBlocks";
import { MODULES, LIBRARY_ELEMENTS, LIBRARY_HIDDEN_TYPES } from "../shared/studio/modules";
import {
  GLOBAL_KEY_RE, applyAccent, collectGlobalRefs, computeScope, expandGlobalRefs, globalContentProblem, globalKeyFromName, replaceRefWithCopy, replaceWithRef,
  scopeNeedsConfirmation, stripGlobalAnnotations, unlinkAllRefs, unlinkedCopy, type GlobalLookupEntry, type GlobalUsage,
} from "../shared/studio/globalBlocks";
import { blocksToHtml, normalizeBlocks, readStoredBlocks } from "./_core/pageBlocks";
import { buildExport, validateImport } from "../shared/studio/pageExchange";
import { duplicateBlock } from "../shared/pageBlocks";

const text = (title: string, id?: string): PageBlock => ({ ...createBlock("text", { title, html: `<p>${title} cuerpo</p>` }), ...(id ? { id } : {}) }) as PageBlock;
const ref = (key: string, id = "r1", accent: "auto" | "soft" | "brand" | "dark" | "none" = "auto") => ({ id, type: "global_ref", data: { globalKey: key, accent } }) as PageBlock;
const entry = (key: string, status: GlobalLookupEntry["status"], published: PageBlock[] | null): GlobalLookupEntry => ({ key, name: `Global ${key}`, status, published });
const lookupOf = (...e: GlobalLookupEntry[]) => (k: string) => e.find((x) => x.key === k);

describe("global_ref en el modelo de bloques", () => {
  it("es un tipo de bloque con módulo propio, que no se ofrece en «Elementos» y SÍ cabe dentro de columnas (ES-039)", () => {
    expect(BLOCK_TYPES).toContain("global_ref");
    expect(MODULES.some((m) => m.type === "global_ref")).toBe(true);
    expect(LIBRARY_HIDDEN_TYPES).toContain("global_ref");
    expect(LIBRARY_ELEMENTS.flatMap((g) => g.types)).not.toContain("global_ref");
    expect(NOT_NESTABLE).not.toContain("global_ref");
  });

  it("al guardar solo conserva la clave válida y el acento: lo expandido (resolved, status, name) nunca se guarda", () => {
    const sent = { id: "x", type: "global_ref", data: { globalKey: "cta-final", accent: "dark", name: "Hack", status: "ok", resolved: [text("A")] } };
    const [n] = normalizeBlocks([sent]);
    expect(n.data).toEqual({ globalKey: "cta-final", accent: "dark" });
    expect(normalizeBlocks([{ id: "y", type: "global_ref", data: { globalKey: "../../etc", accent: "rojo" } }])[0].data).toEqual({ globalKey: "", accent: "auto" });
  });

  it("no puede ir dentro de una columna ni de una ventana (solo a nivel de página)", () => {
    const section = { id: "s", type: "section", data: { layout: "1", columns: [{ blocks: [ref("a")] }] } };
    expect(() => normalizeBlocks([section])).toThrow(/ocupa todo el ancho/);
  });

  it("los datos iniciales superan la validación y la copia de un bloque conserva su clave", () => {
    const b = createBlock("global_ref");
    expect(normalizeBlocks([b])[0].data).toEqual(b.data);
    const copy = duplicateBlock(ref("k", "r9", "soft"));
    expect(copy.id).not.toBe("r9");
    expect((copy.data as { globalKey: string }).globalKey).toBe("k");
  });

  it("su resumen en HTML no aporta texto propio (lo aporta el global al regenerar la página)", () => {
    expect(blocksToHtml([ref("k")])).toBe("");
  });

  it("las claves del global son estables, válidas y únicas", () => {
    expect(globalKeyFromName("CTA de cierre «Contáctanos»")).toBe("cta-de-cierre-cont-ctanos".replace("cont-ctanos", "contactanos"));
    expect(GLOBAL_KEY_RE.test(globalKeyFromName("   ¿¿??  "))).toBe(true);
    expect(globalKeyFromName("FAQ", new Set(["faq", "faq-2"]))).toBe("faq-3");
  });
});

describe("contenido de un global", () => {
  it("exige entre 1 y 12 bloques y prohíbe globales dentro (sin ciclos), también dentro de una sección", () => {
    expect(globalContentProblem([])).toMatch(/al menos un bloque/);
    expect(globalContentProblem(Array.from({ length: 13 }, (_, i) => text(`t${i}`)))).toMatch(/hasta 12/);
    expect(globalContentProblem([text("ok")])).toBeNull();
    expect(globalContentProblem([ref("otro")])).toMatch(/otros bloques globales/);
    const nested = { id: "s", type: "section", data: { columns: [{ blocks: [ref("otro")] }] } } as unknown as PageBlock;
    expect(globalContentProblem([nested])).toMatch(/otros bloques globales/);
  });
});

describe("expansión de referencias", () => {
  const cta = [text("Llámanos", "a"), text("Escríbenos", "b")];

  it("web (flat): sustituye la referencia por el contenido PUBLICADO, con ids propios y sin tocar el resto de la página", () => {
    const page = [text("Antes", "p1"), ref("cta", "r1"), text("Después", "p2")];
    const out = expandGlobalRefs(page, lookupOf(entry("cta", "published", cta)), "flat");
    expect(out.map((b) => (b.data as { title: string }).title)).toEqual(["Antes", "Llámanos", "Escríbenos", "Después"]);
    expect(out.map((b) => b.id)).toEqual(["p1", "r1.a", "r1.b", "p2"]);
  });

  it("el mismo global usado dos veces en una página no repite identificadores", () => {
    const out = expandGlobalRefs([ref("cta", "r1"), ref("cta", "r2")], lookupOf(entry("cta", "published", cta)), "flat");
    const ids = out.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("un global borrador, retirado o inexistente NO rompe la página: en la web no se pinta nada y el resto sigue", () => {
    const page = [text("Antes", "p1"), ref("cta"), ref("fantasma", "r2")];
    for (const e of [entry("cta", "draft", null), entry("cta", "unpublished", cta)]) {
      const out = expandGlobalRefs(page, lookupOf(e), "flat");
      expect(out.map((b) => b.id)).toEqual(["p1"]);
    }
  });

  it("lienzo (annotate): conserva la referencia, la marca con su nombre y estado y lleva lo publicado en solo lectura", () => {
    const page = [ref("cta", "r1"), ref("retirado", "r2"), ref("nada", "r3")];
    const out = expandGlobalRefs(page, lookupOf(entry("cta", "published", cta), entry("retirado", "unpublished", cta)), "annotate");
    const d = out.map((b) => b.data as { status?: string; name?: string; resolved?: PageBlock[] });
    expect(d[0]).toMatchObject({ status: "ok", name: "Global cta" });
    expect(d[0].resolved?.map((b) => b.id)).toEqual(["r1.a", "r1.b"]);
    expect(d[1]).toMatchObject({ status: "unpublished" });
    expect(d[1].resolved).toBeUndefined();
    expect(d[2]).toMatchObject({ status: "missing" });
  });

  it("lo anotado se puede retirar y el documento vuelve a ser solo la referencia", () => {
    const annotated = expandGlobalRefs([ref("cta", "r1", "brand")], lookupOf(entry("cta", "published", cta)), "annotate");
    expect(stripGlobalAnnotations(annotated)).toEqual([ref("cta", "r1", "brand")]);
    expect(normalizeBlocks(annotated)[0].data).toEqual({ globalKey: "cta", accent: "brand" });
  });

  it("variante de acento por uso: cambia el fondo de este uso sin duplicar ni alterar el contenido ni el original", () => {
    const original = [text("A", "a")];
    const out = expandGlobalRefs([ref("g", "r1", "dark"), ref("g", "r2", "auto")], lookupOf(entry("g", "published", original)), "flat");
    expect(out[0].style?.background).toBe("dark");
    expect(out[1].style).toBeUndefined();
    expect(original[0].style).toBeUndefined();
    expect((out[0].data as { title: string }).title).toBe("A");
    expect(applyAccent(original, "none")[0].style?.background).toBe("none");
  });

  it("sin referencias devuelve la misma lista (la web sin globales no paga nada)", () => {
    const page = [text("x")];
    expect(collectGlobalRefs(page)).toEqual([]);
    expect(expandGlobalRefs(page, () => undefined, "flat")).toEqual(page);
  });

  it("el HTML resumido de una página con global incluye el texto del global publicado", () => {
    const out = expandGlobalRefs([text("Intro", "p1"), ref("cta")], lookupOf(entry("cta", "published", cta)), "flat");
    const html = blocksToHtml(out);
    expect(html).toContain("Llámanos");
    expect(html).toContain("Intro");
  });
});

describe("desvincular (global → copia independiente)", () => {
  const src = [text("A", "a"), text("B", "b")];
  it("la copia lleva el contenido y el acento, con identificadores nuevos", () => {
    const copy = unlinkedCopy(ref("g", "r1", "soft") as never, src);
    expect(copy.map((b) => (b.data as { title: string }).title)).toEqual(["A", "B"]);
    expect(copy.every((b) => b.style?.background === "soft")).toBe(true);
    expect(copy.some((b) => ["a", "b", "r1"].includes(b.id))).toBe(false);
    expect(copy.every((b) => b.type !== "global_ref")).toBe(true);
  });
  it("sustituye la referencia en la página y solo la de esa clave", () => {
    const page = [text("P", "p"), ref("g", "r1"), ref("otro", "r2")];
    const r = unlinkAllRefs(page, "g", src);
    expect(r.changed).toBe(1);
    expect(r.blocks.map((b) => b.type)).toEqual(["text", "text", "text", "global_ref"]);
    expect(replaceRefWithCopy(page, "r1", [text("Z", "z")]).map((b) => b.id)).toEqual(["p", "z", "r2"]);
  });
  it("convertir bloques en global deja una sola referencia en el sitio del primero", () => {
    const page = [text("1", "a"), text("2", "b"), text("3", "c"), text("4", "d")];
    const out = replaceWithRef(page, ["b", "c"], "nuevo", "ref1");
    expect(out.map((b) => b.id)).toEqual(["a", "ref1", "d"]);
    expect((out[1].data as { globalKey: string }).globalKey).toBe("nuevo");
  });
});

describe("alcance de un cambio global", () => {
  const u = (over: Partial<GlobalUsage>): GlobalUsage => ({ key: "g", pageSlug: "p", pageTitle: "P", pagePublished: true, in: "published", blockId: "b", accent: "auto", ...over });
  it("separa lo que cambia en la web visible de lo que cambiará al publicar esas páginas, agrupa usos y ordena", () => {
    const s = computeScope("g", [
      u({ pageSlug: "b", pageTitle: "Beta" }), u({ pageSlug: "b", pageTitle: "Beta", blockId: "b2" }), u({ pageSlug: "a", pageTitle: "Alfa" }),
      u({ pageSlug: "c", pageTitle: "Borrador", in: "draft" }), u({ pageSlug: "d", pageTitle: "Sin publicar", pagePublished: false }),
      u({ key: "otro", pageSlug: "z", pageTitle: "Otro global" }),
    ]);
    expect(s.livePages.map((p) => [p.slug, p.uses])).toEqual([["a", 1], ["b", 2]]);
    expect(s.draftPages.map((p) => [p.slug, p.reason])).toEqual([["c", "draft"], ["d", "unpublished"]]);
    expect(s.totalUses).toBe(5);
    expect(scopeNeedsConfirmation(s)).toBe(true);
    expect(scopeNeedsConfirmation(computeScope("g", [u({ in: "draft" })]))).toBe(false);
  });
});

describe("importar y exportar entre empresas", () => {
  it("un archivo nunca conserva referencias a globales (son de la empresa de origen): se quitan y se avisa", () => {
    const file = JSON.stringify(buildExport({ title: "Origen", blocks: [text("Hola", "a"), ref("cta-de-otra-empresa", "r1")] }));
    const r = validateImport(file);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.stringify(r.blocks)).not.toContain("global_ref");
    expect(JSON.stringify(r.blocks)).not.toContain("cta-de-otra-empresa");
    expect(r.warnings.some((w) => w.code === "globalsRemoved" && w.count === 1)).toBe(true);
  });
  it("exportar con el global expandido lleva su contenido como copia, nunca la referencia", () => {
    const cta = [text("Contacto", "a")];
    const expanded = expandGlobalRefs([text("Hola", "p"), ref("cta", "r1")], lookupOf(entry("cta", "published", cta)), "flat");
    const doc = buildExport({ title: "T", blocks: expanded });
    expect(JSON.stringify(doc.blocks)).toContain("Contacto");
    expect(JSON.stringify(doc.blocks)).not.toContain("global_ref");
  });
  it("lo guardado con una clave rota se lee sin romper la página", () => {
    const stored = readStoredBlocks([{ id: "a", type: "global_ref", data: { globalKey: "ok", accent: "auto" } }, { id: "b", type: "tipo-que-no-existe", data: {} }]);
    expect(stored.map((b) => b.type)).toEqual(["global_ref"]);
  });
});
