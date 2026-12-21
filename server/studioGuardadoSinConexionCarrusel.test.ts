/**
 * Cierre de Studio — dos defectos de funciones existentes:
 *  1. Sin conexión el indicador se quedaba en «Guardando…» para siempre: con el modo de red por defecto de la biblioteca
 *     de consultas la petición se PAUSA hasta que vuelve la red. Ahora el guardado falla al momento, el indicador dice
 *     «Sin conexión: se guardará al volver» y al volver la red se guarda lo pendiente.
 *  2. Carrusel y galerías: «Añadir imagen» crea una ranura vacía que el servidor no guarda (no tiene foto); ahora la
 *     ranura dice por qué no se guarda.
 * Guardas estáticas (el comportamiento en navegador lo cubre e2e/studio-st-lab-guardado.spec.ts).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hook = readFileSync(new URL("../client/src/components/admin/studio/useStudioDocument.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(new URL("../client/src/pages/admin/studio/StudioPage.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const inspector = readFileSync(new URL("../client/src/components/admin/studio/Inspector.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("guardado sin conexión", () => {
  it("las mutaciones de guardado no se pausan sin red", () => {
    expect(hook).toContain('trpc.cms.savePageDraft.useMutation({ networkMode: "always" })');
    expect(hook).toContain('trpc.cms.saveTranslationBlocks.useMutation({ networkMode: "always" })');
  });
  it("al volver la conexión se guarda lo pendiente, salvo que haya un conflicto", () => {
    expect(hook).toContain('window.addEventListener("online", goOnline)');
    expect(hook).toContain('window.addEventListener("offline", goOffline)');
    expect(hook).toMatch(/if \(!conflictRef\.current && stateRef\.current\.revision !== savedRevision\.current\) void saveAgain\.current\(\)/);
    expect(hook).toContain("    offline,\n");
  });
  it("el indicador distingue «sin conexión» de un fallo del servidor", () => {
    expect(page).toContain('doc.offline ? tx("Sin conexión: se guardará al volver") : tx("No se ha guardado")');
  });
});

describe("ranuras vacías de carrusel y galerías", () => {
  const HINT = 'tx("Falta elegir la foto: hasta que la subas, esta imagen no se guarda ni se verá en tu web.")';
  it("las dos listas de imágenes avisan de la ranura sin foto", () => {
    expect(inspector.split(HINT).length - 1).toBe(2);
  });
  it("el servidor sigue sin guardar ranuras sin foto (no se amplía el modelo)", () => {
    const server = readFileSync(new URL("./_core/pageBlocks.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(server).toContain(".filter((i): i is GalleryImage => !!i && !!i.url)");
    expect(server).toContain('return base.url ? base : null;');
  });
});
