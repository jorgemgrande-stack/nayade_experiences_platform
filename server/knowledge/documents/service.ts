/**
 * Casos de uso de la biblioteca documental (sin rutas tRPC: otro módulo los expondrá).
 *
 * Flujo: register → pending_scan → (antivirus limpio) scanned_clean → extracting → pending_review → (aprobación humana) published.
 * Garantías: sin antivirus limpio NO hay extracción; sin aprobación humana con nivel explícito NO hay publicación;
 * revocar deja el conocimiento derivado en obsolete/archived. El texto del documento es dato no confiable.
 */
import { createHash } from "node:crypto";
import { KNOWLEDGE_LEVELS, KNOWLEDGE_USES, EXTERNAL_CHANNELS, applyUseRules, contentHash, strictestUse, usageOf, type KnowledgeUse, type KnowledgeChannel, type KnowledgeEntry } from "../../../shared/knowledge";
import { detectContentType, safeDisplayName } from "../../_core/files/contentType";
import type { EntryInput, KnowledgeStore } from "../store";
import { INSTRUCTION_TAG, looksLikeInstruction, sanitizeText, splitSections } from "./text";
import {
  DOCUMENT_LIMITS, DOCUMENT_MIMES, ExtractionRejected,
  type ApproveInput, type DocumentMime, type DocumentRecord, type DocumentScanner, type DocumentSection, type DocumentStore, type FileStore, type TextExtractor,
} from "./types";

export class DocumentError extends Error {
  constructor(public readonly code: "invalid" | "not_found" | "conflict" | "too_large" | "unsupported", message: string) { super(message); this.name = "DocumentError"; }
}

export interface DocumentServiceDeps {
  documents: DocumentStore;
  files: FileStore;
  scanner: DocumentScanner;
  extractor: TextExtractor;
  knowledge: KnowledgeStore;
  now?: () => number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

const SUPPORTED = new Set<string>(Object.values(DOCUMENT_MIMES));
/** Extensiones cuyo tipo real debe coincidir con la firma del contenido (txt/csv se validan como texto UTF-8 sin NUL). */
const EXT_MIME: Record<string, string> = { pdf: DOCUMENT_MIMES.pdf, docx: DOCUMENT_MIMES.docx, xlsx: DOCUMENT_MIMES.xlsx };
const baseName = (n: string) => n.replace(/\.[a-z0-9]{1,5}$/i, "").trim().toLowerCase();
const STUCK_EXTRACTING_MS = 15 * 60_000;

const toInput = (e: KnowledgeEntry): EntryInput => ({
  usage: usageOf(e), channelMode: e.channelMode, kind: e.kind, title: e.title, question: e.question, answer: e.answer, content: e.content, category: e.category, lang: e.lang, tags: e.tags, level: e.level,
  channels: e.channels, status: e.status, origin: e.origin, source: e.source, sourceRef: e.sourceRef, url: e.url, priority: e.priority, validFrom: e.validFrom,
  validUntil: e.validUntil, conflictKey: e.conflictKey, manualOverride: e.manualOverride, dynamic: e.dynamic, hash: e.hash,
});

export class DocumentService {
  constructor(private d: DocumentServiceDeps) {}
  private now() { return (this.d.now ?? Date.now)(); }
  private log(event: string, data: Record<string, unknown> = {}) { this.d.log?.(event, data); }

