/** CATALOG-01: las tarjetas, fichas y destacados del catálogo muestran los textos completos (sin recortes ni scroll interno). */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIRS = ["client/src/components/connect", "client/src/pages/admin/connect"];
// Fuera del catálogo de fichas: aviso breve de función bloqueada y diapositivas de campaña (altura propia del carrusel)
const ALLOWED = new Set(["LockedFeature.tsx", "Showcase.tsx"]);

describe("CATALOG-01 · descripciones sin recortar", () => {
  it("ningún componente del catálogo usa line-clamp", () => {
    const clipped = DIRS.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.") && !ALLOWED.has(f)).filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes("line-clamp-")));
    expect(clipped).toEqual([]);
  });
});
