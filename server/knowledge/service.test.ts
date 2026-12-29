import { describe, expect, it } from "vitest";
import type { KnowledgeEntry } from "../../shared/knowledge";
import { KnowledgeError, KnowledgeService, buildInput } from "./service";
import { KnowledgeNotInstalled, legacyToEntry, type EntryInput, type KnowledgeStore, type SchemaStatus } from "./store";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);

/** Almacén en memoria: una instancia = una empresa (el aislamiento real es una BD por empresa). */
class MemStore implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  history: Array<{ id: number; version: number }> = [];
  legacyRows: Array<Record<string, unknown>> = [];
  installed = true;
  failList = false;
  private seq = 0;
  async schema(): Promise<SchemaStatus> { return { ready: this.installed, missing: this.installed ? [] : ["knowledge_entries"], legacyReady: true }; }
  private toEntry(id: number): KnowledgeEntry { const r = this.rows.get(id)!; return { id: `k:${id}`, ...r, updatedAt: r.updatedAt } as KnowledgeEntry; }
  async list() { if (!this.installed) throw new KnowledgeNotInstalled(); if (this.failList) throw new Error("boom"); return [...this.rows.keys()].map((i) => this.toEntry(i)); }
  async legacy() { return this.legacyRows.map(legacyToEntry); }
  async get(id: number) { return this.rows.has(id) ? this.toEntry(id) : null; }
  async create(i: EntryInput) { const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: NOW - 5 }); this.history.push({ id, version: 1 }); return id; }
  async update(id: number, i: EntryInput) { const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, version: r.version + 1, updatedAt: NOW }); this.history.push({ id, version: r.version + 1 }); return true; }
  async versions(id: number) { return this.history.filter((h) => h.id === id).map((h) => ({ version: h.version, snapshot: null, changedBy: null, createdAt: "" })); }
  async sources() { return []; }
  async setSourceEnabled() {}
}

const faq = (q: string, a: string) => ({ kind: "faq" as const, title: q, question: q, answer: a });
const WA = { channel: "whatsapp" as const };

describe("validación de entradas", () => {
  it("exige título, y pregunta y respuesta en una FAQ", () => {
    expect(() => buildInput({ kind: "info", title: " ", answer: "x" })).toThrow(KnowledgeError);
    expect(() => buildInput({ kind: "faq", title: "t", question: "q" })).toThrow(/pregunta y respuesta/);
    expect(() => buildInput({ kind: "info", title: "t" })).toThrow(/contenido/);
    expect(() => buildInput({ kind: "info", title: "t", answer: "a", url: "javascript:alert(1)" })).toThrow(/enlace/);
    expect(() => buildInput({ kind: "info", title: "t", answer: "a", validFrom: 10, validUntil: 5 })).toThrow(/caducidad/);
  });
  it("lo manual nace sin clasificar y con la corrección protegida; los canales solo pueden ser externos", () => {
    const i = buildInput({ kind: "info", title: "t", answer: "a", channels: ["whatsapp", "admin", "copilot"] });
    expect(i.level).toBeNull();
    expect(i.manualOverride).toBe(true);
    expect(i.channels).toEqual(["whatsapp"]);
    expect(i.status).toBe("draft");
  });
});

