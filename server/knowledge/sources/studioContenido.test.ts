import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryKnowledgeStore } from "../documents/memory";
import {
  MemoryCollectionsReader, MemoryGlobalBlocksReader, MemoryOwnCatalogReader, STUDIO_CATALOG_SOURCE, STUDIO_COLLECTIONS_SOURCE, STUDIO_CONTENT_ALLOWED_COLUMNS, STUDIO_GLOBAL_SOURCE,
  collectionEntryToDoc, fieldText, globalBlockToDoc, planToDoc, syncStudioCatalog, syncStudioCollections, syncStudioGlobal, type CollectionDef,
} from "./studioContenido";

const NOW = 1_800_000_000_000;
/** Almacén en memoria con una fuente activada (las fuentes reales nacen desactivadas). */
class EnabledStore extends MemoryKnowledgeStore {
  constructor(private on: string[]) { super(() => NOW); }
  async sources() { return this.on.map((source) => ({ source, enabled: true, lastSyncAt: null, lastStatus: null })); }
}

const DEF: CollectionDef = {
  slug: "cursos", name: "Cursos",
  fields: [
    { key: "resumen", label: "Resumen", type: "text" },
    { key: "detalle", label: "Detalle", type: "rich" },
    { key: "incluye", label: "Incluye", type: "features" },
    { key: "faq", label: "Preguntas", type: "faq" },
    { key: "precio", label: "Precio", type: "price" },
    { key: "foto", label: "Foto", type: "image" },
    { key: "rel", label: "Relacionado", type: "relation" },
  ],
};

