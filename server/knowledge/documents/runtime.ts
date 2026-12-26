/**
 * Ensamblado de la biblioteca documental en el proceso: BD de la empresa en curso + almacenamiento de objetos del Core.
 * El antivirus NO se activa por defecto: sin `KNOWLEDGE_DOCUMENTS_SCAN=clamd` el escáner responde «unavailable» y todo
 * documento queda en `pending_scan` (ni se extrae ni se publica). No se simula ningún antivirus.
 */
import { clamdFromEnv } from "../../_core/files/scan/scanner";
import { TenantDbKnowledgeStore } from "../store";
import { DefaultTextExtractor } from "./extractors";
import { FileScannerAdapter } from "./scannerAdapter";
import { DocumentService } from "./service";
import { CoreFileStore, TenantDbDocumentStore } from "./sqlStore";
import type { DocumentScanner } from "./types";

let svc: DocumentService | null = null;
let override: DocumentScanner | null = null;

function defaultScanner(): DocumentScanner {
  const on = (process.env.KNOWLEDGE_DOCUMENTS_SCAN ?? "").trim().toLowerCase() === "clamd";
  return new FileScannerAdapter(on ? clamdFromEnv() : null);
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
