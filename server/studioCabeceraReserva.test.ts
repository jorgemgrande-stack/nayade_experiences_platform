/**
 * Elephant Studio (punto 158): la foto lateral de la cabecera dividida reserva su sitio desde la hoja de estilos, sin añadir
 * nada al HTML de las páginas guardadas.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("reserva de la foto lateral de la cabecera", () => {
  it("la regla está en la capa base, con especificidad cero", () => {
    const css = read("client/src/index.css");
    const base = css.slice(css.indexOf("@layer base {"), css.indexOf("@layer utilities {"));
    expect(base).toContain(':where([data-qr-box]) + :where(img[data-qs-frame="0"]) {\n    aspect-ratio: auto 3 / 2;\n  }');
  });
  it("el marcado que selecciona sigue igual: la foto va justo detrás de la caja de texto y sin clases nuevas", () => {
    const view = read("client/src/components/site/PageBlocksView.tsx");
    expect(view).toMatch(/<div data-qr-box className="flex min-w-0 flex-col gap-4">\{content\}<\/div>\n\s*<img \{\.\.\.responsiveImage\(d\.imageUrl, IMAGE_SIZES\.half\)\}[^\n]*data-qs-frame="0"[^\n]*className="h-auto w-full rounded-3xl border border-foreground\/15 object-cover shadow-2xl" \/>/);
  });
});
