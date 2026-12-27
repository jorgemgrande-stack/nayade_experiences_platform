/**
 * QS-09: las tarjetas del bloque «Ventajas o servicios» admiten una foto opcional con su descripción (traducible).
 * Sin foto, la tarjeta no cambia: el resto de empresas sigue viendo el icono de siempre.
 */
import { describe, expect, it } from "vitest";
import { moduleDef } from "../shared/studio/modules";
import { createBlock } from "../shared/pageBlocks";

describe("tarjetas con foto en «Ventajas o servicios»", () => {
  const list = moduleDef("features")?.fields.find((f) => f.key === "items");
  const fields = (list && "fields" in list ? list.fields : []) ?? [];

  it("el panel ofrece foto y descripción, ambas opcionales", () => {
    const img = fields.find((f) => f.key === "imageUrl");
    const alt = fields.find((f) => f.key === "imageAlt");
    expect(img).toMatchObject({ kind: "image", altKey: "imageAlt", sparse: true });
    expect(alt).toMatchObject({ kind: "text", sparse: true });
  });

  it("el bloque nuevo no trae foto (comportamiento de siempre)", () => {
    const b = createBlock("features");
    for (const it of (b.data as { items: Array<{ imageUrl?: string }> }).items) expect(it.imageUrl).toBeUndefined();
  });
});
