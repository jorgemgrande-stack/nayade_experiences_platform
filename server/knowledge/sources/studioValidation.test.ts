/**
 * Validación de Studio como fuente principal (fixtures sintéticas, ningún dato real): vigencia con reloj inyectado, idiomas sin mezclar,
 * sincronización incremental por huella, respeto de las correcciones manuales y todo lo nuevo pendiente y sin clasificar.
 */
import { describe, expect, it } from "vitest";
import { SOURCE_CHANGED_TAG, type KnowledgeEntry } from "../../../shared/knowledge";
import type { EntryInput, KnowledgeStore, SchemaStatus, SourceRow } from "../store";
import { syncStudio } from "../sync";
import { extractStudio, MemoryStudioReader, STUDIO_SOURCE } from "./studio";

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0); // 2026-12-26 (Madrid)

class MemStore implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  writes = 0;
  private seq = 0;
  async schema(): Promise<SchemaStatus> { return { ready: true, missing: [], legacyReady: true }; }
  private e(id: number): KnowledgeEntry { return { id: `k:${id}`, ...this.rows.get(id)! } as KnowledgeEntry; }
  async list() { return Array.from(this.rows.keys()).map((i) => this.e(i)); }
  async legacy() { return []; }
  async get(id: number) { return this.rows.has(id) ? this.e(id) : null; }
  async create(i: EntryInput) { this.writes++; const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: NOW }); return id; }
  async update(id: number, i: EntryInput) { this.writes++; const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, version: r.version + 1, updatedAt: NOW }); return true; }
  async versions() { return []; }
  async sources(): Promise<SourceRow[]> { return [{ source: STUDIO_SOURCE, enabled: true, lastSyncAt: null, lastStatus: null }]; }
  async setSourceEnabled() {}
  idOf(ref: string, lang?: string) { return Array.from(this.rows.entries()).find(([, r]) => r.sourceRef === ref && (!lang || r.lang === lang))![0]; }
  byRef(ref: string, lang?: string) { return this.rows.get(this.idOf(ref, lang))!; }
}

type B = { id: number; pageSlug: string; blockType: string; sortOrder: number; data: unknown; isVisible: boolean; };
const blk = (id: number, pageSlug: string, blockType: string, data: unknown, isVisible = true): B => ({ id, pageSlug, blockType, data, sortOrder: id, isVisible });
const page = (id: number, slug: string, title: string, isPublished = true) => ({ id, slug, title, metaDescription: null, isPublished, legacyContent: null });

function site(): MemoryStudioReader {
  const r = new MemoryStudioReader();
  r.pagesData = [page(1, "empresa", "La empresa"), page(2, "servicios", "Servicios"), page(3, "contacto", "Contacto")];
  r.blocksData = [
    blk(1, "empresa", "text", { title: "Quiénes somos", html: "<p>Empresa familiar desde 1990.</p>" }),
    blk(2, "servicios", "text", { title: "", html: "<p>Alquiler de equipos y clases.</p>" }),
    blk(3, "servicios", "faq", { title: "", items: [{ question: "¿Hay parking?", answer: "Sí, gratuito." }] }),
    blk(4, "contacto", "faq", { title: "", items: [{ question: "¿Hay parking?", answer: "Sí, gratuito." }] }),
    blk(5, "contacto", "text", { title: "", html: "<p>Escríbenos.</p>" }),
  ];
  r.settingsData = [{ key: "company_name", value: "Demo S.L." }, { key: "phone", value: "+34 600 000 000" }, { key: "schedule", value: "L-V 9-18" }];
  return r;
}
const run = (r: MemoryStudioReader, store: MemStore, mode: "preview" | "apply" = "apply", now = NOW) => syncStudio({ reader: r, store, now: () => now }, { mode });

describe("Studio: todo lo nuevo nace pendiente y sin clasificar", () => {
  it("cada candidato es imported + pending_review + nivel NULL + sin canales + no dinámico", async () => {
    const ex = await extractStudio(site(), { now: NOW });
    expect(ex.candidates.length).toBeGreaterThan(6);
    for (const c of ex.candidates) {
      expect(c.input).toMatchObject({ status: "pending_review", level: null, channels: [], origin: "imported", source: "studio", manualOverride: false, dynamic: false });
    }
  });
  it("la información corporativa llega como entradas de empresa, contacto y horario (solo ajustes de la lista blanca)", async () => {
    const ex = await extractStudio(site(), { now: NOW });
    const kinds = ex.candidates.filter((c) => c.sourceRef.startsWith("setting:")).map((c) => `${c.sourceRef}=${c.input.kind}`).sort();
    expect(kinds).toEqual(["setting:company_name=company", "setting:phone=contact", "setting:schedule=schedule"]);
  });
});

