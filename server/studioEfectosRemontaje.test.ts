/**
 * ST-22: el motor de efectos prepara los párrafos del texto enriquecido (id, atributos). Si React vuelve a escribir su
 * HTML en cada render, esa preparación se pierde (aria-controls a un id que no existe y el panel no se oculta).
 * Reproducido en navegador; aquí queda la guarda estática: el HTML del texto y del bloque HTML va en un objeto estable.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../client/src/components/site/PageBlocksView.tsx", import.meta.url), "utf8");
const runtime = readFileSync(new URL("../client/src/lib/effects/useEffectsRuntime.ts", import.meta.url), "utf8");

describe("efectos: el HTML con formato no se reescribe en cada render", () => {
  it("Rich y el bloque HTML usan un objeto memorizado", () => {
    expect(src).toMatch(/const inner = useMemo\(\(\) => \(\{ __html: html \}\), \[html\]\)/);
    expect(src).toMatch(/const innerHtml = useMemo\(\(\) => \(\{ __html: html \}\), \[html\]\)/);
    expect(src).not.toMatch(/<div className=\{cls\} dangerouslySetInnerHTML=\{\{/);
  });
  it("el motor se vuelve a montar (con tope) si el contenido se rehízo", () => {
    expect(runtime).toContain("live.intact()");
    expect(runtime).toContain("remounts.current++ < 3");
  });
});
