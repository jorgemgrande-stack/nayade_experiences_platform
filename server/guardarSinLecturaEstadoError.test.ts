/**
 * Contrato de presentación: los formularios que sobrescriben un valor no leído muestran PanelError con reintento
 * y no ofrecen Guardar mientras no haya lectura válida (Rules, Bonos, Packs Lego).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("Guardar sin lectura válida", () => {
  it("Rules: el catálogo de ampliaciones muestra PanelError y sin Guardar si falla getExtensionCatalog", () => {
    const src = read("client/src/pages/admin/learning/Rules.tsx");
    expect(src).toContain("{cur.isError ? <div className=\"mt-3\"><PanelError error={cur.error} onRetry={() => cur.refetch()} /></div>");
    expect(src).toContain("{!cur.isError && <div className=\"mt-3 flex justify-end\"><Button size=\"sm\" disabled={!valid || unread || save.isPending}");
    expect(src).toContain("const unread = cur.isError || cur.isLoading;");
  });
  it("Bonos: PanelError en lugar del aviso «todos» y Guardar deshabilitado sin catálogo leído", () => {
    const src = read("client/src/pages/admin/careNet/Bonos.tsx");
    expect(src).toMatch(/catalog\.isError \? \(\s*<PanelError error=\{catalog\.error\} onRetry=\{\(\) => void catalog\.refetch\(\)\} \/>\s*\) : catalog\.data && catalog\.data\.treatments\.length === 0/);
    expect(src).toContain("disabled={upsert.isPending || !catalog.data}");
  });
  it("Packs Lego: PanelError si fallan get/calculatePrice y los tres Guardar del pack dependen de readBlocked", () => {
    const src = read("client/src/pages/admin/products/LegoPacksManager.tsx");
    expect(src).toContain("const readBlocked = editId !== null && (editingPackError || pricingError || !editingPack);");
    expect(src).toMatch(/editId !== null && \(editingPackError \|\| pricingError\) && \(\s*<PanelError/);
    expect(src.split("|| readBlocked}").length - 1).toBe(3);
  });
});
