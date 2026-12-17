import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITE_UI_TEXT } from "../shared/siteUiText";

const blocks = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
const hint = readFileSync("client/src/lib/useCatalogEmptyHint.ts", "utf8");
const retry = readFileSync("client/src/lib/retryKeepFocus.ts", "utf8");
const editions = readFileSync("client/src/components/site/Editions.tsx", "utf8");

describe("Bloque de productos vacío sin mensaje: estable y semántico (ST-10/ST-11)", () => {
  it("hay texto de «cargando» en todos los idiomas de la web", () => {
    for (const loc of Object.keys(SITE_UI_TEXT) as Array<keyof typeof SITE_UI_TEXT>) expect(SITE_UI_TEXT[loc].blockLoading.length, loc).toBeGreaterThan(3);
  });
  it("la carga se anuncia como estado ocupado para lectores, sin texto visible", () => {
    expect(blocks).toContain('aria-busy="true"');
    expect(blocks).toContain('<p role="status" className="sr-only">{ui.blockLoading}</p>');
  });
  it("si el bloque ya se sabe vacío y sin mensaje no reserva esqueleto (ni en el editor)", () => {
    expect(blocks).toMatch(/if \(products\.isLoading && knownEmpty && !ed && !emptyMessage\) return <div role="status"/);
    expect(blocks).toContain("useCatalogEmptyHint(");
  });
  it("la pista solo guarda un 1/0 por bloque y se corrige sola; sin almacenamiento no falla", () => {
    expect(hint).toContain('setItem(PREFIX + key, "1")');
    expect(hint).toContain("removeItem(PREFIX + key)");
    expect(hint.match(/catch/g)?.length).toBeGreaterThanOrEqual(2);
    expect(hint).toContain("if (settled) write(key, empty)");
  });
  it("el mensaje opcional de vacío sigue funcionando igual (sin imponerlo)", () => {
    expect(blocks).toContain('data-testid="bloque-vacio"');
    expect(blocks).toContain("const emptyMessage = (d.emptyText ?? \"\").trim();");
  });
  it("«Reintentar» no deja el foco en <body> cuando la carga sale bien (productos y fechas)", () => {
    expect(blocks).toContain("retryKeepFocus(e.currentTarget, () => products.refetch())");
    expect(editions).toContain("retryKeepFocus(e.currentTarget, () => q.refetch())");
    expect(retry).toContain('closest<HTMLElement>("section")');
    expect(retry).toContain('querySelector<HTMLElement>("main")');
    expect(retry).toContain("if (r.isError) return;");
  });
});