  /** Valida (tamaño y firma real), deduplica por sha256 y deja el documento en pending_scan. No analiza ni extrae. */
  async register(i: { name: string; data: Buffer; declaredMime?: string | null; actor: number | null }): Promise<{ id: number; duplicate: boolean }> {
    if (i.data.length === 0) throw new DocumentError("invalid", "El archivo está vacío.");
    if (i.data.length > DOCUMENT_LIMITS.maxBytes) throw new DocumentError("too_large", "El archivo supera el tamaño máximo permitido (20 MB).");
    const mime = detectContentType(i.data, i.declaredMime) as string;
    if (!SUPPORTED.has(mime)) throw new DocumentError("unsupported", "Formato no admitido. Usa TXT, CSV, PDF con texto, DOCX o XLSX.");
    const ext = /\.([a-z0-9]{1,5})$/i.exec(i.name)?.[1]?.toLowerCase() ?? "";
    if (EXT_MIME[ext] && EXT_MIME[ext] !== mime) throw new DocumentError("unsupported", "El contenido del archivo no coincide con su extensión.");
    const sha256 = createHash("sha256").update(i.data).digest("hex");
    const dup = await this.d.documents.findBySha(sha256);
    if (dup) return { id: dup.id, duplicate: true };
    const fileKey = `knowledge-documents/${sha256}`;
    await this.d.files.put(fileKey, i.data);
    const t = this.now();
    const id = await this.d.documents.create({
      name: safeDisplayName(i.name, "documento").slice(0, 200), mime: mime as DocumentMime, size: i.data.length, sha256, fileKey, state: "pending_scan", attempts: 0, nextAttemptAt: null,
      reason: null, scanSignature: null, entryIds: [], sections: 0, createdBy: i.actor, reviewedBy: null, createdAt: t, updatedAt: t, revokedAt: null,
    });
    this.log("document_registered", { id, mime });
    return { id, duplicate: false };
  }

  private async set(id: number, patch: Partial<Omit<DocumentRecord, "id">>) { await this.d.documents.update(id, { ...patch, updatedAt: this.now() }); }

  /** Avanza el documento por el pipeline hasta que espere (antivirus caído, backoff, revisión) o termine. */
  async process(id: number, o: { force?: boolean } = {}): Promise<DocumentRecord> {
    if (o.force) { const c = await this.require(id); if (c.revokedAt == null && c.state === "pending_scan" && c.nextAttemptAt != null) await this.set(id, { nextAttemptAt: null }); }
    for (let step = 0; step < 4; step++) {
      const cur = await this.require(id);
      if (cur.revokedAt != null) return cur;
      const before = cur.state;
      if (cur.state === "extracting" && this.now() - cur.updatedAt > STUCK_EXTRACTING_MS) await this.set(id, { state: "scanned_clean" });
      else if (cur.state === "pending_scan") await this.scanStep(cur);
      else if (cur.state === "scanned_clean") await this.extractStep(cur);
      else return cur;
      const next = await this.require(id);
      if (next.state === before) return next;
    }
    return this.require(id);
  }

  /** Procesa los documentos cuyo turno ya llegó (llamable desde un worker). */
  async processDue(limit = 10): Promise<number> {
    const t = this.now();
    const due = (await this.d.documents.list()).filter((r) => r.revokedAt == null && ["pending_scan", "scanned_clean", "extracting"].includes(r.state) && (r.nextAttemptAt ?? 0) <= t).slice(0, limit);
    for (const r of due) await this.process(r.id);
    return due.length;
  }

  private due(cur: DocumentRecord) { return cur.nextAttemptAt == null || cur.nextAttemptAt <= this.now(); }

  private async fail(cur: DocumentRecord, reason: string, retryState: "pending_scan" | "scanned_clean") {
    const attempts = cur.attempts + 1;
    if (attempts >= DOCUMENT_LIMITS.maxAttempts) { await this.set(cur.id, { state: "error", attempts, reason, nextAttemptAt: null }); this.log("document_failed", { id: cur.id, reason }); return; }
    await this.set(cur.id, { state: retryState, attempts, reason, nextAttemptAt: this.now() + DOCUMENT_LIMITS.backoffMs[Math.min(attempts - 1, DOCUMENT_LIMITS.backoffMs.length - 1)] });
  }

  private async scanStep(cur: DocumentRecord) {
    if (!this.due(cur)) return;
    const data = await this.d.files.get(cur.fileKey);
    if (!data) return this.set(cur.id, { state: "error", reason: "archivo_no_encontrado", nextAttemptAt: null });
    let v: Awaited<ReturnType<DocumentScanner["scan"]>>;
    try { v = await this.d.scanner.scan(data); } catch { v = { verdict: "error", reason: "excepcion" }; }
    if (v.verdict === "clean") return this.set(cur.id, { state: "scanned_clean", attempts: 0, nextAttemptAt: null, reason: null });
    if (v.verdict === "infected") {
      await this.d.files.delete(cur.fileKey);
      this.log("document_quarantined", { id: cur.id, signature: v.signature });
      return this.set(cur.id, { state: "quarantined", reason: "infectado", scanSignature: v.signature.slice(0, 120), nextAttemptAt: null });
    }
    // Fail-closed: antivirus caído → se espera (no consume intentos, no se extrae); otro error → reintento con backoff
    if (v.verdict === "unavailable") return this.set(cur.id, { reason: "antivirus_no_disponible", nextAttemptAt: this.now() + DOCUMENT_LIMITS.scannerDownRetryMs });
    return this.fail(cur, "analisis_fallido", "pending_scan");
  }

