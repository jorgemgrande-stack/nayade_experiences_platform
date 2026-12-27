/** ST-08: botón de la cabecera «Automático» solo en el alta real de empresas nuevas; nunca en las existentes ni pisando elecciones. */
import { describe, expect, it, vi } from "vitest";

const queries: Array<{ sql: string; args: unknown[] }> = [];
vi.mock("mysql2/promise", () => {
  const conn = { query: async (sql: string, args: unknown[] = []) => { queries.push({ sql, args }); return [[], []]; }, end: async () => undefined };
  return { default: { createConnection: async () => conn }, createConnection: async () => conn };
});

import { CORE_DEFAULT_SETTINGS, MysqlTenantSeeder, NEW_TENANT_THEME_DEFAULTS } from "./_core/provisioning/mysqlAdapters";
import { HEADER_CTA_TEXTS, buildTheme } from "./_core/theme";

describe("cabecera: texto del botón en altas nuevas", () => {
  it("el alta nueva siembra «auto» con INSERT IGNORE (no pisa una elección que ya exista)", async () => {
    queries.length = 0;
    await new MysqlTenantSeeder().seedBranding("mysql://x", { brand_name: "Nueva" });
    const q = queries.find((x) => x.args.includes("site_header_cta_text"));
    expect(q).toBeDefined();
    expect(q!.sql).toMatch(/^INSERT IGNORE INTO system_settings/);
    expect(q!.sql).not.toMatch(/ON DUPLICATE/i);
    expect(q!.args).toContain("auto");
    expect(q!.sql).toContain("'theme'");
  });
  it("es solo del alta: no está en la lista de ajustes que se rellenan en empresas existentes", () => {
    expect(CORE_DEFAULT_SETTINGS.some((s) => s.key === "site_header_cta_text")).toBe(false);
    expect(Object.keys(NEW_TENANT_THEME_DEFAULTS)).toEqual(["site_header_cta_text"]);
    expect((HEADER_CTA_TEXTS as readonly string[]).includes(NEW_TENANT_THEME_DEFAULTS.site_header_cta_text.value)).toBe(true);
  });
  it("una empresa existente sin ese valor sigue en «Sin cambios»; una elección explícita se respeta", () => {
    const theme = (v: Record<string, string>) => buildTheme((k) => v[k], { multi: true }).header.ctaText;
    expect(theme({})).toBe("keep");
    expect(theme({ site_header_cta_text: "dark" })).toBe("dark");
    expect(theme({ site_header_cta_text: "auto" })).toBe("auto");
  });
});
