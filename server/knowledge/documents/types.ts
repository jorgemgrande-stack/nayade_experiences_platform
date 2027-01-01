/**
 * Biblioteca documental de Elephant Knowledge: tipos y puertos inyectables. Sin acceso a BD, disco ni red:
 * el servicio solo habla con estos puertos (hay implementaciones en memoria en `memory.ts`).
 */
import type { KnowledgeChannel, KnowledgeLevel, KnowledgeUse } from "../../../shared/knowledge";

export const DOCUMENT_STATES = ["pending_scan", "scanned_clean", "extracting", "pending_review", "published", "quarantined", "error"] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

/** Tipos admitidos como fuente de conocimiento (OCR fuera de alcance). */
export const DOCUMENT_MIMES = {
  txt: "text/plain",
  csv: "text/csv",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;
export type DocumentMime = (typeof DOCUMENT_MIMES)[keyof typeof DOCUMENT_MIMES];

export const DOCUMENT_LIMITS = {
  /** Igual que la categoría `internal` de _core/files (20 MB). */
  maxBytes: 20 * 1024 * 1024,
  /** Tope de texto extraído (caracteres) y de fragmentos por documento. */
  maxTextChars: 400_000,
  maxSections: 200,
  /** Por debajo de KNOWLEDGE_LIMITS.contentMax (8000). */
  maxSectionChars: 6000,
  minSectionChars: 20,
  maxAttempts: 3,
  /** Espera antes del reintento n (1, 2). */
  backoffMs: [60_000, 10 * 60_000, 60 * 60_000],
  /** Espera mientras el antivirus está caído (no consume intentos). */
  scannerDownRetryMs: 5 * 60_000,
  extractTimeoutMs: 20_000,
} as const;

export interface DocumentSection { index: number; title: string; text: string }

export interface DocumentRecord {
  id: number;
  name: string;
  mime: DocumentMime;
  size: number;
  sha256: string;
  fileKey: string;
  state: DocumentState;
  attempts: number;
  nextAttemptAt: number | null;
  /** Código corto de la última causa (nunca texto del documento). */
  reason: string | null;
  scanSignature: string | null;
  /** IDs de knowledge_entries derivadas. */
  entryIds: number[];
  sections: number;
  createdBy: number | null;
  reviewedBy: number | null;
  createdAt: number;
  updatedAt: number;
  revokedAt: number | null;
}

export interface DocumentStore {
  create(d: Omit<DocumentRecord, "id">): Promise<number>;
  get(id: number): Promise<DocumentRecord | null>;
  list(): Promise<DocumentRecord[]>;
  findBySha(sha256: string): Promise<DocumentRecord | null>;
  update(id: number, patch: Partial<Omit<DocumentRecord, "id">>): Promise<void>;
  /** Vista previa: secciones extraídas (solo mientras el documento no esté revocado). */
  saveSections(id: number, sections: DocumentSection[]): Promise<void>;
  sections(id: number): Promise<DocumentSection[]>;
}

export interface FileStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

export type DocScanVerdict = { verdict: "clean" } | { verdict: "infected"; signature: string } | { verdict: "unavailable"; reason: string } | { verdict: "error"; reason: string };

/** Puerto antivirus. «unavailable» = servicio caído (el documento espera); solo «clean» habilita la extracción. */
export interface DocumentScanner { scan(data: Buffer): Promise<DocScanVerdict> }

export class ExtractionRejected extends Error {
  /** `quarantine` = contenido peligroso; `reject` = no cumple límites/formato (error definitivo sin reintento). */
  constructor(public readonly code: string, public readonly kind: "quarantine" | "reject" = "reject") { super(code); this.name = "ExtractionRejected"; }
}

/** Puerto de extracción: devuelve texto crudo (aún no confiable). Lanza ExtractionRejected o un error transitorio. */
export interface TextExtractor { extract(data: Buffer, mime: DocumentMime): Promise<{ text: string }> }

export interface ApproveInput { usage?: KnowledgeUse; level: KnowledgeLevel; channels?: KnowledgeChannel[]; excludeSections?: number[] }
