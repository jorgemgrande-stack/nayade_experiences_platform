/** ES-007: cambiar de página en Studio no puede contaminar contenido, guardar ni publicar la página equivocada. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");

describe("cambio de página seguro (ES-007)", () => {
  const page = read("client/src/pages/admin/studio/StudioPage.tsx");
  it("el editor se remonta por idioma y por página: ni historial, selección, copia local ni respuestas tardías pasan de una página a otra", () => {
    expect(page).toMatch(/<Studio key=\{`\$\{content\.locale\}:\$\{routeSlug \?\? ""\}`\}/);
  });
  it("no se edita, deshace ni publica mientras el documento no está cargado, y la estructura no muestra bloques ajenos", () => {
    expect(page).toContain("const editable = !!page && !missingVersion && doc.loaded;");
    expect(page).toContain("disabled={!doc.loaded || !doc.canUndo || !!viewing}");
    expect(page).toContain("disabled={!doc.loaded || !doc.canRedo || !!viewing}");
    expect(page).toMatch(/const doPublish = async \(\) => \{[\s\S]{0,260}if \(!slug \|\| !doc\.loaded\) return;/);
    expect(page).toContain("blocks={doc.loaded ? blocks : []}");
  });
  it("la respuesta de un guardado de otra página no toca el token ni la revisión guardada de la actual", () => {
    const hook = read("client/src/components/admin/studio/useStudioDocument.ts");
    expect(hook).toMatch(/if \(loadedFor\.current !== target\) return false;\s*\n\s*if \(r\?\.token\) tokenRef\.current = r\.token;/);
  });
  it("el token del servidor está cualificado por la página: dos páginas con la misma revisión no se confunden", () => {
    const db = read("server/pageBuilderDb.ts");
    expect(db).toContain("return `${slug}:${draft?.rev ?? 0}.${versions[0]?.sortOrder ?? 0}`;");
  });
});
