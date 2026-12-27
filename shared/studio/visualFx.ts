/**
 * Elephant Studio: efectos visuales exactos de una parte (ES-015 sombras, ES-016 transformaciones, ES-018 subrayado de enlaces).
 * Opcionales y por dispositivo; sin configurar no cambia nada. Solo números acotados, colores #rrggbb o del tema y listas
 * cerradas: el CSS lo generamos nosotros, nunca se acepta texto libre.
 */
export interface PartShadow { x: number; y: number; blur: number; spread: number; /** 0–1 */ alpha: number; color: string; inset?: true }
export interface PartTransform { rotate?: number; scale?: number; x?: number; y?: number }
export const LINK_UNDERLINES = ["none", "always", "hover"] as const;
export type LinkUnderline = (typeof LINK_UNDERLINES)[number];
export interface PartFx { shadow?: PartShadow; transform?: PartTransform; underline?: LinkUnderline }

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const clampTo = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

export const SHADOW_LIMITS = { offset: [-100, 100], blur: [0, 200], spread: [-50, 100], alpha: [0, 1] } as const;
export const TRANSFORM_LIMITS = { rotate: [-180, 180], scale: [0.5, 2], move: [-200, 200] } as const;

export function normalizeShadow(raw: unknown, isColor: (v: unknown) => v is string): PartShadow | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const color = isColor(r.color) ? r.color : "foreground";
  const f = (v: unknown, [lo, hi]: readonly [number, number], d: number) => r2(clampTo(num(v) ?? d, lo, hi));
  const s: PartShadow = { x: f(r.x, SHADOW_LIMITS.offset, 0), y: f(r.y, SHADOW_LIMITS.offset, 4), blur: f(r.blur, SHADOW_LIMITS.blur, 12), spread: f(r.spread, SHADOW_LIMITS.spread, 0), alpha: f(r.alpha, SHADOW_LIMITS.alpha, 0.25), color };
  if (r.inset === true) s.inset = true;
  return s.alpha === 0 ? undefined : s;
}

export function normalizeTransform(raw: unknown): PartTransform | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartTransform = {};
  const rot = num(r.rotate), sc = num(r.scale), x = num(r.x), y = num(r.y);
  if (rot !== undefined && rot !== 0) out.rotate = r2(clampTo(rot, ...TRANSFORM_LIMITS.rotate));
  if (sc !== undefined && sc !== 1) out.scale = r2(clampTo(sc, ...TRANSFORM_LIMITS.scale));
  if (x !== undefined && x !== 0) out.x = r2(clampTo(x, ...TRANSFORM_LIMITS.move));
  if (y !== undefined && y !== 0) out.y = r2(clampTo(y, ...TRANSFORM_LIMITS.move));
  return Object.keys(out).length ? out : undefined;
}

export function normalizeFx(raw: unknown, isColor: (v: unknown) => v is string): PartFx | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartFx = {};
  const shadow = normalizeShadow(r.shadow, isColor);
  if (shadow) out.shadow = shadow;
  const transform = normalizeTransform(r.transform);
  if (transform) out.transform = transform;
  if ((LINK_UNDERLINES as readonly string[]).includes(r.underline as string)) out.underline = r.underline as LinkUnderline;
  return Object.keys(out).length ? out : undefined;
}

/**
 * CSS de una parte. `text`: usa text-shadow (sin dispersión ni interior). `colorCss` convierte #rrggbb / token del tema.
 * El subrayado se devuelve aparte porque también debe llegar a los enlaces de dentro (`a`).
 */
export function fxCss(fx: PartFx | undefined, text: boolean, colorCss: (c: string) => string): { own: string; links: string; linksHover: string } {
  const none = { own: "", links: "", linksHover: "" };
  if (!fx) return none;
  let own = "";
  if (fx.shadow) {
    const s = fx.shadow;
    const col = `color-mix(in srgb,${colorCss(s.color)} ${Math.round(s.alpha * 100)}%,transparent)`;
    own += text ? `text-shadow:${s.x}px ${s.y}px ${s.blur}px ${col}!important;` : `box-shadow:${s.inset ? "inset " : ""}${s.x}px ${s.y}px ${s.blur}px ${s.spread}px ${col}!important;`;
  }
  if (fx.transform) {
    const t = fx.transform;
    const fns = [t.x !== undefined || t.y !== undefined ? `translate(${t.x ?? 0}px,${t.y ?? 0}px)` : "", t.rotate !== undefined ? `rotate(${t.rotate}deg)` : "", t.scale !== undefined ? `scale(${t.scale})` : ""].filter(Boolean);
    own += `transform:${fns.join(" ")}!important;transform-origin:center!important;`;
  }
  const deco = (v: string) => `text-decoration:${v}!important;`;
  if (fx.underline === "none") return { own, links: deco("none"), linksHover: "" };
  if (fx.underline === "always") return { own, links: deco("underline"), linksHover: "" };
  if (fx.underline === "hover") return { own, links: deco("none"), linksHover: deco("underline") };
  return { own, links: "", linksHover: "" };
}

export function setFxProp<K extends keyof PartFx>(fx: PartFx | undefined, key: K, value: PartFx[K] | undefined, isColor: (v: unknown) => v is string): PartFx | undefined {
  const next: PartFx = { ...(fx ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return normalizeFx(next, isColor);
}
