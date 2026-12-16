/**
 * Adjuntos de tickets de soporte. Reglas:
 *  - Tipo por el CONTENIDO (cabecera real), nunca por la extensión ni el tipo declarado. Imágenes (PNG, JPEG, WebP,
 *    GIF), PDF, texto plano/CSV y Word/Excel de Open XML (DOCX, XLSX) inspeccionados a fondo (officeFiles.ts). Sin SVG,
 *    HTML, ejecutables, macros, OLE/ActiveX ni formatos binarios antiguos (.doc, .xls).
 *  - Límites: 5 MB por archivo, 5 por mensaje, 20 y 25 MB por ticket.
 *  - Dos pasos: se sube (queda «pendiente», solo de quien lo subió) y se adjunta al enviar el mensaje; hereda su
 *    visibilidad (pública o nota interna). Un adjunto pendiente o interno no lo ve la empresa.
 *  - Una empresa nunca accede a adjuntos de otra (el tenant del ticket filtra todo).
 */
import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { DOCX_MIME, XLSX_MIME, inspectOffice } from "./officeFiles";

export const ATTACHMENT_LIMITS = { fileBytes: 5 * 1024 * 1024, perMessage: 5, perTicket: 20, ticketBytes: 25 * 1024 * 1024, pendingTtlMs: 24 * 3600_000, linkMarginMs: 10 * 60_000 } as const;

export type AttachmentErrorCode = "invalid_input" | "not_found" | "too_large" | "unsupported" | "limit";
export class AttachmentError extends Error {
  constructor(public readonly code: AttachmentErrorCode, message: string) {
    super(message);
  }
}

export interface AttachmentMeta {
  id: number;
  ticketId: number;
  tenantId: string;
  eventId: number | null;
  internal: boolean;
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  createdAt: number;
}
export interface AttachmentFile extends AttachmentMeta { data: Buffer }

const MIME_EXT: Record<string, string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt", "log", "csv"],
  [DOCX_MIME]: ["docx"],
  [XLSX_MIME]: ["xlsx"],
};

