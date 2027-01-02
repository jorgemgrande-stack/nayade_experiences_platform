/**
 * Tamaño propio y anclaje de una forma vectorial, por dispositivo. Sin marco, la forma se dibuja en % de la sección (y se estira
 * con ella); con marco, ocupa una caja de medidas propias anclada a un punto de la sección, así que no se deforma.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { isObj, lenCss, normalizeLen, oneOf, type Len } from "./lengths";
import { POS_ANCHORS, posDeclarations, type PosAnchor } from "./position";
import { DEVICE_MEDIA } from "./responsive";

export interface VecFrame { anchor: PosAnchor; x?: Len; y?: Len; w: Len; h: Len }
export type VecFrames = Partial<Record<Device, VecFrame>> & { desktop: VecFrame };

function frame(raw: unknown): VecFrame | undefined {
  if (!isObj(raw)) return undefined;
  const w = normalizeLen(raw.w, "size");
  const h = normalizeLen(raw.h, "size");
  if (!w || !h) return undefined;
  const x = normalizeLen(raw.x);
  const y = normalizeLen(raw.y);
  return { anchor: oneOf(POS_ANCHORS, raw.anchor) ?? "tl", w, h, ...(x ? { x } : {}), ...(y ? { y } : {}) };
}

export function normalizeVecFrames(raw: unknown): VecFrames | undefined {
  if (!isObj(raw)) return undefined;
  const desktop = frame(raw.desktop);
  if (!desktop) return undefined;
  const tablet = frame(raw.tablet);
  const mobile = frame(raw.mobile);
  return { desktop, ...(tablet ? { tablet } : {}), ...(mobile ? { mobile } : {}) };
}

export const normalizeVecHide = (raw: unknown): Device[] | undefined => {
  const out = Array.isArray(raw) ? DEVICES.filter((d) => raw.includes(d)) : [];
  return out.length ? out : undefined;
};

/** Tableta y móvil sin marco propio usan el del ordenador. `sel` lo construye el llamador con identificadores validados. */
export function vecFrameCss(frames: VecFrames, sel: string): string {
  return DEVICES.map((d) => {
    const f = frames[d] ?? frames.desktop;
    return `@media ${DEVICE_MEDIA[d]}{${sel}{${posDeclarations({ mode: "absolute", anchor: f.anchor, x: f.x, y: f.y })};width:${lenCss(f.w)}!important;height:${lenCss(f.h)}!important}}`;
  }).join("");
}
