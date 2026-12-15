/**
 * Elephant Studio: conjuntos y diseños de varios bloques. Se ven como una unidad, no se parten al insertar en medio y
 * cada copia es independiente, con sus enlaces internos apuntando a sus propias piezas.
 */
import { describe, expect, it } from "vitest";
import { createBlock, DEFAULT_BLOCK_STYLE, type BlockOf, type PageBlock } from "../shared/pageBlocks";
import { asGroup, BLOCK_HASH, copyBlocks, groupRun, joinGroupAt } from "../shared/studio/groups";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const b = (type: "heading" | "text" | "button" | "modal" | "contact_form", id: string) => ({ ...createBlock(type), id }) as PageBlock;

describe("conjuntos", () => {
  const set = asGroup([b("heading", "h1"), b("text", "t1"), b("contact_form", "f1")], "Contacto");
  const page = [b("text", "antes"), ...set, b("text", "despues")];

  it("son los bloques seguidos con la misma marca; uno solo no forma conjunto", () => {
    expect(groupRun(page, 2)).toMatchObject({ name: "Contacto", from: 1, to: 3 });
    expect(groupRun(page, 0)).toBeNull();
    expect(asGroup([b("text", "x")], "Uno")[0].group).toBeUndefined();
  });

  it("lo que se mete en medio pasa a ser del conjunto; antes o después, no", () => {
    expect(joinGroupAt(page, 2, [b("text", "n")])[0].group?.name).toBe("Contacto");
    expect(joinGroupAt(page, 1, [b("text", "n")])[0].group).toBeUndefined();
    expect(joinGroupAt(page, 4, [b("text", "n")])[0].group).toBeUndefined();
  });

  it("la marca sobrevive a guardar y publicar; lo que no la tiene no gana claves", () => {
    const saved = normalizeBlocks(set);
    expect(saved.map((x) => x.group?.name)).toEqual(["Contacto", "Contacto", "Contacto"]);
    expect(normalizeBlocks([rowToBlock({ type: "heading", ...blockToRowData(saved[0]) })])[0].group).toEqual(saved[0].group);
    expect("group" in normalizeBlocks([b("text", "t")])[0]).toBe(false);
    expect("group" in normalizeBlocks([{ ...b("text", "t"), group: { id: "no válido ¡", name: "" } }])[0]).toBe(false);
  });
});

describe("copias independientes", () => {
  const button = b("button", "b1") as BlockOf<"button">;
  button.data = { ...button.data, url: `${BLOCK_HASH}f1` };
  const modalButton = { ...b("button", "b2"), data: { ...button.data, url: "#modal-oferta" } } as PageBlock;
  const modal = { ...b("modal", "m1") } as BlockOf<"modal">;
  modal.data = { ...modal.data, slug: "oferta" };
  const form = { ...b("contact_form", "f1"), style: { ...DEFAULT_BLOCK_STYLE, anchor: "escribenos" }, responsive: { mobile: { headingSize: "s" } } } as PageBlock;
  const design = [button, modalButton, modal, form];
  const target = (x: PageBlock) => (x as BlockOf<"button">).data.url;

  it("insertado dos veces, cada botón apunta a su copia y nada comparte identificador", () => {
    const first = copyBlocks(design, []);
    const second = copyBlocks(design, first);
    for (const copy of [first, second]) {
      expect(target(copy[0])).toBe(`${BLOCK_HASH}${copy[3].id}`);
      expect(target(copy[1])).toBe(`#modal-${(copy[2] as BlockOf<"modal">).data.slug}`);
    }
    expect((second[2] as BlockOf<"modal">).data.slug).not.toBe((first[2] as BlockOf<"modal">).data.slug);
    expect(second[3].style?.anchor).not.toBe(first[3].style?.anchor);
    expect(new Set([...design, ...first, ...second].map((x) => x.id)).size).toBe(12);
  });

  it("conserva el orden, los textos, el diseño y los ajustes por dispositivo, sin tocar el original", () => {
    const copy = copyBlocks(design, []);
    expect(copy.map((x) => x.type)).toEqual(["button", "button", "modal", "contact_form"]);
    expect(copy[3]).toMatchObject({ data: form.data, responsive: { mobile: { headingSize: "s" } } });
    expect(copy[3].style?.anchor).toBe("escribenos");
    expect(target(button)).toBe(`${BLOCK_HASH}f1`);
  });
});
