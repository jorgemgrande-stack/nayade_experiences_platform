/** CAP-20: «Mis diseños» (copia independiente) sigue siendo un concepto distinto, intacto y sin tocar los globales. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SAVED_BLOCKS_MAX } from "./pageBuilderDb";
import { unlinkedCopy, replaceWithRef, GLOBAL_LIMITS } from "../shared/studio/globalBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

describe("compatibilidad con «Mis diseños»", () => {
  it("el límite y el almacén de Mis diseños no cambian (JSON en system_settings, 20)", () => {
    expect(SAVED_BLOCKS_MAX).toBe(20);
    const src = readFileSync(new URL("./pageBuilderDb.ts", import.meta.url), "utf8");
    expect(src).toMatch(/export async function saveReusableBlock/);
    expect(src).toMatch(/system_settings|systemSettings|SAVED_BLOCKS_KEY/);
    expect(GLOBAL_LIMITS.perCompany).toBeGreaterThan(SAVED_BLOCKS_MAX);
  });

  it("una copia desvinculada es un bloque normal que Mis diseños puede guardar (sin referencia)", () => {
    const ref = { id: "r", type: "global_ref", data: { globalKey: "k", accent: "auto" } } as never;
    const copy = unlinkedCopy(ref, [{ id: "x", type: "text", data: { title: "A", html: "<p>A</p>", align: "left" } } as never]);
    const norm = normalizeBlocks(copy as never);
    expect(norm.map((b) => b.type)).toEqual(["text"]);
    expect(JSON.stringify(norm)).not.toContain("global_ref");
  });

  it("convertir a global sustituye por una referencia, no duplica el contenido en la página", () => {
    const blocks = [{ id: "a", type: "text", data: { title: "A", html: "<p>A</p>", align: "left" } }, { id: "b", type: "text", data: { title: "B", html: "<p>B</p>", align: "left" } }] as never[];
    const out = replaceWithRef(blocks, ["a"], "mi-global") as Array<{ type: string }>;
    expect(out.map((b) => b.type)).toEqual(["global_ref", "text"]);
  });
});