describe("ciclo de vida", () => {
  it("no se publica sin clasificar; clasificada y publicada llega al asistente autorizado", async () => {
    const s = new MemStore();
    const svc = new KnowledgeService(s, () => NOW);
    const { id } = await svc.create(faq("¿Admitís mascotas?", "Sí, hasta 10 kg."), 1);
    await expect(svc.setStatus(id, "published", 1)).rejects.toThrow(/quién puede ver/);
    expect((await svc.forConsumer(WA, "mascotas")).block).toBe("");
    await svc.classify(id, "commercial", ["whatsapp"], 1);
    await svc.setStatus(id, "published", 1);
    const r = await svc.forConsumer(WA, "admitís mascotas");
    expect(r.state).toBe("ok");
    expect(r.block).toContain("10 kg");
    expect((await svc.forConsumer({ channel: "voice" }, "mascotas")).block).toBe("");
  });
  it("cada cambio crea versión y queda consultable", async () => {
    const s = new MemStore();
    const svc = new KnowledgeService(s, () => NOW);
    const { id } = await svc.create(faq("P", "R1"), 1);
    await svc.update(id, faq("P", "R2"), 1);
    expect((await svc.versions(id)).map((v) => v.version)).toEqual([1, 2]);
  });
  it("archivar o desactivar retira el contenido de los asistentes", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    const { id } = await svc.create({ ...faq("Parking", "Gratis"), level: "public" }, 1);
    await svc.setStatus(id, "published", 1);
    expect((await svc.forConsumer(WA, "parking")).block).toContain("Gratis");
    await svc.setStatus(id, "disabled", 1);
    expect((await svc.forConsumer(WA, "parking")).block).toBe("");
    await svc.setStatus(id, "archived", 1);
    expect((await svc.forConsumer(WA, "parking")).block).toBe("");
  });
  it("una caducidad pasada retira la entrada y se señala como estado «stale»", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    const { id } = await svc.create({ ...faq("Oferta", "-10 %"), level: "public", validUntil: NOW - 1000 }, 1);
    await svc.setStatus(id, "published", 1);
    const r = await svc.forConsumer(WA, "oferta");
    expect(r.block).toBe("");
    expect(r.state).not.toBe("ok");
  });
});

describe("independencia de licencias y compatibilidad", () => {
  it("el conocimiento histórico de Reception se lee tal cual aunque no existan las tablas nuevas (sin tocar datos)", async () => {
    const s = new MemStore();
    s.installed = false;
    s.legacyRows = [{ id: 7, kind: "faq", question: "¿Hay parking?", answer: "Sí, gratuito.", updated_at: new Date(NOW) }];
    const svc = new KnowledgeService(s, () => NOW);
    const r = await svc.forConsumer(WA, "parking");
    expect(r.block).toContain("gratuito");
    expect(r.state).toBe("ok");
    expect((await svc.summary()).schema.ready).toBe(false);
  });
  it("sin tablas nuevas ni históricas el estado es «unavailable»/«unconfigured», nunca texto improvisado", async () => {
    const s = new MemStore();
    s.installed = false;
    s.schema = async () => ({ ready: false, missing: ["knowledge_entries"], legacyReady: false });
    const r = await new KnowledgeService(s, () => NOW).forConsumer(WA, "precio");
    expect(r.block).toBe("");
    expect(["unavailable", "unconfigured"]).toContain(r.state);
  });
  it("un fallo técnico devuelve «error» y bloque vacío (el consumidor no debe improvisar)", async () => {
    const s = new MemStore();
    s.failList = true;
    const r = await new KnowledgeService(s, () => NOW).forConsumer(WA, "x");
    expect(r).toMatchObject({ state: "error", block: "" });
  });
  it("las entradas históricas se tratan como «comercial» para canales externos y no para el interno", () => {
    const e = legacyToEntry({ id: 1, kind: "service", question: "q", answer: "a", updated_at: new Date(NOW) });
    expect(e).toMatchObject({ level: "commercial", status: "published", source: "reception_legacy", id: "r:1" });
    expect(e.channels).toEqual(["whatsapp", "voice", "web_chat"]);
  });
});

describe("aislamiento entre empresas", () => {
  it("dos empresas con sus almacenes nunca se mezclan", async () => {
    const a = new KnowledgeService(new MemStore(), () => NOW);
    const b = new KnowledgeService(new MemStore(), () => NOW);
    const { id } = await a.create({ ...faq("Tarifa", "SOLO-DE-A"), level: "public" }, 1);
    await a.setStatus(id, "published", 1);
    expect((await a.forConsumer(WA, "tarifa")).block).toContain("SOLO-DE-A");
    const rb = await b.forConsumer(WA, "tarifa");
    expect(rb.block).not.toContain("SOLO-DE-A");
    expect((await b.simulate("tarifa", { channel: "admin", role: "admin" })).hits).toEqual([]);
  });
});

