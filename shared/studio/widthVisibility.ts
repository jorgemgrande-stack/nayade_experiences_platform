/**
 * Visibilidad por intervalos de anchura (BE-13). Propiedad OPCIONAL de cualquier bloque (`block.vis`, registro `blockExt`): reglas
 * en px exactos sobre el ancho de la ventana (en el lienzo, el del iframe emulado: son media queries reales).
 *
 * Reglas (`k`): `from` visible desde `a` px; `until` visible hasta `a` px; `between` visible entre `a` y `b` px;
 * `hideBetween` oculto entre `a` y `b` px. Extremos incluidos.
 *
 * Precedencia (la explica el inspector):
 *  1. Los tres interruptores de dispositivo (`style.hideOn`) mandan: un bloque oculto en un dispositivo sigue oculto en todo su
 *     intervalo de anchuras (ordenador ≥ 1024 px, tableta 768-1023 px, móvil ≤ 767 px) diga lo que diga una regla.
 *  2. Las reglas «visible…» se unen: el bloque solo se ve dentro de alguna de ellas (si hay al menos una).
 *  3. Las reglas «oculto entre» restan siempre, también de las zonas visibles.
 * Sin reglas el bloque se pinta exactamente igual que antes. Se oculta con `display:none` (no ocupa sitio ni deja hueco).
 */
import { complementRanges, makeRange, mergeRanges, normalizeList, rangeMatches, rangesQuery, widthPx, MAX_WIDTH_RULES, type WidthRange } from "./breakpointRules";

export const VIS_KINDS = ["from", "until", "between", "hideBetween"] as const;
export type VisKind = (typeof VIS_KINDS)[number];

export interface VisRule {
  k: VisKind;
  /** Anchura (px): la única en `from`/`until`; el extremo menor en `between`/`hideBetween`. */
  a: number;
  /** Extremo mayor (px), solo en `between`/`hideBetween`. */
  b?: number;
}
export interface BlockVis {
  rules: VisRule[];
}

const TWO = (k: VisKind) => k === "between" || k === "hideBetween";
export const visNeedsTwo = TWO;

/** Regla limpia o `undefined` (basura, fuera de 200-4000 px o a > b). */
export function normalizeVisRule(raw: unknown): VisRule | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const k = VIS_KINDS.find((x) => x === r.k);
  if (!k) return undefined;
  const a = widthPx(r.a);
  if (a === undefined) return undefined;
  if (!TWO(k)) return { k, a };
  const b = widthPx(r.b);
  return b === undefined || a > b ? undefined : { k, a, b };
}

/** Saneado de `block.vis`: hasta 6 reglas válidas sin duplicados; sin ninguna no se guarda. */
export function normalizeVis(raw: unknown): BlockVis | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const rules = normalizeList((raw as { rules?: unknown }).rules, normalizeVisRule, MAX_WIDTH_RULES);
  return rules.length ? { rules } : undefined;
}

/** Intervalos donde las reglas «visible…» dejan ver el bloque (unión). */
function visibleWindows(rules: readonly VisRule[]): WidthRange[] {
  const out: WidthRange[] = [];
  for (const r of rules) {
    const w = r.k === "from" ? makeRange(r.a, Infinity) : r.k === "until" ? makeRange(0, r.a) : r.k === "between" ? makeRange(r.a, r.b ?? r.a) : undefined;
    if (w) out.push(w);
  }
  return out;
}

/** Intervalos de anchura en los que las reglas ocultan el bloque (unidos, ordenados). `[]` = nunca por reglas. */
export function hiddenRanges(vis: BlockVis | undefined | null): WidthRange[] {
  if (!vis?.rules.length) return [];
  const windows = visibleWindows(vis.rules);
  const hidden: WidthRange[] = windows.length ? complementRanges(windows) : [];
  for (const r of vis.rules) if (r.k === "hideBetween") hidden.push({ min: r.a, max: r.b ?? r.a });
  return mergeRanges(hidden);
}

/** Intervalos de anchura de cada dispositivo (coinciden con `DEVICE_MEDIA`: móvil < 768, tableta 768-1023, ordenador ≥ 1024). */
export const DEVICE_WIDTHS = { mobile: [0, 768], tablet: [768, 1024], desktop: [1024, Infinity] } as const;

/** ¿Está oculto el bloque a esta anchura (px)? `hideOn` = interruptores de dispositivo del bloque. */
export function isHiddenAtWidth(hideOn: readonly string[] | undefined, vis: BlockVis | undefined | null, width: number): boolean {
  for (const [d, [lo, hi]] of Object.entries(DEVICE_WIDTHS)) if (hideOn?.includes(d) && width >= lo && width < hi) return true;
  return hiddenRanges(vis).some((r) => rangeMatches(r, width));
}

/** Media query (sin `@media`) de las anchuras donde las reglas ocultan el bloque; `""` si no hay. */
export const hiddenQuery = (vis: BlockVis | undefined | null): string => rangesQuery(hiddenRanges(vis));

const SAFE_ID = /^[a-z0-9-]{1,40}$/i;

/** Selector del envoltorio de visibilidad de un bloque. */
export const visSelector = (id: string): string => `[data-vis="${id}"]`;

/** CSS de visibilidad por reglas de un bloque (`""` sin reglas, o si ninguna oculta nada). */
export function visCss(block: { id: string; vis?: BlockVis }): string {
  if (!block.vis || !SAFE_ID.test(block.id)) return "";
  const q = hiddenQuery(block.vis);
  return q ? `@media ${q}{${visSelector(block.id)}{display:none!important}}` : "";
}
