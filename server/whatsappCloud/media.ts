/**
 * Adjuntos de WhatsApp Business (WA05): recepción, envío, almacenamiento seguro y entrega firmada.
 *
 *  - Recepción: el webhook solo trae el id del archivo en Meta. Se pide su dirección con la clave DE LA EMPRESA, se descarga
 *    (solo https y solo servidores de Meta), se comprueba el tipo POR EL CONTENIDO y el tamaño con los límites oficiales por
 *    familia, se analiza con el antivirus (ClamAV) si está configurado (fail-closed: un archivo no limpio no se guarda) y se
 *    guarda en el almacenamiento de objetos de la empresa (categoría privada `whatsapp-media`, clave con su prefijo).
 *    El archivo queda asociado al mensaje (propietario `whatsapp_message`) y, por él, a la conversación y al cliente.
 *  - Envío: el equipo adjunta un archivo; se valida igual, se guarda, se sube al número de la empresa y se envía el medio.
 *  - Entrega: nunca hay URL pública. El panel pide un enlace firmado de pocos minutos tras comprobar sesión, permiso y que el
 *    archivo es de un mensaje de ESA conversación.
 *  - La IA NO lee los adjuntos: nada de este módulo se conecta a la IA y los mensajes con adjunto solo aportan su marcador.
 *
 * Sin migración: la asociación mensaje↔archivo es `stored_objects.owner_type/owner_id`; los fallos de descarga se anotan en
 * `error_code`/`error_title` del mensaje entrante.
 */
import crypto from "node:crypto";
import { detectContentType } from "../_core/files/contentType";
import { FileValidationError, StorageUnavailableError, fileService, maxBytesFromEnv, signedLink } from "../_core/files/service";
import type { PutInput, PutResult } from "../_core/files/service";
import { clamdFromEnv, type FileScanner } from "../_core/files/scan/scanner";
import type { StoredObjectRow } from "../storedObjectsDb";
import { opsLog } from "../_core/ops/log";
import {
  ATTACHMENT_LINK_TTL_SECONDS,
  INBOUND_VIDEO_MAX_BYTES,
  META_MEDIA,
  MEDIA_ERROR_TEXT,
  MEDIA_NOTE_PREFIX,
  PREVIEWABLE_TYPES,
  RETRYABLE_MEDIA_NOTES,
  checkMedia,
  isDownloadableKind,
  type MediaErrorCode,
  type MediaKind,
  type WaAttachmentView,
} from "../../shared/whatsappMedia";
import { GraphError, downloadMedia, getMediaInfo, uploadMedia, sendMedia, type GraphFetch, type WhatsappCredentials } from "./graph";
import type { InboundMedia } from "./webhook";
import type { WaMessage, WhatsappStore } from "./store";

/**
 * Límite de RECEPCIÓN de un adjunto: el vídeo, 64 MB (independiente del techo general STORAGE_MAX_BYTES, que no se toca);
 * el resto, como siempre: el menor entre el de Meta y el techo del almacenamiento.
 */
export function inboundLimitBytes(kind: MediaKind, ceilingBytes: number): number {
  return kind === "video" ? INBOUND_VIDEO_MAX_BYTES : Math.min(ceilingBytes, META_MEDIA[kind].maxBytes);
}

export const WA_MEDIA_OWNER = "whatsapp_message";
export const WA_MEDIA_CATEGORY = "whatsapp-media" as const;

export class MediaError extends Error {
  constructor(readonly code: MediaErrorCode) {
    super(MEDIA_ERROR_TEXT[code]);
    this.name = "MediaError";
  }
}

/** Lo que este módulo necesita del almacenamiento de objetos (inyectable: las pruebas usan memoria y disco temporal). */
export interface MediaFiles {
  put(i: PutInput): Promise<PutResult>;
  listByOwner(ownerType: string, ownerId: string): Promise<StoredObjectRow[]>;
  delete(objectId: string): Promise<boolean>;
  link(objectId: string, ttlSeconds: number): string;
  ceilingBytes(): number;
}

export function defaultMediaFiles(): MediaFiles {
  return {
    put: (i) => fileService().put(i),
    listByOwner: (t, id) => fileService().listByOwner(t, id),
    delete: (id) => fileService().delete(id),
    link: (id, ttl) => signedLink(id, ttl),
    ceilingBytes: maxBytesFromEnv,
  };
}

export interface MediaDeps {
  files: MediaFiles;
  /** Antivirus; null = sin analizador configurado en este entorno (el archivo se guarda y queda constancia en el registro). */
  scanner: FileScanner | null;
  log: (event: string, data?: Record<string, unknown>) => void;
}

