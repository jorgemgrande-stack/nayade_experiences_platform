/** Implementaciones en memoria de los puertos (pruebas y desarrollo). Una instancia = una empresa. */
import type { EntryInput, KnowledgeStore, SchemaStatus } from "../store";
import type { KnowledgeEntry } from "../../../shared/knowledge";
import type { DocScanVerdict, DocumentRecord, DocumentScanner, DocumentSection, DocumentStore, FileStore } from "./types";

export class MemoryDocumentStore implements DocumentStore {
  rows = new Map<number, DocumentRecord>();
  private secs = new Map<number, DocumentSection[]>();
  private seq = 0;
  async create(d: Omit<DocumentRecord, "id">) { const id = ++this.seq; this.rows.set(id, { ...d, id }); return id; }
  async get(id: number) { const r = this.rows.get(id); return r ? { ...r, entryIds: [...r.entryIds] } : null; }
  async list() { return Array.from(this.rows.values()).map((r) => ({ ...r })); }
  async findBySha(sha: string) { return Array.from(this.rows.values()).find((r) => r.sha256 === sha && r.revokedAt == null) ?? null; }
  async update(id: number, patch: Partial<Omit<DocumentRecord, "id">>) { const r = this.rows.get(id); if (r) this.rows.set(id, { ...r, ...patch }); }
  async saveSections(id: number, s: DocumentSection[]) { this.secs.set(id, s); }
  async sections(id: number) { return this.secs.get(id) ?? []; }
}

export class MemoryFileStore implements FileStore {
  files = new Map<string, Buffer>();
  async put(k: string, d: Buffer) { this.files.set(k, d); }
  async get(k: string) { return this.files.get(k) ?? null; }
  async delete(k: string) { this.files.delete(k); }
}

/** Escáner simulado: veredicto fijo o función del contenido. */
export class FakeScanner implements DocumentScanner {
  calls = 0;
  constructor(public verdict: DocScanVerdict | ((d: Buffer) => DocScanVerdict) = { verdict: "clean" }) {}
  async scan(d: Buffer) { this.calls++; return typeof this.verdict === "function" ? this.verdict(d) : this.verdict; }
}

export class MemoryKnowledgeStore implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  private seq = 0;
  constructor(private now: () => number = Date.now) {}
  private entry(id: number): KnowledgeEntry { const r = this.rows.get(id)!; return { id: `k:${id}`, ...r } as KnowledgeEntry; }
  async schema(): Promise<SchemaStatus> { return { ready: true, missing: [], legacyReady: true }; }
  async list() { return Array.from(this.rows.keys()).map((i) => this.entry(i)); }
  async legacy() { return []; }
  async get(id: number) { return this.rows.has(id) ? this.entry(id) : null; }
  async create(i: EntryInput) { const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: this.now() }); return id; }
  async update(id: number, i: EntryInput) { const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, usage: i.usage ?? r.usage, version: r.version + 1, updatedAt: this.now() }); return true; }
  async versions() { return []; }
  async sources() { return []; }
  async setSourceEnabled() {}
}
