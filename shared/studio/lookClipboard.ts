/** Elephant Studio: copiar y pegar el ASPECTO de un bloque (ES-026), sin su contenido ni su visibilidad. Parte pura. */
import type { PageBlock } from "../pageBlocks";

/** Capas de aspecto que viajan: fondo/caja, tamaños por dispositivo, espacios, fondos extra, separador, efectos, partes, posición (ES-035), dimensiones (ES-036), tipografía (ES-043) y animación (ES-042). */
export const LOOK_KEYS = ["style", "responsive", "space", "layers", "divider", "effects", "parts", "look", "pos", "box", "typo", "anim", "unclip", "padInBox"] as const;
export type LookKey = (typeof LOOK_KEYS)[number];
export type Look = Partial<Record<LookKey, unknown>> & { from?: string };

/** La visibilidad (por dispositivo y vigencia) no es aspecto: no se copia ni se pisa. */
const clean = (style: unknown): unknown => {
  if (!style || typeof style !== "object") return style;
  const { hideOn: _h, showFrom: _f, showUntil: _u, ...rest } = style as Record<string, unknown>;
  return rest;
};

export function copyLook(block: PageBlock): Look {
  const out: Look = { from: block.type };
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
  return next as unknown as PageBlock;
}
