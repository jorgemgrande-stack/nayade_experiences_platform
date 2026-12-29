import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { copyLook, pasteLook, readLook } from "../shared/studio/lookClipboard";

const withStyle = (b: PageBlock, extra: Record<string, unknown>): PageBlock => ({ ...b, ...extra }) as PageBlock;

describe("ES-026 copiar y pegar aspecto", () => {
  it("copia el aspecto sin la visibilidad y sin el contenido", () => {
    const src = withStyle(createBlock("text"), { style: { bg: "#112233", hideOn: ["mobile"], showFrom: "2026-01-01" }, space: { top: 3 } });
    const look = copyLook(src);
    expect(look.style).toEqual({ bg: "#112233" });
    expect(look.space).toEqual({ top: 3 });
    expect(JSON.stringify(look)).not.toContain("hideOn");
    expect("data" in look).toBe(false);
  });
  it("pegar conserva contenido, id, tipo y la visibilidad propia; quita lo que el origen no tenía", () => {
    const dst = withStyle(createBlock("heading"), { style: { hideOn: ["tablet"], bg: "#ffffff" }, effects: [{ kind: "x" }] });
    const out = pasteLook(dst, copyLook(withStyle(createBlock("text"), { style: { bg: "#112233" } })));
    expect(out.id).toBe(dst.id);
    expect(out.type).toBe("heading");
    expect(out.data).toEqual(dst.data);
    expect((out.style as unknown as Record<string, unknown>).bg).toBe("#112233");
    expect((out.style as unknown as Record<string, unknown>).hideOn).toEqual(["tablet"]);
    expect("effects" in out).toBe(false);
  });
  it("no comparte referencias con el origen", () => {
    const src = withStyle(createBlock("text"), { space: { top: 1 } });
    const out = pasteLook(createBlock("text"), copyLook(src)) as unknown as { space: { top: number } };
    out.space.top = 9;
    expect((src as unknown as { space: { top: number } }).space.top).toBe(1);
  });
  it("readLook ignora lo que no es aspecto", () => {
    expect(readLook(null)).toBeNull();
    expect(readLook([])).toBeNull();
    expect(readLook({ data: { a: 1 } })).toBeNull();
    expect(readLook({ from: "text", space: { top: 2 }, evil: 1 })).toEqual({ from: "text", space: { top: 2 } });
  });

  it("un bloque sin aspecto propio también se puede copiar y pegar (antes: «No hay ningún estilo copiado»)", () => {
    const look = copyLook(createBlock("carousel"));
    expect(readLook(JSON.parse(JSON.stringify(look)))).not.toBeNull();
  });
  it("tras pegar, el estilo siempre trae la lista hideOn (el panel de estructura la lee)", () => {
    const dst = createBlock("button_group");
    const out = pasteLook(dst, copyLook(withStyle(createBlock("text"), { style: { bg: "#112233" } }))) as unknown as { style: { hideOn: string[] } };
    expect(Array.isArray(out.style.hideOn)).toBe(true);
  });
});