  private async extractStep(cur: DocumentRecord) {
    if (!this.due(cur)) return;
    const data = await this.d.files.get(cur.fileKey);
    if (!data) return this.set(cur.id, { state: "error", reason: "archivo_no_encontrado", nextAttemptAt: null });
    await this.set(cur.id, { state: "extracting" });
    let sections: DocumentSection[];
    try {
      const { text } = await this.d.extractor.extract(data, cur.mime);
      const clean = sanitizeText(text);
      if (clean.length > DOCUMENT_LIMITS.maxTextChars) throw new ExtractionRejected("texto_excesivo");
      const r = splitSections(clean, cur.name.replace(/\.[a-z0-9]{1,5}$/i, ""));
      if (r.truncated) throw new ExtractionRejected("demasiados_fragmentos");
      if (r.sections.length === 0) throw new ExtractionRejected("sin_texto");
      sections = r.sections;
    } catch (e) {
      if (e instanceof ExtractionRejected) {
        if (e.kind === "quarantine") { await this.d.files.delete(cur.fileKey); return this.set(cur.id, { state: "quarantined", reason: e.code, nextAttemptAt: null }); }
        return this.set(cur.id, { state: "error", reason: e.code, nextAttemptAt: null });
      }
      return this.fail(cur, "extraccion_fallida", "scanned_clean");
    }
    const created: number[] = [];
    try {
      for (const s of sections) created.push(await this.d.knowledge.create(this.entryFor(cur, s), cur.createdBy));
      await this.d.documents.saveSections(cur.id, sections);
    } catch {
      for (const id of created) await this.archiveEntry(id, "archived", null);
      return this.fail(cur, "guardado_fallido", "scanned_clean");
    }
    await this.set(cur.id, { state: "pending_review", entryIds: created, sections: created.length, attempts: 0, nextAttemptAt: null, reason: null });
    this.log("document_extracted", { id: cur.id, sections: created.length });
  }

  /** Cada fragmento nace pendiente de revisión y SIN clasificar: nunca es visible hasta que una persona decide. */
  private entryFor(doc: DocumentRecord, s: DocumentSection): EntryInput {
    const title = `${doc.name} — ${s.title}`.slice(0, 200);
    return {
      kind: "document", title, question: null, answer: null, content: s.text, category: null, lang: null, tags: looksLikeInstruction(s.text) || looksLikeInstruction(s.title) ? [INSTRUCTION_TAG] : [], level: null, channels: [],
      status: "pending_review", origin: "imported", source: `document:${doc.id}`, sourceRef: `${doc.id}:${s.index}`, url: null, priority: 0,
      validFrom: null, validUntil: null, conflictKey: null, manualOverride: false, dynamic: false, hash: contentHash([title, s.text]),
    };
  }

  private async archiveEntry(id: number, status: "archived" | "obsolete", actor: number | null) {
    const e = await this.d.knowledge.get(id);
    if (!e || e.status === "archived" || e.status === "obsolete") return;
    await this.d.knowledge.update(id, { ...toInput(e), status }, actor);
  }

  private async require(id: number) {
    const r = await this.d.documents.get(id);
    if (!r) throw new DocumentError("not_found", "Documento no encontrado.");
    return r;
  }

  async get(id: number) { return this.require(id); }
  async list() { return (await this.d.documents.list()).filter((r) => r.revokedAt == null); }