export function defaultMediaDeps(): MediaDeps {
  return { files: defaultMediaFiles(), scanner: clamdFromEnv(process.env, { maxBytes: INBOUND_VIDEO_MAX_BYTES, minTimeoutMs: 90_000 }), log: (event, data) => opsLog("info", "WhatsAppMedia", event, data ?? {}) };
}

export type IngestOutcome = "stored" | "duplicate" | "too_large" | "unsupported_type" | "kind_mismatch" | "infected" | "scan_unavailable" | "download_failed" | "integrity" | "storage_unavailable" | "not_configured";

export interface IngestJob {
  messageId: number;
  media: InboundMedia;
}

const sha256hex = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const safeName = (n: string | null | undefined, fallback: string) => (n ?? "").replace(/[\u0000-\u001f\u007f\\/]/g, "_").trim().slice(0, 120) || fallback;

export class WhatsappMedia {
  constructor(private readonly d: MediaDeps) {}

  /** Valida (tipo por contenido, familia y tamaño) y analiza un archivo. Lanza MediaError. Devuelve su tipo y familia. */
  async vet(data: Buffer, o: { declaredType?: string | null; expected?: MediaKind | null; inbound?: boolean }): Promise<{ type: string; kind: MediaKind }> {
    const type = detectContentType(data, o.declaredType);
    const ceilingBytes = this.d.files.ceilingBytes();
    const r = checkMedia({ type, sizeBytes: data.length, expected: o.expected ?? null, ceilingBytes, limitBytes: o.inbound && o.expected ? inboundLimitBytes(o.expected, ceilingBytes) : undefined });
    if (!r.ok) throw new MediaError(r.problem);
    if (this.d.scanner) {
      const v = await this.d.scanner.scan(data);
      if (v.verdict === "infected") throw new MediaError("infected");
      if (v.verdict === "error") throw new MediaError("scan_unavailable");
    } else {
      this.d.log("attachment_unscanned", { reason: "no_scanner" });
    }
    return { type, kind: r.kind };
  }

  private async store(data: Buffer, o: { declaredType?: string | null; fileName: string | null; messageId: number; uploadedBy: number | null; maxBytes?: number }): Promise<PutResult> {
    try {
      return await this.d.files.put({ category: WA_MEDIA_CATEGORY, data, maxBytes: o.maxBytes, declaredType: o.declaredType ?? null, originalName: o.fileName, owner: { type: WA_MEDIA_OWNER, id: o.messageId }, uploadedBy: o.uploadedBy });
    } catch (e) {
      if (e instanceof FileValidationError) throw new MediaError(/tamaño|supera|almacenamiento/i.test(e.message) ? "too_large" : "unsupported_type");
      if (e instanceof StorageUnavailableError) throw new MediaError("storage_unavailable");
      throw e;
    }
  }

  /** Descarga y guarda el adjunto de un mensaje entrante. Nunca lanza: el resultado dice qué pasó (y se anota en el mensaje). */
  async ingest(store: WhatsappStore, fetchImpl: GraphFetch, cr: Pick<WhatsappCredentials, "accessToken"> | null, job: IngestJob): Promise<IngestOutcome> {
    const outcome = await this.ingestInner(fetchImpl, cr, job);
    if (outcome === "stored" || outcome === "duplicate") {
      await store.noteMessage(job.messageId, { code: null, title: null }).catch(() => undefined);
    } else {
      const code = `${MEDIA_NOTE_PREFIX}${outcome}`;
      // Solo se guarda el id del archivo si el fallo es transitorio (permite «Reintentar descarga»)
      await store.noteMessage(job.messageId, { code, title: RETRYABLE_MEDIA_NOTES.has(code) ? job.media.mediaId : null }).catch(() => undefined);
    }
    this.d.log("attachment_ingest", { outcome, kind: job.media.kind });
    return outcome;
  }

