import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { knownEmptyFrom, parseBlockStates } from "../client/src/lib/blockStates";

describe("el cliente lee el estado de bloques calculado por el servidor (#1429/#1421)", () => {
  it("sin campo o con datos que no cumplen el contrato: sin estados (se comporta como hoy)", () => {
    expect(parseBlockStates(undefined)).toBeNull();
    expect(parseBlockStates("x")).toBeNull();
    expect(parseBlockStates([])).toBeNull();
    expect(parseBlockStates([{ blockId: "", state: "ready" }, { blockId: "a", state: "raro" }, null, 3])).toBeNull();
  });
  it("lee blockId, state y count; recorta el recuento a un entero no negativo", () => {
    const m = parseBlockStates([{ blockId: "a", state: "ready", count: 3.9 }, { blockId: "b", state: "empty" }, { blockId: "c", state: "unavailable", count: -1 }])!;
    expect(m.get("a")).toEqual({ blockId: "a", state: "ready", count: 3 });
    expect(m.get("b")).toEqual({ blockId: "b", state: "empty" });
    expect(m.get("c")).toEqual({ blockId: "c", state: "unavailable" });
  });
  it("el servidor manda sobre la pista local; sin certeza vale la pista", () => {
    expect(knownEmptyFrom({ blockId: "a", state: "empty" }, false)).toBe(true);
    expect(knownEmptyFrom({ blockId: "a", state: "ready", count: 2 }, true)).toBe(false);
    expect(knownEmptyFrom({ blockId: "a", state: "unavailable" }, true)).toBe(true);
    expect(knownEmptyFrom({ blockId: "a", state: "unavailable" }, false)).toBe(false);
    expect(knownEmptyFrom(null, true)).toBe(true);
    expect(knownEmptyFrom(null, false)).toBe(false);
  });
  it("el cliente no inventa disponibilidad: «ready» solo evita reservar un hueco, lo que se pinta lo decide la consulta del bloque", () => {
    const src = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
    expect(src).toContain("const knownEmpty = knownEmptyFrom(serverState, localHint);");
    expect(src).toContain("if (!products.isLoading && !failed && !items.length && !ed && !emptyMessage) return null;");
  });
  it("la página pública pasa el campo aditivo `blockStates` sin tocar el servidor", () => {
    const t = readFileSync("client/src/components/TenantTheme.tsx", "utf8");
    expect(t).toContain("<BlockStatesProvider value={(data as { blockStates?: unknown }).blockStates}>");
  });
});
