import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewsUiText } from "../shared/reviewsUiText";

describe("textos de opiniones por idioma", () => {
  it("alemán, inglés y español; sin traducción, español", () => {
    expect(reviewsUiText("de").write).toBe("Bewertung schreiben");
    expect(reviewsUiText("de-DE").emptyTitle).toBe("Noch keine Bewertungen");
    expect(reviewsUiText("en").write).toBe("Write a review");
    expect(reviewsUiText("es").write).toBe("Escribir una opinión");
    expect(reviewsUiText("fr").write).toBe("Escribir una opinión");
    expect(reviewsUiText(undefined).write).toBe("Escribir una opinión");
  });

  it("la ficha de producto pasa el idioma de la página", () => {
    expect(readFileSync("client/src/pages/ProductDetail.tsx", "utf8")).toMatch(/<ReviewSection[^>]*locale=\{site\.locale\}/);
  });

  it("el componente no deja textos fijos en español", () => {
    const src = readFileSync("client/src/components/ReviewSection.tsx", "utf8");
    for (const s of ["Escribir una opinión", "Opiniones de clientes", "Aún no hay opiniones", "Enviar opinión", "Tu valoración", "es-ES"]) expect(src, s).not.toContain(s);
  });
});
