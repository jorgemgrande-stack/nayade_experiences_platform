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

// Ampliación (ST-04, 17/12): las plantillas de página completas y los textos de ejemplo tampoco traen sector ni cliente ajeno
import { PAGE_TEMPLATES, templateBlocks } from "../shared/pageBlocks";
const AJENO = /indira|quantum|soulrise|several|n[áa]yade|skibox|selena|big elephant|bigelephant|alma\b|reconnect|yoga|chakra|medita|retiro|esqu[íi]|snow|fotovoltaic|solar\b|energ[íi]a|wakeboard|kayak|paddle|hotel|spa\b/i;
describe("plantillas de página neutras (ST-04)", () => {
  it.each(PAGE_TEMPLATES.map((t) => t.key))("la plantilla «%s» no menciona cliente ni sector ajeno", (key) => {
    expect(JSON.stringify(templateBlocks(key, "Página"))).not.toMatch(AJENO);
  });
  it.each([...BLOCK_TYPES])("el bloque «%s» no trae sector ajeno", (type) => {
    expect(JSON.stringify(createBlock(type))).not.toMatch(AJENO);
  });
});
