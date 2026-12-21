/** ST-07 (ampliación): textos largos sin espacios no desbordan en estadísticas, características y formulario de contacto. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
const s = fs.readFileSync(path.join(__dirname, "../client/src/components/site/PageBlocksView.tsx"), "utf8");
const WRAP = "[overflow-wrap:anywhere]";
describe("módulos con textos largos", () => {
  it("estadísticas: cifra y etiqueta parten palabras largas", () => {
    expect(s).toContain(`<dd className="min-w-0 max-w-full ${WRAP} font-heading text-4xl`);
    expect(s).toContain(`className="mt-2 min-w-0 max-w-full ${WRAP} text-sm text-muted-foreground" placeholder="Qué mide esta cifra"`);
  });
  it("características: título y texto parten palabras largas", () => {
    expect(s).toContain(`as="h3" className="min-w-0 max-w-full ${WRAP} font-heading text-lg font-semibold text-foreground" placeholder="Título"`);
    expect(s).toContain(`cn("mt-2 min-w-0 max-w-full ${WRAP} whitespace-pre-line`);
  });
  it("formulario de contacto: el botón puede partir el texto", () => {
    expect(s).toContain(`className="h-auto max-w-full whitespace-normal py-2 ${WRAP}"`);
  });
  it("planes de precios y newsletter (hallado en QA en alemán a 150 % y 300 % de zoom)", () => {
    expect(s).toContain(`className="min-w-0 max-w-full ${WRAP} font-heading text-lg font-semibold text-foreground" placeholder="Nombre del plan"`);
    expect(s).toContain(`className="mt-1 ${WRAP} text-sm text-muted-foreground" placeholder="Descripción (opcional)"`);
    expect(s).toContain(`className="${WRAP} font-heading text-3xl font-bold leading-tight md:text-4xl" placeholder="Título" />`);
    expect(s).toContain(`"mx-auto mt-4 max-w-xl ${WRAP} text-base md:text-lg"`);
  });
  it("llamada a la acción: título y texto parten palabras largas (300 % de zoom)", () => {
    expect(s).toContain(`className="${WRAP} font-heading text-3xl font-bold leading-tight text-foreground md:text-4xl" placeholder="Título" />`);
  });
  it("ST-07: los títulos de bloque (headingClass) parten palabras largas con «anywhere» en lienzo y web", () => {
    const m = s.match(/function headingClass\(first: boolean\) \{[\s\S]*?\n\}/);
    expect(m).not.toBeNull();
    expect(m![0]).toContain(`min-w-0 max-w-full ${WRAP}`);
    // text, stats, features y pricing usan headingClass en su título; cta lleva la regla propia
    for (const type of ["TextBlock", "StatsBlock", "FeaturesBlock", "PricingBlock"]) {
      const i = s.indexOf(`function ${type}(`);
      expect(i, type).toBeGreaterThan(-1);
      expect(s.slice(i, i + 1500), type).toContain("headingClass(first)");
    }
    const c = s.indexOf("function CtaBlock(");
    expect(s.slice(c, c + 1500)).toContain(WRAP);
  });
  it("red de seguridad:el contenedor de cada bloque rompe palabras que no caben", () => {
    // Tolera el modificador opcional de #1411 («Textos largos») entre la red de seguridad y el margen superior.
    expect(s).toMatch(/const outerCls = cn\("scroll-mt-24 \[overflow-wrap:break-word\]"(, s\.longText === "wrap" && "studio-wrap")?, MARGIN_TOP/);
  });
});

describe("ST-07: botones con etiqueta editable", () => {
  it("la constante BW parte etiquetas largas y conserva el alto base", () => {
    const m = s.match(/const BW = \{[\s\S]*?\n\};/);
    expect(m).not.toBeNull();
    const exact: Record<string, string> = { sm: "min-h-8 max-w-full whitespace-normal py-1", md: "min-h-9 max-w-full whitespace-normal py-1.5", lg: "min-h-10 max-w-full whitespace-normal py-2" };
    for (const k of ["sm", "md", "lg"]) expect(m![0]).toContain(`${k}: "h-auto ${exact[k]} text-center ${WRAP}"`);
  });
  it("todo <Button asChild> de los bloques usa BW (hero, slideshow, cards, cta, pricing y button2, botón, grupo, etc.)", () => {
    const lines = s.split("\n").filter((l) => /<Button (key=\{i\} )?asChild/.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(20);
    for (const l of lines) expect(l, l).toContain("BW.");
  });
  it("el botón de envío del formulario conserva su regla", () => {
    expect(s).toContain(`className="h-auto max-w-full whitespace-normal py-2 ${WRAP}"`);
  });
});