describe("Studio: vigencia y visibilidad con el reloj inyectado", () => {
  const sched = (style: Record<string, unknown>) => { const r = site(); r.blocksData.push(blk(9, "empresa", "text", { title: "", html: "<p>Oferta especial</p>" , style })); return r; };
  it("showUntil pasado → fuera; showUntil futuro → dentro (según el reloj de la sincronización, no el real)", async () => {
    const past = await extractStudio(sched({ showUntil: "2026-12-01" }), { now: NOW });
    expect(JSON.stringify(past.candidates)).not.toContain("Oferta especial");
    expect(past.excluded.block_out_of_schedule).toBe(1);
    const future = await extractStudio(sched({ showUntil: "2027-06-01" }), { now: NOW });
    expect(JSON.stringify(future.candidates)).toContain("Oferta especial");
    // Mismo contenido, otro reloj: ahora sí caducado.
    const later = await extractStudio(sched({ showUntil: "2027-06-01" }), { now: Date.UTC(2027, 7, 1) });
    expect(JSON.stringify(later.candidates)).not.toContain("Oferta especial");
  });
  it("showFrom futuro → aún no vigente", async () => {
    const ex = await extractStudio(sched({ showFrom: "2027-01-10" }), { now: NOW });
    expect(JSON.stringify(ex.candidates)).not.toContain("Oferta especial");
  });
  it("hideOn en los tres dispositivos → fuera; en uno solo → dentro", async () => {
    const all = await extractStudio(sched({ hideOn: ["desktop", "tablet", "mobile"] }), { now: NOW });
    expect(JSON.stringify(all.candidates)).not.toContain("Oferta especial");
    const some = await extractStudio(sched({ hideOn: ["mobile"] }), { now: NOW });
    expect(JSON.stringify(some.candidates)).toContain("Oferta especial");
  });
  it("un bloque que caduca entre dos sincronizaciones se retira del texto de la entrada y vuelve a revisión", async () => {
    const store = new MemStore(), r = sched({ showUntil: "2026-12-31" });
    await run(r, store);
    const id = store.idOf("page:1");
    store.rows.set(id, { ...store.rows.get(id)!, status: "published", level: "public" });
    expect(store.byRef("page:1").content).toContain("Oferta especial");
    const res = await run(r, store, "apply", Date.UTC(2027, 0, 5));
    expect(res.counts.update).toBe(1);
    expect(store.byRef("page:1").content).not.toContain("Oferta especial");
    expect(store.byRef("page:1").status).toBe("pending_review");
  });
});

describe("Studio: idiomas sin mezclar", () => {
  const withDe = () => {
    const r = site();
    r.locales = ["de"];
    r.translationsData = [{ pageId: 1, locale: "de", slug: "unternehmen", publishedSlug: "unternehmen", title: "Das Unternehmen", status: "validated", publishedBlocks: [{ id: "t1", type: "text", data: { title: "Über uns", html: "<p>Familienunternehmen seit 1990.</p>" } }] }];
    return r;
  };
  it("la traducción alemana es una entrada propia (lang=de) con solo texto alemán; la española no se contamina", async () => {
    const ex = await extractStudio(withDe(), { now: NOW });
    const de = ex.candidates.find((c) => c.lang === "de" && c.sourceRef === "page:1")!;
    const es = ex.candidates.find((c) => c.lang === "es" && c.sourceRef === "page:1")!;
    expect(de.input.content).toContain("Familienunternehmen");
    expect(de.input.content).not.toContain("Empresa familiar");
    expect(es.input.content).not.toContain("Familienunternehmen");
    expect(de.input.url).toContain("/de/unternehmen");
  });
  it("una traducción no validada, de un idioma no validado o de una página despublicada no entra", async () => {
    const r = withDe();
    r.translationsData.push(
      { pageId: 2, locale: "fr", slug: "x", publishedSlug: null, title: "FR", status: "validated", publishedBlocks: [{ id: "f", type: "text", data: { html: "<p>Bonjour</p>" } }] },
      { pageId: 3, locale: "de", slug: "y", publishedSlug: null, title: "DE borrador", status: "draft", publishedBlocks: [{ id: "g", type: "text", data: { html: "<p>ENTWURF</p>" } }] },
    );
    r.pagesData[0].isPublished = false;
    const ex = await extractStudio(r, { now: NOW });
    const txt = JSON.stringify(ex.candidates);
    expect(txt).not.toContain("Bonjour"); expect(txt).not.toContain("ENTWURF"); expect(txt).not.toContain("Familienunternehmen");
    expect(ex.excluded.translation_locale_not_validated).toBe(1);
    expect(ex.excluded.translation_draft).toBe(1);
    expect(ex.excluded.translation_page_unpublished).toBe(1);
  });
  it("una web con idioma principal alemán rotula los ajustes en alemán", async () => {
    const r = site(); r.main = "de";
    const ex = await extractStudio(r, { now: NOW });
    const phone = ex.candidates.find((c) => c.sourceRef === "setting:phone")!;
    expect(phone.lang).toBe("de");
    expect(phone.input.title).toBe("Telefon");
  });
  it("una traducción en el mismo idioma que el principal no duplica la entrada", async () => {
    const r = withDe(); r.locales = ["es", "de"];
    r.translationsData.push({ pageId: 1, locale: "es", slug: "empresa", publishedSlug: null, title: "Copia", status: "validated", publishedBlocks: [{ id: "z", type: "text", data: { html: "<p>Duplicado</p>" } }] });
    const ex = await extractStudio(r, { now: NOW });
    expect(ex.candidates.filter((c) => c.sourceRef === "page:1" && c.lang === "es")).toHaveLength(1);
    expect(ex.excluded.duplicate_identifier).toBe(1);
  });
});