  /** Lista con número de versión: los documentos con el mismo nombre (sin extensión) son versiones del mismo documento, por orden de subida. */
  async listWithVersions(): Promise<Array<{ doc: DocumentRecord; version: number; versions: number }>> {
    const all = (await this.d.documents.list()).sort((a, b) => a.id - b.id);
    const groups = new Map<string, DocumentRecord[]>();
    all.forEach((r) => { const k = baseName(r.name); groups.set(k, (groups.get(k) ?? []).concat([r])); });
    return all.filter((r) => r.revokedAt == null).map((doc) => {
      const g = groups.get(baseName(doc.name)) ?? [doc];
      return { doc, version: g.findIndex((x) => x.id === doc.id) + 1, versions: g.length };
    }).sort((a, b) => b.doc.id - a.doc.id);
  }

  /** Historial de versiones del documento (incluidas las reemplazadas o retiradas), de la más reciente a la más antigua. */
  async versionsOf(id: number) {
    const cur = await this.require(id);
    const g = (await this.d.documents.list()).filter((r) => baseName(r.name) === baseName(cur.name)).sort((a, b) => a.id - b.id);
    return g.map((r, i) => ({ doc: r, version: i + 1, superseded: r.revokedAt != null && (r.reason ?? "").startsWith("reemplazado"), retired: r.revokedAt != null })).reverse();
  }

  /** Lo más reservado que tuvieron las versiones anteriores (mismo nombre): una versión nueva no lo rebaja sola. */
  private async previousUse(doc: DocumentRecord): Promise<KnowledgeUse> {
    const older = (await this.d.documents.list()).filter((r) => r.id < doc.id && baseName(r.name) === baseName(doc.name));
    let use: KnowledgeUse = "information";
    for (const r of older) for (const entryId of r.entryIds) {
      const e = await this.d.knowledge.get(entryId);
      if (e) use = strictestUse(use, usageOf(e));
    }
    return use;
  }

  /** Previsualización por secciones (texto ya saneado, recortado). null si está revocado o aún no extraído. */
  async preview(id: number, maxChars = 600) {
    const r = await this.require(id);
    if (r.revokedAt != null || r.entryIds.length === 0) return null;
    const classified = (await Promise.all(r.entryIds.map((e) => this.d.knowledge.get(e)))).filter((e) => e && usageOf(e) !== "information").length;
    return { id: r.id, name: r.name, state: r.state, minUsage: await this.previousUse(r), classified, sections: (await this.d.documents.sections(id)).map((s) => ({ index: s.index, title: s.title, chars: s.text.length, excerpt: s.text.slice(0, maxChars), instructionLike: looksLikeInstruction(s.text) || looksLikeInstruction(s.title) })) };
  }

  /**
   * Aprobación HUMANA: exige actor, nivel explícito y documento en pending_review. Publica los fragmentos no excluidos con ese
   * nivel (los excluidos se archivan). Es el ÚNICO camino del pipeline hacia `published`.
   */
  async approve(id: number, actor: number | null, input: ApproveInput): Promise<DocumentRecord> {
    if (actor == null) throw new DocumentError("invalid", "La publicación requiere la decisión de una persona.");
    if (!input || !KNOWLEDGE_LEVELS.includes(input.level)) throw new DocumentError("invalid", "Indica quién puede ver esta información antes de publicar.");
    const doc = await this.require(id);
    if (doc.revokedAt != null) throw new DocumentError("conflict", "El documento fue retirado.");
    if (doc.state !== "pending_review") throw new DocumentError("conflict", "El documento aún no está listo para revisión.");
    const channels = Array.from(new Set(input.channels ?? [])).filter((c): c is KnowledgeChannel => EXTERNAL_CHANNELS.includes(c));
    if (input.usage !== undefined && !KNOWLEDGE_USES.includes(input.usage)) throw new DocumentError("invalid", "Uso del contenido no válido.");
    const usage = strictestUse(input.usage ?? "information", await this.previousUse(doc));
    if (usage !== "information" && this.d.knowledge.supportsUsage && !(await this.d.knowledge.supportsUsage())) {
      throw new DocumentError("invalid", "El entrenamiento de asistentes todavía no está disponible para tu empresa.");
    }
    const excluded = new Set(input.excludeSections ?? []);
    let published = 0;
    for (const entryId of doc.entryIds) {
      const e = await this.d.knowledge.get(entryId);
      if (!e || e.source !== `document:${doc.id}`) continue; // defensa: solo entradas de ESTE documento
      const idx = Number((e.sourceRef ?? "").split(":")[1]);
      if (excluded.has(idx)) { await this.archiveEntry(entryId, "archived", actor); continue; }
      await this.d.knowledge.update(entryId, applyUseRules<EntryInput>({ ...toInput(e), usage: strictestUse(usage, usageOf(e)), status: "published", level: input.level, channels, manualOverride: true }), actor);
      published++;
    }
    if (published === 0) throw new DocumentError("invalid", "No queda ningún fragmento por publicar.");
    await this.set(id, { state: "published", reviewedBy: actor });
    await this.supersedePrevious(doc, actor);
    return this.require(id);
  }

