/**
 * Adaptadores reales de la biblioteca documental: puerto `DocumentStore` sobre la BD de la empresa en curso (migración 0113)
 * y puerto `FileStore` sobre el almacenamiento de objetos del Core (los binarios NO van en la base). SQL parametrizado.
 * Sin las tablas → `KnowledgeNotInstalled` (incidencia de preparación, nunca un fallo opaco).
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import { backendFromEnv } from "../../_core/files/backend";
import { objectRoot } from "../../_core/files/service";
import { isMissingTable, KnowledgeNotInstalled } from "../store";
import { DOCUMENT_STATES, type DocumentMime, type DocumentRecord, type DocumentSection, type DocumentState, type DocumentStore, type FileStore } from "./types";

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const DOC_TABLES = ["knowledge_documents", "knowledge_document_sections"];
/** Falta la migración 0113 (mismo tipo que KnowledgeNotInstalled para que el router responda PRECONDITION_FAILED). */
export class DocumentsNotInstalled extends KnowledgeNotInstalled {
  constructor() { super(DOC_TABLES); this.message = `La biblioteca de documentos aún no está preparada: falta aplicar la actualización 0113_knowledge_documents en la base de datos de la empresa (${DOC_TABLES.join(", ")}).`; }
}
const num = (v: unknown): number | null => (v == null ? null : Number(v));

function ids(v: unknown): number[] {
  let a: unknown = v;
  if (typeof v === "string") { try { a = JSON.parse(v); } catch { a = []; } }
  return Array.isArray(a) ? a.map(Number).filter((n) => Number.isFinite(n)) : [];
}

export function toDocument(r: Row): DocumentRecord {
  return {
    id: Number(r.id), name: String(r.name ?? ""), mime: String(r.mime) as DocumentMime, size: Number(r.size_bytes ?? 0), sha256: String(r.sha256 ?? ""), fileKey: String(r.file_key ?? ""),
    state: (DOCUMENT_STATES as readonly string[]).includes(r.state) ? (r.state as DocumentState) : "error", attempts: Number(r.attempts ?? 0), nextAttemptAt: num(r.next_attempt_at),
    reason: r.reason ?? null, scanSignature: r.scan_signature ?? null, entryIds: ids(r.entry_ids), sections: Number(r.sections ?? 0), createdBy: num(r.created_by), reviewedBy: num(r.reviewed_by),
    createdAt: Number(r.created_at ?? 0), updatedAt: Number(r.updated_at ?? 0), revokedAt: num(r.revoked_at),
  };
}

/** Columnas actualizables (lista cerrada: el nombre de columna nunca viene del exterior). */
const COLS: Record<string, string> = {
  name: "name", mime: "mime", size: "size_bytes", sha256: "sha256", fileKey: "file_key", state: "state", attempts: "attempts", nextAttemptAt: "next_attempt_at", reason: "reason",
  scanSignature: "scan_signature", entryIds: "entry_ids", sections: "sections", createdBy: "created_by", reviewedBy: "reviewed_by", createdAt: "created_at", updatedAt: "updated_at", revokedAt: "revoked_at",
};

export class TenantDbDocumentStore implements DocumentStore {
  private async exec<T>(fn: (db: NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try { return await fn(db); } catch (e) { if (isMissingTable(e)) throw new DocumentsNotInstalled(); throw e; }
  }

  create(d: Omit<DocumentRecord, "id">) {
    return this.exec(async (db) => {
      const res: any = await db.execute(sql`
        INSERT INTO knowledge_documents (name, mime, size_bytes, sha256, file_key, state, attempts, next_attempt_at, reason, scan_signature, entry_ids, sections, created_by, reviewed_by, created_at, updated_at, revoked_at)
        VALUES (${d.name}, ${d.mime}, ${d.size}, ${d.sha256}, ${d.fileKey}, ${d.state}, ${d.attempts}, ${d.nextAttemptAt}, ${d.reason}, ${d.scanSignature}, ${JSON.stringify(d.entryIds)}, ${d.sections},
          ${d.createdBy}, ${d.reviewedBy}, ${d.createdAt}, ${d.updatedAt}, ${d.revokedAt})`);
      return Number(res[0]?.insertId);
    });
  }

  get(id: number) { return this.exec(async (db) => { const r = rowsOf(await db.execute(sql`SELECT * FROM knowledge_documents WHERE id = ${id}`))[0]; return r ? toDocument(r) : null; }); }
  list() { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM knowledge_documents ORDER BY id DESC`)).map(toDocument)); }
  findBySha(sha256: string) {
    return this.exec(async (db) => { const r = rowsOf(await db.execute(sql`SELECT * FROM knowledge_documents WHERE sha256 = ${sha256} AND revoked_at IS NULL ORDER BY id LIMIT 1`))[0]; return r ? toDocument(r) : null; });
  }

  update(id: number, patch: Partial<Omit<DocumentRecord, "id">>) {
    return this.exec(async (db) => {
      const sets = Object.keys(patch).filter((k) => k in COLS && (patch as Row)[k] !== undefined).map((k) => {
        const v = (patch as Row)[k];
        return sql`${sql.raw(COLS[k])} = ${k === "entryIds" ? JSON.stringify(v) : v}`;
      });
      if (!sets.length) return;
      await db.execute(sql`UPDATE knowledge_documents SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
    });
  }

  saveSections(id: number, sections: DocumentSection[]) {
    return this.exec(async (db) => {
      await db.execute(sql`DELETE FROM knowledge_document_sections WHERE document_id = ${id}`);
      for (const s of sections) {
        await db.execute(sql`INSERT INTO knowledge_document_sections (document_id, idx, title, body) VALUES (${id}, ${s.index}, ${s.title.slice(0, 200)}, ${s.text})`);
      }
    });
  }

  sections(id: number) {
    return this.exec(async (db) =>
      rowsOf(await db.execute(sql`SELECT idx, title, body FROM knowledge_document_sections WHERE document_id = ${id} ORDER BY idx`)).map((r) => ({ index: Number(r.idx), title: String(r.title), text: String(r.body) })));
  }
}

/** Almacenamiento de binarios en el backend de objetos del Core, bajo la raíz privada de la empresa (nunca URL públicas). */
export class CoreFileStore implements FileStore {
  private k(key: string) { return `${objectRoot()}${key.replace(/^\/+/, "")}`; }
  put(key: string, data: Buffer) { return backendFromEnv().put(this.k(key), data, "application/octet-stream"); }
  get(key: string) { return backendFromEnv().get(this.k(key)); }
  delete(key: string) { return backendFromEnv().delete(this.k(key)); }
}
