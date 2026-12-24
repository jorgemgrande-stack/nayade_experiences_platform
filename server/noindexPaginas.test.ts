import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isNoindexPath, NOINDEX_PATHS, CONTRIBUTION_PATHS } from "../shared/contributionPaths";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("noindex por página (agradecimiento de aportaciones)", () => {
  it("solo las páginas de agradecimiento, en ambos idiomas, quedan fuera", () => {
    expect([...NOINDEX_PATHS].sort()).toEqual([CONTRIBUTION_PATHS.de.thanks, CONTRIBUTION_PATHS.es.thanks].sort());
    expect(isNoindexPath("/von-herzen-danke")).toBe(true);
    expect(isNoindexPath("/es/gracias-de-corazon")).toBe(true);
    expect(isNoindexPath("/es/gracias-de-corazon/")).toBe(true);
    expect(isNoindexPath("/Von-Herzen-Danke?x=1")).toBe(true);
  });
  it("la landing y el resto de la web siguen indexables", () => {
    for (const p of ["/von-herzen", "/es/desde-el-corazon", "/", "/es", "/retreats", "/von-herzen-danke-2", "/es/gracias-de-corazon/otra"]) expect(isNoindexPath(p)).toBe(false);
  });
  it("el servidor añade meta y cabecera noindex y el sitemap las excluye", () => {
    const vite = read("server/_core/vite.ts");
    expect(vite).toMatch(/isNoindexPath\(pathname\)[\s\S]{0,200}withNoindexMeta\(html\)[\s\S]{0,80}X-Robots-Tag/);
    const sitemap = read("server/sitemapRouter.ts");
    expect(sitemap).toContain("new Set<string>(NOINDEX_PATHS)");
  });
  it("las rutas de vuelta del pago salen de la misma fuente", () => {
    expect(read("server/paymentsConnect/contributionApi.ts")).toContain('from "../../shared/contributionPaths"');
  });
});