  /**
   * Versionado: al publicar una versión nueva, las versiones anteriores publicadas con el mismo nombre dejan de ser recuperables
   * (sus fragmentos pasan a «obsolete») pero el registro, el archivo y la vista previa se CONSERVAN como historial hasta que una persona
   * elimine esa versión. Solo ocurre tras la aprobación humana de la nueva.
   */
  private async supersedePrevious(doc: DocumentRecord, actor: number) {
    const key = baseName(doc.name);
    const prev = (await this.d.documents.list()).filter((r) => r.id < doc.id && r.revokedAt == null && r.state === "published" && baseName(r.name) === key);
    for (const p of prev) {
      for (const e of p.entryIds) {
        const cur = await this.d.knowledge.get(e);
        if (cur && cur.source === `document:${p.id}`) await this.archiveEntry(e, cur.status === "published" ? "obsolete" : "archived", actor);
      }
      await this.set(p.id, { revokedAt: this.now(), reviewedBy: actor, reason: `reemplazado_por:${doc.id}` });
      this.log("document_superseded", { id: p.id, by: doc.id });
    }
  }

  /** Rechazo en la revisión: el documento va a cuarentena y sus fragmentos se archivan. */
  async reject(id: number, actor: number | null): Promise<DocumentRecord> {
    const doc = await this.require(id);
    if (doc.revokedAt != null || doc.state !== "pending_review") throw new DocumentError("conflict", "Solo se puede rechazar un documento pendiente de revisión.");
    for (const e of doc.entryIds) await this.archiveEntry(e, "archived", actor);
    await this.d.files.delete(doc.fileKey);
    await this.set(id, { state: "quarantined", reason: "rechazado_en_revision", reviewedBy: actor });
    return this.require(id);
  }

  /** Revocación (retirar/eliminar): lo publicado pasa a obsolete, el resto a archived; se borran archivo y vista previa. Idempotente. */
  async revoke(id: number, actor: number | null): Promise<DocumentRecord> {
    const doc = await this.require(id);
    const superseded = (doc.reason ?? "").startsWith("reemplazado_por:");
    if (doc.revokedAt != null && !superseded) return doc;
    for (const e of doc.entryIds) {
      const cur = await this.d.knowledge.get(e);
      if (cur && cur.source === `document:${doc.id}`) await this.archiveEntry(e, cur.status === "published" ? "obsolete" : "archived", actor);
    }
    await this.d.files.delete(doc.fileKey);
    await this.d.documents.saveSections(id, []);
    // Una versión reemplazada ya tenía revokedAt: al eliminarla definitivamente se borran archivo y vista previa y se marca como eliminada.
    await this.set(id, superseded ? { reviewedBy: actor, reason: "reemplazado_eliminado" } : { revokedAt: this.now(), reviewedBy: actor });
    this.log("document_revoked", { id });
    return this.require(id);
  }

  /** Reintento manual de un documento en error: vuelve a pasar por antivirus. */
  async retry(id: number): Promise<DocumentRecord> {
    const doc = await this.require(id);
    if (doc.revokedAt != null || doc.state !== "error") throw new DocumentError("conflict", "Solo se pueden reintentar documentos con error.");
    await this.set(id, { state: "pending_scan", attempts: 0, nextAttemptAt: null, reason: null });
    return this.process(id);
  }
}