/** Tipo real por la cabecera del archivo (null = no admitido). */
export function sniffMime(b: Buffer): string | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 6 && (b.toString("ascii", 0, 6) === "GIF87a" || b.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  if (b.length >= 5 && b.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  if (b.length >= 4 && b.readUInt32LE(0) === 0x04034b50) {
    const k = inspectOffice(b).kind;
    return k === "docx" ? DOCX_MIME : k === "xlsx" ? XLSX_MIME : null;
  }
  // Texto: UTF-8 válido, sin bytes nulos ni marcado HTML/script en la cabecera (no se sirve nunca como página)
  const head = b.subarray(0, 8192);
  if (head.length && !head.includes(0)) {
    try {
      const s = new TextDecoder("utf-8", { fatal: true }).decode(head);
      if (!/<\s*(html|script|svg|!doctype|iframe)/i.test(s)) return "text/plain";
    } catch {
      return null;
    }
  }
  return null;
}

/** Nombre seguro para mostrar y descargar: sin ruta, sin caracteres de control y con la extensión de su tipo real. */
export function safeFileName(raw: string, mime: string): string {
  let n = raw.replace(/[\\/]+/g, "/").split("/").pop() ?? "";
  n = n.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  const exts = MIME_EXT[mime] ?? [];
  const dot = n.lastIndexOf(".");
  const ext = dot > 0 ? n.slice(dot + 1).toLowerCase() : "";
  const base = (dot > 0 ? n.slice(0, dot) : n) || "archivo";
  const fixed = exts.includes(ext) ? `${base}.${ext}` : `${base}.${exts[0] ?? "bin"}`;
  return fixed.slice(-120);
}

export interface AttachmentStore {
  insert(a: Omit<AttachmentMeta, "id">, data: Buffer): Promise<number>;
  get(id: number): Promise<AttachmentFile | null>;
  forTicket(ticketId: number): Promise<AttachmentMeta[]>;
  link(ids: number[], eventId: number, internal: boolean): Promise<void>;
  remove(id: number): Promise<void>;
  purgePending(olderThan: number): Promise<number>;
}

export class MemoryAttachmentStore implements AttachmentStore {
  private rows = new Map<number, AttachmentFile>();
  private seq = 0;
  async insert(a: Omit<AttachmentMeta, "id">, data: Buffer) {
    const id = ++this.seq;
    this.rows.set(id, { ...a, id, data: Buffer.from(data) });
    return id;
  }
  async get(id: number) {
    const r = this.rows.get(id);
    return r ? { ...r, data: Buffer.from(r.data) } : null;
  }
  async forTicket(ticketId: number) {
    return Array.from(this.rows.values()).filter((r) => r.ticketId === ticketId).map(({ data: _d, ...m }) => ({ ...m })).sort((a, b) => a.id - b.id);
  }
  async link(ids: number[], eventId: number, internal: boolean) {
    for (const id of ids) {
      const r = this.rows.get(id);
      if (r) Object.assign(r, { eventId, internal });
    }
  }
  async remove(id: number) {
    this.rows.delete(id);
  }
  async purgePending(olderThan: number) {
    let n = 0;
    for (const [id, r] of Array.from(this.rows)) if (r.eventId === null && r.createdAt < olderThan) (this.rows.delete(id), n++);
    return n;
  }
}

const mapMeta = (r: mysql.RowDataPacket): AttachmentMeta => ({ id: Number(r.id), ticketId: Number(r.ticket_id), tenantId: r.tenant_id, eventId: r.event_id === null ? null : Number(r.event_id), internal: !!r.internal, fileName: r.file_name, mime: r.mime, sizeBytes: Number(r.size_bytes), sha256: r.sha256, uploadedBy: r.uploaded_by, createdAt: Number(r.created_at) });
const META_COLS = "id, ticket_id, tenant_id, event_id, internal, file_name, mime, size_bytes, sha256, uploaded_by, created_at";

export class MysqlAttachmentStore implements AttachmentStore {
  constructor(private pool: mysql.Pool) {}
  async insert(a: Omit<AttachmentMeta, "id">, data: Buffer) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "INSERT INTO support_ticket_attachments (ticket_id, tenant_id, event_id, internal, file_name, mime, size_bytes, sha256, data, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [a.ticketId, a.tenantId, a.eventId, a.internal ? 1 : 0, a.fileName, a.mime, a.sizeBytes, a.sha256, data, a.uploadedBy, a.createdAt],
    );
    return Number(res.insertId);
  }
  async get(id: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${META_COLS}, data FROM support_ticket_attachments WHERE id = ?`, [id]);
    return rows[0] ? { ...mapMeta(rows[0]), data: Buffer.from(rows[0].data) } : null;
  }
  async forTicket(ticketId: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${META_COLS} FROM support_ticket_attachments WHERE ticket_id = ? ORDER BY id`, [ticketId]);
    return rows.map(mapMeta);
  }
  async link(ids: number[], eventId: number, internal: boolean) {
    if (!ids.length) return;
    await this.pool.query(`UPDATE support_ticket_attachments SET event_id = ?, internal = ? WHERE id IN (${ids.map(() => "?").join(",")}) AND event_id IS NULL`, [eventId, internal ? 1 : 0, ...ids]);
  }
  async remove(id: number) {
    await this.pool.query("DELETE FROM support_ticket_attachments WHERE id = ?", [id]);
  }
  async purgePending(olderThan: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>("DELETE FROM support_ticket_attachments WHERE event_id IS NULL AND created_at < ?", [olderThan]);
    return res.affectedRows;
  }
}

export class AttachmentService {
  constructor(private store: AttachmentStore, private now: () => number = Date.now) {}

