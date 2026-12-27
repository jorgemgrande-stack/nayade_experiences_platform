import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryKnowledgeStore } from "../documents/memory";
import {
  MemoryCollectionsReader, MemoryGlobalBlocksReader, MemoryOwnCatalogReader, STUDIO_CATALOG_SOURCE, STUDIO_COLLECTIONS_SOURCE, STUDIO_GLOBAL_SOURCE,
  TenantDbCollectionsReader, TenantDbGlobalBlocksReader, TenantDbOwnCatalogReader, syncStudioCatalog, syncStudioCollections, syncStudioGlobal,
} from "./studioContenido";
import { classifyReadError, isMissingTableError } from "./sync";

// Base de datos de empresa simulada: cada `execute` devuelve el siguiente resultado en cola (o lanza el error en cola).
const db = vi.hoisted(() => ({ queue: [] as unknown[], sqls: [] as string[] }));
vi.mock("../../_core/dbRegistry", () => ({
  getTenantDatabase: async () => ({
    execute: async (q: any) => {
      db.sqls.push((q?.queryChunks ?? []).map((c: any) => (Array.isArray(c?.value) ? c.value.join("") : "?")).join(""));
      const next = db.queue.shift();
      if (next instanceof Error) throw next;
      return [next ?? []];
    },
  }),
}));

const NOW = 1_800_000_000_000;
class EnabledStore extends MemoryKnowledgeStore {
  constructor(private on: string[]) { super(() => NOW); }
  async sources() { return this.on.map((source) => ({ source, enabled: true, lastSyncAt: null, lastStatus: null })); }
}

/** Errores como los entrega el ORM: el motor va en `cause` y el mensaje externo lleva la consulta. */
const SQL_MSG = "Failed query: SELECT id, slug, name FROM studio_collections WHERE secret_col = 'x'";
const engine = (code: string, errno: number, msg = "engine detail 'db.tabla_interna'") => Object.assign(new Error(SQL_MSG), { cause: Object.assign(new Error(msg), { code, errno }) });
const MISSING = engine("ER_NO_SUCH_TABLE", 1146, "Table 'empresa_db.studio_collections' doesn't exist");

const PLAN = { id: 1, key: "pro", name: "Pro", description: "d", commercialStatus: "available", includes: ["a"] };
const COLL = { collections: [{ slug: "cursos", name: "Cursos", fields: [{ key: "r", label: "Resumen", type: "text" }] }], entries: [{ collectionSlug: "cursos", slug: "yoga", title: "Yoga", category: "", data: { r: "Clases" } }] };
const GLOB = [{ key: "aviso", name: "Aviso", description: null, blocks: [{ type: "text", data: { html: "<p>Cerrado en agosto</p>" } } as any] }];

type Case = { source: string; seed: (s: MemoryKnowledgeStore) => Promise<unknown>; failing: (e: Error) => (s: MemoryKnowledgeStore) => Promise<{ error: string | null; skippedReason: string | null }> };
const CASES: Case[] = [
  { source: STUDIO_COLLECTIONS_SOURCE, seed: (s) => syncStudioCollections({ store: s, reader: new MemoryCollectionsReader(COLL), mode: "apply" }), failing: (e) => (s) => syncStudioCollections({ store: s, reader: new MemoryCollectionsReader(COLL, e), mode: "apply" }) },
  { source: STUDIO_CATALOG_SOURCE, seed: (s) => syncStudioCatalog({ store: s, reader: new MemoryOwnCatalogReader([PLAN]), mode: "apply" }), failing: (e) => (s) => syncStudioCatalog({ store: s, reader: new MemoryOwnCatalogReader([PLAN], e), mode: "apply" }) },
  { source: STUDIO_GLOBAL_SOURCE, seed: (s) => syncStudioGlobal({ store: s, reader: new MemoryGlobalBlocksReader(GLOB), mode: "apply", now: () => NOW }), failing: (e) => (s) => syncStudioGlobal({ store: s, reader: new MemoryGlobalBlocksReader(GLOB, e), mode: "apply", now: () => NOW }) },
];

/** Lo que viaja al cliente (el nombre de la fuente es público y se excluye). */
const leak = (r: object) => JSON.stringify({ ...r, source: "" });
const FORBIDDEN = /SELECT|FROM|studio_|tenant_|Failed query|secret_col|empresa_db|tabla_interna|doesn't exist|engine detail/i;

describe("clasificación de errores de lectura (códigos controlados)", () => {
  it("tabla inexistente solo con evidencia del motor; un mensaje suelto con «doesn't exist» no basta", () => {
    expect(classifyReadError(MISSING)).toBe("not_installed");
    expect(isMissingTableError(Object.assign(new Error("x"), { errno: 1146 }))).toBe(true);
    expect(classifyReadError(new Error("el recurso doesn't exist en el proveedor"))).toBe("read_error");
    expect(classifyReadError(new Error("Table 'a.b' doesn't exist"))).toBe("read_error");
  });
  it("permisos, fallo temporal y error genérico", () => {
    expect(classifyReadError(engine("ER_TABLEACCESS_DENIED_ERROR", 1142))).toBe("permission_denied");
    expect(classifyReadError(engine("ER_ACCESS_DENIED_ERROR", 1045))).toBe("permission_denied");
    expect(classifyReadError(engine("ECONNREFUSED", 0))).toBe("temporary");
    expect(classifyReadError(engine("ER_LOCK_DEADLOCK", 1213))).toBe("temporary");
    expect(classifyReadError(engine("PROTOCOL_CONNECTION_LOST", 0))).toBe("temporary");
    expect(classifyReadError(engine("ER_PARSE_ERROR", 1064))).toBe("read_error");
    expect(classifyReadError("boom")).toBe("read_error");
  });
});

