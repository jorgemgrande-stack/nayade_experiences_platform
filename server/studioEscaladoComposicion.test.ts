import { describe, expect, it } from "vitest";
import { fitBox, fitFloor, fitPoint, fitScale, fitTextPx, normalizeFit, type BlockFit } from "../shared/studio/fit";
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { applyOps } from "../shared/studio/agentOps";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const WIDTHS = [320, 360, 390, 430, 600, 768, 820, 1024, 1152, 1280, 1363, 1920];
const base = normalizeFit({ on: true, w: 1280, min: 20, max: 100 }) as BlockFit;

describe("BE-09 · factor de escala por ancho real del contenedor", () => {
  it("proporcional, acotado por mín/máx y sin pasar de 1 por defecto", () => {
    const got = WIDTHS.map((w) => fitScale(base, w).scale);
    expect(got).toEqual([0.25, 0.2813, 0.3047, 0.3359, 0.4688, 0.6, 0.6406, 0.8, 0.9, 1, 1, 1]);
    expect(fitFloor(base)).toBe(0.2);
    expect(fitScale(base, 100).scale).toBeCloseTo(0.2, 4);
    expect(fitScale(base, 100).why).toBe("min");
    expect(fitScale({ ...base, max: 150 }, 1920).scale).toBe(1.5);
  });
  it("sin medida (0 o NaN) no escala", () => {
    expect(fitScale(base, 0)).toEqual({ scale: 1, natural: false, why: "unmeasured" });
    expect(fitScale(base, NaN).why).toBe("unmeasured");
  });
  it("barrido continuo: monótono, sin saltos y sin pasar de los límites", () => {
    let prev = fitScale(base, 200).scale;
    for (let w = 201; w <= 2200; w++) {
      const s = fitScale(base, w).scale;
      expect(s).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(s - prev).toBeLessThan(0.001);
      expect(s).toBeGreaterThanOrEqual(0.2);
      expect(s).toBeLessThanOrEqual(1);
      prev = s;
    }
  });
  it("suelo de legibilidad del texto: texto efectivo nunca por debajo del mínimo", () => {
    const f = normalizeFit({ on: true, w: 1280, min: 10, txt: 16, minTxt: 12 }) as BlockFit;
    expect(fitFloor(f)).toBe(0.75);
    expect(fitFloor(normalizeFit({ on: true, w: 1280, min: 10 }) as BlockFit)).toBe(0.1);
    for (const w of WIDTHS) expect(fitTextPx(16, fitScale(f, w))).toBeGreaterThanOrEqual(12 - 1e-6);
  });
  it("disposición alternativa: por suelo (alt), por ancho (stack) y por punto de cambio", () => {
    const alt = normalizeFit({ on: true, w: 1280, min: 40, alt: "natural", minTxt: 6 }) as BlockFit;
    expect(fitScale(alt, 400)).toEqual({ scale: 1, natural: true, why: "alt" });
    expect(fitScale(alt, 1024).natural).toBe(false);
    const st = normalizeFit({ on: true, w: 1280, stack: 500 }) as BlockFit;
    expect(fitScale(st, 499).why).toBe("stack");
    expect(fitScale(st, 500).natural).toBe(false);
    const pts = normalizeFit({ on: true, w: 1280, pts: [{ w: 900, mode: "fixed", scale: 80 }, { w: 500, mode: "off" }, { w: 1300, mode: "fit" }] }) as BlockFit;
    expect(pts.pts?.map((p) => p.w)).toEqual([500, 900, 1300]);
    expect(fitScale(pts, 400).natural).toBe(true);
    expect(fitScale(pts, 700)).toEqual({ scale: 0.8, natural: false, why: "fixed" });
    expect(fitScale(pts, 1100).why).toBe("fit");
  });
  it("conector y nodo conservan la distancia relativa a todos los anchos (y a todos los intermedios)", () => {
    const node = { x: 820, y: 410 }; // centro del nodo en el diseño
    const hub = { x: 640, y: 300 }; // el otro extremo del conector
    const rel = (w: number) => {
      const r = fitScale(base, w);
      const a = fitPoint(base, r, node.x, node.y), b = fitPoint(base, r, hub.x, hub.y);
      const box = fitBox(base, r, 700);
      return { d: Math.hypot(a.x - b.x, a.y - b.y) / (box.width as number), box };
    };
    const ref = rel(1000).d;
    for (const w of [...WIDTHS, ...Array.from({ length: 80 }, (_, i) => 330 + i * 20)]) {
      if (w >= 1280) continue; // por encima del ancho de diseño la escala se detiene en 1 (misma relación)
      const r = fitScale(base, w);
      if (r.why !== "fit") continue;
      expect(Math.abs(rel(w).d - ref)).toBeLessThan(2e-3);
    }
    // el punto escalado cae dentro de la caja escalada (la zona interactiva coincide con lo que se ve)
    const r = fitScale(base, 768);
    const p = fitPoint(base, r, 1280, 700), box = fitBox(base, r, 700);
    expect(p.x).toBeCloseTo(box.width as number, 1);
    expect(p.y).toBeCloseTo(box.height as number, 1);
  });
  it("sin mantener la proporción solo se escala el ancho", () => {
    const f = { ...base, keep: false as const };
    const r = fitScale(f, 640);
    expect(fitBox(f, r, 700)).toEqual({ width: 640, height: 700 });
    expect(fitPoint(f, r, 100, 100)).toEqual({ x: 50, y: 100 });
  });
});

