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
