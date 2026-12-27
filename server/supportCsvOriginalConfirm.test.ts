import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { requestCsvOriginal } from "../client/src/pages/admin/help/csvOriginal";

const PAGE = fs.readFileSync(path.join(__dirname, "../client/src/pages/admin/help/SupportTicketsPage.tsx"), "utf8");

describe("descarga del CSV original con confirmación común", () => {
  it("confirmar: muestra el aviso de riesgo (destructivo) e inicia la descarga una vez", async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const start = vi.fn();
    expect(await requestCsvOriginal("AVISO", "OK", confirm, start)).toBe(true);
    expect(confirm).toHaveBeenCalledWith({ description: "AVISO", confirmLabel: "OK", destructive: true });
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("cancelar, cerrar o Esc: no descarga", async () => {
    const start = vi.fn();
    expect(await requestCsvOriginal("AVISO", "OK", vi.fn().mockResolvedValue(false), start)).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });
  it("no se inicia la descarga antes de que se resuelva la confirmación", async () => {
    let resolve!: (v: boolean) => void;
    const start = vi.fn();
    const p = requestCsvOriginal("AVISO", "OK", () => new Promise<boolean>((r) => { resolve = r; }), start);
    await Promise.resolve();
    expect(start).not.toHaveBeenCalled();
    resolve(true); await p;
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("la pantalla ya no usa diálogos nativos y conserva el aviso del original", () => {
    expect(PAGE).not.toMatch(/(?<![\w.])(?:window\.)?(?:confirm|alert)\(/);
    expect(PAGE).toContain('requestCsvOriginal(t("help.support.csvOriginalWarn"), t("help.support.csvOriginalConfirm"), confirmAction,');
    expect(PAGE).toContain('from "@/components/admin/ConfirmHost"');
  });
  it("la descarga predeterminada sigue siendo la versión segura (sin `original`) y el original solo sale del flujo confirmado", () => {
    // el botón principal del adjunto no pide el original
    expect(PAGE).toMatch(/onClick=\{\(\) => download\.mutate\(\{ id, fileId: a\.id \}\)\}/);
    // el único sitio que pide `original: true` está dentro de la confirmación
    const hits = PAGE.match(/original: true/g) ?? [];
    expect(hits.length).toBe(1);
    expect(PAGE).toMatch(/requestCsvOriginal\(t\("help\.support\.csvOriginalWarn"\), t\("help\.support\.csvOriginalConfirm"\), confirmAction, \(\) => download\.mutate\(\{ id, fileId: a\.id, original: true \}\)\)/);
  });
  it("el texto del aviso existe en ES y DE", () => {
    for (const l of ["es", "de"]) { const h = fs.readFileSync(path.join(__dirname, `../shared/i18n/locales/${l}/help.ts`), "utf8"); expect(h).toContain("csvOriginalWarn"); expect(h).toContain("csvOriginalConfirm"); }
  });
});
