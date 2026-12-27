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
import type { ScanStore } from "../files/scan/worker";

export const ATTACHMENT_LIMITS = { fileBytes: 5 * 1024 * 1024, perMessage: 5, perTicket: 20, ticketBytes: 25 * 1024 * 1024, pendingTtlMs: 24 * 3600_000, reserveMs: 5 * 60_000 } as const;

export type AttachmentErrorCode = "invalid_input" | "not_found" | "too_large" | "unsupported" | "limit" | "expired" | "withdrawn" | "scanning" | "blocked" | "scan_failed" | "restricted" | "not_enabled" | "unscanned";
/** `unscanned` = «Sin analizar»: aceptado sin pasar por el antivirus (modo temporal explícito). NUNCA equivale a `clean`. */
export type ScanStatus = "pending" | "clean" | "blocked" | "failed" | "skipped" | "unscanned";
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
  /** Cuarentena: solo `clean` (o `skipped` con el análisis desactivado a propósito) es descargable. */
  scanStatus: ScanStatus;
  scanDetail: string | null;
  scannedAt: number | null;
  scanAttempts: number;
  scanNextAt: number | null;
  withdrawnAt: number | null;
  withdrawnBy: string | null;
  withdrawReason: string | null;
  /** Solicitud de retirada hecha por la empresa: mientras está pendiente el archivo queda restringido (el contenido se conserva). */
  requestState: "pending" | "accepted" | "rejected" | null;
  requestAt: number | null;
  requestBy: string | null;
  requestReason: string | null;
  resolvedAt: number | null;
  resolvedBy: string | null;
  resolveNote: string | null;
  reservedUntil: number | null;
  reservedBy: string | null;
}
export interface AttachmentFile extends Omit<AttachmentMeta, never> { data: Buffer | null }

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
  /** Reserva ATÓMICA de pendientes de esta persona y ticket, no caducados ni ya reservados. Devuelve cuántos se reservaron. */
  reserve(ticketId: number, ids: number[], actor: string, now: number, until: number, notBefore: number): Promise<number>;
  /** Libera la reserva (envío fallido). */
  release(ids: number[], actor: string): Promise<void>;
  /** Enlaza al mensaje SOLO lo reservado por `actor`. Devuelve cuántos se enlazaron. */
  link(ids: number[], eventId: number, internal: boolean, actor: string): Promise<number>;
  /** Retira: borra el contenido y deja constancia. Solo adjuntos ya enviados y no retirados. Devuelve si se retiró. */
  withdraw(id: number, by: string, reason: string, now: number): Promise<boolean>;
  /** La empresa pide retirar un adjunto enviado (uno solo pendiente a la vez; no retirado). */
  requestWithdraw(id: number, by: string, reason: string, now: number): Promise<boolean>;
  /** El equipo resuelve la solicitud pendiente. */
  resolveRequest(id: number, by: string, state: "accepted" | "rejected", note: string | null, now: number): Promise<boolean>;
  pendingRequests(): Promise<AttachmentMeta[]>;
  /** Borra pendientes caducados NO reservados. */
  purgePending(olderThan: number, now: number): Promise<number>;
  // ── Análisis antivirus (cola con lease; varias réplicas) ──
  claimScan(limit: number, now: number, leaseMs: number): Promise<Array<{ id: number; attempts: number }>>;
  finishScan(id: number, status: "clean" | "blocked" | "failed", detail: string | null, now: number): Promise<void>;
  retryScan(id: number, nextAt: number, detail: string): Promise<void>;
  /** El equipo reintenta un análisis fallido (vuelve a la cola con intentos a cero). */
  requeueScan(id: number): Promise<boolean>;
  /** Pasa a cuarentena (`pending`) todos los archivos sin analizar: se analizarán antes de poder descargarse. */
  requeueUnscanned(): Promise<number>;
  scanSummary(): Promise<{ pending: number; oldestPendingAt: number | null; blocked: number; failed: number }>;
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
    return r ? { ...r, data: r.data ? Buffer.from(r.data) : null } : null;
  }
  async forTicket(ticketId: number) {
    return Array.from(this.rows.values()).filter((r) => r.ticketId === ticketId).map(({ data: _d, ...m }) => ({ ...m })).sort((a, b) => a.id - b.id);
  }
  async reserve(ticketId: number, ids: number[], actor: string, now: number, until: number, notBefore: number) {
    // Todo o nada, como una sola sentencia SQL
    const rows = ids.map((i) => this.rows.get(i));
    if (rows.some((r) => !r || r.ticketId !== ticketId || r.eventId !== null || r.uploadedBy !== actor || r.createdAt < notBefore || r.withdrawnAt !== null || (r.reservedUntil !== null && r.reservedUntil >= now))) return 0;
    for (const r of rows) Object.assign(r!, { reservedUntil: until, reservedBy: actor });
    return rows.length;
  }
  async release(ids: number[], actor: string) {
    for (const i of ids) {
      const r = this.rows.get(i);
      if (r && r.eventId === null && r.reservedBy === actor) Object.assign(r, { reservedUntil: null, reservedBy: null });
    }
  }
  async link(ids: number[], eventId: number, internal: boolean, actor: string) {
    let n = 0;
    for (const id of ids) {
      const r = this.rows.get(id);
      if (r && r.eventId === null && r.reservedBy === actor) (Object.assign(r, { eventId, internal, reservedUntil: null, reservedBy: null }), n++);
    }
    return n;
  }
  async withdraw(id: number, by: string, reason: string, now: number) {
    const r = this.rows.get(id);
    if (!r || r.eventId === null || r.withdrawnAt !== null) return false;
    Object.assign(r, { data: null, withdrawnAt: now, withdrawnBy: by, withdrawReason: reason });
    return true;
  }
  async requestWithdraw(id: number, by: string, reason: string, now: number) {
    const r = this.rows.get(id);
    if (!r || r.eventId === null || r.withdrawnAt !== null || r.requestState === "pending") return false;
    Object.assign(r, { requestState: "pending", requestAt: now, requestBy: by, requestReason: reason, resolvedAt: null, resolvedBy: null, resolveNote: null });
    return true;
  }
  async resolveRequest(id: number, by: string, state: "accepted" | "rejected", note: string | null, now: number) {
    const r = this.rows.get(id);
    if (!r || r.requestState !== "pending") return false;
    Object.assign(r, { requestState: state, resolvedAt: now, resolvedBy: by, resolveNote: note });
    return true;
  }
  async pendingRequests() {
    return Array.from(this.rows.values()).filter((r) => r.requestState === "pending").map(({ data: _d, ...m }) => ({ ...m })).sort((a, b) => a.id - b.id);
  }
  async claimScan(limit: number, now: number, leaseMs: number) {
    const out: Array<{ id: number; attempts: number }> = [];
    for (const r of Array.from(this.rows.values()).sort((a, b) => a.id - b.id)) {
      if (out.length >= limit) break;
      if (r.scanStatus !== "pending" || r.withdrawnAt !== null || (r.scanNextAt !== null && r.scanNextAt > now)) continue;
      r.scanNextAt = now + leaseMs;
      r.scanAttempts++;
      out.push({ id: r.id, attempts: r.scanAttempts });
    }
    return out;
  }
  async finishScan(id: number, status: "clean" | "blocked" | "failed", detail: string | null, now: number) {
    const r = this.rows.get(id);
    if (r && r.scanStatus === "pending") Object.assign(r, { scanStatus: status, scanDetail: detail, scannedAt: now, scanNextAt: null });
  }
  async retryScan(id: number, nextAt: number, detail: string) {
    const r = this.rows.get(id);
    if (r && r.scanStatus === "pending") Object.assign(r, { scanNextAt: nextAt, scanDetail: detail });
  }
  async requeueUnscanned() {
    let n = 0;
    for (const r of Array.from(this.rows.values())) {
      if (r.scanStatus === "unscanned" && r.withdrawnAt === null) {
        Object.assign(r, { scanStatus: "pending", scanAttempts: 0, scanNextAt: null, scanDetail: null });
        n++;
      }
    }
    return n;
  }
  async requeueScan(id: number) {
    const r = this.rows.get(id);
    if (!r || r.scanStatus !== "failed" || r.withdrawnAt !== null) return false;
    Object.assign(r, { scanStatus: "pending", scanAttempts: 0, scanNextAt: null, scanDetail: null });
    return true;
  }
  async scanSummary() {
    const rows = Array.from(this.rows.values());
    const pend = rows.filter((r) => r.scanStatus === "pending" && r.withdrawnAt === null);
    return { pending: pend.length, oldestPendingAt: pend.length ? Math.min(...pend.map((r) => r.createdAt)) : null, blocked: rows.filter((r) => r.scanStatus === "blocked").length, failed: rows.filter((r) => r.scanStatus === "failed").length };
  }
  async purgePending(olderThan: number, now: number) {
    let n = 0;
    for (const [id, r] of Array.from(this.rows)) if (r.eventId === null && r.createdAt < olderThan && (r.reservedUntil === null || r.reservedUntil < now)) (this.rows.delete(id), n++);
    return n;
  }
}

