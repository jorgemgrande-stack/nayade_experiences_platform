/**
 * ST-13 (acotado): el panel izquierdo de Studio (Añadir / Estructura / Sitio) sigue el patrón de pestañas WAI-ARIA:
 * una parada de tabulador, flechas/Inicio/Fin, y cada pestaña ligada a su panel. El comportamiento real se comprueba en
 * navegador con `scratch-ui/teclado-pestanas.cjs` (evidencia antes/después); aquí se fija el marcado que lo hace posible.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../client/src/components/admin/studio/LeftPanel.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("panel izquierdo de Studio: pestañas accesibles por teclado", () => {
  it("cada pestaña tiene id, aria-controls al panel y tabIndex itinerante (solo la activa es parada de tabulador)", () => {
    expect(src).toContain("id={tabId(t.key)}");
    expect(src).toContain("aria-controls={panelId(t.key)}");
    expect(src).toContain("tabIndex={props.tab === t.key ? 0 : -1}");
  });
  it("las flechas, Inicio y Fin mueven el foco y activan la pestaña, dando la vuelta en los extremos", () => {
    for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) expect(src).toContain(`"${k}"`);
    expect(src).toContain("(i + 1) % tabs.length");
    expect(src).toContain("(i - 1 + tabs.length) % tabs.length");
    expect(src).toMatch(/props\.onTab\(tabs\[to\]\.key\);\s*document\.getElementById\(tabId\(tabs\[to\]\.key\)\)\?\.focus\(\)/);
    expect(src).toContain("onKeyDown={(e) => moveTab(e, i)}");
  });
  it("hay un role=tabpanel por pestaña, ligado a ella (aria-labelledby) y oculto cuando no es la activa", () => {
    for (const k of ["add", "structure", "site"]) {
      expect(src, k).toContain(`role="tabpanel" id={panelId("${k}")} aria-labelledby={tabId("${k}")} hidden={props.tab !== "${k}"}`);
    }
  });
  it("los identificadores de pestaña y panel son únicos y distintos", () => {
    expect(src).toContain("`studio-left-tab-${k}`");
    expect(src).toContain("`studio-left-panel-${k}`");
  });
});
