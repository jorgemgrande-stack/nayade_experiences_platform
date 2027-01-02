/** Elephant Studio: copiar y pegar el ASPECTO de un bloque (ES-026), sin su contenido ni su visibilidad. Parte pura. */
import type { PageBlock } from "../pageBlocks";

/** Capas de aspecto que viajan: fondo/caja, tamaños por dispositivo, espacios, fondos extra, separador, efectos, partes, posición (ES-035), dimensiones (ES-036), tipografía (ES-043) y animación (ES-042). */
export const LOOK_KEYS = ["style", "responsive", "space", "layers", "divider", "effects", "parts", "look", "pos", "box", "typo", "anim", "bx", "unclip", "padInBox"] as const;
export type LookKey = (typeof LOOK_KEYS)[number];
export type Look = Partial<Record<LookKey, unknown>> & { from?: string; /** Botones: su botón de precisión, que vive en `data` */ data?: ButtonLook };
/** Aspecto de precisión guardado en los datos de «Botón» y «Grupo de botones» (del bloque y de cada botón, por posición). */
export interface ButtonLook { bx?: unknown; items?: unknown[] }

/** La visibilidad (por dispositivo y vigencia) no es aspecto: no se copia ni se pisa. */
const clean = (style: unknown): unknown => {
  if (!style || typeof style !== "object") return style;
  const { hideOn: _h, showFrom: _f, showUntil: _u, ...rest } = style as Record<string, unknown>;
  return rest;
};

const BUTTON_TYPES = ["button", "button_group"];
type Bx = Record<string, unknown>;
type ButtonData = { bx?: Bx; items?: Array<{ bx?: Bx }> };
/** El icono y «deshabilitado» son del botón de destino, no del aspecto que se copia. */
const shape = (bx: unknown): Bx | undefined => {
  if (!bx || typeof bx !== "object" || Array.isArray(bx)) return undefined;
  const { icon: _i, disabled: _d, ...rest } = bx as Bx;
  return Object.keys(rest).length ? (JSON.parse(JSON.stringify(rest)) as Bx) : undefined;
};
function withShape<T extends { bx?: Bx }>(target: T, source: unknown): T {
  const own: Bx = {};
  for (const k of ["icon", "disabled"]) if (target.bx?.[k] !== undefined) own[k] = target.bx[k];
  const next = { ...shape(source), ...own };
  const { bx: _old, ...rest } = target;
  return (Object.keys(next).length ? { ...rest, bx: next } : rest) as T;
}

export function copyLook(block: PageBlock): Look {
  const out: Look = { from: block.type };
  if (BUTTON_TYPES.includes(block.type)) {
    const d = block.data as unknown as ButtonData;
    out.data = { ...(shape(d.bx) ? { bx: shape(d.bx) } : {}), ...(d.items ? { items: d.items.map((it) => shape(it.bx) ?? null) } : {}) };
  }
  for (const k of LOOK_KEYS) {
    const v = (block as unknown as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = k === "style" ? clean(v) : JSON.parse(JSON.stringify(v));
  }
  return out;
}

/** Lo leído del portapapeles, si tiene forma de aspecto (solo claves conocidas). */
export function readLook(raw: unknown): Look | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: Look = {};
  if (typeof src.from === "string") out.from = src.from;
  let any = false;
  if (src.data && typeof src.data === "object" && typeof src.from === "string" && BUTTON_TYPES.includes(src.from)) {
    const d = src.data as Record<string, unknown>;
    out.data = { ...(shape(d.bx) ? { bx: shape(d.bx) } : {}), ...(Array.isArray(d.items) ? { items: d.items.map((x) => shape(x) ?? null) } : {}) };
  }
  for (const k of LOOK_KEYS) if (src[k] !== undefined && src[k] !== null) { out[k] = src[k]; any = true; }
  // Un bloque sin aspecto propio también se copia (pegarlo deja el destino «como de fábrica»): basta con saber de qué tipo venía
  return any || out.from ? out : null;
}

/** Aplica el aspecto: las claves ausentes en lo copiado se quitan (queda igual que el original) y la visibilidad propia se conserva. */
export function pasteLook(block: PageBlock, look: Look): PageBlock {
  const next: Record<string, unknown> = { ...(block as unknown as Record<string, unknown>) };
  const mine = (block.style ?? {}) as unknown as Record<string, unknown>;
  for (const k of LOOK_KEYS) {
    if (look[k] === undefined) { delete next[k]; continue; }
    next[k] = JSON.parse(JSON.stringify(look[k]));
  }
  if (look.style !== undefined || mine.hideOn || mine.showFrom || mine.showUntil) {
    const base = (next.style && typeof next.style === "object" ? next.style : {}) as Record<string, unknown>;
    // `hideOn` siempre es una lista (el aspecto copiado no la trae): sin ella el panel de estructura fallaba al leerla
    next.style = { ...base, hideOn: Array.isArray(mine.hideOn) ? mine.hideOn : Array.isArray(base.hideOn) ? base.hideOn : [], ...(mine.showFrom !== undefined ? { showFrom: mine.showFrom } : {}), ...(mine.showUntil !== undefined ? { showUntil: mine.showUntil } : {}) };
  }
  // Entre botones viaja también el botón de precisión; el texto y el enlace del destino no se tocan
  if (look.data && BUTTON_TYPES.includes(block.type)) {
    let data = withShape(block.data as unknown as ButtonData, look.data.bx);
    const items = look.data.items;
    if (items && data.items) data = { ...data, items: data.items.map((it, i) => (i < items.length ? withShape(it, items[i]) : it)) };
    next.data = data;
  }
  return next as unknown as PageBlock;
}
