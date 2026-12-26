import type { FileScanner } from "../../_core/files/scan/scanner";
import type { DocScanVerdict, DocumentScanner } from "./types";

/** Adapta el `FileScanner` genérico (ClamdScanner) al puerto del módulo. Servicio caído → «unavailable» (el documento espera). */
export class FileScannerAdapter implements DocumentScanner {
  constructor(private s: FileScanner | null) {}
  async scan(data: Buffer): Promise<DocScanVerdict> {
    if (!this.s) return { verdict: "unavailable", reason: "sin_antivirus" };
    const h = await this.s.health().catch(() => ({ up: false }));
    if (!h.up) return { verdict: "unavailable", reason: "antivirus_caido" };
    const r = await this.s.scan(data).catch(() => ({ verdict: "error" as const, reason: "excepcion" }));
    return r.verdict === "clean" ? { verdict: "clean" } : r.verdict === "infected" ? { verdict: "infected", signature: r.signature } : { verdict: "error", reason: r.reason };
  }
}