describe("fuentes de contenido de Studio (colecciones, catálogo propio, bloques globales)", () => {
  it("una ficha de colección solo aporta texto: el precio es una referencia y no se copia; HTML y scripts se eliminan", () => {
    const doc = collectionEntryToDoc(DEF, {
      collectionSlug: "cursos", slug: "yoga", title: "Yoga", category: "Cuerpo",
      data: { resumen: "Clases de yoga", detalle: "<p>Hola <script>alert(1)</script><b>mundo</b></p>", incluye: ["Esterilla", "Té"], faq: [{ q: "¿Nivel?", a: "Todos" }], precio: { ref: "plan:yoga" }, foto: { url: "https://x/y.png", alt: "foto" }, rel: "otra" },
    })!;
    expect(doc.sourceRef).toBe("collection:cursos:yoga");
    expect(doc.content).toContain("Clases de yoga");
    expect(doc.content).toContain("Hola");
    expect(doc.content).toContain("mundo");
    expect(doc.content).not.toMatch(/<|alert\(1\)/);
    expect(doc.content).toContain("- Esterilla");
    expect(doc.content).toContain("¿Nivel?");
    expect(doc.content).not.toContain("plan:yoga");
    expect(doc.content).not.toContain("y.png");
    expect(doc.content).toMatch(/importe no figura/i);
    expect(fieldText({ key: "p", label: "P", type: "price" }, { ref: "plan:x" })).toBe("");
  });

  it("una ficha sin texto útil no genera entrada", () => {
    expect(collectionEntryToDoc(DEF, { collectionSlug: "cursos", slug: "v", title: "Vacía", category: "", data: { foto: { url: "https://x", alt: "" } } })).toBeNull();
  });

  it("un plan propio no copia importes y recuerda consultarlos", () => {
    const doc = planToDoc({ id: 1, key: "pro", name: "Plan Pro", description: "<b>Todo incluido</b>", commercialStatus: "available", includes: ["Soporte", "10 usuarios"] })!;
    expect(doc.sourceRef).toBe("plan:pro");
    expect(doc.content).toContain("Todo incluido");
    expect(doc.content).toContain("- Soporte");
    expect(doc.content).not.toMatch(/\d+\s?(€|EUR)|amount|cents/i);
    expect(doc.content).toMatch(/importe no figura/i);
    expect(planToDoc({ id: 2, key: "x", name: " ", description: null, commercialStatus: "", includes: [] })).toBeNull();
  });

  it("un bloque global publicado extrae su texto; ocultos y formularios quedan fuera", () => {
    const doc = globalBlockToDoc({
      key: "aviso", name: "Aviso", description: null,
      blocks: [
        { id: "a", type: "heading", data: { title: "Horario de verano" } },
        { id: "b", type: "text", data: { html: "<p>Abrimos de 9 a 14</p>" } },
        { id: "c", type: "text", data: { html: "<p>OCULTO</p>" }, visible: false },
        { id: "d", type: "contact_form", data: { title: "Escríbenos" } },
      ],
    }, NOW)!;
    expect(doc.content).toContain("Horario de verano");
    expect(doc.content).toContain("Abrimos de 9 a 14");
    expect(doc.content).not.toContain("OCULTO");
    expect(doc.content).not.toContain("Escríbenos");
    expect(globalBlockToDoc({ key: "f", name: "Solo formulario", description: null, blocks: [{ id: "d", type: "contact_form", data: {} }] }, NOW)).toBeNull();
  });

  it("sincroniza: vista previa no escribe; con la fuente desactivada no se aplica; activada, las altas nacen pendientes y sin clasificar", async () => {
    const reader = new MemoryCollectionsReader({ collections: [DEF], entries: [{ collectionSlug: "cursos", slug: "yoga", title: "Yoga", category: "Cuerpo", data: { resumen: "Clases de yoga" } }] });
    const off = new EnabledStore([]);
    expect((await syncStudioCollections({ store: off, reader, mode: "preview" })).counts.create).toBe(1);
    expect((await off.list()).length).toBe(0);
    const blocked = await syncStudioCollections({ store: off, reader, mode: "apply" });
    expect(blocked.applied).toBe(false);
    expect(blocked.skippedReason).toBe("source_disabled");

    const on = new EnabledStore([STUDIO_COLLECTIONS_SOURCE]);
    const r = await syncStudioCollections({ store: on, reader, mode: "apply" });
    expect(r.applied).toBe(true);
    const [e] = await on.list();
    expect(e.source).toBe(STUDIO_COLLECTIONS_SOURCE);
    expect(e.status).toBe("pending_review");
    expect(e.level).toBeNull();
    expect(e.origin).toBe("imported");
    // Idempotente.
    expect((await syncStudioCollections({ store: on, reader, mode: "apply" })).counts.unchanged).toBe(1);
    // Lo que se despublica (desaparece de la lectura) pasa a obsoleto.
    reader.data = { collections: [DEF], entries: [] };
    const gone = await syncStudioCollections({ store: on, reader, mode: "apply" });
    expect(gone.counts.obsolete).toBe(1);
    expect((await on.list())[0].status).toBe("obsolete");
  });

  it("un fallo de lectura no da nada de baja", async () => {
    const reader = new MemoryOwnCatalogReader([{ id: 1, key: "pro", name: "Pro", description: "d", commercialStatus: "available", includes: [] }]);
    const store = new EnabledStore([STUDIO_CATALOG_SOURCE]);
    await syncStudioCatalog({ store, reader, mode: "apply" });
    reader.failWith = new Error("sin conexión");
    const r = await syncStudioCatalog({ store, reader, mode: "apply" });
    expect(r.skippedReason).toBe("read_failed");
    expect((await store.list())[0].status).toBe("pending_review");
  });

  it("una empresa sin la migración de la fuente da un estado comprensible, sin volcar el SQL", async () => {
    const missing = Object.assign(new Error("Failed query: SELECT id, slug, name FROM studio_collections ORDER BY id"), { cause: Object.assign(new Error("Table 'x.studio_collections' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 }) });
    const store = new EnabledStore([STUDIO_CATALOG_SOURCE]);
    const r = await syncStudioCatalog({ store, reader: new MemoryOwnCatalogReader([], missing), mode: "apply" });
    expect(r.skippedReason).toBe("read_failed");
    expect(r.error).toBe("not_installed");
    expect(JSON.stringify(r)).not.toContain("SELECT");
    expect((await store.list()).length).toBe(0);
  });

  it("los bloques globales se sincronizan por clave", async () => {
    const reader = new MemoryGlobalBlocksReader([{ key: "aviso", name: "Aviso", description: null, blocks: [{ id: "a", type: "text", data: { html: "<p>Cerrado el lunes</p>" } }] }]);
    const store = new EnabledStore([STUDIO_GLOBAL_SOURCE]);
    const r = await syncStudioGlobal({ store, reader, mode: "apply", now: () => NOW });
    expect(r.counts.create).toBe(1);
    expect((await store.list())[0].sourceRef).toBe("global:aviso");
  });

  it("los lectores reales solo seleccionan columnas de la lista blanca y nunca borradores ni importes", () => {
    const src = readFileSync(path.resolve(__dirname, "studioContenido.ts"), "utf8");
    const sqls = Array.from(src.matchAll(/sql`([^`]*)`/g)).map((m) => m[1]);
    expect(sqls.length).toBeGreaterThanOrEqual(5);
    const all = sqls.join("\n");
    expect(all).not.toMatch(/draft_blocks|amount_cents|tenant_plan_prices|created_by|updated_by|published_by|plan_limits/);
    // El borrador de una ficha es la columna `data`: no se selecciona jamás.
    for (const s of sqls.filter((x) => /studio_collection_entries/i.test(x))) expect(s).not.toMatch(/SELECT[^F]*\bdata\b/i);
    const allowed = new Set(Object.values(STUDIO_CONTENT_ALLOWED_COLUMNS).flat());
    for (const s of sqls) {
      const m = /SELECT\s+([\s\S]*?)\s+FROM/i.exec(s);
      if (!m) continue;
      for (const col of m[1].split(",").map((c) => c.trim().split(/\s+/)[0])) expect(allowed.has(col), `${col} no está en la lista blanca`).toBe(true);
    }
  });
});
