/** ST-08: los diálogos devuelven el foco al control que los abrió. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
const read = (f: string) => fs.readFileSync(path.join(__dirname, "../client/src", f), "utf8");
describe("retorno del foco al cerrar", () => {
  it("el hook recuerda el control activo al abrir y lo enfoca al cerrar sin pisar a quien ya decidió", () => {
    const s = read("lib/returnFocus.ts");
    expect(s).toContain("document.activeElement");
    expect(s).toContain("e.defaultPrevented");
    expect(s).toContain("el.focus()");
  });
  for (const f of ["dialog.tsx", "alert-dialog.tsx", "sheet.tsx"]) {
    it(`${f} lo usa`, () => {
      const s = read(`components/ui/${f}`);
      expect(s).toContain("useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus })");
      expect(s).toContain("{...focus}");
    });
  }
});