const mapMeta = (r: mysql.RowDataPacket): AttachmentMeta => ({
  id: Number(r.id), ticketId: Number(r.ticket_id), tenantId: r.tenant_id, eventId: r.event_id === null ? null : Number(r.event_id), internal: !!r.internal, fileName: r.file_name, mime: r.mime, sizeBytes: Number(r.size_bytes), sha256: r.sha256, uploadedBy: r.uploaded_by, createdAt: Number(r.created_at),
  scanStatus: r.scan_status as ScanStatus, scanDetail: r.scan_detail ?? null, scannedAt: r.scanned_at === null ? null : Number(r.scanned_at), scanAttempts: Number(r.scan_attempts ?? 0), scanNextAt: r.scan_next_at === null || r.scan_next_at === undefined ? null : Number(r.scan_next_at),
  withdrawnAt: r.withdrawn_at === null ? null : Number(r.withdrawn_at), withdrawnBy: r.withdrawn_by ?? null, withdrawReason: r.withdraw_reason ?? null,
  requestState: (r.wreq_state ?? null) as AttachmentMeta["requestState"], requestAt: r.wreq_at === null || r.wreq_at === undefined ? null : Number(r.wreq_at), requestBy: r.wreq_by ?? null, requestReason: r.wreq_reason ?? null,
  resolvedAt: r.wreq_resolved_at === null || r.wreq_resolved_at === undefined ? null : Number(r.wreq_resolved_at), resolvedBy: r.wreq_resolved_by ?? null, resolveNote: r.wreq_note ?? null,
  reservedUntil: r.reserved_until === null ? null : Number(r.reserved_until), reservedBy: r.reserved_by ?? null,
});
const META_COLS = "id, ticket_id, tenant_id, event_id, internal, file_name, mime, size_bytes, sha256, uploaded_by, created_at, scan_status, scan_detail, scanned_at, scan_attempts, scan_next_at, withdrawn_at, withdrawn_by, withdraw_reason, wreq_state, wreq_at, wreq_by, wreq_reason, wreq_resolved_at, wreq_resolved_by, wreq_note, reserved_until, reserved_by";
const marks = (n: number) => Array(n).fill("?").join(",");

