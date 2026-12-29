import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import type { PageBlock } from "../shared/pageBlocks";
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { BLOCK_LEVEL_PROPS } from "../shared/studio/agentOps";
import { anyRangeMatches, complementRanges, firstUpTo, mergeRanges, rangeQuery, rangesQuery, widthPx } from "../shared/studio/breakpointRules";
import { hiddenQuery, hiddenRanges, isHiddenAtWidth, normalizeVis, visCss } from "../shared/studio/widthVisibility";
import { AGENT_TOOLS, AgentHistory, AgentRateLimiter, executeTool, type AgentToolContext } from "./studioAgentTools";
import { MemStore } from "./studioAgentMemPort";

const W = [559, 560, 561, 767, 768] as const;
const hiddenAt = (vis: unknown, hideOn: string[] = []) => W.map((w) => isHiddenAtWidth(hideOn, normalizeVis(vis), w));
const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" }, ...extra });
const roundTrip = (b: PageBlock): PageBlock => normalizeBlocks([rowToBlock({ type: b.type, ...blockToRowData(b) }) as never])[0];

describe("BE-13 helper común de intervalos (breakpointRules)", () => {
  it("anchuras: enteros 200-4000, sin decimales ni basura", () => {
    expect(widthPx(561)).toBe(561);
    expect(widthPx("561")).toBe(561);
    for (const bad of [199, 4001, 560.5, "x", "", null, NaN, undefined, {}]) expect(widthPx(bad)).toBeUndefined();
  });
  it("une, complementa y genera media queries exactas", () => {
    expect(mergeRanges([{ min: 0, max: 560 }, { min: 561, max: Infinity }])).toEqual([{ min: 0, max: Infinity }]);
    expect(complementRanges([{ min: 561, max: Infinity }])).toEqual([{ min: 0, max: 560 }]);
    expect(complementRanges([{ min: 0, max: Infinity }])).toEqual([]);
    expect(complementRanges([])).toEqual([{ min: 0, max: Infinity }]);
    expect(rangeQuery({ min: 0, max: 560 })).toBe("(max-width:560px)");
    expect(rangeQuery({ min: 561, max: Infinity })).toBe("(min-width:561px)");
    expect(rangeQuery({ min: 561, max: 767 })).toBe("(min-width:561px) and (max-width:767px)");
    expect(rangesQuery([{ min: 700, max: 800 }, { min: 0, max: 300 }])).toBe("(max-width:300px),(min-width:700px) and (max-width:800px)");
    expect(anyRangeMatches([{ min: 0, max: 560 }], 560)).toBe(true);
    expect(anyRangeMatches([{ min: 0, max: 560 }], 561)).toBe(false);
  });
  it("punto de cambio «hasta X» para BE-09 (ancho del contenedor)", () => {
    const pts = [{ w: 900 }, { w: 400 }];
    expect(firstUpTo(pts, 400)).toEqual({ w: 400 });
    expect(firstUpTo(pts, 401)).toEqual({ w: 900 });
    expect(firstUpTo(pts, 901)).toBeUndefined();
  });
});

describe("BE-13 evaluación de reglas (559, 560, 561, 767, 768 px)", () => {
  it("caso real: oculto SOLO hasta 560 px = «visible desde 561»", () => {
    expect(hiddenAt({ rules: [{ k: "from", a: 561 }] })).toEqual([true, true, false, false, false]);
  });
  it("visible hasta 767", () => {
    expect(hiddenAt({ rules: [{ k: "until", a: 767 }] })).toEqual([false, false, false, false, true]);
  });
  it("visible entre 561 y 767", () => {
    expect(hiddenAt({ rules: [{ k: "between", a: 561, b: 767 }] })).toEqual([true, true, false, false, true]);
  });
  it("oculto entre 561 y 767", () => {
    expect(hiddenAt({ rules: [{ k: "hideBetween", a: 561, b: 767 }] })).toEqual([false, false, true, true, false]);
  });
  it("varias reglas «visible» se unen y «oculto entre» resta", () => {
    const v = { rules: [{ k: "until", a: 560 }, { k: "from", a: 768 }, { k: "hideBetween", a: 900, b: 1000 }] };
    expect(hiddenAt(v)).toEqual([false, false, true, true, false]);
    expect(isHiddenAtWidth([], normalizeVis(v), 950)).toBe(true);
    expect(isHiddenAtWidth([], normalizeVis(v), 1001)).toBe(false);
  });
  it("sin reglas no se oculta nada por reglas (comportamiento anterior)", () => {
    expect(hiddenAt(undefined)).toEqual([false, false, false, false, false]);
    expect(hiddenRanges(undefined)).toEqual([]);
    expect(visCss({ id: "a" })).toBe("");
  });
  it("combinación con los tres dispositivos: oculto por dispositivo manda; las reglas añaden", () => {
    // Móvil desactivado (≤767) + «visible desde 561»: sigue oculto de 561 a 767 (los dispositivos mandan)
    expect(hiddenAt({ rules: [{ k: "from", a: 561 }] }, ["mobile"])).toEqual([true, true, true, true, false]);
    // Solo dispositivos, sin reglas: igual que siempre (el caso que Dirección no podía reproducir)
    expect(hiddenAt(undefined, ["mobile"])).toEqual([true, true, true, true, false]);
    expect(hiddenAt(undefined, ["tablet"])).toEqual([false, false, false, false, true]);
    expect(isHiddenAtWidth(["desktop"], undefined, 1024)).toBe(true);
    expect(isHiddenAtWidth(["desktop"], undefined, 1023)).toBe(false);
  });
  it("CSS exacto, con display:none (sin hueco) y sin solape en 560/561", () => {
    expect(visCss({ id: "b1", vis: normalizeVis({ rules: [{ k: "from", a: 561 }] }) })).toBe('@media (max-width:560px){[data-vis="b1"]{display:none!important}}');
    expect(hiddenQuery(normalizeVis({ rules: [{ k: "hideBetween", a: 561, b: 767 }] }))).toBe("(min-width:561px) and (max-width:767px)");
    expect(visCss({ id: "b1", vis: normalizeVis({ rules: [{ k: "until", a: 767 }] }) })).toContain("(min-width:768px)");
    expect(visCss({ id: "b1", vis: normalizeVis({ rules: [{ k: "from", a: 561 }] }) })).not.toContain("visibility");
    expect(visCss({ id: 'x"]{}', vis: normalizeVis({ rules: [{ k: "from", a: 561 }] }) })).toBe("");
  });
});

