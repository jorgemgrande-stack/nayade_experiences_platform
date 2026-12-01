import { describe, expect, it } from "vitest";
import { followRenamedLinksWith, type RenamedLinkDeps } from "./renamedLinks";

const deps = (rules: Record<string, string>, existing: string[] = []): RenamedLinkDeps => ({
  redirect: async (path, search) => (rules[path] ? { to: `${rules[path]}${search}` } : null),
  exists: async (path) => existing.includes(path),
});

describe("followRenamedLinksWith", () => {
  const rules = { "/formation": "/ausbildung" };

  it("cambia el enlace de un botón y el de un texto en HTML", async () => {
    const blocks = [{ type: "cta", data: { buttonUrl: "/formation", html: '<p><a href="/formation">x</a></p>' } }];
    expect(await followRenamedLinksWith(blocks, deps(rules))).toEqual([
      { type: "cta", data: { buttonUrl: "/ausbildung", html: '<p><a href="/ausbildung">x</a></p>' } },
    ]);
  });

  it("conserva la consulta y el ancla", async () => {
    expect(await followRenamedLinksWith([{ url: "/formation?a=1#b" }], deps(rules))).toEqual([{ url: "/ausbildung?a=1#b" }]);
  });

  it("no toca una dirección que vuelve a existir, ni externas, ni subrutas, ni lo que no tiene regla", async () => {
    const blocks = [{ url: "/formation" }, { url: "https://example.org/formation" }, { url: "/tienda/formation" }, { url: "/otra" }, { url: "#formation" }];
    expect(await followRenamedLinksWith(blocks, deps(rules, ["/formation"]))).toBe(blocks);
    const rest = blocks.slice(1);
    expect(await followRenamedLinksWith(rest, deps(rules))).toBe(rest);
  });

  it("no modifica los bloques de partida", async () => {
    const blocks = [{ url: "/formation" }];
    await followRenamedLinksWith(blocks, deps(rules));
    expect(blocks).toEqual([{ url: "/formation" }]);
  });
});
