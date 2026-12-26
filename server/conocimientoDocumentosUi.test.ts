import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOC_STATES, MAX_DOC_BYTES, bufferToBase64, canApprove, docActions, docDisplayState, docExtension, formatBytes, isInternalLevel, validateUpload } from "../client/src/components/admin/conocimiento/documentsLogic";
import { DOCUMENT_STATES } from "./knowledge/documents/types";
import es from "../shared/i18n/locales/es/conocimiento";
import de from "../shared/i18n/locales/de/conocimiento";

const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v as object, `${p}${k}.`) : [`${p}${k}`]));
const src = (f: string) => readFileSync(new URL(`../client/src/${f}`, import.meta.url), "utf8");

describe("conocimiento UI: pestaña Documentos", () => {
  it("los estados coinciden con los del servidor y tienen texto en ES y DE", () => {
    expect([...DOC_STATES]).toEqual([...DOCUMENT_STATES]);
    for (const s of DOC_STATES) {
      expect((es.documents.state as Record<string, string>)[s]).toBeTruthy();
      expect((de.documents.state as Record<string, string>)[s]).toBeTruthy();
    }
  });
  it("paridad ES/DE de claves", () => {
    expect(keys(de).sort()).toEqual(keys(es).sort());
    expect(keys(es).filter((k) => k.startsWith("documents.")).length).toBeGreaterThan(30);
  });
  it("valida la subida: tamaño y tipos", () => {
    expect(validateUpload({ name: "a.pdf", size: 10 })).toBeNull();
    expect(validateUpload({ name: "A.DOCX", size: 10 })).toBeNull();
    expect(validateUpload({ name: "a.exe", size: 10 })).toBe("type");
    expect(validateUpload({ name: "a", size: 10 })).toBe("type");
    expect(validateUpload({ name: "a.txt", size: 0 })).toBe("empty");
    expect(validateUpload({ name: "a.txt", size: MAX_DOC_BYTES + 1 })).toBe("tooLarge");
    expect(docExtension("x.tar.CSV")).toBe("csv");
  });
  it("acciones por estado y nivel obligatorio al aprobar", () => {
    expect(docActions("pending_scan")).toEqual(["process", "revoke"]);
    expect(docActions("pending_review")).toContain("approve");
    expect(docActions("error")).toContain("retry");
    expect(docActions("published")).not.toContain("approve");
    expect(canApprove("")).toBe(false);
    expect(canApprove("public")).toBe(true);
    expect(isInternalLevel("restricted")).toBe(true);
    expect(isInternalLevel("commercial")).toBe(false);
  });
  it("utilidades de formato", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(bufferToBase64(new TextEncoder().encode("hola").buffer as ArrayBuffer)).toBe("aG9sYQ==");
  });
  it("la pestaña está registrada, sin fetch ni colores fijos", () => {
    const page = src("pages/admin/conocimiento/Conocimiento.tsx");
    expect(page).toContain("<DocumentsTab />");
    expect(page).toContain('value="documents"');
    const tab = src("components/admin/conocimiento/DocumentsTab.tsx");
    expect(tab).not.toMatch(/\bfetch\(/);
    expect(tab).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:bg|text|border)-(?:red|green|blue|yellow|gray|slate|amber|orange)-\d{2,3}\b/);
    expect(tab).toContain("confirmAction");
    expect(tab).toContain("trpc.knowledge.documents.");
  });
});

describe("estado visible del análisis", () => {
  it("distingue infectado, análisis fallido y pendiente; ambos idiomas tienen texto", async () => {
    expect(docDisplayState("quarantined", "infectado")).toBe("infected");
    expect(docDisplayState("quarantined", "rechazado_en_revision")).toBe("quarantined");
    expect(docDisplayState("error", "analisis_fallido")).toBe("scan_failed");
    expect(docDisplayState("pending_scan", "antivirus_no_disponible")).toBe("pending_scan");
    for (const k of ["infected", "scan_failed"]) { expect((es as any).documents.state[k]).toBeTruthy(); expect((de as any).documents.state[k]).toBeTruthy(); }
  });
});
