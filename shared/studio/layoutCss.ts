/** CSS de composición de un bloque (ES-035/036): posición y dimensiones. El selector lo fija `LayoutFrame` (`data-lay`). */
import type { PageBlock } from "../pageBlocks";
import { boxCss } from "./boxModel";
import { innerGeometryCss } from "./innerGeometry";
import { posCss } from "./position";

const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;

/** ¿Algún tamaño pide que el fondo y el borde ocupen la altura? Entonces la caja visible del bloque lleva la marca. */
export const stretchesBox = (b: Pick<PageBlock, "box">): boolean => !!(b.box && (b.box.desktop?.stretch || b.box.tablet?.stretch || b.box.mobile?.stretch));

export const hasLayout = (b: Pick<PageBlock, "pos" | "box">): boolean => !!(b.pos || b.box);

/** `""` si el bloque no tiene posición ni dimensiones propias. */
export function layoutCss(b: Pick<PageBlock, "id" | "pos" | "box"> & { type?: PageBlock["type"] }): string {
  if (!hasLayout(b) || !SAFE_ID.test(b.id)) return "";
  const item = `[data-lay="${b.id}"]`;
  return posCss(b.pos, item) + boxCss(b.box, { item, cols: `[data-qr-cols="${b.id}"]`, col: `[data-qr-col="${b.id}"]`, fill: `[data-lay-fill="${b.id}"]` }) + (b.type ? innerGeometryCss(b.type, b.id, b.box) : "");
}