export class MysqlAttachmentStore implements AttachmentStore {
  constructor(private pool: mysql.Pool) {}
  async insert(a: Omit<AttachmentMeta, "id">, data: Buffer) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "INSERT INTO support_ticket_attachments (ticket_id, tenant_id, event_id, internal, file_name, mime, size_bytes, sha256, data, uploaded_by, created_at, scan_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [a.ticketId, a.tenantId, a.eventId, a.internal ? 1 : 0, a.fileName, a.mime, a.sizeBytes, a.sha256, data, a.uploadedBy, a.createdAt, a.scanStatus],
    );
    return Number(res.insertId);
  }
  async get(id: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${META_COLS}, data FROM support_ticket_attachments WHERE id = ?`, [id]);
    return rows[0] ? { ...mapMeta(rows[0]), data: rows[0].data ? Buffer.from(rows[0].data) : null } : null;
  }
  async forTicket(ticketId: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${META_COLS} FROM support_ticket_attachments WHERE ticket_id = ? ORDER BY id`, [ticketId]);
    return rows.map(mapMeta);
  }
  // Una sola sentencia: o se reservan TODOS o ninguno. Una purga concurrente (DELETE) y esta reserva (UPDATE) se serializan por el bloqueo de fila.
  async reserve(ticketId: number, ids: number[], actor: string, now: number, until: number, notBefore: number) {
    if (!ids.length) return 0;
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query<mysql.ResultSetHeader>(
        `UPDATE support_ticket_attachments SET reserved_until = ?, reserved_by = ? WHERE ticket_id = ? AND id IN (${marks(ids.length)}) AND event_id IS NULL AND uploaded_by = ? AND created_at >= ? AND withdrawn_at IS NULL AND (reserved_until IS NULL OR reserved_until < ?)`,
        [until, actor, ticketId, ...ids, actor, notBefore, now],
      );
      if (res.affectedRows !== ids.length) {
        await conn.rollback();
        return 0;
      }
      await conn.commit();
      return ids.length;
    } catch (e) {
      await conn.rollback().catch(() => undefined);
      throw e;
    } finally {
      conn.release();
    }
  }
  async release(ids: number[], actor: string) {
    if (!ids.length) return;
    await this.pool.query(`UPDATE support_ticket_attachments SET reserved_until = NULL, reserved_by = NULL WHERE id IN (${marks(ids.length)}) AND event_id IS NULL AND reserved_by = ?`, [...ids, actor]);
  }
  async link(ids: number[], eventId: number, internal: boolean, actor: string) {
    if (!ids.length) return 0;
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      `UPDATE support_ticket_attachments SET event_id = ?, internal = ?, reserved_until = NULL, reserved_by = NULL WHERE id IN (${marks(ids.length)}) AND event_id IS NULL AND reserved_by = ?`,
      [eventId, internal ? 1 : 0, ...ids, actor],
    );
    return res.affectedRows;
  }
  async withdraw(id: number, by: string, reason: string, now: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "UPDATE support_ticket_attachments SET data = NULL, withdrawn_at = ?, withdrawn_by = ?, withdraw_reason = ? WHERE id = ? AND event_id IS NOT NULL AND withdrawn_at IS NULL",
      [now, by.slice(0, 100), reason.slice(0, 500), id],
    );
    return res.affectedRows === 1;
  }
  async requestWithdraw(id: number, by: string, reason: string, now: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "UPDATE support_ticket_attachments SET wreq_state = 'pending', wreq_at = ?, wreq_by = ?, wreq_reason = ?, wreq_resolved_at = NULL, wreq_resolved_by = NULL, wreq_note = NULL WHERE id = ? AND event_id IS NOT NULL AND withdrawn_at IS NULL AND (wreq_state IS NULL OR wreq_state <> 'pending')",
      [now, by.slice(0, 100), reason.slice(0, 500), id],
    );
    return res.affectedRows === 1;
  }
  async resolveRequest(id: number, by: string, state: "accepted" | "rejected", note: string | null, now: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "UPDATE support_ticket_attachments SET wreq_state = ?, wreq_resolved_at = ?, wreq_resolved_by = ?, wreq_note = ? WHERE id = ? AND wreq_state = 'pending'",
      [state, now, by.slice(0, 100), note ? note.slice(0, 500) : null, id],
    );
    return res.affectedRows === 1;
  }
  async pendingRequests() {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${META_COLS} FROM support_ticket_attachments WHERE wreq_state = 'pending' ORDER BY id`);
    return rows.map(mapMeta);
  }
  // Reclamo con lease: SKIP LOCKED evita que dos réplicas tomen el mismo archivo
  async claimScan(limit: number, now: number, leaseMs: number) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id, scan_attempts FROM support_ticket_attachments WHERE scan_status = 'pending' AND withdrawn_at IS NULL AND (scan_next_at IS NULL OR scan_next_at <= ?) ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED",
        [now, limit],
      );
      if (rows.length) await conn.query(`UPDATE support_ticket_attachments SET scan_next_at = ?, scan_attempts = scan_attempts + 1 WHERE id IN (${marks(rows.length)})`, [now + leaseMs, ...rows.map((r) => r.id)]);
      await conn.commit();
      return rows.map((r) => ({ id: Number(r.id), attempts: Number(r.scan_attempts) + 1 }));
    } catch (e) {
      await conn.rollback().catch(() => undefined);
      throw e;
    } finally {
      conn.release();
    }
  }
  async finishScan(id: number, status: "clean" | "blocked" | "failed", detail: string | null, now: number) {
    await this.pool.query("UPDATE support_ticket_attachments SET scan_status = ?, scan_detail = ?, scanned_at = ?, scan_next_at = NULL WHERE id = ? AND scan_status = 'pending'", [status, detail, now, id]);
  }
  async retryScan(id: number, nextAt: number, detail: string) {
    await this.pool.query("UPDATE support_ticket_attachments SET scan_next_at = ?, scan_detail = ? WHERE id = ? AND scan_status = 'pending'", [nextAt, detail.slice(0, 200), id]);
  }
  async requeueUnscanned() {
    const [res] = await this.pool.query<mysql.ResultSetHeader>("UPDATE support_ticket_attachments SET scan_status = 'pending', scan_attempts = 0, scan_next_at = NULL, scan_detail = NULL WHERE scan_status = 'unscanned' AND withdrawn_at IS NULL");
    return res.affectedRows;
  }
  async requeueScan(id: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>("UPDATE support_ticket_attachments SET scan_status = 'pending', scan_attempts = 0, scan_next_at = NULL, scan_detail = NULL WHERE id = ? AND scan_status = 'failed' AND withdrawn_at IS NULL", [id]);
    return res.affectedRows === 1;
  }
  async scanSummary() {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      "SELECT SUM(scan_status = 'pending' AND withdrawn_at IS NULL) AS pending, MIN(CASE WHEN scan_status = 'pending' AND withdrawn_at IS NULL THEN created_at END) AS oldest, SUM(scan_status = 'blocked') AS blocked, SUM(scan_status = 'failed') AS failed FROM support_ticket_attachments",
    );
    const r = rows[0] ?? {};
    return { pending: Number(r.pending ?? 0), oldestPendingAt: r.oldest === null || r.oldest === undefined ? null : Number(r.oldest), blocked: Number(r.blocked ?? 0), failed: Number(r.failed ?? 0) };
  }
  async purgePending(olderThan: number, now: number) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>("DELETE FROM support_ticket_attachments WHERE event_id IS NULL AND created_at < ? AND (reserved_until IS NULL OR reserved_until < ?)", [olderThan, now]);
    return res.affectedRows;
  }
}

export interface AttachmentServiceOptions {
  now?: () => number;
  /** Estado inicial de un archivo recién subido. `skipped` solo con el análisis desactivado de forma explícita. */
  initialScan?: ScanStatus | (() => Promise<ScanStatus>);
  /** ¿Está habilitada ahora la descarga de archivos sin analizar? Falla cerrado: sin función o con error, no. */
  unscannedAllowed?: () => Promise<boolean>;
}

export class AttachmentService {
  private now: () => number;
  private initialScan: ScanStatus | (() => Promise<ScanStatus>);
  private unscannedAllowed: () => Promise<boolean>;
  constructor(private store: AttachmentStore, o: AttachmentServiceOptions | (() => number) = {}) {
    const opts = typeof o === "function" ? { now: o } : o;
    this.now = opts.now ?? Date.now;
    this.initialScan = opts.initialScan ?? "pending";
    this.unscannedAllowed = async () => {
      try {
        return (await opts.unscannedAllowed?.()) === true;
      } catch {
        return false;
      }
    };
  }

  /** Estado de un archivo recién subido; si no se puede decidir, cuarentena (`pending`). */
  private async resolveInitialScan(): Promise<ScanStatus> {
    try {
      return typeof this.initialScan === "function" ? await this.initialScan() : this.initialScan;
    } catch {
      return "pending";
    }
  }

  /** Sube un archivo (queda pendiente y solo lo puede adjuntar quien lo subió). El ticket ya está verificado por el llamante. */
  async upload(t: { id: number; tenantId: string }, file: { name: string; data: Buffer }, actor: string): Promise<AttachmentMeta> {
    if (!file.data.length) throw new AttachmentError("invalid_input", "El archivo está vacío");
    if (file.data.length > ATTACHMENT_LIMITS.fileBytes) throw new AttachmentError("too_large", `El archivo supera ${ATTACHMENT_LIMITS.fileBytes / 1024 / 1024} MB`);
    const mime = sniffMime(file.data);
    if (!mime) throw new AttachmentError("unsupported", "Tipo de archivo no admitido: imágenes (PNG, JPG, WebP, GIF), PDF, Word (.docx), Excel (.xlsx), texto y CSV; sin macros ni formatos antiguos");
    const existing = (await this.store.forTicket(t.id)).filter((a) => a.eventId !== null || a.createdAt >= this.now() - ATTACHMENT_LIMITS.pendingTtlMs);
    if (existing.length >= ATTACHMENT_LIMITS.perTicket) throw new AttachmentError("limit", `Un ticket admite hasta ${ATTACHMENT_LIMITS.perTicket} adjuntos`);
    if (existing.reduce((s, a) => s + (a.withdrawnAt === null ? a.sizeBytes : 0), 0) + file.data.length > ATTACHMENT_LIMITS.ticketBytes) throw new AttachmentError("limit", "Se alcanzó el tamaño máximo de adjuntos del ticket");
    const meta: Omit<AttachmentMeta, "id"> = {
      ticketId: t.id, tenantId: t.tenantId, eventId: null, internal: false, fileName: safeFileName(file.name, mime), mime, sizeBytes: file.data.length,
      sha256: crypto.createHash("sha256").update(file.data).digest("hex"), uploadedBy: actor.slice(0, 100), createdAt: this.now(),
      scanStatus: await this.resolveInitialScan(), scanDetail: null, scannedAt: null, scanAttempts: 0, scanNextAt: null, withdrawnAt: null, withdrawnBy: null, withdrawReason: null, requestState: null, requestAt: null, requestBy: null, requestReason: null, resolvedAt: null, resolvedBy: null, resolveNote: null, reservedUntil: null, reservedBy: null,
    };
    return { ...meta, id: await this.store.insert(meta, file.data) };
  }

  /**
   * RESERVA los adjuntos para un envío en curso, ANTES de guardar el mensaje. Es atómica (todos o ninguno) y la purga
   * nunca borra un archivo reservado: la garantía no depende de ningún margen de tiempo. Debe seguirse de `link` (éxito)
   * o `release` (fallo). Un pendiente caducado, ajeno, ya usado o reservado por otro envío se rechaza.
   */
  async reserve(ticketId: number, ids: number[], actor: string): Promise<void> {
    if (ids.length > ATTACHMENT_LIMITS.perMessage) throw new AttachmentError("limit", `Un mensaje admite hasta ${ATTACHMENT_LIMITS.perMessage} adjuntos`);
    if (new Set(ids).size !== ids.length) throw new AttachmentError("invalid_input", "Adjunto repetido");
    const now = this.now();
    const n = await this.store.reserve(ticketId, ids, actor.slice(0, 100), now, now + ATTACHMENT_LIMITS.reserveMs, now - ATTACHMENT_LIMITS.pendingTtlMs);
    if (n === ids.length) return;
    // Para el mensaje al usuario, distinguir «caducado» del resto
    for (const id of ids) {
      const a = await this.store.get(id);
      if (a && a.ticketId === ticketId && a.eventId === null && a.uploadedBy === actor.slice(0, 100) && a.createdAt < now - ATTACHMENT_LIMITS.pendingTtlMs) throw new AttachmentError("expired", `«${a.fileName}» ha caducado: quítalo y vuelve a adjuntarlo (tu texto no se ha perdido)`);
    }
    throw new AttachmentError("not_found", "Adjunto no encontrado, ya usado o en uso");
  }

  async release(ids: number[], actor: string): Promise<void> {
    await this.store.release(ids, actor.slice(0, 100));
  }

  /** Enlaza lo reservado al mensaje ya guardado (hereda su visibilidad). Devuelve cuántos se enlazaron. */
  async link(ids: number[], eventId: number, internal: boolean, actor: string): Promise<number> {
    return this.store.link(ids, eventId, internal, actor.slice(0, 100));
  }

  /** Adjuntos ya enviados con un mensaje (incluidos los retirados, que conservan su rastro). `publicOnly`: solo los de mensajes públicos. */
  async list(ticketId: number, o: { publicOnly?: boolean } = {}): Promise<AttachmentMeta[]> {
    return (await this.store.forTicket(ticketId)).filter((a) => a.eventId !== null && (!o.publicOnly || !a.internal));
  }

  /** Descarga. Un pendiente o un adjunto interno no es descargable por la empresa; uno retirado, por nadie; de otro ticket o empresa, nunca. */
  async open(ticketId: number, id: number, o: { tenantId?: string; publicOnly?: boolean; exceptionalAccess?: boolean; acceptUnscanned?: boolean } = {}): Promise<AttachmentFile & { data: Buffer }> {
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || (o.tenantId && a.tenantId !== o.tenantId) || (o.publicOnly && (a.internal || a.eventId === null))) throw new AttachmentError("not_found", "Adjunto no encontrado");
    if (a.withdrawnAt !== null || !a.data) throw new AttachmentError("withdrawn", "Este archivo fue retirado por el equipo de soporte");
    // Solicitud de retirada pendiente: acceso restringido (el contenido se CONSERVA como evidencia). Solo el acceso
    // excepcional del equipo (permiso específico, motivo y registro, decididos por la ruta) lo abre; la empresa, nunca.
    // Tras esta puerta siguen aplicando las de cuarentena: un archivo pendiente, bloqueado o sin analizar NO se abre.
    if (a.requestState === "pending" && !(o.exceptionalAccess && !o.publicOnly)) throw new AttachmentError("restricted", "Hay una solicitud de retirada pendiente: el acceso está restringido hasta que el equipo la resuelva");
    // CUARENTENA, fail-closed: solo un archivo analizado y limpio (o con el análisis desactivado a propósito) se descarga
    if (a.scanStatus === "pending") throw new AttachmentError("scanning", "El archivo se está analizando: estará disponible en unos instantes");
    if (a.scanStatus === "blocked") throw new AttachmentError("blocked", "El archivo se ha bloqueado por motivos de seguridad");
    if (a.scanStatus === "failed") throw new AttachmentError("scan_failed", "No se ha podido analizar el archivo: el equipo debe revisarlo");
    // SIN ANALIZAR: solo con el modo temporal habilitado Y con el aviso aceptado; si no, no se abre. Nunca se trata como limpio.
    // (`skipped` es el estado heredado de las pruebas con el análisis desactivado: el servidor ya no lo genera.)
    if (a.scanStatus === "unscanned") {
      if (!(await this.unscannedAllowed())) throw new AttachmentError("scanning", "El archivo no ha sido analizado y la descarga de archivos sin analizar no está habilitada");
      if (!o.acceptUnscanned) throw new AttachmentError("unscanned", "Este archivo no ha sido analizado por un antivirus. Confirma que quieres descargarlo");
      return a as AttachmentFile & { data: Buffer };
    }
    if (a.scanStatus !== "clean" && a.scanStatus !== "skipped") throw new AttachmentError("scanning", "El archivo no está disponible");
    return a as AttachmentFile & { data: Buffer };
  }

  /** Retira un adjunto enviado: acceso revocado y contenido borrado al instante; quedan nombre, tamaño, huella, quién, cuándo y por qué. */
  async withdraw(ticketId: number, id: number, by: string, reason: string, o: { tenantId?: string } = {}): Promise<AttachmentMeta> {
    const why = reason.trim();
    if (why.length < 5) throw new AttachmentError("invalid_input", "Indica el motivo de la retirada (mínimo 5 caracteres)");
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || (o.tenantId && a.tenantId !== o.tenantId) || a.eventId === null) throw new AttachmentError("not_found", "Adjunto no encontrado");
    if (a.withdrawnAt !== null) throw new AttachmentError("withdrawn", "Este archivo ya estaba retirado");
    if (!(await this.store.withdraw(id, by, why, this.now()))) throw new AttachmentError("withdrawn", "Este archivo ya estaba retirado");
    if (a.requestState === "pending") await this.store.resolveRequest(id, by, "accepted", null, this.now());
    const { data: _d, ...meta } = (await this.store.get(id))!;
    return meta;
  }

  /** Un adjunto enviado por la propia empresa (no por el equipo) y de una persona de esa empresa. */
  private ownedByCompany(a: AttachmentMeta, tenantId: string) {
    return a.uploadedBy.startsWith(`customer:${tenantId}/`);
  }

  /** La EMPRESA pide retirar un documento suyo enviado por error. Restringe el acceso a la espera; no borra nada. */
  async requestWithdraw(ticketId: number, id: number, by: string, reason: string, o: { tenantId: string }): Promise<AttachmentMeta> {
    const why = reason.trim();
    if (why.length < 5) throw new AttachmentError("invalid_input", "Indica el motivo de la solicitud (mínimo 5 caracteres)");
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || a.tenantId !== o.tenantId || a.eventId === null || a.internal) throw new AttachmentError("not_found", "Adjunto no encontrado");
    if (a.withdrawnAt !== null) throw new AttachmentError("withdrawn", "Este archivo ya estaba retirado");
    if (!this.ownedByCompany(a, o.tenantId)) throw new AttachmentError("invalid_input", "Solo puedes pedir la retirada de documentos que envió tu empresa");
    if (a.requestState === "pending") throw new AttachmentError("invalid_input", "Ya hay una solicitud de retirada pendiente para este archivo");
    if (!(await this.store.requestWithdraw(id, by, why, this.now()))) throw new AttachmentError("invalid_input", "Ya hay una solicitud de retirada pendiente para este archivo");
    const { data: _d, ...meta } = (await this.store.get(id))!;
    return meta;
  }

  /** El EQUIPO acepta (retira el archivo) o rechaza (se restablece el acceso) la solicitud. */
  async resolveRequest(ticketId: number, id: number, by: string, decision: "accept" | "reject", note: string, o: { tenantId?: string } = {}): Promise<AttachmentMeta> {
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || (o.tenantId && a.tenantId !== o.tenantId) || a.eventId === null) throw new AttachmentError("not_found", "Adjunto no encontrado");
    if (a.requestState !== "pending") throw new AttachmentError("invalid_input", "No hay una solicitud pendiente para este archivo");
    const n = note.trim();
    if (decision === "reject" && n.length < 5) throw new AttachmentError("invalid_input", "Indica el motivo del rechazo (mínimo 5 caracteres)");
    // Primero se reclama la resolución (atómica: solo una prospera); el contenido solo se borra si ganó «aceptar»
    if (!(await this.store.resolveRequest(id, by, decision === "accept" ? "accepted" : "rejected", n || null, this.now()))) throw new AttachmentError("invalid_input", "La solicitud ya estaba resuelta");
    if (decision === "accept") await this.store.withdraw(id, by, `Solicitud de la empresa: ${a.requestReason ?? ""}`.slice(0, 500), this.now());
    const { data: _d, ...meta } = (await this.store.get(id))!;
    return meta;
  }

  async pendingRequests(): Promise<AttachmentMeta[]> {
    return this.store.pendingRequests();
  }

  /** Adaptador para la cola genérica de análisis (server/_core/files/scan). */
  scanStore(): ScanStore {
    const s = this.store;
    return {
      claim: (limit, now, lease) => s.claimScan(limit, now, lease),
      read: async (id) => {
        const a = await s.get(id);
        return a && a.withdrawnAt === null ? a.data : null;
      },
      finish: (id, status, detail, now) => s.finishScan(id, status, detail, now),
      retryLater: (id, nextAt, detail) => s.retryScan(id, nextAt, detail),
      summary: async () => s.scanSummary(),
    };
  }

  /** El equipo reintenta el análisis de un archivo que se agotó sin veredicto. */
  async rescan(ticketId: number, id: number, o: { tenantId?: string } = {}): Promise<void> {
    const a = await this.store.get(id);
    if (!a || a.ticketId !== ticketId || (o.tenantId && a.tenantId !== o.tenantId)) throw new AttachmentError("not_found", "Adjunto no encontrado");
    if (!(await this.store.requeueScan(id))) throw new AttachmentError("invalid_input", "Solo se puede reintentar un análisis fallido");
  }

  /** Pasa a cuarentena todo lo subido sin analizar (al activar el antivirus real). */
  async requeueUnscanned(): Promise<number> {
    return this.store.requeueUnscanned();
  }

  async purgePending(): Promise<number> {
    const now = this.now();
    return this.store.purgePending(now - ATTACHMENT_LIMITS.pendingTtlMs, now);
  }
}

/** ¿Está aplicada la migración 0024? Sin ella, los adjuntos no se ofrecen (el resto del soporte sigue igual). */
export async function attachmentsTableReady(pool: Pick<mysql.Pool, "query">): Promise<boolean> {
  return pool.query("SELECT 1 FROM support_ticket_attachments LIMIT 0").then(() => true, () => false);
}
