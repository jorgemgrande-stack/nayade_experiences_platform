import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { importSvg } from "../shared/studio/svgImport";
import { connectorTargets, normalizeVector, safePath, type VecShape } from "../shared/studio/vector";
import { insertPoint, maskClipPath, movePathPoint, movePoint, nearestAnchor, nearestOnPath, nearestSegment, parsePath, pathHandles, radialCopies, removePathNode, removePoint, serializePath, splitPathSegment } from "../shared/studio/vectorEdit";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { normalizeBlocks } from "./_core/pageBlocks";

const h = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$|^[a-z-]+$/i.test(v) };

describe("ES-040 lienzo: trazados editables", () => {
  const d = "M10 80 C 30 10, 70 10, 90 80 L 90 90 Z";
  it("lee y serializa trazados (relativos, H/V, S) a coordenadas absolutas y siguen siendo seguros", () => {
    const segs = parsePath("m10 10 h20 v20 s10 10 20 0")!;
    expect(segs.map((s) => s.c)).toEqual(["M", "L", "L", "C"]);
    expect(segs[1].n).toEqual([30, 10]);
    expect(safePath(serializePath(segs))).toBeTruthy();
    expect(parsePath("not a path")).toBeUndefined();
  });
  it("mover un nodo arrastra sus manejadores y mover un manejador no mueve el nodo", () => {
    const segs = parsePath(d)!;
    const node = pathHandles(segs).find((x) => x.kind === "node" && x.si === 1)!;
    const moved = movePathPoint(segs, node.si, node.ni, 100, 90);
    expect(moved[1].n.slice(4)).toEqual([100, 90]);
    expect(moved[1].n[2]).toBe(80); // 70 + 10 de desplazamiento
    const ctrl = pathHandles(segs).find((x) => x.kind === "ctrl" && x.ni === 0)!;
    const c2 = movePathPoint(segs, ctrl.si, ctrl.ni, 5, 5);
    expect(c2[1].n.slice(4)).toEqual([90, 80]);
    expect(c2[1].n.slice(0, 2)).toEqual([5, 5]);
  });
  it("añadir un punto divide la curva sin cambiar su forma y quitarlo la restaura aproximadamente", () => {
    const segs = parsePath(d)!;
    const near = nearestOnPath(segs, { x: 50, y: 28 })!;
    expect(near.si).toBe(1);
    const split = splitPathSegment(segs, near.si, near.t);
    expect(split.length).toBe(segs.length + 1);
    expect(safePath(serializePath(split))).toBeTruthy();
    expect(removePathNode(split, 1).length).toBe(segs.length);
    expect(removePathNode(segs, 0)).toBe(segs); // no se quita el inicio
  });
  it("listas de puntos: mover, insertar y quitar con mínimos", () => {
    const tri = [10, 10, 90, 10, 50, 90];
    expect(movePoint(tri, 1, 95, 15).slice(2, 4)).toEqual([95, 15]);
    expect(insertPoint(tri, 0, true).length).toBe(8);
    expect(insertPoint(tri, 2, true).slice(-2)).toEqual([30, 50]); // cierre del polígono
    expect(insertPoint([0, 0, 10, 10], 1, false)).toEqual([0, 0, 10, 10]);
    expect(removePoint(tri, 0, 3)).toBe(tri);
    expect(removePoint([...tri, 5, 5], 3, 3).length).toBe(6);
    expect(nearestSegment(tri, { x: 50, y: 12 }, true)).toBe(0);
  });
});

describe("ES-040 lienzo: conectores, radial y máscaras", () => {
  it("el anclaje es el lado más cercano", () => {
    const r = { x: 100, y: 100, w: 200, h: 100 };
    expect(nearestAnchor(r, { x: 105, y: 150 })).toBe("l");
    expect(nearestAnchor(r, { x: 200, y: 98 })).toBe("t");
    expect(nearestAnchor(r, { x: 299, y: 150 })).toBe("r");
    expect(nearestAnchor(r, { x: 200, y: 205 })).toBe("b");
  });
  it("reparto radial: copias equidistantes del centro", () => {
    const base: VecShape = { id: "a", kind: "ellipse", x: 0, y: 0, w: 10, h: 10 };
    const c = radialCopies(base, { count: 4, cx: 50, cy: 50, radius: 30, idPrefix: "r" });
    expect(c).toHaveLength(4);
    expect(new Set(c.map((s) => s.id)).size).toBe(4);
    for (const s of c) expect(Math.hypot((s.x ?? 0) + 5 - 50, (s.y ?? 0) + 5 - 50)).toBeCloseTo(30, 1);
    expect(radialCopies(base, { count: 99, cx: 0, cy: 0, radius: 1, idPrefix: "q" })).toHaveLength(24);
  });
  it("máscara: clip-path de rectángulo, elipse y polígono; no de líneas", () => {
    expect(maskClipPath({ id: "m", kind: "rect", x: 10, y: 20, w: 50, h: 60 })).toBe("inset(20% 40% 20% 10%)");
    expect(maskClipPath({ id: "m", kind: "ellipse", x: 0, y: 0, w: 100, h: 100 })).toBe("ellipse(50% 50% at 50% 50%)");
    expect(maskClipPath({ id: "m", kind: "polygon", points: [50, 0, 100, 100, 0, 100] })).toBe("polygon(50% 0%, 100% 100%, 0% 100%)");
    expect(maskClipPath({ id: "m", kind: "line", points: [0, 0, 1, 1] })).toBeUndefined();
  });
  it("maskOf se conserva solo en formas recortables, es un id válido y cuenta como destino", () => {
    const v = normalizeVector({ shapes: [
      { id: "a", kind: "ellipse", x: 0, y: 0, w: 100, h: 100, maskOf: "img1" },
      { id: "b", kind: "line", points: [0, 0, 5, 5], maskOf: "img1" },
      { id: "c", kind: "rect", x: 1, y: 1, w: 5, h: 5, maskOf: "<bad>" },
    ] }, h)!;
    expect(v.shapes![0].maskOf).toBe("img1");
    expect(v.shapes![1].maskOf).toBeUndefined();
    expect(v.shapes![2].maskOf).toBeUndefined();
    expect(connectorTargets({ vec: v } as never)).toEqual(["img1"]);
  });
  it("ida y vuelta: vec con máscara, trazado editado y SVG importado sobrevive a guardar y leer", () => {
    const sec = createBlock("section") as PageBlock & { vec?: unknown };
    const imp = importSvg('<svg viewBox="0 0 200 100"><rect x="20" y="10" width="100" height="50" fill="#ff0000"/><path d="M0 0 L 100 50 Z"/></svg>', { idPrefix: "t" });
    sec.vec = { shapes: [...imp.shapes, { id: "m", kind: "ellipse", x: 10, y: 10, w: 80, h: 80, maskOf: "x1" }] };
    const saved = normalizeBlocks([JSON.parse(JSON.stringify(sec))]);
    const row = blockToRowData(saved[0]);
    const back = rowToBlock(JSON.parse(JSON.stringify(row))) as PageBlock & { vec?: { shapes: VecShape[] } };
    expect(back.vec?.shapes).toHaveLength(3);
    expect(back.vec?.shapes.find((s) => s.id === "m")?.maskOf).toBe("x1");
    expect(back.vec?.shapes[0]).toMatchObject({ kind: "rect", x: 10, y: 10, w: 50, h: 50 });
  });
});

