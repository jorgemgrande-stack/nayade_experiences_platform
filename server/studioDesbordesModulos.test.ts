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
});
