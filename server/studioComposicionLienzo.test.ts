import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import type { PageBlock } from "../shared/pageBlocks";
import {
  DEFAULT_CTX, addPx, alignDeltas, contentRect, isUsableContainer, applyLayoutPatch, applyLayoutPatches, distributeDeltas, moveSpec, resizeRect, scaleComposition, snapMove, snapResize, subtreeIds,
} from "../shared/studio/composition";

const ctx = DEFAULT_CTX;
const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "A", html: "<p>x</p>", align: "left" }, ...extra }) as unknown as PageBlock;

describe("ES-035/036 composición en el lienzo", () => {
  it("mover un bloque normal lo pasa a relativo sin salir del flujo", () => {
    const s = moveSpec(undefined, 12.4, -5, ctx);
    expect(s).toEqual({ mode: "relative", x: { v: 12.4, u: "px" }, y: { v: -5, u: "px" } });
  });
  it("absoluto anclado a la derecha/abajo invierte el signo; centrado suma", () => {
    expect(moveSpec({ mode: "absolute", anchor: "br", x: { v: 10, u: "px" }, y: { v: 10, u: "px" } }, 4, 6, ctx)).toMatchObject({ x: { v: 6 }, y: { v: 4 } });
    expect(moveSpec({ mode: "absolute", anchor: "c" }, 4, 6, ctx)).toMatchObject({ x: { v: 4 }, y: { v: 6 } });
  });
  it("conserva la unidad: 50 px sobre un contenedor de 1000 px son 5 %", () => {
    expect(addPx({ v: 10, u: "%" }, 50, "x", ctx)).toEqual({ v: 15, u: "%" });
    expect(addPx({ v: 1, u: "rem" }, 32, "y", ctx)).toEqual({ v: 3, u: "rem" });
  });
  it("el modo pegajoso no se arrastra y un bloque bloqueado no se toca", () => {
    const b = text("a", { pos: { desktop: { mode: "sticky", y: { v: 10, u: "px" } } } });
    expect(applyLayoutPatch(b, "desktop", { dx: 5, dy: 5, ctx })).toBe(b);
    const l = text("a", { locked: true });
    expect(applyLayoutPatch(l, "desktop", { dx: 5, ctx })).toBe(l);
  });
  it("redimensionar escribe box.w/h en px y respeta la escala", () => {
    const b = applyLayoutPatch(text("a", { pos: { desktop: { mode: "relative", scale: 2 } } }), "desktop", { w: 200, h: 100, ctx });
    expect(b.box?.desktop?.w).toEqual({ kind: "len", len: { v: 100, u: "px" } });
    expect(b.box?.desktop?.h).toEqual({ kind: "len", len: { v: 50, u: "px" } });
  });
  it("solo cambia el dispositivo activo; sin parche no cambia nada", () => {
    const b = applyLayoutPatch(text("a"), "mobile", { dx: 3, ctx });
    expect(b.pos?.mobile?.x?.v).toBe(3);
    expect(b.pos?.desktop).toBeUndefined();
    const same = text("a");
    expect(applyLayoutPatch(same, "desktop", { ctx })).toBe(same);
  });
  it("lo escrito sobrevive a la persistencia (ida y vuelta)", () => {
    const moved = applyLayoutPatch(text("b1"), "desktop", { dx: 20, dy: 8, w: 300, h: 120, ctx });
    const [norm] = normalizeBlocks([moved]);
    expect(norm.pos).toEqual(moved.pos);
    expect(norm.box).toEqual(moved.box);
    const back = rowToBlock(blockToRowData(norm as PageBlock) as never);
    expect((back as PageBlock).pos).toEqual(moved.pos);
    expect((back as PageBlock).box).toEqual(moved.box);
  });
  it("varios parches en un solo cambio", () => {
    const out = applyLayoutPatches([text("a"), text("b")], "desktop", { a: { dx: 1, ctx }, b: { dy: 2, ctx } });
    expect(out[0].pos?.desktop?.x?.v).toBe(1);
    expect(out[1].pos?.desktop?.y?.v).toBe(2);
  });

  it("ajuste: pega bordes y centros a ≤2 px y devuelve guías", () => {
    const r = snapMove({ x: 103, y: 50, w: 100, h: 40 }, [{ x: 100, y: 200, w: 80, h: 30 }, { x: 400, y: 0, w: 10, h: 10 }], 6);
    expect(r.dx).toBe(-3);
    expect(r.dy).toBe(0);
    expect(r.guides.some((g) => g.axis === "v" && g.at === 100)).toBe(true);
    expect(snapMove({ x: 120, y: 50, w: 100, h: 40 }, [{ x: 100, y: 200, w: 80, h: 30 }], 6).dx).toBe(0);
  });
  it("ajuste al redimensionar mueve solo el borde que se arrastra", () => {
    const r = snapResize({ x: 0, y: 0, w: 100, h: 50 }, "e", 47, 0, [{ x: 150, y: 0, w: 10, h: 10 }], 6);
    expect(r.rect).toEqual({ x: 0, y: 0, w: 150, h: 50 });
  });
  it("redimensionar con proporción bloqueada la conserva (esquina y borde)", () => {
    const c = resizeRect({ x: 0, y: 0, w: 200, h: 100 }, "se", 100, 0, { ratio: true });
    expect(c.w / c.h).toBeCloseTo(2, 5);
    expect(c.w).toBe(300);
    const e = resizeRect({ x: 0, y: 0, w: 200, h: 100 }, "e", 50, 0, { ratio: true });
    expect(e).toMatchObject({ w: 250, h: 125 });
    const nw = resizeRect({ x: 100, y: 100, w: 200, h: 100 }, "nw", -50, -50, { ratio: true });
    expect(nw.x + nw.w).toBe(300);
    expect(nw.y + nw.h).toBe(200);
  });
  it("redimensionar sin proporción respeta el mínimo", () => {
    expect(resizeRect({ x: 0, y: 0, w: 50, h: 50 }, "w", 200, 0, { min: 10 })).toMatchObject({ x: 40, w: 10 });
  });

  const R = [{ x: 10, y: 0, w: 20, h: 10 }, { x: 100, y: 30, w: 40, h: 20 }, { x: 50, y: 70, w: 10, h: 10 }];
  it("alinear entre elementos y a su contenedor", () => {
    expect(alignDeltas(R, "left").map((d) => d.dx)).toEqual([0, -90, -40]);
    expect(alignDeltas(R, "bottom").map((d) => d.dy)).toEqual([70, 30, 0]);
    expect(alignDeltas([R[0]], "hcenter", { x: 0, y: 0, w: 100, h: 100 })[0].dx).toBe(30);
    expect(alignDeltas([R[0]], "left")[0]).toEqual({ dx: 0, dy: 0 });
  });
  it("distribuir deja huecos iguales y fija los extremos", () => {
    const d = distributeDeltas(R, "h");
    const placed = R.map((r, i) => ({ ...r, x: r.x + d[i].dx }));
    const sorted = placed.slice().sort((a, b) => a.x - b.x);
    expect(sorted[1].x - (sorted[0].x + sorted[0].w)).toBeCloseTo(sorted[2].x - (sorted[1].x + sorted[1].w), 6);
    expect(d[0].dx).toBe(0);
    expect(d[1].dx).toBe(0);
    expect(distributeDeltas(R.slice(0, 2), "v")).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]);
  });

  it("escalar la composición multiplica x, y y dimensiones en px y deja lo demás", () => {
    const a = text("a", { pos: { desktop: { mode: "absolute", x: { v: 100, u: "px" }, y: { v: 40, u: "%" } } }, box: { desktop: { w: { kind: "len", len: { v: 200, u: "px" } }, h: { kind: "len", len: { v: 50, u: "%" } } } } });
    const [s] = scaleComposition([a], ["a"], "desktop", 1.5);
    expect(s.pos?.desktop?.x?.v).toBe(150);
    expect(s.pos?.desktop?.y?.v).toBe(40);
    expect(s.box?.desktop?.w).toEqual({ kind: "len", len: { v: 300, u: "px" } });
    expect(s.box?.desktop?.h).toEqual({ kind: "len", len: { v: 50, u: "%" } });
    expect(scaleComposition([a], ["a"], "mobile", 2)[0]).toBe(a);
    expect(scaleComposition([a], ["a"], "desktop", 1)[0]).toBe(a);
  });
  it("subtreeIds recorre secciones", () => {
    const sec = { id: "s", type: "section", data: { columns: [{ blocks: [text("c1")] }, { blocks: [text("c2")] }] } } as unknown as PageBlock;
    expect(subtreeIds(sec)).toEqual(["s", "c1", "c2"]);
  });
});