describe("BE-09 · normalizador y persistencia", () => {
  it("solo se guarda activado y saneado", () => {
    expect(normalizeFit(undefined)).toBeUndefined();
    expect(normalizeFit({ w: 1000 })).toBeUndefined();
    expect(normalizeFit({ on: false, w: 1000 })).toBeUndefined();
    expect(normalizeFit({ on: true })).toEqual({ on: true, w: 1200 });
    expect(normalizeFit({ on: true, w: 99999, min: 1, max: 9999, keep: true, alt: "x", pts: [{ w: 5, mode: "off" }, { w: 800, mode: "zzz" }, { w: 800, mode: "fixed" }, { w: 800, mode: "off" }] })).toEqual({ on: true, w: 4000, min: 10, max: 400, pts: [{ w: 200, mode: "off" }, { w: 800, mode: "fixed", scale: 100 }] });
  });
  it("es una clave del registro blockExt", () => {
    expect((BLOCK_EXT_KEYS as readonly string[]).includes("fit")).toBe(true);
  });
  const cfg = { on: true, w: 1100, min: 35, max: 120, keep: false, alt: "natural", stack: 480, txt: 18, minTxt: 13, pts: [{ w: 700, mode: "fixed", scale: 70 }, { w: 400, mode: "off" }] };
  const page = () => normalizeBlocks([
    { id: "c1", type: "section", data: { columns: [{ blocks: [] }] }, fit: cfg },
    { id: "c2", type: "section", data: { columns: [{ blocks: [] }] } },
  ]);
  it("ida y vuelta por la fila publicada (guardar, cerrar, reabrir, publicar)", () => {
    const [a, b] = page();
    expect(a.fit).toEqual(normalizeFit(cfg));
    expect("fit" in b).toBe(false);
    const row = blockToRowData(a);
    expect(row._fit).toEqual(a.fit);
    expect(blockToRowData(b)._fit).toBeUndefined();
    const back = normalizeBlocks([rowToBlock({ ...JSON.parse(JSON.stringify(row)), type: a.type })])[0];
    expect(back.fit).toEqual(a.fit);
    expect(JSON.stringify(normalizeBlocks([back]))).toBe(JSON.stringify([back]));
  });
  it("no regresión: una página sin fit queda idéntica", () => {
    const [, b] = page();
    expect(Object.keys(b).sort()).toEqual(["data", "id", "type"].concat(Object.keys(b).filter((k) => !["data", "id", "type"].includes(k))).sort());
    expect(JSON.stringify(b)).not.toContain("fit");
  });
  it("las herramientas de agentes (ES-049) leen y escriben fit con las mismas reglas", () => {
    const blocks = page();
    const r = applyOps(blocks, [{ op: "modificar", id: "c2", cambios: { propiedades: { fit: { on: true, w: 900, min: 5 } } } }], 100);
    const out = normalizeBlocks(r.blocks);
    expect(out[1].fit).toEqual({ on: true, w: 900, min: 10 });
    const quitado = applyOps(out, [{ op: "modificar", id: "c2", cambios: { quitar: ["fit"] } }], 100);
    expect(normalizeBlocks(quitado.blocks)[1].fit).toBeUndefined();
  });
});