describe.each(CASES)("fuente $source ante errores de lectura", (c) => {
  const codes: Array<[string, Error, string]> = [
    ["tabla inexistente", MISSING, "not_installed"],
    ["permisos", engine("ER_TABLEACCESS_DENIED_ERROR", 1142), "permission_denied"],
    ["fallo temporal", engine("ETIMEDOUT", 0), "temporary"],
    ["error de lectura distinto de tabla inexistente", engine("ER_PARSE_ERROR", 1064), "read_error"],
    ["excepción con mensaje con SQL y sin código", new Error(SQL_MSG), "read_error"],
  ];
  it.each(codes)("%s → código controlado, sin SQL ni tablas en la respuesta", async (_n, err, code) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = new EnabledStore([c.source]);
    const r = await c.failing(err)(store);
    expect(r.skippedReason).toBe("read_failed");
    expect(r.error).toBe(code);
    expect(leak(r)).not.toMatch(FORBIDDEN);
    // El registro interno lleva fuente y códigos del motor, nunca el mensaje ni el SQL.
    expect(JSON.stringify(warn.mock.calls).replace(/"source":"[a-z_]+"/g, "")).not.toMatch(FORBIDDEN);
    warn.mockRestore();
  });
  it("un fallo de lectura no elimina, archiva ni sustituye el conocimiento ya sincronizado", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = new EnabledStore([c.source]);
    await c.seed(store);
    const before = JSON.stringify(await store.list());
    expect((await store.list()).length).toBeGreaterThan(0);
    for (const [, err] of codes) await c.failing(err)(store);
    expect(JSON.stringify(await store.list())).toBe(before);
  });
  it("fuente desactivada: no escribe y no es un error de lectura", async () => {
    const store = new MemoryKnowledgeStore(() => NOW);
    const r = await (c.source === STUDIO_COLLECTIONS_SOURCE ? syncStudioCollections({ store, reader: new MemoryCollectionsReader(COLL), mode: "apply" })
      : c.source === STUDIO_CATALOG_SOURCE ? syncStudioCatalog({ store, reader: new MemoryOwnCatalogReader([PLAN]), mode: "apply" })
      : syncStudioGlobal({ store, reader: new MemoryGlobalBlocksReader(GLOB), mode: "apply", now: () => NOW }));
    expect(r.skippedReason).toBe("source_disabled");
    expect(r.error).toBeNull();
    expect((await store.list()).length).toBe(0);
  });
});

describe("empresa con las tablas instaladas (lectores reales sobre la BD de la empresa)", () => {
  beforeEach(() => { db.queue = []; db.sqls = []; });

  it("colecciones: solo fichas publicadas, y se sincronizan", async () => {
    db.queue = [
      [{ id: 1, slug: "cursos", name: "Cursos" }],
      [{ collection_id: 1, field_key: "r", label: "Resumen", type: "text" }],
      [{ collection_id: 1, slug: "yoga", published: JSON.stringify({ slug: "yoga", content: { title: "Yoga", category: "", data: { r: "Clases" } } }) }],
    ];
    const store = new EnabledStore([STUDIO_COLLECTIONS_SOURCE]);
    const r = await syncStudioCollections({ store, reader: new TenantDbCollectionsReader(), mode: "apply" });
    expect(r.error).toBeNull();
    expect(r.applied).toBe(true);
    expect((await store.list()).length).toBe(1);
    expect(db.sqls.join("\n")).toMatch(/status = /);
  });
  it("catálogo propio: planes publicados, sin tocar importes", async () => {
    db.queue = [[{ id: 1, plan_key: "pro", name: "Pro", description: "d", commercial_status: "available", plan_includes: JSON.stringify(["a"]) }]];
    const store = new EnabledStore([STUDIO_CATALOG_SOURCE]);
    const r = await syncStudioCatalog({ store, reader: new TenantDbOwnCatalogReader(), mode: "apply" });
    expect(r.error).toBeNull();
    expect((await store.list()).length).toBe(1);
    expect(db.sqls.join("\n")).not.toMatch(/tenant_plan_prices/);
  });
  it("bloques globales: solo el publicado, nunca el borrador", async () => {
    db.queue = [[{ block_key: "aviso", name: "Aviso", description: null, published_blocks: JSON.stringify(GLOB[0].blocks) }]];
    const store = new EnabledStore([STUDIO_GLOBAL_SOURCE]);
    const r = await syncStudioGlobal({ store, reader: new TenantDbGlobalBlocksReader(), mode: "apply", now: () => NOW });
    expect(r.error).toBeNull();
    expect((await store.list()).length).toBe(1);
    expect(db.sqls.join("\n")).not.toMatch(/draft_blocks/);
  });
  it("tabla inexistente en la BD real simulada → not_installed y nada escrito", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [src, run] of [
      [STUDIO_COLLECTIONS_SOURCE, (s: MemoryKnowledgeStore) => syncStudioCollections({ store: s, reader: new TenantDbCollectionsReader(), mode: "apply" })],
      [STUDIO_CATALOG_SOURCE, (s: MemoryKnowledgeStore) => syncStudioCatalog({ store: s, reader: new TenantDbOwnCatalogReader(), mode: "apply" })],
      [STUDIO_GLOBAL_SOURCE, (s: MemoryKnowledgeStore) => syncStudioGlobal({ store: s, reader: new TenantDbGlobalBlocksReader(), mode: "apply", now: () => NOW })],
    ] as const) {
      db.queue = [MISSING];
      const store = new EnabledStore([src]);
      const r = await run(store);
      expect(r.error, src).toBe("not_installed");
      expect(leak(r)).not.toMatch(FORBIDDEN);
      expect((await store.list()).length).toBe(0);
    }
  });
});