import { distributeCircular } from "../shared/studio/composition";
describe("ES-035 distribución circular de la selección", () => {
  const mk = (n: number) => Array.from({ length: n }, (_, i) => text(`c${i}`));
  it("aceptación: siete elementos alrededor de uno central", () => {
    const blocks = [text("centro"), ...mk(7)];
    const out = distributeCircular(blocks, ["centro", ...mk(7).map((b) => b.id)], "desktop", { radius: 100, centerId: "centro" });
    expect(out[0].pos?.desktop).toMatchObject({ mode: "absolute", anchor: "c", x: { v: 0 }, y: { v: 0 } });
    const ring = out.slice(1).map((b) => b.pos!.desktop!);
    expect(ring[0]).toMatchObject({ x: { v: 0 }, y: { v: -100 } });
    for (const p of ring) expect(Math.hypot(p.x!.v, p.y!.v)).toBeCloseTo(100, 1);
    const a = ring.map((p) => (Math.atan2(p.y!.v, p.x!.v) * 180) / Math.PI);
    expect(a[1] - a[0]).toBeCloseTo(360 / 7, 0);
    expect(new Set(ring.map((p) => `${p.x!.v},${p.y!.v}`)).size).toBe(7);
  });
  it("ángulo inicial, por dispositivo, y respeta bloqueados y el resto de pos", () => {
    const blocks = [text("a", { pos: { desktop: { z: 4 } } }), text("b"), text("c", { locked: true }), text("d")];
    const out = distributeCircular(blocks, ["a", "b", "c", "d"], "mobile", { radius: 50, startDeg: 0 });
    expect(out[0].pos?.mobile).toMatchObject({ x: { v: 50 }, y: { v: 0 } });
    expect(out[0].pos?.desktop).toEqual({ z: 4 });
    expect(out[1].pos?.mobile).toMatchObject({ x: { v: 0 }, y: { v: 50 } });
    expect(out[2]).toBe(blocks[2]);
  });
});

