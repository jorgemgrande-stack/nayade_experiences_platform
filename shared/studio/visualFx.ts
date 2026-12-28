/**
 * Elephant Studio: efectos visuales exactos de una parte (ES-015 sombras, ES-016 transformaciones, ES-018 subrayado de enlaces).
 * Opcionales y por dispositivo; sin configurar no cambia nada. Solo números acotados, colores #rrggbb o del tema y listas
 * cerradas: el CSS lo generamos nosotros, nunca se acepta texto libre.
 */
export interface PartShadow { x: number; y: number; blur: number; spread: number; /** 0–1 */ alpha: number; color: string; inset?: true }
export interface PartTransform { rotate?: number; scale?: number; x?: number; y?: number }
export const LINK_UNDERLINES = ["none", "always", "hover"] as const;
export type LinkUnderline = (typeof LINK_UNDERLINES)[number];
export interface PartFx { shadow?: PartShadow; transform?: PartTransform; underline?: LinkUnderline; image?: PartImage }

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
  const image = normalizeImageFx(r.image);
  if (image) out.image = image;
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

/** Imágenes (ES-017): recorte, filtros, proporción y punto de enfoque exactos. Solo partes de imagen; opcional. */
export const IMAGE_CLIPS = ["circle", "ellipse", "hexagon", "diamond", "arch"] as const;
export type ImageClip = (typeof IMAGE_CLIPS)[number];
export const IMAGE_RATIOS = ["1/1", "4/3", "3/2", "16/9", "21/9", "3/4", "9/16"] as const;
export type ImageRatio = (typeof IMAGE_RATIOS)[number];
export interface ImageFilter { blur?: number; brightness?: number; contrast?: number; grayscale?: number; saturate?: number }
export interface PartImage { clip?: ImageClip; ratio?: ImageRatio; filter?: ImageFilter; /** Punto de enfoque en % */ focusX?: number; focusY?: number }
export const IMAGE_FILTER_LIMITS = { blur: [0, 20], brightness: [50, 150], contrast: [50, 150], grayscale: [0, 100], saturate: [0, 200] } as const;
const CLIP_PATHS: Record<ImageClip, string> = {
  circle: "circle(50% at 50% 50%)",
  ellipse: "ellipse(50% 40% at 50% 50%)",
  hexagon: "polygon(25% 5%,75% 5%,100% 50%,75% 95%,25% 95%,0 50%)",
  diamond: "polygon(50% 0,100% 50%,50% 100%,0 50%)",
  arch: "inset(0 round 50% 50% 0 0)",
};
const NEUTRAL: Record<keyof ImageFilter, number> = { blur: 0, brightness: 100, contrast: 100, grayscale: 0, saturate: 100 };

export function normalizeImageFx(raw: unknown): PartImage | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartImage = {};
  if ((IMAGE_CLIPS as readonly string[]).includes(r.clip as string)) out.clip = r.clip as ImageClip;
  if ((IMAGE_RATIOS as readonly string[]).includes(r.ratio as string)) out.ratio = r.ratio as ImageRatio;
  const fx = r.focusX, fy = r.focusY;
  if (num(fx) !== undefined) out.focusX = Math.round(clampTo(fx as number, 0, 100));
  if (num(fy) !== undefined) out.focusY = Math.round(clampTo(fy as number, 0, 100));
  if (r.filter && typeof r.filter === "object") {
    const f: ImageFilter = {};
    for (const k of Object.keys(IMAGE_FILTER_LIMITS) as Array<keyof ImageFilter>) {
      const v = num((r.filter as Record<string, unknown>)[k]);
      if (v === undefined) continue;
      const [lo, hi] = IMAGE_FILTER_LIMITS[k];
      const c = r2(clampTo(v, lo, hi));
      if (c !== NEUTRAL[k]) f[k] = c;
    }
    if (Object.keys(f).length) out.filter = f;
  }
  return Object.keys(out).length ? out : undefined;
}

/** CSS de una parte de imagen: `box` va al contenedor/imagen; `fit` a la imagen (enfoque). */
export function imageFxCss(i: PartImage | undefined): { box: string; fit: string } {
  if (!i) return { box: "", fit: "" };
  let box = "";
  if (i.clip) box += `clip-path:${CLIP_PATHS[i.clip]}!important;`;
  if (i.ratio) box += `aspect-ratio:${i.ratio}!important;`;
  if (i.filter) {
    const f = i.filter;
    const parts = [f.blur !== undefined ? `blur(${f.blur}px)` : "", f.brightness !== undefined ? `brightness(${f.brightness}%)` : "", f.contrast !== undefined ? `contrast(${f.contrast}%)` : "", f.grayscale !== undefined ? `grayscale(${f.grayscale}%)` : "", f.saturate !== undefined ? `saturate(${f.saturate}%)` : ""].filter(Boolean);
    if (parts.length) box += `filter:${parts.join(" ")}!important;`;
  }
  const fit = i.focusX !== undefined || i.focusY !== undefined ? `object-position:${i.focusX ?? 50}% ${i.focusY ?? 50}%!important;` : "";
  return { box: box + (i.ratio ? "width:100%!important;" : ""), fit: fit + (i.ratio ? "object-fit:cover;" : "") };
}