describe("ES-040 importar SVG: saneamiento estricto", () => {
  const evil = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="alert(1)">
    <script>alert(1)</script>
    <foreignObject><div onclick="x()"><rect x="0" y="0" width="5" height="5"/></div></foreignObject>
    <image href="https://evil.example/x.png"/>
    <use href="https://evil.example/s.svg#a"/>
    <style>@import url(https://evil.example/a.css)</style>
    <a href="javascript:alert(1)"><rect x="1" y="1" width="10" height="10" fill="url(https://evil.example/g)" onmouseover="x()"/></a>
    <rect x="10" y="10" width="20" height="20" fill="red" stroke="#00f" stroke-width="2" onclick="alert(1)" style="fill:#123456;background:url(javascript:1)"/>
    <path d="M0 0 L10 10 <script>" />
  </svg>`;
  it("no deja pasar scripts, eventos, recursos externos ni foreignObject", () => {
    const r = importSvg(evil);
    const json = JSON.stringify(r.shapes);
    for (const bad of ["script", "alert", "onclick", "onload", "evil", "javascript", "href", "foreignObject", "url("]) expect(json).not.toContain(bad);
    expect(r.shapes).toHaveLength(1);
    expect(r.shapes[0]).toMatchObject({ kind: "rect", x: 10, y: 10, w: 20, h: 20 });
    expect(r.shapes[0].style?.fill).toBe("#123456");
    expect(r.shapes[0].style?.stroke).toBe("#0000ff");
    expect(r.notes.join(" ")).toMatch(/script|foreignobject/i);
    // y lo importado atraviesa además el saneado del servidor
    const v = normalizeVector({ shapes: r.shapes }, h);
    expect(v?.shapes).toHaveLength(1);
  });
  it("entidades, tamaño y no-SVG se rechazan con mensaje", () => {
    expect(importSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg><rect width="1" height="1"/></svg>').error).toBeTruthy();
    expect(importSvg("<html></html>").error).toBeTruthy();
    expect(importSvg("").error).toBeTruthy();
    expect(importSvg(`<svg>${"x".repeat(200_001)}</svg>`).error).toBeTruthy();
    expect(importSvg("<svg></svg>").error).toBeTruthy();
  });
  it("convierte formas básicas a % de la caja del SVG, con grupos trasladados y límite de formas", () => {
    const r = importSvg('<svg viewBox="0 0 200 100"><g transform="translate(100,0)" fill="#00ff00"><circle cx="50" cy="50" r="25"/></g><line x1="0" y1="0" x2="200" y2="100" stroke="#000"/><polygon points="0,0 100,0 50,100"/><polyline points="0,0 100,100 200,0"/></svg>');
    expect(r.shapes.map((s) => s.kind)).toEqual(["ellipse", "line", "polygon", "line"]);
    expect(r.shapes[0]).toMatchObject({ x: 62.5, y: 25, w: 25, h: 50 });
    expect(r.shapes[0].style?.fill).toBe("#00ff00");
    expect(r.shapes[1].points).toEqual([0, 0, 100, 100]);
    const many = importSvg(`<svg viewBox="0 0 10 10">${'<rect width="1" height="1"/>'.repeat(60)}</svg>`, { room: 5 });
    expect(many.shapes).toHaveLength(5);
    expect(many.notes.join(" ")).toMatch(/límite/);
  });
  it("trazados: se escalan a la caja 0-100 y siguen pasando safePath", () => {
    const r = importSvg('<svg viewBox="0 0 200 200"><path d="M0 0 C 50 0, 150 200, 200 200 h-100 a10 10 0 0 1 20 20 z"/></svg>');
    const d = r.shapes[0].d!;
    expect(d.startsWith("M0 0 C25 0 75 100 100 100")).toBe(true);
    expect(safePath(d)).toBeTruthy();
  });
});
