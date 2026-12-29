import { describe, expect, it } from "vitest";
import { MAX_VISIBLE_FAVORITES, moveFavorite, normalizeFavorites, toggleFavorite, visibleFavorites } from "../shared/adminFavorites";
import type { ResolvedSection } from "../shared/adminNav";
import { favoritesKey, readFavorites, writeFavorites } from "./navFavorites";

const item = (href: string, label: string, extra: object = {}) => ({ href, label, icon: "dashboard" as const, roles: [], readOnly: false, ...extra });
const sections: ResolvedSection[] = [
  { id: "negocio", label: "Gestión empresarial", items: [item("/admin/clientes", "Clientes"), item("/admin/facturas", "Facturas")] },
  { id: "p-voice", label: "Elephant Voice", items: [item("/admin/voz", "Llamadas", { pendingSetup: true })] },
];

describe("favoritos del menú", () => {
  it("un favorito guardado no aparece si la pantalla ya no está autorizada, y vuelve si el derecho vuelve", () => {
    const stored = ["/admin/copilot", "/admin/facturas"];
    expect(visibleFavorites(stored, sections).map((f) => f.href)).toEqual(["/admin/facturas"]);
    const restored = [...sections, { id: "ia", label: "IA", items: [item("/admin/copilot", "Elephant Copilot")] }];
    expect(visibleFavorites(stored, restored).map((f) => f.href)).toEqual(stored);
  });

  it("conserva el orden elegido, el contexto y el estado pendiente de configurar", () => {
    expect(visibleFavorites(["/admin/voz", "/admin/clientes"], sections)).toEqual([
      { href: "/admin/voz", label: "Llamadas", context: "Elephant Voice", pendingSetup: true },
      { href: "/admin/clientes", label: "Clientes", context: "Gestión empresarial", pendingSetup: false },
    ]);
  });

  it("añade, quita, respeta el máximo visible y ordena saltando los ocultos", () => {
    expect(toggleFavorite(["/admin/a"], "/admin/b", 1)).toEqual(["/admin/a", "/admin/b"]);
    expect(toggleFavorite(["/admin/a", "/admin/b"], "/admin/a", 2)).toEqual(["/admin/b"]);
    expect(toggleFavorite([], "/admin/b", MAX_VISIBLE_FAVORITES)).toBeNull();
    expect(moveFavorite(["/admin/a", "/admin/oculto", "/admin/b"], "/admin/b", -1, ["/admin/a", "/admin/b"])).toEqual(["/admin/b", "/admin/oculto", "/admin/a"]);
    expect(moveFavorite(["/admin/a", "/admin/b"], "/admin/a", -1, ["/admin/a", "/admin/b"])).toEqual(["/admin/a", "/admin/b"]);
  });

  it("solo admite rutas del panel, sin duplicados", () => {
    expect(normalizeFavorites(["/admin", "/admin", "/admin/x?tab=1", "https://otro.test/admin", "/administrar", "/admin/con espacio", 4])).toEqual(["/admin", "/admin/x?tab=1"]);
    expect(normalizeFavorites("no")).toEqual([]);
  });

  it("guarda una fila por usuario y no rompe sin base de datos", async () => {
    const calls: Array<{ queryChunks?: unknown[] }> = [];
    const db = { execute: async (q: { queryChunks?: unknown[] }) => { calls.push(q); return [[{ value: '["/admin/clientes"]' }]]; } };
    expect(await readFavorites(db as never, 7)).toEqual(["/admin/clientes"]);
    expect(await writeFavorites(db as never, 7, ["/admin/clientes"])).toBe(true);
    for (const q of calls) expect(q.queryChunks).toContain(favoritesKey(7));
    const broken = { execute: async () => { throw new Error("sin conexión"); } };
    expect(await readFavorites(broken as never, 7)).toEqual([]);
    expect(await writeFavorites(broken as never, 7, [])).toBe(false);
  });
});
