/** ST-12: destinos de «Mover a…». */
import { describe, expect, it } from "vitest";
import { moveTargets } from "../shared/studio/moveTargets";
import { moveBlock } from "../shared/studio/tree";
import { createBlock } from "../shared/pageBlocks";
import { createSection } from "../shared/studio/tree";

describe("Mover a…", () => {
  const a = createBlock("heading"), b = createBlock("text"), c = createBlock("cta");
  const sec = createSection();
  const page = [a, b, sec, c] as never[];
  it("ofrece principio, tras cada otro bloque y columnas válidas; no el sitio donde ya está", () => {
    const t = moveTargets(page, b.id);
    const idx = t.filter((x) => x.place.parent === null).map((x) => x.place.index);
    expect(idx).not.toContain(1); // justo antes de sí mismo
    expect(idx).not.toContain(2); // justo después de sí mismo
    expect(idx).toContain(0);
    expect(t.some((x) => x.place.parent === sec.id)).toBe(true);
  });
  it("aplicar un destino lo mueve y conserva todos los bloques", () => {
    const t = moveTargets(page, a.id).find((x) => x.place.parent === null && x.place.index === 4)!;
    const next = moveBlock(page, a.id, t.place);
    expect(next.map((x: any) => x.id)).toEqual([b.id, sec.id, c.id, a.id]);
  });
  it("una sección nunca se ofrece dentro de sí misma", () => {
    expect(moveTargets(page, sec.id).some((x) => x.place.parent === sec.id)).toBe(false);
  });
  it("sin pérdida: mover a una columna conserva el bloque", () => {
    const t = moveTargets(page, c.id).find((x) => x.place.parent === sec.id)!;
    const next = moveBlock(page, c.id, t.place) as any[];
    expect(JSON.stringify(next)).toContain(c.id);
    expect(next.some((x) => x.id === c.id)).toBe(false); // ya no está a nivel de página
  });
});
