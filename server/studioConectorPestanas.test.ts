import { describe, expect, it } from "vitest";
import { effectiveVecStyle, vectorReadsTabs, type BlockVector } from "../shared/studio/vector";
import { remapToCopy } from "../shared/studio/components";
import type { PageBlock } from "../shared/pageBlocks";

const react = [{ key: "tab:pes1", is: "0", style: { stroke: "primary", width: 4 } }];
const vec: BlockVector = { connectors: [{ id: "c1", from: "a", to: "b", react }] };

describe("conectores que siguen a las pestañas", () => {
  it("la primera pestaña cuenta como activa antes de que nadie pulse", () => {
    expect(effectiveVecStyle({ width: 1 }, react, {}).width).toBe(4);
    expect(effectiveVecStyle({ width: 1 }, react, { "tab:pes1": "1" }).width).toBe(1);
    expect(effectiveVecStyle({ width: 1 }, react, { "tab:pes1": "0" }).width).toBe(4);
  });

  it("las claves que no son de pestañas siguen sin valor de partida", () => {
    expect(effectiveVecStyle({ width: 1 }, [{ key: "seleccion", is: "0", style: { width: 4 } }], {}).width).toBe(1);
  });

  it("basta una línea que lea pestañas para que la página lleve el estado", () => {
    expect(vectorReadsTabs(vec)).toBe(true);
    expect(vectorReadsTabs({ connectors: [{ id: "c1", from: "a", to: "b" }] })).toBe(false);
    expect(vectorReadsTabs(undefined)).toBe(false);
  });

  it("al copiar, la línea de la copia sigue a las pestañas de la copia", () => {
    const tabs = (id: string) => ({ id, type: "tabs", data: { items: [] } }) as unknown as PageBlock;
    const section = (id: string, key: string) => ({ id, type: "section", data: { columns: [{ blocks: [] }] }, vec: { connectors: [{ id: "c1", from: "a", to: "b", react: [{ ...react[0], key }] }] } }) as unknown as PageBlock;
    const copy = remapToCopy([tabs("pes1"), section("s1", "tab:pes1")], [tabs("pes2"), section("s2", "tab:pes1")]);
    expect((copy[1] as { vec?: BlockVector }).vec?.connectors?.[0].react?.[0].key).toBe("tab:pes2");
  });
});