  private async ingestInner(fetchImpl: GraphFetch, cr: Pick<WhatsappCredentials, "accessToken"> | null, job: IngestJob): Promise<IngestOutcome> {
    if (!cr?.accessToken) return "not_configured";
    if ((await this.d.files.listByOwner(WA_MEDIA_OWNER, String(job.messageId))).length) return "duplicate";
    const ceiling = this.d.files.ceilingBytes();
    let data: Buffer;
    let mime: string | null = job.media.mime;
    try {
      const info = await getMediaInfo(fetchImpl, cr, job.media.mediaId);
      mime = info.mimeType ?? mime;
      const maxBytes = inboundLimitBytes(job.media.kind, ceiling);
      // Tamaño declarado por Meta: se descarta antes de bajar nada
      if (info.fileSize != null && info.fileSize > maxBytes) return "too_large";
      data = await downloadMedia(fetchImpl, cr, info.url, maxBytes);
      if (info.sha256 && /^[a-f0-9]{64}$/i.test(info.sha256) && info.sha256.toLowerCase() !== sha256hex(data)) return "integrity";
    } catch (e) {
      if (e instanceof GraphError && e.kind === "invalid") return /tamaño/.test(e.message) ? "too_large" : "download_failed";
      return "download_failed";
    }
    try {
      const { type } = await this.vet(data, { declaredType: mime, expected: job.media.kind, inbound: true });
      await this.store(data, { declaredType: type, fileName: job.media.fileName ? safeName(job.media.fileName, "archivo") : null, messageId: job.messageId, uploadedBy: null, maxBytes: job.media.kind === "video" ? INBOUND_VIDEO_MAX_BYTES : undefined });
      return "stored";
    } catch (e) {
      if (e instanceof MediaError) return e.code === "empty" ? "unsupported_type" : (e.code as IngestOutcome);
      this.d.log("attachment_ingest_error", { error: e instanceof Error ? e.name : "error" });
      return "storage_unavailable";
    }
  }

  /** Guarda y envía un archivo del equipo al cliente (el mensaje ya existe, `messageId`). Devuelve el wamid. */
  async sendStored(fetchImpl: GraphFetch, cr: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, o: { to: string; messageId: number; data: Buffer; declaredType: string; kind: MediaKind; fileName: string; caption: string | null; actor: number | null }): Promise<string> {
    await this.store(o.data, { declaredType: o.declaredType, fileName: o.fileName, messageId: o.messageId, uploadedBy: o.actor });
    const mediaId = await uploadMedia(fetchImpl, cr, { data: o.data, contentType: o.declaredType, fileName: o.fileName });
    return sendMedia(fetchImpl, cr, o.to, { kind: o.kind, mediaId, caption: o.caption, fileName: o.fileName });
  }

  /** Adjuntos (vista sin claves ni URL) de una lista de mensajes de UNA conversación. */
  async viewsFor(messages: ReadonlyArray<Pick<WaMessage, "id" | "kind">>): Promise<WaAttachmentView[]> {
    const out: WaAttachmentView[] = [];
    for (const m of messages) {
      if (!isDownloadableKind(m.kind)) continue;
      for (const r of await this.d.files.listByOwner(WA_MEDIA_OWNER, String(m.id))) {
        if (r.status !== "active" || r.bytesRemovedAt) continue;
        out.push({ objectId: r.objectId, messageId: m.id, kind: m.kind, contentType: r.contentType, sizeBytes: r.sizeBytes, fileName: r.originalName, previewable: PREVIEWABLE_TYPES.has(r.contentType) });
      }
    }
    return out;
  }

  /**
   * Enlace firmado de pocos minutos a un adjunto. El archivo debe ser del mensaje indicado Y ese mensaje de la conversación
   * (la comprueba el llamador con la conversación abierta): un id de otro mensaje, conversación o empresa es «no encontrado».
   */
  async link(message: Pick<WaMessage, "id">, objectId: string, now = Date.now()): Promise<{ url: string; expiresAt: string; download: boolean }> {
    const row = (await this.d.files.listByOwner(WA_MEDIA_OWNER, String(message.id))).find((r) => r.objectId === objectId && r.status === "active" && !r.bytesRemovedAt);
    if (!row) throw new MediaError("not_found");
    return { url: this.d.files.link(objectId, ATTACHMENT_LINK_TTL_SECONDS), expiresAt: new Date(now + ATTACHMENT_LINK_TTL_SECONDS * 1000).toISOString(), download: !PREVIEWABLE_TYPES.has(row.contentType) };
  }

  /** Borra los archivos de unos mensajes (eliminación de un contacto o retención). Devuelve cuántos. */
  async purge(messages: ReadonlyArray<Pick<WaMessage, "id" | "kind">>): Promise<number> {
    let n = 0;
    for (const m of messages) for (const r of isDownloadableKind(m.kind) ? await this.d.files.listByOwner(WA_MEDIA_OWNER, String(m.id)) : []) if (await this.d.files.delete(r.objectId)) n++;
    return n;
  }
}
