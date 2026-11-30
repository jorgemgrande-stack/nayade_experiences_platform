import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CANVAS_STALL_MS, canvasStalled, classifyUploadFailure, mediaListState } from "../shared/studio/panelStates";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

describe("estado de la biblioteca multimedia", () => {
  const base = { isError: false, isLoading: false, total: 0, shown: 0, search: "" };
  it("el error gana a la carga", () => expect(mediaListState({ ...base, isError: true, isLoading: true })).toBe("error"));
  it("carga, vacío, sin resultados y lista", () => {
    expect(mediaListState({ ...base, isLoading: true })).toBe("loading");
    expect(mediaListState(base)).toBe("empty");
    expect(mediaListState({ ...base, total: 5, search: "xx" })).toBe("no-results");
    expect(mediaListState({ ...base, total: 5, shown: 2, search: "x" })).toBe("list");
  });
  it("una búsqueda solo con espacios no cuenta como búsqueda", () => expect(mediaListState({ ...base, total: 3, search: "  " })).toBe("empty"));
});

describe("fallos de subida", () => {
  it("clasifica por estado HTTP aunque el cuerpo no sea JSON", () => {
    expect(classifyUploadFailure(413, null).kind).toBe("too-large");
    expect(classifyUploadFailure(415, null).kind).toBe("unsupported");
    expect(classifyUploadFailure(401, null).kind).toBe("session");
    expect(classifyUploadFailure(403, {}).kind).toBe("session");
    expect(classifyUploadFailure(502, null).kind).toBe("unavailable");
    expect(classifyUploadFailure(500, null).kind).toBe("generic");
  });
  it("usa el mensaje del servidor solo si es legible", () => {
    expect(classifyUploadFailure(400, { error: "Formato no admitido" })).toEqual({ kind: "server-message", message: "Formato no admitido" });
    expect(classifyUploadFailure(500, { error: "Error: ECONNREFUSED 10.0.0.1" }).kind).toBe("generic");
    expect(classifyUploadFailure(500, { error: "<html>bad gateway</html>" }).kind).toBe("generic");
    expect(classifyUploadFailure(500, { error: "x".repeat(300) }).kind).toBe("generic");
    expect(classifyUploadFailure(500, { error: 42 }).kind).toBe("generic");
  });
});

describe("lienzo atascado", () => {
  it("solo tras el plazo y sin error ni carga completa", () => {
    expect(canvasStalled({ loaded: false, ready: false, elapsedMs: CANVAS_STALL_MS - 1, hasError: false })).toBe(false);
    expect(canvasStalled({ loaded: false, ready: false, elapsedMs: CANVAS_STALL_MS, hasError: false })).toBe(true);
    expect(canvasStalled({ loaded: true, ready: true, elapsedMs: 99999, hasError: false })).toBe(false);
    expect(canvasStalled({ loaded: false, ready: false, elapsedMs: 99999, hasError: true })).toBe(false);
  });
});

describe("accesibilidad de los estados (comprobaciones de código)", () => {
  it("el aviso de guardado fallido de Studio es role=alert y hay reintento", () => {
    const src = read("client/src/pages/admin/studio/StudioPage.tsx");
    expect(src).toMatch(/role=\{status\.tone === "error" \? "alert" : "status"\}/);
    expect(src).toMatch(/doc\.status === "error" &&[\s\S]{0,500}tx\("Reintentar"\)/);
    expect(src).toContain("retryCanvas");
  });
  it("multimedia: error con reintento, vacío con acción, anuncio de subida y acciones visibles con foco", () => {
    const src = read("client/src/pages/admin/cms/MultimediaManager.tsx");
    expect(src).toContain("onRetry={() => void refetch()}");
    expect(src).toContain("group-focus-within:opacity-100");
    expect(src).toMatch(/role="status" aria-live="polite" className="sr-only"/);
    expect(src).toContain('tx("Subir imagen")');
    expect(src).toContain('tx("Limpiar la búsqueda")');
  });
  it("blog: error de guardado visible como alerta y errores de carga con reintento", () => {
    const src = read("client/src/pages/admin/cms/BlogManager.tsx");
    expect(src).toMatch(/saveFailed && !saving && <p role="alert"/);
    expect(src).toContain("existing.refetch()");
    expect(src).toContain("list.refetch()");
  });
});
