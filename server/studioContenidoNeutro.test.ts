/**
 * ST-04: lo que nace al insertar un bloque (textos de ejemplo, plantillas) no puede traer nombres ni textos de un
 * cliente concreto: lo ve cualquier empresa.
 */
import { describe, expect, it } from "vitest";
import { BLOCK_TYPES, createBlock } from "../shared/pageBlocks";

const CLIENTES = /indira|quantum|soulrise|several|n[áa]yade|skibox|selena|big elephant|bigelephant|alma\b|reconnect/i;

describe("contenido de ejemplo neutro (ST-04)", () => {
  it.each([...BLOCK_TYPES])("el bloque «%s» no menciona a ningún cliente", (type) => {
    expect(JSON.stringify(createBlock(type))).not.toMatch(CLIENTES);
  });
});
