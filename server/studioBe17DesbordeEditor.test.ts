import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { HEADER_CORE_ACTIONS, HEADER_ESSENTIAL_WIDTH, HEADER_TOOL_ORDER, HEADER_TOOL_SPECS, headerActionLabels, planHeaderTools } from "../client/src/lib/studioHeaderFit";

/**
 * BE-17: la barra superior del editor no desborda. jsdom no mide el layout: se prueba la decisión pura (qué queda en línea
 * según el ancho disponible) y el contrato del código (clases que impiden la regresión). La medición real va en
 * e2e/studio-be17-desborde-editor.spec.ts.
 */
const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

const VIEWPORTS = [2560, 2048, 1920, 1680, 1536, 1440, 1366, 1280, 1024];
/** Reserva medida del resto de la barra (izquierda + acciones principales) con etiquetas compactas; el centro recibe el resto */
const RESERVED_AT = (w: number) => (w >= 1200 ? 900 : 760);

describe("BE-17 reparto de la barra superior", () => {
  it("las acciones principales nunca forman parte del reparto (no pueden ir al menú ni quedar fuera)", () => {
    for (const core of HEADER_CORE_ACTIONS) expect((HEADER_TOOL_ORDER as readonly string[]).includes(core)).toBe(false);
  });

  for (const w of VIEWPORTS) {
    for (const zoom of [1, 1.1, 1.25, 1.5]) {
      const css = Math.floor(w / zoom);
      it(`${w} px a ${Math.round(zoom * 100)} % (${css} px CSS): lo que queda en línea cabe y lo demás está en el menú`, () => {
        const available = Math.max(HEADER_ESSENTIAL_WIDTH, css - RESERVED_AT(css));
        const p = planHeaderTools(available);
        const labeledExtra = p.labeled.reduce((s, id) => s + HEADER_TOOL_SPECS[id].label, 0);
        const iconSum = p.inline.reduce((s, id) => s + HEADER_TOOL_SPECS[id].icon, 0);
        expect(HEADER_ESSENTIAL_WIDTH + iconSum + labeledExtra).toBeLessThanOrEqual(available);
        expect(p.used).toBeLessThanOrEqual(available);
        expect(new Set([...p.inline, ...p.menu]).size).toBe(HEADER_TOOL_ORDER.length);
        for (const id of p.inline) expect(p.menu).not.toContain(id);
        // orden estable por prioridad: lo que va al menú es siempre la cola de la lista
        expect(p.inline).toEqual(HEADER_TOOL_ORDER.slice(0, p.inline.length));
      });
    }
  }

  it("más espacio nunca saca herramientas de la línea (monótono) y con mucho espacio caben todas con etiqueta", () => {
    let prev = -1;
    for (let a = 0; a <= 2400; a += 8) {
      const n = planHeaderTools(a).inline.length;
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
    const all = planHeaderTools(2400);
    expect(all.menu).toEqual([]);
    expect(all.labeled.length).toBeGreaterThan(0);
  });

  it("sin sitio todo va al menú sin romper", () => {
    const p = planHeaderTools(0);
    expect(p.inline).toEqual([]);
    expect(p.menu).toEqual([...HEADER_TOOL_ORDER]);
  });

  it("las etiquetas de las acciones principales dependen del ancho de la barra y nunca desaparecen del DOM accesible", () => {
    expect(headerActionLabels(1024).publish).toBe(false);
    expect(headerActionLabels(1280).publish).toBe(true);
    expect(headerActionLabels(1920).saveAndPreview).toBe(true);
    expect(headerActionLabels(1366).saveAndPreview).toBe(false);
  });
});

describe("BE-17 contrato del código", () => {
  const studio = read("client/src/pages/admin/studio/StudioPage.tsx");
  const header = studio.slice(studio.indexOf("<header "), studio.indexOf("</header>"));

  it("la barra mide su ancho real y reserva el grupo de acciones principales con shrink-0", () => {
    expect(header).toContain("ref={headerRef}");
    expect(header).toContain("ref={toolsRef}");
    const group = header.slice(header.indexOf("data-studio-header-actions") - 120);
    expect(group).toMatch(/className="flex shrink-0 items-center[^"]*" data-studio-header-actions/);
    for (const label of ['aria-label={tx("Más opciones")}']) expect(group).toContain(label);
    expect(group).toMatch(/Button\s+size="sm"\s+className="h-9 shrink-0/);
  });

  it("no hay min-w-max en el centro ni scroll horizontal en la barra", () => {
    expect(header).not.toMatch(/min-w-max/);
    expect(header).not.toMatch(/overflow-x-(auto|scroll)/);
  });

  it("las etiquetas de la barra no dependen de breakpoints de la ventana (2xl:, xl:, min-[1800px])", () => {
    expect(header).not.toMatch(/\b2xl:(inline|hidden|flex)/);
    expect(header).not.toMatch(/\bxl:(inline|hidden|flex|not-sr-only)/);
    expect(header).not.toMatch(/min-\[1800px\]/);
  });

  it("las herramientas movidas al menú siguen accesibles desde «Más opciones»", () => {
    for (const id of HEADER_TOOL_ORDER) expect(header).toContain(`inMenu("${id}")`);
  });

  it("el inspector contiene su contenido: min-w-0, texto largo que se parte y fieldset sin min-content", () => {
    const m = studio.match(/data-studio-inspector-scroll className="([^"]+)"/);
    expect(m).not.toBeNull();
    const cls = m![1];
    expect(cls).toContain("min-w-0");
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("[overflow-wrap:anywhere]");
    expect(cls).toContain("[&_fieldset]:min-w-0");
  });

  it("ajustes de página y SEO: fieldsets, direcciones y previsualización contenidos", () => {
    const seo = read("client/src/components/admin/studio/PageSeoSettings.tsx");
    const fieldsets = seo.match(/<fieldset className="[^"]*"/g) ?? [];
    expect(fieldsets.length).toBeGreaterThan(0);
    for (const f of fieldsets) expect(f).toContain("min-w-0");
    const ps = read("client/src/components/admin/studio/PageSettings.tsx");
    expect(ps).toContain("break-all text-xs text-muted-foreground\">{origin}");
    expect(ps).toMatch(/id="ps-slug" className="min-w-0 flex-1"/);
  });

  it("el lienzo ocupa el resto sin ampliar el editor", () => {
    expect(studio).toMatch(/className="relative min-w-0 flex-1 overflow-hidden"/);
    expect(studio).toMatch(/<div className="relative flex min-h-0 w-full min-w-0 flex-1">/);
  });
});
