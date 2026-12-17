import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = readFileSync("client/src/components/PublicLayout.tsx", "utf8");
const page = readFileSync("client/src/components/TenantTheme.tsx", "utf8");
const css = readFileSync("client/src/index.css", "utf8");

describe("Pie estable mientras carga la página dinámica (ST-11)", () => {
  it("la maqueta marca el estado de carga sin cambiar su estructura", () => {
    expect(layout).toContain('data-page-loading={loading ? "" : undefined}');
    expect(layout).toContain("<PublicFooter />");
    expect(layout).toContain("loading = false");
  });
  it("solo el estado de carga de la página de empresa lo activa", () => {
    expect(page).toMatch(/if \(q\.isLoading\) \{\s+return \(\s+<PublicLayout loading>\s+<Spinner \/>/);
    expect((page.match(/<PublicLayout loading>/g) ?? []).length).toBe(1);
  });
  it("el pie solo se oculta (visibility), no se quita ni se reserva hueco", () => {
    expect(css).toMatch(/\[data-site-root\]\[data-page-loading\] footer \{\s*visibility: hidden;\s*\}/);
    expect(css).not.toMatch(/data-page-loading[^{]*\{[^}]*(display\s*:\s*none|min-height|height)/);
  });
});
