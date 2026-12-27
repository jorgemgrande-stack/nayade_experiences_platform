/** ES-005: las flechas, el botón de pausa y los indicadores del pase de diapositivas se distinguen sobre fondos claros, oscuros, transparentes y fotográficos. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.resolve(__dirname, "../client/src/components/site/Slideshow.tsx"), "utf8");

describe("contraste de los controles del pase de diapositivas (ES-005)", () => {
  it("flechas y pausa: fondo oscuro suficientemente opaco y anillo claro (legibles sobre foto clara u oscura)", () => {
    const controls = src.match(/rounded-full bg-black\/60 text-white shadow-md ring-1 ring-white\/70/g) ?? [];
    expect(controls).toHaveLength(3);
    expect(src).not.toMatch(/bg-black\/35 text-white backdrop-blur/);
    expect(src).not.toMatch(/bg-black\/40 text-white backdrop-blur/);
  });
  it("indicadores: contorno oscuro para que el blanco se vea sobre fondos claros", () => {
    expect(src).toContain("shadow-[0_0_0_1px_rgba(0,0,0,.45)]");
  });
});
