/**
 * Adjuntos de WhatsApp Business (WA05): tipos, formatos y tamaños que admite la API oficial de WhatsApp Cloud (Meta).
 * Lógica pura, sin red ni BD (la usan el servidor y el panel).
 *
 * Límites oficiales por tipo (Cloud API, «Supported media types»):
 *  - Imagen: JPEG y PNG, hasta 5 MB.
 *  - Audio (incluye notas de voz): AAC, AMR, MP3, M4A y OGG con códec Opus, hasta 16 MB.
 *  - Vídeo: MP4 y 3GPP (H.264 con audio AAC), hasta 16 MB.
 *  - Documento: PDF, Word, Excel, PowerPoint y texto plano, hasta 100 MB.
 * RECEPCIÓN (separada del envío): los vídeos que envía un cliente se aceptan hasta 64 MB (INBOUND_VIDEO_MAX_BYTES); los
 * límites de ENVÍO (META_MEDIA) no cambian. Imágenes, audios y documentos entrantes siguen con su límite de siempre.
 * Además, el almacenamiento de la plataforma tiene su propio techo por fichero (STORAGE_MAX_BYTES): vale el menor.
 * Las pegatinas (sticker) no se descargan: se muestran como marcador de texto.
 * La IA NO lee los adjuntos: en esta fase solo ve el marcador de texto del mensaje.
 */

export const MEDIA_KINDS = ["image", "audio", "video", "document"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

const MB = 1024 * 1024;

export const META_MEDIA: Record<MediaKind, { maxBytes: number; types: readonly string[] }> = {
  image: { maxBytes: 5 * MB, types: ["image/jpeg", "image/png"] },
  audio: { maxBytes: 16 * MB, types: ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"] },
  video: { maxBytes: 16 * MB, types: ["video/mp4", "video/3gpp"] },
  document: {
    maxBytes: 100 * MB,
    types: [
      "application/pdf",
      "application/msword",
      "application/vnd.ms-excel",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/plain",
    ],
  },
};

/** Vídeo entrante: hasta 64 MB (un vídeo HD de menos de un minuto supera los 16 MB del envío). El envío sigue en META_MEDIA. */
export const INBOUND_VIDEO_MAX_BYTES = 64 * MB;

/** Tipos de mensaje entrante con fichero que se descargan (el resto, p. ej. sticker, queda como marcador). */
export function isDownloadableKind(kind: string): kind is MediaKind {
  return (MEDIA_KINDS as readonly string[]).includes(kind);
}

/** Familia (imagen, audio, vídeo, documento) de un tipo de contenido ya detectado; null si WhatsApp no lo admite. */
export function mediaKindOfType(type: string): MediaKind | null {
  for (const k of MEDIA_KINDS) if (META_MEDIA[k].types.includes(type)) return k;
  return null;
}

export type MediaProblem = "empty" | "unsupported_type" | "kind_mismatch" | "too_large";

/**
 * Comprueba un fichero (tipo detectado por su contenido y tamaño) frente a los límites de Meta y del almacenamiento.
 * `expected`: la familia que se espera (en un entrante, la que declara el mensaje; en un saliente, no se indica y se deduce).
 * Devuelve la familia o el problema.
 */
export function checkMedia(o: { type: string; sizeBytes: number; expected?: MediaKind | null; ceilingBytes?: number; /** Límite explícito (recepción): sustituye al de Meta y al techo del almacenamiento. */ limitBytes?: number }): { ok: true; kind: MediaKind; maxBytes: number } | { ok: false; problem: MediaProblem; kind: MediaKind | null; maxBytes: number | null } {
  if (!o.sizeBytes || o.sizeBytes <= 0) return { ok: false, problem: "empty", kind: null, maxBytes: null };
  const kind = mediaKindOfType(o.type);
  if (!kind) return { ok: false, problem: "unsupported_type", kind: null, maxBytes: null };
  if (o.expected && o.expected !== kind) return { ok: false, problem: "kind_mismatch", kind, maxBytes: null };
  const maxBytes = o.limitBytes ?? Math.min(META_MEDIA[kind].maxBytes, o.ceilingBytes ?? Number.POSITIVE_INFINITY);
  if (o.sizeBytes > maxBytes) return { ok: false, problem: "too_large", kind, maxBytes };
  return { ok: true, kind, maxBytes };
}

/** Vista de un adjunto en la bandeja (nunca lleva la clave del almacenamiento ni una URL permanente). */
export interface WaAttachmentView {
  objectId: string;
  messageId: number;
  kind: MediaKind;
  contentType: string;
  sizeBytes: number;
  fileName: string | null;
  /** El navegador puede mostrarlo en línea (imagen, PDF, audio, vídeo) sin riesgo; el resto, solo descarga. */
  previewable: boolean;
}

/** Tipos que el panel reproduce o muestra en línea. El resto se descarga. */
export const PREVIEWABLE_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "application/pdf", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/aac", "video/mp4"]);

export const ATTACHMENT_LINK_TTL_SECONDS = 600;
export const OUTBOUND_CAPTION_MAX = 1024;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
}

// ── Errores de adjuntos ───────────────────────────────────────────────────────

export const MEDIA_ERROR_CODES = ["empty", "unsupported_type", "kind_mismatch", "too_large", "infected", "scan_unavailable", "storage_unavailable", "outside_window", "not_found", "not_configured", "no_file"] as const;
export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[number];

/** Mensajes del servidor (español, estáticos). El panel los traduce con `mediaErrorCode` y el espacio `whatsappMedia.error`. */
export const MEDIA_ERROR_TEXT: Record<MediaErrorCode, string> = {
  empty: "El archivo está vacío.",
  unsupported_type: "WhatsApp no admite este tipo de archivo. Admite imágenes JPEG y PNG, audios, vídeos MP4 o 3GP y documentos PDF, Word, Excel, PowerPoint o de texto.",
  kind_mismatch: "El contenido del archivo no corresponde al tipo indicado.",
  too_large: "El archivo supera el tamaño que admite WhatsApp para ese tipo (imágenes 5 MB, audios y vídeos 16 MB, documentos 100 MB) o el de tu almacenamiento.",
  infected: "El archivo no ha superado el análisis de seguridad y no se ha guardado.",
  scan_unavailable: "No se ha podido analizar el archivo en este momento. Inténtalo de nuevo en unos minutos.",
  storage_unavailable: "El almacenamiento de archivos no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.",
  outside_window: "Han pasado más de 24 horas desde el último mensaje del cliente: solo puedes enviar archivos dentro de esa ventana.",
  not_found: "Ese archivo no existe o ya no está disponible.",
  not_configured: "Conecta antes tu número de WhatsApp Business para enviar archivos.",
  no_file: "Elige un archivo para enviar.",
};

/** Código de un mensaje de error de adjuntos del servidor (para traducirlo en el panel); null si no es uno de ellos. */
export function mediaErrorCode(message: string): MediaErrorCode | null {
  return MEDIA_ERROR_CODES.find((c) => MEDIA_ERROR_TEXT[c] === message) ?? null;
}

/** Códigos con los que el servidor anota en un mensaje entrante por qué su adjunto no se guardó (`error_code`). */
export const MEDIA_NOTE_PREFIX = "media_";
/** Fallos transitorios: el equipo puede pedir de nuevo la descarga (el id del archivo en Meta va en `error_title`). */
export const RETRYABLE_MEDIA_NOTES: ReadonlySet<string> = new Set(["media_download_failed", "media_scan_unavailable", "media_storage_unavailable"]);
