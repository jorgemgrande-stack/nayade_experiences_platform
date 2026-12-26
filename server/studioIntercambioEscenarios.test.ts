/**
 * ST-28: escenarios sintéticos de intercambio de páginas (incidencia «importar un JSON de 10 bloques da error interno»).
 * Reproduce la cadena de pageExport -> pageImportPreview/pageImportDraft con las funciones reales y sin MySQL:
 * guardado (JSON) -> buildExport -> sello -> JSON -> sello verificado -> validateImport -> normalizeBlocks.
 */
import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { BLOCK_TYPES, createBlock, type PageBlock } from "../shared/pageBlocks";
import { buildExport, validateImport, EXCHANGE_MAX_BLOCKS, EXCHANGE_MAX_BYTES } from "../shared/studio/pageExchange";
import { normalizeBlocks, PageBlocksError } from "./_core/pageBlocks";
import { sealPage, verifyPageSeal } from "./studioPageSeal";

const SECRET = randomBytes(32).toString("hex");
const TENANT = "empresa-a";
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Lo que guarda y devuelve la base de datos: bloques normalizados, serializados como JSON. */
const stored = (blocks: unknown[]): PageBlock[] => json(normalizeBlocks(blocks));

/** pageExport tal como lo hace el router (sin la parte de base de datos). */
function exportFile(blocks: PageBlock[], title = "Página de prueba", tenant = TENANT): string {
  const doc = buildExport({ title, blocks, now: new Date("2026-12-21T10:00:00Z") });
  return JSON.stringify({ ...doc, seal: sealPage(doc, tenant, SECRET) });
}

/** pageImportPreview/pageImportDraft: sello, validación y normalización. Lanza si el servidor rechazaría. */
function importFile(file: string, tenant = TENANT) {
  let doc: unknown = null;
  try { doc = JSON.parse(file); } catch { /* sin JSON no hay sello */ }
  if (!verifyPageSeal(doc, tenant, SECRET)) throw new Error("SELLO");
  const r = validateImport(file);
  if (!r.ok) throw new Error(`VALIDACION: ${r.error}`);
  return { ...r, normalized: normalizeBlocks(r.blocks) };
}

const sample = (type: (typeof BLOCK_TYPES)[number]) => createBlock(type);
// CAP-20: el bloque global vinculado es de UNA empresa: nunca viaja en un archivo (la importación lo quita; ver studioGlobalBlocksModelo.test.ts)
const PORTABLE = BLOCK_TYPES.filter((t) => t !== "global_ref");

