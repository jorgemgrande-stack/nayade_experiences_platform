/** ST-14 (CAP-10): el avance automático de carruseles y presentaciones se puede detener con un botón visible. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (f: string) => fs.readFileSync(path.join(__dirname, "../client/src/components/site", f), "utf8");
describe("carrusel y presentación: detener el avance automático", () => {
  for (const f of ["Carousel.tsx", "Slideshow.tsx"]) {
    it(`${f}: botón de detener/reanudar que prevalece sobre el ratón y el foco, y región viva apagada mientras avanza`, () => {
      const s = read(f);
      expect(s).toContain('const [stopped, setStopped] = useState<boolean | null>(null)');
      expect(s).toMatch(/!autoplay \|\|[^\n]*stopped === true \|\| \(stopped === null && paused\)/);
      expect(s).toContain("Detener el avance automático");
      expect(s).toContain("Reanudar el avance automático");
      expect(s).toContain("aria-pressed={stopped === true}");
      expect(s).toMatch(/aria-live=\{[^}]*"off"[^}]*"polite"/);
    });
  }
});

describe("carrusel: móvil y fuera de vista", () => {
  const s = read("Carousel.tsx");
  it("las flechas se ven también en móvil y con tamaño táctil", () => {
    expect(s).not.toMatch(/aria-label="(Anterior|Siguiente)"[\s\S]{0,40}hidden/);
    expect(s).toContain("h-11 w-11");
    expect(s).not.toContain("hidden h-10 w-10");
  });
  it("no avanza solo fuera de la pantalla", () => {
    expect(s).toContain("IntersectionObserver");
    expect(s).toMatch(/!autoplay \|\| !inView/);
  });
  it("puntos de paginación: zona de toque de 24 px, separación y anillo de foco propio", () => {
    const c = fs.readFileSync(path.join(__dirname, "../client/src/components/site/Carousel.tsx"), "utf8");
    const sl = fs.readFileSync(path.join(__dirname, "../client/src/components/site/Slideshow.tsx"), "utf8");
    for (const src of [c, sl]) {
      expect(src).toContain("before:-inset-2");
      expect(src).toContain("focus-visible:outline-2");
      expect(src).toContain("gap-4\" role=\"tablist\"");
    }
  });
});
