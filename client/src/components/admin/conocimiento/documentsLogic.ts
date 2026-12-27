/**
 * Lógica pura de la pestaña «Documentos» (sin React ni alias): estados reales del servidor, validación de subida,
 * acciones disponibles y reglas de aprobación. Se prueba en `server/conocimientoDocumentosUi.test.ts`.
 */
import { EXTERNAL_CHANNELS, type KnowledgeChannel, type KnowledgeLevel } from "../../../../../shared/knowledge";
import type { UiTone } from "./logic";

/** Espejo de `DOCUMENT_STATES` (server/knowledge/documents/types.ts); «revoked» solo por seguridad (la lista no lo devuelve). */
export const DOC_STATES = ["pending_scan", "scanned_clean", "extracting", "pending_review", "published", "quarantined", "error"] as const;
export type DocState = (typeof DOC_STATES)[number];

export const DOC_STATE_TONE: Record<DocState | "revoked", UiTone> = {
  pending_scan: "warning", scanned_clean: "info", extracting: "info", pending_review: "warning", published: "success", quarantined: "danger", error: "danger", revoked: "neutral",
};

export const MAX_DOC_BYTES = 20 * 1024 * 1024;
export const DOC_EXTENSIONS = ["txt", "csv", "docx", "xlsx", "pdf"] as const;
export const DOC_ACCEPT = DOC_EXTENSIONS.map((e) => `.${e}`).join(",");

export function docExtension(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

export type UploadProblem = "empty" | "tooLarge" | "type";
export function validateUpload(f: { name: string; size: number }): UploadProblem | null {
  if (f.size <= 0) return "empty";
  if (f.size > MAX_DOC_BYTES) return "tooLarge";
  if (!(DOC_EXTENSIONS as readonly string[]).includes(docExtension(f.name))) return "type";
  return null;
}

export type DocAction = "preview" | "approve" | "reject" | "revoke" | "retry" | "process" | "versions";

/**
 * Estado visible del análisis. «infected» = cuarentena por antivirus (nunca extraíble); «scan_failed» = el análisis no pudo completarse
 * (el documento NO entra al conocimiento); «pending_scan» = espera a que el antivirus esté disponible.
 */
export type DocDisplayState = DocState | "infected" | "scan_failed";
export function docDisplayState(state: string, reason: string | null): DocDisplayState {
  if (state === "quarantined" && reason === "infectado") return "infected";
  if (state === "error" && reason === "analisis_fallido") return "scan_failed";
  return (DOC_STATES as readonly string[]).includes(state) ? (state as DocState) : "error";
}
export const DOC_DISPLAY_TONE: Record<DocDisplayState, UiTone> = { ...DOC_STATE_TONE, infected: "danger", scan_failed: "danger" };

/** Acciones por estado. «process» (reanalizar) solo mientras espera análisis; «retry» solo con error. */
export function docActions(state: string): DocAction[] {
  switch (state) {
    case "pending_scan": return ["process", "revoke"];
    case "pending_review": return ["preview", "approve", "reject", "revoke"];
    case "error": return ["retry", "revoke"];
    case "published": return ["preview", "revoke"];
    case "revoked": return [];
    default: return ["revoke"];
  }
}

/** Los niveles internal/restricted nunca llegan a asistentes de cara al cliente. */
export const isInternalLevel = (l: KnowledgeLevel | ""): boolean => l === "internal" || l === "restricted";
/** Canales elegibles al aprobar con nivel comercial (solo los externos). */
export const APPROVE_CHANNELS: readonly KnowledgeChannel[] = EXTERNAL_CHANNELS;
export const canApprove = (level: KnowledgeLevel | ""): boolean => level !== "";

/** Tamaño legible. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
export function docKind(name: string): string { return docExtension(name).toUpperCase() || "—"; }

/** Base64 puro (sin prefijo data:) de un ArrayBuffer, por trozos para no desbordar la pila. */
export function bufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, i, i + 0x8000) as number[]);
  return btoa(bin);
}
