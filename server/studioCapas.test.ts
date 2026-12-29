import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { createSection, findBlock, moveBlock } from "../shared/studio/tree";
import { asGroup } from "../shared/studio/groups";
import { aliveIds, cleanStack, duplicateGroup, isLocked, moveLockProblem, nextInStack, renameLayer, setLocked, subtreeIds, toggleDevice } from "../shared/studio/layerOps";
import { buildComponentClip, pasteComponents, readComponentClip } from "../shared/studio/componentClipboard";
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { normalizeBlocks } from "./_core/pageBlocks";

const text = (t: string) => createBlock("text", { title: t, html: `<p>${t}</p>` });

describe("ES-037 gestor de capas", () => {
  it("bloquear y desbloquear: solo existe `locked: true`; desbloquear lo quita; los ids no cambian", () => {
    const a = text("A");
    const b = text("B");
    const locked = setLocked([a, b], [a.id], true);
    expect(locked[0].locked).toBe(true);
    expect(locked[0].id).toBe(a.id);
    expect(locked[1]).toEqual(b);
    const free = setLocked(locked, [a.id], false);
    expect("locked" in free[0]).toBe(false);
    expect(setLocked(free, [a.id], false)).toEqual(free);
  });

  it("un contenedor bloqueado bloquea lo que lleva dentro y no admite mover ni soltar", () => {
    const s = createSection();
    const inner = s.data.columns[0].blocks[0];
    const other = text("otro");
    const page = setLocked([s, other], [s.id], true);
    expect(isLocked(page, inner.id)).toBe(true);
    expect(isLocked(page, other.id)).toBe(false);
    expect(moveLockProblem(page, inner.id, { parent: null, col: 0, index: 0 })).toMatch(/bloqueado/);
    expect(moveLockProblem(page, other.id, { parent: s.id, col: 0, index: 0 })).toMatch(/contenedor está bloqueado/);
    expect(moveLockProblem(page, other.id, { parent: null, col: 0, index: 0 })).toBeNull();
    expect(subtreeIds(s)).toContain(inner.id);
  });

  it("renombrar: limpia, vacío restablece, el id se conserva", () => {
    const a = text("A");
    const r = renameLayer([a], a.id, "  Cabecera <b>principal</b>  ");
    expect(r[0].label).not.toMatch(/[<>]/);
    expect(r[0].id).toBe(a.id);
    const back = renameLayer(r, a.id, "   ");
    expect("label" in back[0]).toBe(false);
  });

  it("visibilidad por dispositivo de un solo bloque, reversible", () => {
    const a = text("A");
    const hidden = toggleDevice([a], a.id, "mobile");
    expect(hidden[0].style?.hideOn).toEqual(["mobile"]);
    const shown = toggleDevice(hidden, a.id, "mobile");
    expect(shown[0].style?.hideOn).toEqual([]);
  });

  it("mover entre contenedores conserva el id", () => {
    const s = createSection();
    const a = text("A");
    const moved = moveBlock([s, a], a.id, { parent: s.id, col: 1, index: 0 });
    const f = findBlock(moved, a.id);
    expect(f?.parent).toBe(s.id);
    expect(f?.col).toBe(1);
    expect(f?.block.id).toBe(a.id);
  });

  it("duplicar un conjunto: ids nuevos, conjunto nuevo y nombre propio, detrás del original", () => {
    const [x, y] = asGroup([text("X"), text("Y")], "Héroe");
    const z = text("Z");
    const r = duplicateGroup([x, y, z], x.group!.id, "copia")!;
    expect(r.blocks).toHaveLength(5);
    expect(r.blocks[4].id).toBe(z.id);
    const copies = r.blocks.slice(2, 4);
    expect(copies.map((c) => c.id)).toEqual(r.copies);
    expect(r.copies.some((id) => [x.id, y.id].includes(id))).toBe(false);
    expect(copies[0].group?.id).toBeTruthy();
    expect(copies[0].group?.id).not.toBe(x.group!.id);
    expect(copies[0].group?.name).toBe("Héroe (copia)");
    expect(duplicateGroup([x, y, z], "no-existe")).toBeNull();
  });

  it("pila de Alt+clic: limpia ids inexistentes y repetidos; recorre y vuelve al primero", () => {
    const a = text("A");
    const b = text("B");
    const st = cleanStack([a, b], [b.id, "zzz", a.id, b.id]);
    expect(st).toEqual([b.id, a.id]);
    expect(nextInStack(st, null)).toBe(b.id);
    expect(nextInStack(st, b.id)).toBe(a.id);
    expect(nextInStack(st, a.id)).toBe(b.id);
    expect(nextInStack([], "x")).toBeNull();
    expect(aliveIds([a], new Set([a.id, "fantasma"]))).toEqual([a.id]);
  });

  it("portapapeles de componentes: varios bloques, conjunto entero, ids nuevos y compatible con el formato antiguo", () => {
    const [x, y] = asGroup([text("X"), text("Y")], "Par");
    const z = text("Z");
    const page = [x, y, z];
    const clip = buildComponentClip(page, [x.id], "inicio")!;
    expect(clip.blocks.map((b) => b.id)).toEqual([x.id, y.id]);
    const roundtrip = readComponentClip(JSON.parse(JSON.stringify(clip)))!;
    const pasted = pasteComponents(roundtrip, page);
    expect(pasted).toHaveLength(2);
    expect(pasted.some((c) => [x.id, y.id].includes(c.id))).toBe(false);
    // formato antiguo (un bloque suelto)
    expect(readComponentClip(JSON.parse(JSON.stringify(z)))!.blocks[0].id).toBe(z.id);
    expect(readComponentClip({ type: "nada" })).toBeNull();
    expect(readComponentClip(null)).toBeNull();
    // no comparte referencias con la página
    clip.blocks[0].label = "cambiado";
    expect(x.label).toBeUndefined();
  });

  it("`locked` se persiste: clave de blockExt, ida y vuelta de la fila y saneado del servidor", () => {
    expect(BLOCK_EXT_KEYS).toContain("locked");
    const a = text("A");
    const lockedBlock = { ...a, locked: true } as PageBlock;
    const row = blockToRowData(lockedBlock);
    expect(row._locked).toBe(true);
    const back = rowToBlock(JSON.parse(JSON.stringify(row))) as PageBlock;
    expect(back.locked).toBe(true);
    expect(back.id).toBe(a.id);
    // sin bloquear no deja rastro en la fila
    expect("_locked" in blockToRowData(a)).toBe(false);
    const clean = normalizeBlocks([JSON.parse(JSON.stringify(lockedBlock)), { ...JSON.parse(JSON.stringify(a)), locked: "yes" }]);
    expect(clean[0].locked).toBe(true);
    expect("locked" in clean[1]).toBe(false);
  });
});
