import { describe, expect, it } from "vitest";
import { linkProblem } from "../shared/studio/linkAudit";

const pages = [{ slug: "contacto", isPublished: true }, { slug: "nuevo", isPublished: false }];
describe("ES-024 enlaces", () => {
  it("páginas publicadas, anclas, correo, teléfono y portada: bien", () => {
    for (const u of ["/contacto", "/contacto?x=1#a", "#seccion", "mailto:a@b.es", "tel:+34600", "/", "/contacto/"]) expect(linkProblem(u, pages)).toBeNull();
  });
  it("borrador y página inexistente", () => {
    expect(linkProblem("/nuevo", pages)).toBe("draft");
    expect(linkProblem("/contaco", pages)).toBe("unknown");
  });
  it("rutas que no son de Studio no se juzgan", () => {
    for (const u of ["/tienda", "/blog/entrada", "/api/x", "/es/contacto", "/a/b"]) expect(linkProblem(u, pages)).toBeNull();
  });
  it("http sin cifrar y entornos de pruebas", () => {
    expect(linkProblem("http://ejemplo.es", pages)).toBe("insecure");
    expect(linkProblem("https://app-prueba.up.railway.app/x", pages)).toBe("testing");
    expect(linkProblem("https://ejemplo.es", pages)).toBeNull();
    expect(linkProblem("//cdn.x/y", pages)).toBeNull();
  });
});