describe("BE-13 normalizador y persistencia", () => {
  it("descarta basura, X>Y, límites, duplicados y más de 6", () => {
    const v = normalizeVis({
      rules: [
        { k: "from", a: 561 }, { k: "from", a: 561 }, { k: "evil", a: 300 }, { k: "until", a: 50 }, { k: "until", a: 9999 },
        { k: "between", a: 800, b: 700 }, { k: "between", a: 300 }, { k: "between", a: "300", b: "400" }, "x", null, { k: "hideBetween", a: 500, b: 500.5 },
        { k: "until", a: 600 }, { k: "until", a: 601 }, { k: "until", a: 602 }, { k: "until", a: 603 }, { k: "until", a: 604 },
      ],
    });
    expect(v!.rules).toHaveLength(6);
    expect(v!.rules.slice(0, 3)).toEqual([{ k: "from", a: 561 }, { k: "between", a: 300, b: 400 }, { k: "until", a: 600 }]);
    expect(normalizeVis({ rules: [] })).toBeUndefined();
    expect(normalizeVis("x")).toBeUndefined();
    expect(normalizeVis({ rules: "x" })).toBeUndefined();
  });
  it("la propiedad está en el registro blockExt y sobrevive a guardar/publicar (ida y vuelta)", () => {
    expect(BLOCK_EXT_KEYS).toContain("vis");
    const [b] = normalizeBlocks([text("t1", { vis: { rules: [{ k: "from", a: 561 }] } })]);
    expect(b.vis).toEqual({ rules: [{ k: "from", a: 561 }] });
    expect(blockToRowData(b)._vis).toEqual(b.vis);
    expect(roundTrip(b).vis).toEqual(b.vis);
    expect(normalizeBlocks([roundTrip(b) as never])[0]).toEqual(b);
  });
  it("sin vis no hay clave (páginas existentes y hideOn intactos)", () => {
    const [b] = normalizeBlocks([text("t2", { style: { hideOn: ["mobile"] } })]);
    expect("vis" in b).toBe(false);
    expect("_vis" in blockToRowData(b)).toBe(false);
    expect(b.style?.hideOn).toEqual(["mobile"]);
    expect(roundTrip(b).style?.hideOn).toEqual(["mobile"]);
    expect(normalizeBlocks([text("t3", { vis: { rules: [{ k: "x" }] } })])[0]).not.toHaveProperty("vis");
  });
  it("vale dentro de secciones y columnas (cualquier bloque anidado)", () => {
    const [s] = normalizeBlocks([{ id: "s1", type: "section", data: { columns: [{ blocks: [text("n1", { vis: { rules: [{ k: "until", a: 560 }] } })] }] } }]);
    const inner = (s.data as { columns: Array<{ blocks: PageBlock[] }> }).columns[0].blocks[0];
    expect(inner.vis).toEqual({ rules: [{ k: "until", a: 560 }] });
    const sec = normalizeBlocks([{ id: "s2", type: "section", data: { columns: [{ blocks: [] }] }, vis: { rules: [{ k: "from", a: 561 }] } }])[0];
    expect(sec.vis).toBeTruthy();
  });
});

describe("BE-13 herramientas de agentes (ES-049)", () => {
  const ctx = (store: MemStore): AgentToolContext => ({
    tenantId: "t1", actor: { id: "u1", name: "Ana" }, allow: () => true, port: store.port(), audit: () => undefined, now: () => 1_000_000,
    limiter: new AgentRateLimiter(), history: new AgentHistory(),
  });
  const ok = async (c: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(c, name, args); if (!r.ok) throw new Error(`${r.error.codigo}: ${r.error.mensaje}`); return r.resultado as any; };
  it("vis es propiedad de bloque editable y legible", async () => {
    expect(BLOCK_LEVEL_PROPS).toContain("vis");
    expect(AGENT_TOOLS.length).toBeGreaterThan(0);
    const store = new MemStore();
    store.add("inicio", [text("a") as never]);
    const c = ctx(store);
    const page = await ok(c, "leer_pagina", { slug: "inicio" });
    await ok(c, "modificar_bloque", { slug: "inicio", rev: page.rev, id: "a", cambios: { propiedades: { vis: { rules: [{ k: "from", a: 561 }, { k: "from", a: 10 }] } } } });
    const b = await ok(c, "leer_bloque", { slug: "inicio", id: "a" });
    expect(b.bloque.vis).toEqual({ rules: [{ k: "from", a: 561 }] });
    expect(b.propiedadesExtendidas.vis).toEqual({ rules: [{ k: "from", a: 561 }] });
  });
});