  /** Sube un archivo (queda pendiente y solo lo puede adjuntar quien lo subió). El ticket ya está verificado por el llamante. */
  async upload(t: { id: number; tenantId: string }, file: { name: string; data: Buffer }, actor: string): Promise<AttachmentMeta> {
    if (!file.data.length) throw new AttachmentError("invalid_input", "El archivo está vacío");
    if (file.data.length > ATTACHMENT_LIMITS.fileBytes) throw new AttachmentError("too_large", `El archivo supera ${ATTACHMENT_LIMITS.fileBytes / 1024 / 1024} MB`);
    const mime = sniffMime(file.data);
    if (!mime) throw new AttachmentError("unsupported", "Tipo de archivo no admitido: imágenes (PNG, JPG, WebP, GIF), PDF, Word (.docx), Excel (.xlsx), texto y CSV; sin macros ni formatos antiguos");
    const existing = (await this.store.forTicket(t.id)).filter((a) => a.eventId !== null || a.createdAt >= this.now() - ATTACHMENT_LIMITS.pendingTtlMs);
    if (existing.length >= ATTACHMENT_LIMITS.perTicket) throw new AttachmentError("limit", `Un ticket admite hasta ${ATTACHMENT_LIMITS.perTicket} adjuntos`);
    if (existing.reduce((s, a) => s + a.sizeBytes, 0) + file.data.length > ATTACHMENT_LIMITS.ticketBytes) throw new AttachmentError("limit", "Se alcanzó el tamaño máximo de adjuntos del ticket");
    const meta: Omit<AttachmentMeta, "id"> = { ticketId: t.id, tenantId: t.tenantId, eventId: null, internal: false, fileName: safeFileName(file.name, mime), mime, sizeBytes: file.data.length, sha256: crypto.createHash("sha256").update(file.data).digest("hex"), uploadedBy: actor.slice(0, 100), createdAt: this.now() };
    return { ...meta, id: await this.store.insert(meta, file.data) };
  }

  /** Comprueba ANTES de guardar el mensaje que los adjuntos existen, son de ese ticket, siguen pendientes y son de este autor. */
  async assertLinkable(ticketId: number, ids: number[], actor: string): Promise<void> {
    if (ids.length > ATTACHMENT_LIMITS.perMessage) throw new AttachmentError("limit", `Un mensaje admite hasta ${ATTACHMENT_LIMITS.perMessage} adjuntos`);
    if (new Set(ids).size !== ids.length) throw new AttachmentError("invalid_input", "Adjunto repetido");
    for (const id of ids) {
      const a = await this.store.get(id);
      if (!a || a.ticketId !== ticketId || a.eventId !== null || a.uploadedBy !== actor.slice(0, 100)) throw new AttachmentError("not_found", "Adjunto no encontrado o ya usado");
      // Un pendiente a punto de caducar ya no se acepta: así la purga nunca puede borrarlo entre esta comprobación y el envío
      if (a.createdAt < this.now() - (ATTACHMENT_LIMITS.pendingTtlMs - ATTACHMENT_LIMITS.linkMarginMs)) throw new AttachmentError("not_found", "El archivo ha caducado: vuelve a adjuntarlo");
    }
  }

  async link(ids: number[], eventId: number, internal: boolean): Promise<void> {
    await this.store.link(ids, eventId, internal);
  }

  /** Adjuntos ya enviados con un mensaje. `publicOnly`: solo los de mensajes públicos (lo que ve la empresa). */
  async list(ticketId: number, o: { publicOnly?: boolean } = {}): Promise<AttachmentMeta[]> {
    return (await this.store.forTicket(ticketId)).filter((a) => a.eventId !== null && (!o.publicOnly || !a.internal));
  }

  /** Descarga. Un pendiente o un adjunto interno no es descargable por la empresa; de otro ticket o empresa, nunca. */
  async open(ticketId: number, id: number, o: { tenantId?: string; publicOnly?: boolean } = {}): Promise<AttachmentFile> {
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || (o.tenantId && a.tenantId !== o.tenantId) || (o.publicOnly && (a.internal || a.eventId === null))) throw new AttachmentError("not_found", "Adjunto no encontrado");
    return a;
  }

  async purgePending(): Promise<number> {
    return this.store.purgePending(this.now() - ATTACHMENT_LIMITS.pendingTtlMs);
  }
}

/** ¿Está aplicada la migración 0024? Sin ella, los adjuntos no se ofrecen (el resto del soporte sigue igual). */
export async function attachmentsTableReady(pool: Pick<mysql.Pool, "query">): Promise<boolean> {
  return pool.query("SELECT 1 FROM support_ticket_attachments LIMIT 0").then(() => true, () => false);
}
