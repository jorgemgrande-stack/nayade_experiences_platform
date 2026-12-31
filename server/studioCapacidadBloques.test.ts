// @vitest-environment node
/**
 * Capacidad de una página: hasta PAGE_LIMITS.blocks bloques contando los de dentro de las columnas. La normalización de una
 * página llena sigue siendo rápida y el resultado es estable (ida y vuelta), y un bloque de más se rechaza con un mensaje claro.
 */
import { describe, expect, it } from "vitest";
import { PAGE_LIMITS, createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { countBlocks } from "../shared/studio/tree";

const section = (id: string, inner: PageBlock[]) => ({ ...(createBlock("section", { layout: "1-1", columns: [{ blocks: inner.slice(0, Math.ceil(inner.length / 2)) }, { blocks: inner.slice(Math.ceil(inner.length / 2)) }] }) as PageBlock), id }) as PageBlock;
const text = (i: number) => ({ ...(createBlock("text", { html: `<p>Texto ${i}</p>` }) as PageBlock), id: `t${i}` }) as PageBlock;

describe("capacidad de una página", () => {
  it("el límite admite una composición grande (cientos de bloques)", () => {
    expect(PAGE_LIMITS.blocks).toBeGreaterThanOrEqual(300);
  });
  it("una página con el máximo de bloques, repartidos en secciones, se normaliza rápido y de forma estable", () => {
    const sections = Array.from({ length: 30 }, (_, s) => section(`s${s}`, Array.from({ length: 9 }, (_, i) => text(s * 9 + i))));
    expect(countBlocks(sections)).toBe(30 + 270);
    const t0 = performance.now();
    const once = normalizeBlocks(sections);
    const ms = performance.now() - t0;
    expect(countBlocks(once)).toBe(300);
    expect(ms).toBeLessThan(1500);
    expect(JSON.stringify(normalizeBlocks(once))).toBe(JSON.stringify(once));
  });
  it("un bloque de más se rechaza con el límite en el mensaje", () => {
    const flat = Array.from({ length: PAGE_LIMITS.blocks + 1 }, (_, i) => text(i));
    expect(() => normalizeBlocks(flat)).toThrow(new RegExp(`hasta ${PAGE_LIMITS.blocks} bloques`));
  });
});

import { assertSummaryFits, PageBlocksError, SUMMARY_HTML_MAX_BYTES } from "./_core/pageBlocks";
import { IMPORT_LIMITS } from "../shared/studioImport";

describe("300 bloques: resumen HTML y límites de importación", () => {
  it("el HTML resumido que no cabe en la columna TEXT se rechaza antes de escribir", () => {
    expect(assertSummaryFits("a".repeat(100))).toHaveLength(100);
    expect(() => assertSummaryFits("é".repeat(SUMMARY_HTML_MAX_BYTES))).toThrow(PageBlocksError);
  });
  it("la importación admite los mismos bloques por página que el editor", () => {
    expect(IMPORT_LIMITS.blocksPerPage).toBe(PAGE_LIMITS.blocks);
  });
});