describe("BE-10 centrado horizontal con el ancho útil real del contenedor", () => {
  const E0 = { top: 0, right: 0, bottom: 0, left: 0 };
  const centerX = (w: number, c: { x: number; w: number }, x = 0) => alignDeltas([{ x, y: 0, w, h: 100 }], "hcenter", { x: c.x, y: 0, w: c.w, h: 400 })[0].dx;
  it("tableta 820 con 810 útiles y carrusel de 640 => +85 (caso exacto)", () => {
    const container = contentRect({ x: 0, y: 0, w: 820, h: 400 }, { ...E0, left: 5, right: 5 }, E0);
    expect(container.w).toBe(810);
    const dx = centerX(640, container, 5);
    expect(dx).toBe(85 - 0);
    const b = text("c", { type: "carousel" });
    const out = applyLayoutPatch(b, "tablet", { dx, ctx: DEFAULT_CTX });
    expect((out as unknown as { pos: { tablet: { x: { v: number } } } }).pos.tablet.x.v).toBe(85);
  });
  it("otros anchos: escritorio 1280, móvil 390, y bloque más ancho (x negativo legítimo)", () => {
    expect(centerX(640, { x: 0, w: 1280 })).toBe(320);
    expect(centerX(300, { x: 0, w: 390 })).toBe(45);
    expect(centerX(500, { x: 0, w: 390 })).toBe(-55);
  });
  it("un contenedor sin caja (display: contents, 0 × 0) no mueve nada: antes daba -(640/2) = -320", () => {
    expect(isUsableContainer({ x: 0, y: 0, w: 0, h: 0 })).toBe(false);
    expect(alignDeltas([{ x: 0, y: 0, w: 640, h: 100 }], "hcenter", { x: 0, y: 0, w: 0, h: 0 })).toEqual([{ dx: 0, dy: 0 }]);
  });
  it("contentRect descuenta relleno y borde y nunca es negativo", () => {
    expect(contentRect({ x: 10, y: 20, w: 100, h: 50 }, { top: 4, right: 6, bottom: 4, left: 6 }, { top: 1, right: 1, bottom: 1, left: 1 })).toEqual({ x: 17, y: 25, w: 86, h: 40 });
    expect(contentRect({ x: 0, y: 0, w: 4, h: 4 }, { top: 9, right: 9, bottom: 9, left: 9 }, E0)).toMatchObject({ w: 0, h: 0 });
  });
  it("izquierda, derecha y centrado vertical dentro del contenedor útil", () => {
    const c = { x: 5, y: 0, w: 810, h: 400 };
    const r = { x: 300, y: 50, w: 640, h: 100 };
    expect(alignDeltas([r], "left", c)[0].dx).toBe(-295);
    expect(alignDeltas([r], "right", c)[0].dx).toBe(-125);
    expect(alignDeltas([r], "vmiddle", c)[0].dy).toBe(100);
  });
  it("varios elementos: se centran entre sí y distribuir reparte huecos iguales", () => {
    const R = [{ x: 0, y: 0, w: 100, h: 10 }, { x: 200, y: 0, w: 100, h: 10 }, { x: 250, y: 0, w: 50, h: 10 }];
    expect(alignDeltas(R, "hcenter", { x: 0, y: 0, w: 0, h: 0 }).map((d) => d.dx)).toEqual([150 - 50, 150 - 250, 150 - 275]);
    expect(distributeDeltas(R, "h").map((d) => d.dx)).toEqual([0, -75, 0]);
  });
});
