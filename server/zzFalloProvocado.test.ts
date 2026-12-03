/**
 * Prueba de aceptación del despliegue rápido: falla A PROPÓSITO para demostrar que live no recibe el commit.
 * Se retira en el siguiente commit.
 */
import { describe, expect, it } from "vitest";

describe("fallo provocado (aceptación del despliegue rápido)", () => {
  it("esta comprobación obligatoria falla a propósito", () => {
    expect("validación previa").toBe("en verde");
  });
});
