/**
 * El cerrojo por página usa GET_LOCK, cuyo nombre no puede pasar de 64 caracteres. Con «base:studio-page:dirección»
 * (la dirección admite 60) el nombre se pasaba y guardar o publicar fallaba con «Error interno». Guarda estática:
 * el nombre va resumido con MD5 y se libera con el mismo nombre.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("./pageBuilderDb.ts", import.meta.url), "utf8");

describe("cerrojo de página: nombre de longitud fija", () => {
  it("el nombre se resume con MD5 al tomar y al soltar el cerrojo", () => {
    expect(src).toContain('GET_LOCK(MD5(CONCAT(DATABASE(), ":studio-page:", ${slug})), 20)');
    expect(src).toContain('RELEASE_LOCK(MD5(CONCAT(DATABASE(), ":studio-page:", ${slug})))');
  });
  it("no queda ningún cerrojo con el nombre sin resumir", () => {
    expect(src).not.toMatch(/GET_LOCK\(CONCAT\(/);
    expect(src).not.toMatch(/RELEASE_LOCK\(CONCAT\(/);
  });
});