describe("simulador", () => {
  it("no revela el título de contenido restringido ni interno a un canal externo y explica la ausencia", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    const { id } = await svc.create({ ...faq("Margen secreto de la tarifa", "40 %"), level: "restricted" }, 1);
    await svc.setStatus(id, "published", 1);
    const r = await svc.simulate("margen tarifa", WA);
    expect(r.hits).toEqual([]);
    expect(r.insufficient).toBe(true);
    expect(JSON.stringify(r)).not.toContain("secreto");
  });
  it("el administrador revisa un borrador en el simulador; un asistente no", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    await svc.create({ ...faq("Mascotas", "Sí"), level: "public" }, 1);
    expect((await svc.simulate("mascotas", { channel: "admin", role: "admin" })).hits).toHaveLength(1);
    expect((await svc.simulate("mascotas", WA)).hits).toHaveLength(0);
  });
});

describe("información que conviene revisar", () => {
  it("detecta caducada y nombres anteriores, y no marca lo archivado ni lo vigente", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    const a = await svc.create({ kind: "info", title: "Oferta antigua", content: "Válida hasta fin de año.", validUntil: NOW - 1000 }, 1);
    const b = await svc.create({ kind: "info", title: "Telefonía", content: "Contrata Elephant Phone para tu empresa." }, 1);
    await svc.create({ kind: "info", title: "Horario", content: "De 9 a 18 h." }, 1);
    const c = await svc.create({ kind: "info", title: "Retirada", content: "WhatsApp IA antiguo" }, 1);
    await svc.setStatus(c.id, "archived", 1);
    const r = await svc.review();
    const by = (id: number) => r.find((x) => x.id === `k:${id}`);
    expect(by(a.id)?.reason).toBe("expired");
    expect(by(b.id)).toMatchObject({ reason: "legacy_term", detail: "Elephant Phone" });
    expect(by(c.id)).toBeUndefined();
    expect(r.some((x) => x.title === "Horario")).toBe(false);
  });
});

describe("fuentes conocidas visibles", () => {
  it("studio y catalog aparecen desactivadas aunque aún no haya filas, para poder activarlas desde la pantalla", async () => {
    const svc = new KnowledgeService(new MemStore(), () => NOW);
    const s = await svc.sources();
    expect(s.map((x) => x.source)).toEqual(expect.arrayContaining(["studio", "catalog"]));
    for (const x of s) expect(x.enabled).toBe(false);
  });
});

describe("recuentos y procedencia por fuente", () => {
  it("company también es una fuente conocida y cada fuente informa de cuánto aporta", async () => {
    const store = new MemStore();
    const svc = new KnowledgeService(store, () => NOW);
    await store.create({ ...buildInput({ kind: "info", title: "Web", answer: "a" }), origin: "imported", source: "studio", sourceRef: "page:1", status: "pending_review", manualOverride: false, tags: ["fuente-cambiada"] });
    await store.create({ ...buildInput({ kind: "info", title: "Web 2", answer: "b" }), origin: "imported", source: "studio", sourceRef: "page:2", status: "published", manualOverride: false });
    const s = await svc.sources();
    expect(s.map((x) => x.source)).toEqual(expect.arrayContaining(["studio", "catalog", "company"]));
    const st = s.find((x) => x.source === "studio")!;
    expect(st.counts).toEqual({ total: 2, pending: 1, published: 1, obsolete: 0, changedAtSource: 1 });
    expect(st.syncable).toBe(true);
    expect(s.find((x) => x.source === "company")!.counts.total).toBe(0);
  });
  it("editar a mano una entrada importada no cambia su idioma (identidad de la sincronización)", async () => {
    const store = new MemStore();
    const svc = new KnowledgeService(store, () => NOW);
    const id = await store.create({ ...buildInput({ kind: "info", title: "Web", answer: "a", lang: "de" }), origin: "imported", source: "studio", sourceRef: "page:3", status: "pending_review" });
    await svc.update(id, { kind: "info", title: "Web", answer: "corregida" }, 1);
    expect((await store.get(id))!.lang).toBe("de");
    expect((await store.get(id))!.manualOverride).toBe(true);
  });
  it("la procedencia devuelve fuente, referencia, estado y marca de cambio; una id desconocida da not_found", async () => {
    const store = new MemStore();
    const svc = new KnowledgeService(store, () => NOW);
    const id = await store.create({ ...buildInput({ kind: "info", title: "Web", answer: "a" }), origin: "imported", source: "studio", sourceRef: "page:9", status: "pending_review", manualOverride: true, tags: ["fuente-cambiada"] });
    const p = await svc.provenance(`k:${id}`);
    expect(p).toMatchObject({ source: "studio", sourceRef: "page:9", status: "pending_review", manualOverride: true, changedAtSource: true });
    await expect(svc.provenance("k:999")).rejects.toThrow(KnowledgeError);
  });
});

