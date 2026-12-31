/**
 * H75-07: publicar, importar, recuperar y descartar usan la misma cola que el autoguardado, para que un guardado en
 * vuelo no provoque el falso «la página ha cambiado en otro sitio», y lo escrito mientras se publica no se da por guardado.
 * Guardas estáticas sobre el editor (la cola en sí se prueba en studioSerialQueue.test.ts).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const hook = read("../client/src/components/admin/studio/useStudioDocument.ts");
const page = read("../client/src/pages/admin/studio/StudioPage.tsx");

describe("operaciones del servidor en la cola de guardado (H75-07)", () => {
  it("publicar manda el documento y el token vigentes, y marca guardado solo lo enviado", () => {
    expect(page).toContain("baseToken: sent.token })).token, sent.revision)");
    expect(page).not.toContain("baseToken: doc.token");
  });
  it("publicar, recuperar, descartar e importar esperan su turno", () => {
    expect(page.split("await doc.exclusive(async () => {").length - 1).toBe(4);
  });
  it("una petición colgada o sin red no deja bloqueado el guardado", () => {
    expect(hook).toContain("withTimeout(task(), EXCLUSIVE_TIMEOUT_MS");
    for (const p of ["publishPage", "publishPageTranslation", "restorePageVersion", "discardPageDraft", "discardPageTranslation"]) expect(page).toContain(`trpc.cms.${p}.useMutation({ networkMode: "always" })`);
  });
  it("publicar no envía la versión de otra sesión que la persona no ha visto", () => {
    expect(page).toContain("if (sent.adopted !== seen) throw");
  });
  it("descartar deja sin efecto el autoguardado que estuviera esperando", () => {
    expect(page).toContain("doc.abandon();\n      });");
  });
  it("lo escrito durante la publicación queda pendiente", () => {
    expect(hook).toContain("savedRevision.current = revision;");
    expect(hook).toContain('setStatus(stateRef.current.revision === revision ? "idle" : "pending")');
  });
  it("la comprobación al volver a la pestaña no se cruza con un guardado en vuelo", () => {
    expect(hook).toContain("await exclusive(async () => {");
  });
});
