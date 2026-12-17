import { describe, expect, it } from "vitest";
import { DEFAULT_WELCOME, resolveTemplate, type TemplatesJson } from "./newsletter/core";

// Empresas FICTICIAS. Solo funciones puras: no se envía ningún correo ni se lee ninguna empresa real.
// Fija las propiedades que debe conservar cualquier cambio del correo de bienvenida de fábrica.
const SIN_PLANTILLA: TemplatesJson = {};
const SOLO_ASUNTO: TemplatesJson = { welcome: { es: { subject: "Hola desde Acme" } } };
const COMPLETA: TemplatesJson = { welcome: { es: { subject: "Asunto propio", body: "Cuerpo propio\n\nSegundo párrafo" }, de: { subject: "Eigener Betreff", body: "Eigener Text" } } };

describe("plantilla de bienvenida: lo que ya guardó cada empresa manda (propiedades a conservar)", () => {
  it("una plantilla completa propia se respeta íntegra, por idioma", () => {
    const es = resolveTemplate("welcome", "es", COMPLETA);
    expect(es).toEqual({ subject: "Asunto propio", body: "Cuerpo propio\n\nSegundo párrafo" });
    expect(resolveTemplate("welcome", "de", COMPLETA)).toEqual({ subject: "Eigener Betreff", body: "Eigener Text" });
  });
  it("si solo se personaliza un campo, el otro sale de la plantilla de fábrica (por campo)", () => {
    const r = resolveTemplate("welcome", "es", SOLO_ASUNTO);
    expect(r.subject).toBe("Hola desde Acme");
    expect(r.body).toBe(DEFAULT_WELCOME.es.body);
  });
  it("un idioma sin plantilla propia usa el de fábrica de ese idioma", () => {
    expect(resolveTemplate("welcome", "en", COMPLETA)).toEqual(DEFAULT_WELCOME.en);
  });
  it("sin plantilla guardada sale la de fábrica, en los tres idiomas y sin cuerpo vacío", () => {
    for (const l of ["es", "de", "en"] as const) {
      const r = resolveTemplate("welcome", l, SIN_PLANTILLA);
      expect(r).toEqual(DEFAULT_WELCOME[l]);
      expect(r.subject.length).toBeGreaterThan(5);
      expect(r.body.length).toBeGreaterThan(50);
    }
  });
  it("la confirmación de fábrica ya es neutra (modelo a seguir)", () => {
    for (const l of ["es", "de", "en"] as const) expect(JSON.stringify(resolveTemplate("confirm", l, null))).not.toMatch(/Quantum|Soulrise/);
  });
  it.todo("la bienvenida de fábrica no nombra a ninguna marca ajena (pendiente de decisión: ver alternativas A/B/C en el informe)");
});
