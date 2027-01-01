import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_TRPC_ROUTES } from "./authGuard";

/** Todo lo que la web publicada consulta como consulta pública (`public.*` o `<router>.public…`) tiene que estar abierto al visitante sin sesión. */
const RAIZ = "client/src";

function fuentes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? (e.name === "admin" ? [] : fuentes(p)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

describe("consultas de la web publicada sin sesión", () => {
  const usadas = new Set(
    fuentes(RAIZ).flatMap((f) => Array.from(readFileSync(f, "utf8").matchAll(/trpc\s*\.\s*(?:(public)\s*\.\s*(\w+)|(\w+)\s*\.\s*(public\w*))\s*\.\s*use(?:Query|Mutation)/g), (m) => `${m[1] ?? m[3]}.${m[2] ?? m[4]}`)),
  );

  it("encuentra las consultas de puntos de ruptura y migas", () => {
    expect(usadas.has("public.getSiteBreakpoints")).toBe(true);
    expect(usadas.has("public.getPageCrumbs")).toBe(true);
  });

  it("encuentra las de colecciones", () => {
    expect(usadas.has("studioCollections.publicEntry")).toBe(true);
    expect(usadas.has("studioCollections.publicListing")).toBe(true);
  });

  it("ninguna queda fuera de la lista pública", () => {
    expect([...usadas].filter((p) => !PUBLIC_TRPC_ROUTES.has(p))).toEqual([]);
  });
});
