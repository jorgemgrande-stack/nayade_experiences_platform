import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("BE-35: foco redundante del enlace de componente", () => {
  const src = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
  it("el enlace estirado sale de la tabulación solo si hay un interior con el mismo destino", () => {
    expect(src).toContain("cover.tabIndex = -1");
    expect(src).toContain("a.href === cover.href && reachable(a)");
    expect(src).toContain("getClientRects().length > 0");
    expect(src).toContain('cover.removeAttribute("tabindex")');
  });
  it("el enlace estirado conserva su nombre accesible", () => {
    expect(src).toContain("aria-label={blockLinkName(link, b.data, blockLabel(b.type))}");
  });
});
