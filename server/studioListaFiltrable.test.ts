import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { applyFilters, cleanAnchorPrefix, filterListModel, filtersFromSearch, foldText, searchWithFilters, slugify } from "../shared/studio/filterList";

const norm = (data: Record<string, unknown>) => normalizeBlocks([{ id: "fl1", type: "filter_list", data }])[0].data as Record<string, any>;
const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ group: `Grupo ${i % 6}`, title: `Elemento ${i}`, text: i === 3 ? "Gestión de pedidos" : "", type: i % 2 ? "Módulo" : "Servicio", mode: i % 3 ? "Incluido" : "Opcional", tags: "a, b", linkUrl: "", linkLabel: "" }));

describe("lista filtrable (CAP-06)", () => {
  it("admite 120 elementos y rechaza el 121; las demás listas siguen en 30", () => {
    expect(norm({ items: mk(120) }).items).toHaveLength(120);
    expect(() => norm({ items: mk(121) })).toThrow();
    expect(() => normalizeBlocks([{ id: "t", type: "timeline", data: { items: Array.from({ length: 31 }, () => ({ title: "x" })) } }])).toThrow();
  });
  it("un bloque sin datos toma los de serie, es idempotente y recorta lo que sobra", () => {
    const out = norm({});
    expect(out.layout).toBe("grid");
    expect(norm(out)).toEqual(out);
    expect(norm({ items: [{ title: "x".repeat(500), group: "g".repeat(200) }] }).items[0].title).toHaveLength(160);
  });
  it("las anclas se limpian y no admiten caracteres raros", () => {
    expect(norm({ anchorPrefix: "Productos-<x>!" }).anchorPrefix).toBe("productos-x");
    expect(cleanAnchorPrefix(42)).toBe("");
  });
  it("búsqueda sin tildes ni mayúsculas, con todas las palabras", () => {
    expect(foldText("  GESTIÓN   de Pedidos ")).toBe("gestion de pedidos");
    const m = filterListModel({ items: mk(62) });
    expect(applyFilters(m, { q: "gestion", type: "", mode: "" }).shown).toBe(1);
    expect(applyFilters(m, { q: "GESTIÓN pedidos", type: "", mode: "" }).shown).toBe(1);
    expect(applyFilters(m, { q: "gestion inexistente", type: "", mode: "" }).shown).toBe(0);
  });
  it("62 elementos en 6 grupos; filtros por tipo y modalidad; contadores coherentes", () => {
    const m = filterListModel({ items: mk(62), anchorPrefix: "productos-" });
    expect(m.groups).toHaveLength(6);
    expect(m.items).toHaveLength(62);
    expect(m.types).toEqual(["Módulo", "Servicio"]);
    const r = applyFilters(m, { q: "", type: "módulo", mode: "" });
    expect(r.shown).toBe(31);
    expect(r.groups.reduce((n, g) => n + g.shown.length, 0)).toBe(r.shown);
    expect(m.groups[0].anchor).toBe("productos-grupo-0");
  });
  it("grupos con el mismo nombre no chocan y el orden es el de aparición", () => {
    const m = filterListModel({ items: [{ group: "Café", title: "a" }, { group: "Cafe!", title: "b" }, { group: "café", title: "c" }] });
    expect(m.groups.map((g) => g.items.length)).toEqual([2, 1]);
    expect(new Set(m.groups.map((g) => g.anchor)).size).toBe(2);
    expect(slugify("Formación en línea")).toBe("formacion-en-linea");
  });
  it("la dirección: se lee con opciones existentes y se escribe conservando otros parámetros", () => {
    const m = filterListModel({ items: mk(10) });
    expect(filtersFromSearch("?tipo=modulo&modalidad=nada&q=hola", m)).toEqual({ q: "hola", type: "Módulo", mode: "" });
    expect(searchWithFilters("?locale=de&q=viejo", { q: "", type: "Servicio", mode: "" })).toBe("?locale=de&tipo=Servicio");
    expect(searchWithFilters("?q=x", { q: "", type: "", mode: "" })).toBe("");
  });
  it("el HTML para buscadores lleva título, grupo de elementos y enlaces", () => {
    const html = blocksToHtml(normalizeBlocks([{ id: "a", type: "filter_list", data: { title: "Catálogo", items: [{ title: "Uno", text: "Texto uno", linkUrl: "/uno", linkLabel: "Ver" }] } }]));
    expect(html).toContain("Catálogo");
    expect(html).toContain("Uno");
    expect(html).toContain("/uno");
  });
  it("la vista no usa colores fijos ni truncate, y respeta el movimiento reducido", () => {
    const src = readFileSync("client/src/components/site/FilterListView.tsx", "utf8").replace(/\r\n/g, "\n");
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\btruncate\b/);
    expect(src).toContain("motion-reduce:transition-none");
    expect(src).toContain('aria-live="polite"');
  });
});