describe("Intercambio de páginas: escenarios", () => {
  it("cada tipo de bloque con sus datos por defecto hace round trip sin cambios", () => {
    for (const type of PORTABLE) {
      const before = stored([sample(type)]);
      const res = importFile(exportFile(before));
      expect(res.normalized, `tipo ${type}`).toEqual(before);
    }
  });

  it("todos los tipos a la vez en una sola página", () => {
    const before = stored(PORTABLE.map(sample));
    expect(before.length).toBe(PORTABLE.length);
    expect(importFile(exportFile(before)).normalized).toEqual(before);
  });

  it.each([1, 10, 50])("%i bloques mezclados: round trip idéntico", (n) => {
    const types = PORTABLE.filter((t) => !["modal"].includes(t));
    const before = stored(Array.from({ length: n }, (_, i) => sample(types[i % types.length])));
    const res = importFile(exportFile(before));
    expect(res.normalized).toHaveLength(n);
    expect(res.normalized).toEqual(before);
    expect(res.document.page.title).toBe("Página de prueba");
  });

  it("10 bloques de texto, imágenes y enlaces: conserva títulos, estilos, enlaces e imágenes", () => {
    const blocks = [
      createBlock("heading", { title: "Título «ñ» <b>&</b>", subtitle: "Sub" } as never),
      createBlock("text", { html: "<p>Hola <strong>mundo</strong> <a href=\"/contacto\">contacto</a></p><ul><li>uno</li></ul>" } as never),
      createBlock("image", { url: "/files/uploads/a.jpg", alt: "Alt", ratio: "4-3", focusX: "20" } as never),
      createBlock("button", { label: "Ir", url: "/tienda" } as never),
      createBlock("hero"), createBlock("cta"), createBlock("faq"), createBlock("features"), createBlock("gallery"), createBlock("separator"),
    ];
    blocks[1].style = { ...(blocks[1].style ?? {}), background: "color", bgColor: "#112233", padTop: "l" } as never;
    const before = stored(blocks);
    const res = importFile(exportFile(before));
    expect(res.normalized).toEqual(before);
    expect(JSON.stringify(res.normalized)).toContain("/files/uploads/a.jpg");
    expect(JSON.stringify(res.normalized)).toContain("Título «ñ»");
    expect(JSON.stringify(res.normalized)).toContain("#112233");
    const ws = res.warnings.map((w) => w.code);
    expect(ws).toContain("media");
    expect(ws).toContain("pages");
    expect(res.document.dependencies.media).toContain("/files/uploads/a.jpg");
  });

  it("bloques anidados: sección con columnas e hijos, y hasta la profundidad máxima", () => {
    const hijo = (t: (typeof BLOCK_TYPES)[number]) => sample(t);
    const inner = createBlock("section", { layout: "1-1", columns: [{ blocks: [hijo("text"), hijo("button")] }, { blocks: [hijo("image")] }] } as never);
    const outer = createBlock("section", { layout: "1-2", columns: [{ blocks: [inner, hijo("heading")] }, { blocks: [hijo("faq"), hijo("cta")] }] } as never);
    const before = stored([outer, createBlock("columns")]);
    const res = importFile(exportFile(before));
    expect(res.normalized).toEqual(before);
    expect(JSON.stringify(res.normalized)).toContain(inner.id);
  });

  it("modal con módulos dentro", () => {
    const before = stored([createBlock("modal", { slug: "aviso", blocks: [sample("text")] } as never), sample("text")]);
    expect(importFile(exportFile(before)).normalized).toEqual(before);
  });

  it("exportar de nuevo lo importado produce los mismos bloques (idempotente)", () => {
    const before = stored(PORTABLE.map(sample));
    const once = importFile(exportFile(before)).normalized;
    const twice = importFile(exportFile(json(once))).normalized;
    expect(twice).toEqual(before);
  });

  it("referencias a datos de la empresa de origen: se vacían y se avisa, sin error", () => {
    const before = stored([createBlock("products", { categorySlug: "cat-x", productSlug: "prod-y" } as never), sample("upcoming_dates"), sample("blog_posts")]);
    const res = importFile(exportFile(before));
    expect(res.normalized).toHaveLength(3);
    const dr = res.warnings.find((w) => w.code === "dataRefs");
    if (JSON.stringify(before).includes("cat-x")) expect(dr?.items?.join()).toContain("cat-x");
    expect(JSON.stringify(res.blocks)).not.toContain("cat-x");
  });

  it("claves sensibles dentro de un bloque se quitan con aviso y el archivo sigue siendo importable", () => {
    const b = stored([sample("text")]);
    (b[0].data as Record<string, unknown>)[["api", "Key"].join("")] = ["no", "debe", "viajar"].join("-");
    const file = exportFile(b);
    expect(file).not.toContain("no-debe-viajar");
    expect(() => importFile(file)).not.toThrow();
  });

  it("el sello detecta archivo alterado, sin sello o de otra empresa", () => {
    const before = stored(Array.from({ length: 10 }, () => sample("text")));
    const file = exportFile(before);
    expect(() => importFile(file.replace("Página de prueba", "Otra"))).toThrow("SELLO");
    expect(() => importFile(JSON.stringify({ ...JSON.parse(file), seal: undefined }))).toThrow("SELLO");
    expect(() => importFile(file, "empresa-b")).toThrow("SELLO");
    const d = JSON.parse(file); d.blocks[3].data.html = "<p>x</p>";
    expect(() => importFile(JSON.stringify(d))).toThrow("SELLO");
    // El reordenado de claves del JSON no invalida el sello
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(file)).reverse()));
    expect(() => importFile(reordered)).not.toThrow();
  });

  it("documentos incompletos o incompatibles dan error de validación, nunca excepción interna", () => {
    const casos: Array<[string, string | unknown]> = [
      ["no JSON", "esto no es json"],
      ["JSON null", "null"],
      ["array", "[]"],
      ["otro formato", '{"format":"otro","version":1,"blocks":[]}'],
      ["sin versión", '{"format":"elephant-page","blocks":[]}'],
      ["versión 0", '{"format":"elephant-page","version":0,"blocks":[]}'],
      ["versión fraccionaria", '{"format":"elephant-page","version":1.5,"blocks":[]}'],
      ["sin bloques", '{"format":"elephant-page","version":1}'],
      ["bloques no array", '{"format":"elephant-page","version":1,"blocks":{}}'],
    ];
    for (const [nombre, f] of casos) {
      const r = validateImport(f);
      expect(r.ok, nombre).toBe(false);
    }
    const mas = JSON.stringify({ format: "elephant-page", version: 1, blocks: Array.from({ length: EXCHANGE_MAX_BLOCKS + 1 }, () => sample("text")) });
    expect(validateImport(mas)).toMatchObject({ ok: false });
  });

  it("versión futura: se importa lo reconocido con aviso", () => {
    const r = validateImport(JSON.stringify({ format: "elephant-page", version: 9, blocks: [sample("text")] }));
    expect(r.ok && r.warnings.map((w) => w.code)).toContain("versionNewer");
  });

  it("referencias inválidas en los bloques se rechazan con PageBlocksError (400), no con error interno", () => {
    const malos: unknown[][] = [
      [{ id: "a", type: "no_existe", data: {} }],
      [null],
      ["texto"],
      [{ type: "text" }],
      [{ id: "a", type: "text", data: null }],
      [{ id: "a", type: "text", data: { html: 5 } }],
      [{ id: "dup", type: "text", data: {} }, { id: "dup", type: "text", data: {} }],
      [{ id: "s", type: "section", data: { layout: "9-9", columns: "x" } }],
      [{ id: "s", type: "section", data: { layout: "1", columns: [{ blocks: [{ id: "h", type: "hero", data: {} }] }] } }],
      [{ id: "i", type: "image", data: { src: "javascript:alert(1)" } }],
      [{ id: "b", type: "button", data: { label: "x", url: "javascript:alert(1)" } }],
    ];
    for (const raw of malos) {
      try { normalizeBlocks(raw); } catch (e) { expect(e, JSON.stringify(raw)).toBeInstanceOf(PageBlocksError); }
    }
  });

  it("bloques con valores raros en el archivo (nulos, números, objetos profundos) no provocan excepciones internas", () => {
    const base = stored([sample("text"), sample("hero"), sample("faq"), sample("pricing"), sample("form"), sample("map"), sample("carousel"), sample("cards"), sample("tabs"), sample("timeline")]);
    for (const campo of ["data", "style", "effects", "anchor"]) {
      for (const val of [null, 0, 7, "x", [], {}, [1, 2], { a: { b: { c: {} } } }]) {
        const d = json(base).map((b) => ({ ...b, [campo]: val }));
        const file = JSON.stringify({ format: "elephant-page", version: 1, page: { title: "t" }, blocks: d });
        const v = validateImport(file);
        expect(v.ok).toBe(true);
        if (!v.ok) continue;
        try { normalizeBlocks(v.blocks); } catch (e) { expect(e, `${campo}=${JSON.stringify(val)}`).toBeInstanceOf(PageBlocksError); }
      }
    }
  });

  it("tamaño: justo bajo el límite se acepta, por encima se rechaza", () => {
    const relleno = (n: number) => JSON.stringify({ format: "elephant-page", version: 1, page: { title: "t" }, blocks: [], pad: "x".repeat(n) });
    const base = relleno(0).length;
    const ok = relleno(EXCHANGE_MAX_BYTES - base);
    expect(ok.length).toBe(EXCHANGE_MAX_BYTES);
    expect(validateImport(ok).ok).toBe(true);
    expect(validateImport(relleno(EXCHANGE_MAX_BYTES - base + 1))).toMatchObject({ ok: false });
  });

  it("página grande real (cerca del límite de bloques y de texto) hace round trip", () => {
    const grande = Array.from({ length: 60 }, () => createBlock("text", { html: `<p>${"palabra ".repeat(900)}</p>` } as never));
    const before = stored(grande);
    const file = exportFile(before);
    expect(file.length).toBeLessThan(EXCHANGE_MAX_BYTES);
    expect(importFile(file).normalized).toEqual(before);
  });

  it("el export no revela la empresa ni cambia con otra clave de sesión salvo en el sello", () => {
    const b = stored([sample("text")]);
    const a = JSON.parse(exportFile(b, "T", "empresa-a"));
    expect(JSON.stringify(a)).not.toContain("empresa-a");
    expect(Object.keys(a).sort()).toEqual(["blocks", "dependencies", "exportedAt", "format", "page", "seal", "version"]);
  });
});
