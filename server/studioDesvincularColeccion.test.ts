// @vitest-environment node
/** ES-039: «Desvincular» conserva las filas de una colección repetible (copia independiente con una tarjeta por fila). */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { buildDef, withDef } from "../shared/studio/components";
import { unlinkAllRefs, type GlobalLookupEntry } from "../shared/studio/globalBlocks";

const card = { ...(createBlock("cta", { title: "Tarjeta", text: "t", buttonLabel: "Ver", buttonUrl: "/x" }) as PageBlock), id: "c1" } as PageBlock;
const master = withDef([card], buildDef([card], [{ name: "Título", type: "text", block: "c1", field: "title", repeat: "r" }], [], [{ id: "r", name: "R", block: "c1", max: 5 }]));
const ref = { id: "x1", type: "global_ref", data: { globalKey: "k", accent: "auto" }, comp: { inst: { rows: { r: [{ titulo: "Uno" }, { titulo: "Dos" }] } } } } as PageBlock;
describe("desvincular con colección", () => {
  it("la copia independiente tiene una tarjeta por fila", () => {
    const e: GlobalLookupEntry = { key: "k", name: "k", status: "published", published: master };
    const { blocks, changed } = unlinkAllRefs([ref], "k", master);
    void e;
    expect(changed).toBe(1);
    expect(blocks.map((b) => (b.data as { title?: string }).title)).toEqual(["Uno", "Dos"]);
  });
});

import { readFileSync } from "node:fs";
describe("ruta unlinkCopy", () => {
  it("su esquema admite las filas de la instancia (si no, zod las descarta y «Desvincular» pierde la colección)", () => {
    const src = readFileSync(new URL("./routers/studioGlobalBlocks.ts", import.meta.url), "utf8");
    const line = src.split(/\r?\n/).find((l) => l.includes("unlinkCopy") === false && l.includes("stateKey") && l.includes("variant")) ?? "";
    expect(line).toContain("rows:");
  });
});