describe("resumen por asistente (misma política que la recuperación)", () => {
  it("cuenta lo que llega a cada canal, lo que no llega y por qué, sin exponer contenido", async () => {
    const store = new MemStore();
    const svc = new KnowledgeService(store, () => NOW);
    const nueva = async (title: string, level: "public" | "commercial" | "internal" | null, channels: string[] = []) => {
      await store.create(buildInput({ kind: "info", title, answer: "texto reservado " + title, level, channels: channels as never }, { status: "published" }));
    };
    await nueva("Horario", "public");
    await nueva("Precios", "commercial", ["voice"]);
    await nueva("Interna", "internal");
    await nueva("Sin nivel", null);
    const res = await svc.channels();
    const of = (c: string) => res.find((r) => r.consumer === c)!;
    expect(of("whatsapp")).toMatchObject({ accessible: 1, blocked: { channel: 1, level: 1, unclassified: 1 } });
    expect(of("reception")).toMatchObject({ accessible: 2, sources: [{ source: "manual", count: 2 }] });
    expect(of("copilot").accessible).toBe(3);
    expect(JSON.stringify(res)).not.toContain("texto reservado");
  });

  it("lo heredado excluido de WhatsApp no cuenta para WhatsApp y sí para los demás", async () => {
    const store = new MemStore();
    store.legacyRows = [{ id: 7, kind: "faq", question: "¿Aparcamiento?", answer: "Sí", archived: 0, updatedAt: new Date(NOW) }];
    (store as KnowledgeStore).whatsappExcluded = async () => ["r:7"];
    const res = await new KnowledgeService(store, () => NOW).channels();
    expect(res.find((r) => r.consumer === "whatsapp")).toMatchObject({ accessible: 0, excluded: 1 });
    expect(res.find((r) => r.consumer === "reception")).toMatchObject({ excluded: 0 });
  });
});

describe("lo antiguo de Reception no pasa a asistentes nuevos", () => {
  it("Reception y WhatsApp lo siguen recibiendo; Elea, la herramienta de voz y Copilot no", async () => {
    const store = new MemStore();
    store.legacyRows = [{ id: 3, kind: "faq", question: "¿Hay aparcamiento?", answer: "Sí, APARCAMIENTO-OK.", archived: 0, updatedAt: new Date(NOW) }];
    const svc = new KnowledgeService(store, () => NOW);
    const block = async (c: Parameters<KnowledgeService["forConsumer"]>[0]) => (await svc.forConsumer(c, "aparcamiento")).block ?? "";
    expect(await block({ channel: "voice", assistant: "reception-ai" })).toContain("APARCAMIENTO-OK");
    expect(await block({ channel: "whatsapp", assistant: "whatsapp-ai" })).toContain("APARCAMIENTO-OK");
    expect(await block({ channel: "voice", assistant: "voice-tool" })).not.toContain("APARCAMIENTO-OK");
    expect(await block({ channel: "voice", assistant: "elea" })).not.toContain("APARCAMIENTO-OK");
    expect(await block({ channel: "copilot", role: "admin", assistant: "copilot" })).not.toContain("APARCAMIENTO-OK");
    const res = await svc.channels();
    expect(res.find((r) => r.consumer === "voice_tool")).toMatchObject({ accessible: 0, withheld: 1 });
    expect(res.find((r) => r.consumer === "reception")).toMatchObject({ accessible: 1, withheld: 0 });
  });
});
