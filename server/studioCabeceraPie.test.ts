import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STUDIO_DE_PARIDAD } from "../shared/i18n/studioLabels/paridad";
import { footerLayout } from "../shared/footer";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Cabecera y pie: enlaces secundarios editables desde Studio", () => {
  it("los textos nuevos del editor tienen versión alemana", () => {
    const editor = src("client/src/components/admin/studio/SiteChromeEditor.tsx");
    const keys = [...editor.matchAll(/tx\("([^"]+)"/g)].map((m) => m[1]);
    for (const k of ["Ver sus enlaces", "Ocultar sus enlaces", "{n} enlaces dentro", "Todavía no tiene enlaces dentro.", "Añadir enlace aquí dentro", "Se quitarán también sus {n} enlaces."]) {
      expect(keys).toContain(k);
      expect(STUDIO_DE_PARIDAD[k], k).toBeTruthy();
    }
  });

  it("el editor usa un solo camino para los menús (con o sin borrador) y permite hijos", () => {
    const editor = src("client/src/components/admin/studio/SiteChromeEditor.tsx");
    for (const p of ["createMenuItem", "updateMenuItem", "deleteMenuItem", "reorderMenuItems"]) expect(editor).toContain(`trpc.studioChromeDraft.${p}`);
    expect(editor).toMatch(/parentId: m\.id/);
    expect(editor).toMatch(/target: targetFor\(url\)/);
  });

  it("los enlaces del pie llevan su identificador para poder elegirlos en el lienzo", () => {
    const footer = src("client/src/components/TenantTheme.tsx");
    expect((footer.match(/data-menu-item=\{l\.id\}/g) ?? []).length).toBeGreaterThanOrEqual(6);
    expect(src("client/src/pages/admin/studio/StudioCanvas.tsx")).toContain('closest("[data-menu-item]")');
  });

  it("las hojas laterales no encogen su cabecera ni su pie (evita que el texto se solape con el aviso)", () => {
    const sheet = src("client/src/components/ui/sheet.tsx");
    expect(sheet).toMatch(/data-slot="sheet-header"[\s\S]*?shrink-0/);
    expect(sheet).toMatch(/data-slot="sheet-footer"[\s\S]*?shrink-0/);
  });

  it("el pie agrupa en columnas los enlaces secundarios cuyo padre no lleva destino", () => {
    const items = [
      { id: 1, label: "Producto", url: null, parentId: null, sortOrder: 10, isActive: true },
      { id: 2, label: "Agentes", url: "/agentes", parentId: 1, sortOrder: 10, isActive: true },
      { id: 3, label: "Oculto", url: "/x", parentId: 1, sortOrder: 20, isActive: false },
    ] as never;
    const { columns } = footerLayout(items);
    expect(columns).toHaveLength(1);
    expect(columns[0].links.map((l: { id: number }) => l.id)).toEqual([2]);
  });
});
