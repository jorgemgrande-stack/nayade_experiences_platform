// @vitest-environment node
/**
 * Cierre de fidelidad, punto 8: enfocar y salir de un texto (llano o con formato) sin escribir nada no es un cambio. El navegador
 * serializa el HTML a su manera (entidades, <br>, orden de atributos…); comparar eso con lo guardado confirmaba «cambios fantasma»
 * y, al sanear, podía perder formatos. Ahora se compara con la línea base tomada al empezar a editar (el navegador no está en las
 * pruebas de servidor: aquí se fija el contrato en el código; el comportamiento se verifica en el navegador).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../client/src/components/site/PageBlocksView.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const section = (from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

describe("edición sobre la página: sin cambios fantasma", () => {
  for (const [name, from, to] of [
    ["texto llano", "function EditableText(", "function EditableRich(" ] as const,
    ["texto con formato", "function EditableRich(", "Imagen que se cambia desde la página"] as const,
  ]) {
    it(`${name}: toma una línea base al empezar y no confirma si no cambió`, () => {
      const body = section(from, to);
      expect(body).toContain("focusBase");
      expect(body).toContain("focusRaw");
      expect(body).toMatch(/const untouched = next === focusBase\.current && rawRef\.current === focusRaw\.current/);
      expect(body).toMatch(/if \(!untouched && next !== rawRef\.current\) ed\.onText/);
    });
    it(`${name}: volver a enfocar dentro de la misma edición no cambia la línea base`, () => {
      expect(section(from, to)).toMatch(/if \(focusBase\.current === null\)/);
    });
    it(`${name}: Esc y salir reinician la línea base`, () => {
      expect((section(from, to).match(/focusBase\.current = null/g) ?? []).length).toBeGreaterThanOrEqual(2);
    });
  }
});
