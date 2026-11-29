import { describe, expect, it } from "vitest";
import { EXCERPT_MAX, excerptOf, productCardExcerpt } from "../shared/productCardExcerpt";

describe("resumen comercial de la tarjeta de producto", () => {
  it("descripción corta larga: es el cuerpo, sin línea previa", () => {
    const short = "Einzel-Retreat am Atlantik in Zahora: mediale Sitzungen, Seelenweg-Klärung und tägliche Naturzeit.";
    expect(productCardExcerpt(short, "Die Seelenreise ist ein Einzel-Retreat…")).toEqual({ kicker: null, body: short });
  });
  it("línea de categoría + descripción: línea previa y extracto de la descripción cortado en final de frase", () => {
    const desc =
      "Intensive einwöchige Präsenz-Initiation im Oktober 2027; Abschluss und Vertiefung des gesamten Ausbildungswegs. Ort und genaue Daten werden rechtzeitig bekannt gegeben. Weitere Sätze, die nicht mehr in die Karte passen, folgen hier.";
    const out = productCardExcerpt("Quantum Healer Training · Stufe 4.", desc);
    expect(out.kicker).toBe("Quantum Healer Training · Stufe 4.");
    expect(out.body).toBe("Intensive einwöchige Präsenz-Initiation im Oktober 2027; Abschluss und Vertiefung des gesamten Ausbildungswegs. Ort und genaue Daten werden rechtzeitig bekannt gegeben.");
    expect(out.body!.length).toBeLessThanOrEqual(EXCERPT_MAX);
  });
  it("sin descripción: solo la línea corta; sin nada: nulos", () => {
    expect(productCardExcerpt("Retreat und Seelenreise – Sahara.", null)).toEqual({ kicker: "Retreat und Seelenreise – Sahara.", body: null });
    expect(productCardExcerpt("", "")).toEqual({ kicker: null, body: null });
  });
  it("la línea corta no se repite si la descripción empieza igual", () => {
    expect(productCardExcerpt("Naturtag.", "Naturtag in den Bergen: ein Tag in der mystischen Bergwelt Berchtesgadens.")).toEqual({
      kicker: null,
      body: "Naturtag in den Bergen: ein Tag in der mystischen Bergwelt Berchtesgadens.",
    });
  });
  it("extracto: HTML fuera, espacios compactados, corte por palabra con puntos suspensivos", () => {
    const long = "<p>Palabra ".repeat(40) + "</p>";
    const e = excerptOf(long, 60)!;
    expect(e.endsWith("…")).toBe(true);
    expect(e.length).toBeLessThanOrEqual(61);
    expect(e).not.toContain("<");
    expect(excerptOf("Kurz &amp; gut.\n\nZweite Zeile.")).toBe("Kurz & gut. Zweite Zeile.");
  });
});
