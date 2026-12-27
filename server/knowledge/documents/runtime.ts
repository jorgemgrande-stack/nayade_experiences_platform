/**
 * Ensamblado de la biblioteca documental en el proceso: BD de la empresa en curso + almacenamiento de objetos del Core.
 * Sin antivirus configurado (ni `KNOWLEDGE_DOCUMENTS_SCAN=clamd` ni `CLAMD_HOST` del Core) el escáner responde «unavailable» y todo
 * documento queda en `pending_scan` (ni se extrae ni se publica). No se simula ningún antivirus.
 */
import { clamdFromEnv } from "../../_core/files/scan/scanner";
import { DOCUMENT_LIMITS } from "./types";
import { TenantDbKnowledgeStore } from "../store";
import { DefaultTextExtractor } from "./extractors";
import { FileScannerAdapter } from "./scannerAdapter";
import { DocumentService } from "./service";
import { CoreFileStore, TenantDbDocumentStore } from "./sqlStore";
import type { DocumentScanner } from "./types";

let svc: DocumentService | null = null;
let override: DocumentScanner | null = null;

/**
 * Antivirus REAL: reutiliza el cliente clamd (INSTREAM) genérico del Core, fail-closed. Solo se activa con configuración explícita:
 *   KNOWLEDGE_DOCUMENTS_SCAN=clamd  +  CLAMD_HOST (+ CLAMD_PORT, por defecto 3310; CLAMD_TIMEOUT_MS opcional).
 * El servidor clamd debe tener StreamMaxLength >= 20 MB (límite de los documentos). Sin ello, o con cualquier fallo, el documento
 * NO entra al conocimiento. Tope de envío = 20 MB; espera mínima de 60 s para archivos grandes.
 */
export function documentScannerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.KNOWLEDGE_DOCUMENTS_SCAN ?? "").trim().toLowerCase();
  if (v === "clamd") return true;
  if (v === "off" || v === "0" || v === "false" || v === "no") return false;
  // Sin ajuste expreso se reutiliza el antivirus del Core (el mismo CLAMD_HOST de Soporte y WhatsApp): sin variables nuevas por empresa.
  // Sigue siendo fail-closed: si clamd no responde, el documento queda sin verificar y no entra al conocimiento.
  return (env.CLAMD_HOST ?? "").trim() !== "";
}
function defaultScanner(): DocumentScanner {
  return new FileScannerAdapter(documentScannerEnabled() ? clamdFromEnv(process.env, { maxBytes: DOCUMENT_LIMITS.maxBytes, minTimeoutMs: 60_000 }) : null);
}

/** Estado del antivirus para la pantalla (sin simular nada): configurado y respondiendo. */
export async function documentScannerStatus(): Promise<{ configured: boolean; up: boolean }> {
  if (override) return { configured: true, up: true };
  if (!documentScannerEnabled()) return { configured: false, up: false };
  const c = clamdFromEnv(process.env, { maxBytes: DOCUMENT_LIMITS.maxBytes });
  if (!c) return { configured: false, up: false };
  const h = await c.health().catch(() => ({ up: false }));
  return { configured: true, up: h.up };
}

export function documentService(): DocumentService {
  return (svc ??= new DocumentService({
    documents: new TenantDbDocumentStore(),
    files: new CoreFileStore(),
    scanner: { scan: (d) => (override ?? defaultScanner()).scan(d) },
    extractor: new DefaultTextExtractor(),
    knowledge: new TenantDbKnowledgeStore(),
  }));
}

/** Solo pruebas: inyecta un escáner simulado (null = comportamiento por defecto, sin antivirus). */
export function setDocumentScannerForTests(s: DocumentScanner | null): void { override = s; }
