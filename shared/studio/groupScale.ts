/**
 * Elephant Studio ES-047: escalado proporcional de un conjunto de bloques (los bloques seguidos con el mismo `group.id`) en UN
 * dispositivo. Multiplica por el mismo factor las medidas ABSOLUTAS (px, rem, em) que ya tienen en ese dispositivo:
 * márgenes y rellenos exactos (`space`), dimensiones (`box.w/h/minW/maxW/minH/maxH/contentMax`), separaciones y pistas fijas de
 * rejilla (`box.cols/inner`) y medidas interiores (`box.geo`). Las unidades relativas (%, vw, vh, fr, auto) ya escalan solas y no se tocan.
 *
 * Límites honestos: solo se escala lo que el bloque ya tiene fijado para ese dispositivo (lo heredado no se inventa) y la
 * tipografía por dispositivo es una lista de tamaños (S/M/L/XL), no una medida: no se escala. Cada valor vuelve a pasar por
 * su normalizador, así que los topes de siempre siguen valiendo.
 */
import { DEVICES, type Device, type PageBlock } from "../pageBlocks";
import { normalizeBoxSpec, type BoxSpec, type ContainerSpec, type Dim } from "./boxModel";
import { GEO_REGIONS, GEO_SIDES, type InnerGeometry } from "./innerGeometry";
import { normalizeSpace, SPACE_SIDES, type BlockSpace, type SpaceSides } from "./spacing";
import type { Len } from "./lengths";

/** Factores permitidos: lista cerrada (en %). */
export const SCALE_FACTORS = [50, 67, 75, 90, 110, 125, 150, 200] as const;

const ABSOLUTE = ["px", "rem", "em"];
const sLen = (l: Len, f: number): Len => (ABSOLUTE.indexOf(l.u) >= 0 ? { v: l.v * f, u: l.u } : l);
const sDim = (d: Dim | undefined, f: number): Dim | undefined => {
  if (!d || d.kind === "kw") return d;
  if (d.kind === "len") return { kind: "len", len: sLen(d.len, f) };
  return { kind: "fn", fn: d.fn, args: d.args.map((a) => sLen(a, f)) };
};
function sContainer(c: ContainerSpec | undefined, f: number): ContainerSpec | undefined {
  if (!c) return c;
  const out: ContainerSpec = { ...c };
  if (c.gapX) out.gapX = sLen(c.gapX, f);
  if (c.gapY) out.gapY = sLen(c.gapY, f);
  if (c.columns) out.columns = c.columns.map((t) => (t.u === "px" || t.u === "rem" ? { v: t.v * f, u: t.u } : t));
  if (c.rows) out.rows = c.rows.map((t) => (t.u === "px" || t.u === "rem" ? { v: t.v * f, u: t.u } : t));
  return out;
}

function sGeo(geo: InnerGeometry, f: number): InnerGeometry {
  const out: InnerGeometry = {};
  for (const r of GEO_REGIONS) {
    const g = geo[r];
    if (!g) continue;
    out[r] = { ...g, maxW: sDim(g.maxW, f), minH: sDim(g.minH, f), gapX: g.gapX && sLen(g.gapX, f), gapY: g.gapY && sLen(g.gapY, f) };
    if (g.pad) {
      const pad: typeof g.pad = {};
      for (const s of GEO_SIDES) if (g.pad[s]) pad[s] = sLen(g.pad[s]!, f);
      out[r]!.pad = pad;
    }
    for (const k of ["h", "font", "size", "radius", "border"] as const) if (g[k]) out[r]![k] = sLen(g[k]!, f);
  }
  return out;
}

/** Copia del bloque con la propiedad cambiada; `undefined` la quita (no deja la clave vacía). */
function withProp(b: PageBlock, key: "space" | "box", value: unknown): PageBlock {
  const { [key]: _old, ...rest } = b as unknown as Record<string, unknown>;
  return (value === undefined ? rest : { ...rest, [key]: value }) as unknown as PageBlock;
}

export interface ScaleResult { blocks: PageBlock[]; scaled: number; touched: number }

/** Bloques (de primer nivel) del conjunto `groupId`, con su índice. */
export const groupMembers = (blocks: readonly PageBlock[], groupId: string): number[] => blocks.map((b, i) => (b.group?.id === groupId ? i : -1)).filter((i) => i >= 0);

/** Conjuntos de la página (id, nombre y nº de bloques) para elegir cuál escalar. */
export function listGroups(blocks: readonly PageBlock[]): Array<{ id: string; name: string; count: number }> {
  const out: Array<{ id: string; name: string; count: number }> = [];
  for (const b of blocks) {
    if (!b.group) continue;
    const g = out.find((x) => x.id === b.group!.id);
    if (g) g.count++;
    else out.push({ id: b.group.id, name: b.group.name, count: 1 });
  }
  return out;
}

/**
 * Escala el conjunto por `percent` % en `device`. `scaled` = nº de medidas cambiadas; `touched` = bloques con alguna.
 * Factor fuera de la lista = sin cambios.
 */
export function scaleGroup(blocks: PageBlock[], groupId: string, device: Device, percent: number): ScaleResult {
  if ((SCALE_FACTORS as readonly number[]).indexOf(percent) < 0 || DEVICES.indexOf(device) < 0) return { blocks, scaled: 0, touched: 0 };
  const f = percent / 100;
  let scaled = 0;
  let touched = 0;
  const next = blocks.map((b) => {
    if (b.group?.id !== groupId) return b;
    let nb = b;
    let n = 0;
    const space = (b as { space?: BlockSpace }).space;
    const own = space?.[device];
    if (own) {
      const sides: SpaceSides = {};
      for (const k of SPACE_SIDES) {
        const v = own[k];
        if (!v) continue;
        if (v.u === "px" || v.u === "rem") { sides[k] = { v: v.v * f, u: v.u }; n++; } else sides[k] = v;
      }
      const clean = normalizeSpace({ ...space, [device]: sides });
      nb = withProp(nb, "space", clean);
    }
    const box = (b as { box?: Partial<Record<Device, BoxSpec>> }).box;
    const spec = box?.[device];
    if (spec) {
      const raw: BoxSpec = { ...spec };
      for (const k of ["w", "h", "minW", "maxW", "minH", "maxH", "contentMax"] as const) {
        if (spec[k]) { raw[k] = sDim(spec[k], f); n++; }
      }
      if (spec.cols) { raw.cols = sContainer(spec.cols, f); n++; }
      if (spec.inner) { raw.inner = sContainer(spec.inner, f); n++; }
      if (spec.geo) { raw.geo = sGeo(spec.geo, f); n++; }
      const fixed = normalizeBoxSpec(raw);
      const nextBox = { ...box } as Partial<Record<Device, BoxSpec>>;
      if (fixed) nextBox[device] = fixed; else delete nextBox[device];
      nb = withProp(nb, "box", Object.keys(nextBox).length ? nextBox : undefined);
    }
    if (n) { scaled += n; touched++; }
    return n ? nb : b;
  });
  return { blocks: scaled ? next : blocks, scaled, touched };
}
