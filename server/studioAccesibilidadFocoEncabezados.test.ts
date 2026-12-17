/** ST-08: el botón del carrito tiene anillo de foco y los planes de precios no saltan de nivel de encabezado. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
const read = (f: string) => fs.readFileSync(path.join(__dirname, "../client/src", f), "utf8");

describe("accesibilidad: foco y encabezados", () => {
  it("el botón del carrito muestra el foco del teclado", () => {
    expect(read("components/CartIcon.tsx")).toContain("focus-visible:ring-2 focus-visible:ring-primary");
  });
  it("el nombre de un plan es h2 salvo que el bloque tenga título que no sea h1 (entonces h3)", () => {
    const s = read("components/site/PageBlocksView.tsx");
    expect(s).toContain('k={`plans.${i}.name`} value={p.name} as={d.title && !first ? "h3" : "h2"}');
  });
});
