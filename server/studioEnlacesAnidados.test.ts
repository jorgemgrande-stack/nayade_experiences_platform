/**
 * ST-08: un enlace con un botón dentro es HTML inválido (dos controles interactivos anidados): los lectores de pantalla
 * lo anuncian dos veces y el teclado se detiene en ambos. El renderizador público usa Button asChild + Link.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILES = ["../client/src/components/PublicNav.tsx", "../client/src/components/site/PageBlocksView.tsx", "../client/src/components/TenantTheme.tsx"];

describe("sin botones dentro de enlaces (renderizador público)", () => {
  it.each(FILES)("%s", (rel) => {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    expect(src).not.toMatch(/<(Link|a)\b[^>]*>\s*\n\s*<Button\b(?![^>]*asChild)/);
  });
});
