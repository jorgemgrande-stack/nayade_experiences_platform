/** Segunda auditoría (20/12): formularios importados activables en modo sencillo, textos que apuntan a donde están los controles, falso conflicto tras importar y «Volver a publicar». */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MODULES } from "../shared/studio/modules";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");

describe("auditoría 2 de Studio", () => {
  it("«Valor fijo» de un campo oculto no es un ajuste avanzado: se ve en modo sencillo", () => {
    const form = MODULES.find((m) => m.type === "form")!;
    const list = form.fields.find((f) => f.kind === "list") as { fields: Array<{ key: string; advanced?: boolean; onlyKinds?: readonly string[] }> };
    const value = list.fields.find((f) => f.key === "value")!;
    expect(value.onlyKinds).toEqual(["hidden"]);
    expect(value.advanced).toBeFalsy();
  });
  it("el inspector ofrece en Comportamiento (modo sencillo) un interruptor para mostrar el bloque, y el aviso de la importación lo nombra", () => {
    const insp = read("client/src/components/admin/studio/Inspector.tsx");
    expect(insp).toMatch(/part === "behavior" && !pro[\s\S]{0,200}Visibilidad/);
    expect(insp).toContain("Mostrar este bloque en la web");
    expect(read("shared/studio/htmlImport.ts")).toContain("«Mostrar este bloque en la web» de la pestaña Comportamiento");
  });
  it("los textos no remiten a Comportamiento para controles que están en Avanzado", () => {
    expect(read("shared/studio/modules.ts")).not.toContain("Comportamiento › Mostrar desde");
    expect(read("shared/studio/modules.ts")).toContain("Avanzado › Vigencia programada");
  });
  it("importar una sección usa el token del editor y lo adopta (sin falso conflicto en el siguiente autoguardado)", () => {
    const page = read("client/src/pages/admin/studio/StudioPage.tsx");
    expect(page).toMatch(/importDraft\.mutateAsync\(\{ slug: slug \?\? "", blocks: merged, baseToken: doc\.snapshot\(\)\.token \}\)/);
    expect(page).toContain("doc.markSaved(true, saved.token)");
  });
  it("el botón distingue Publicar de Volver a publicar", () => {
    const page = read("client/src/pages/admin/studio/StudioPage.tsx");
    expect(page).toContain('isPublished ? tx("Volver a publicar") : tx("Publicar")');
  });
  it("importar una página no deja una página a medias si falla el guardado del contenido", () => {
    const r = read("server/routers.ts");
    expect(r).toMatch(/await deleteSitePage\(input\.slug\)\.catch/);
  });
});