describe("Studio: duplicados entre páginas", () => {
  it("la misma pregunta en dos páginas conserva dos identificadores distintos (una por página), ambas pendientes", async () => {
    const ex = await extractStudio(site(), { now: NOW });
    const faqs = ex.candidates.filter((c) => c.input.kind === "faq");
    expect(faqs).toHaveLength(2);
    expect(new Set(faqs.map((f) => f.sourceRef)).size).toBe(2);
  });
});

describe("Studio: sincronización incremental por huella", () => {
  it("cambiar una página solo actualiza esa entrada; el resto queda sin cambios y sin escrituras", async () => {
    const store = new MemStore(), r = site();
    const first = await run(r, store);
    const w = store.writes;
    (r.blocksData.find((b) => b.id === 5)!.data as any).html = "<p>Escríbenos a cualquier hora.</p>";
    const res = await run(r, store);
    expect(res.counts.update).toBe(1);
    expect(res.counts.unchanged).toBe(first.counts.create - 1);
    expect(store.writes).toBe(w + 1);
    expect(res.items[0].excerpt).toContain("cualquier hora");
  });
  it("retirar un bloque quita su texto; retirar la página la deja obsoleta; el contenido no se borra", async () => {
    const store = new MemStore(), r = site();
    await run(r, store);
    // Quitar el único texto de «servicios»: su entrada de página se retira (la FAQ de esa página sigue vigente).
    r.blocksData = r.blocksData.filter((b) => b.id !== 2);
    await run(r, store);
    expect(store.byRef("page:2").status).toBe("obsolete");
    expect(Array.from(store.rows.values()).find((x) => x.kind === "faq" && x.sourceRef?.startsWith("page:2:"))!.status).toBe("pending_review");
    r.pagesData = r.pagesData.filter((p) => p.id !== 3);
    const res = await run(r, store);
    expect(res.counts.obsolete).toBeGreaterThanOrEqual(1);
    expect(store.byRef("page:3").status).toBe("obsolete");
    expect(store.byRef("page:3").content).toContain("Escríbenos");
  });
});

describe("Studio: respeto de las ediciones manuales", () => {
  const edited = async () => {
    const store = new MemStore(), r = site();
    await run(r, store);
    const id = store.idOf("page:1");
    store.rows.set(id, { ...store.rows.get(id)!, content: "Texto corregido por la empresa", manualOverride: true, status: "published", level: "public" });
    return { store, r, id };
  };
  it("si la web cambia, el texto manual se conserva, no se despublica y queda marcado de forma persistente", async () => {
    const { store, r } = await edited();
    (r.blocksData.find((b) => b.id === 1)!.data as any).html = "<p>Otra versión de la web.</p>";
    const res = await run(r, store);
    expect(res.counts.keepManualReview).toBe(1);
    const e = store.byRef("page:1");
    expect(e.content).toBe("Texto corregido por la empresa");
    expect(e.status).toBe("published");
    expect(e.tags).toContain(SOURCE_CHANGED_TAG);
  });
  it("la marca es idempotente: otra sincronización no escribe de nuevo", async () => {
    const { store, r } = await edited();
    (r.blocksData.find((b) => b.id === 1)!.data as any).html = "<p>Otra versión de la web.</p>";
    await run(r, store);
    const w = store.writes;
    await run(r, store);
    expect(store.writes).toBe(w);
    expect(store.byRef("page:1").tags.filter((t) => t === SOURCE_CHANGED_TAG)).toHaveLength(1);
  });
  it("en vista previa no se escribe nada, tampoco la marca", async () => {
    const { store, r } = await edited();
    (r.blocksData.find((b) => b.id === 1)!.data as any).html = "<p>Otra versión de la web.</p>";
    const w = store.writes;
    const res = await run(r, store, "preview");
    expect(res.counts.keepManualReview).toBe(1);
    expect(store.writes).toBe(w);
  });
});
