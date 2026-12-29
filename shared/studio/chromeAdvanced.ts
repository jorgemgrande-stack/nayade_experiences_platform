/**
 * Elephant Studio ES-044: cabeceras, pies y navegación avanzados.
 *
 * AMPLÍA el ajuste de interfaz que ya existe (`studio_site_ui`, ver siteUi.ts) con un apartado opcional `chrome`: no hay
 * tabla ni clave nueva. Sin `chrome` (todos los sitios existentes) no se genera ni una regla de CSS y la web se ve igual.
 *
 * Todo sale de listas cerradas y de medidas numéricas acotadas; los colores son `#rrggbb` o un token del tema. Nunca texto
 * libre en el CSS. Lo usan el servidor (saneado al guardar y CSS en el HTML inicial), la web, la Vista previa y el editor:
 * la misma función, la misma salida.
 *
 * Los selectores se apoyan en atributos `data-hdr` / `data-hf` que pintan PublicNav y los pies (nada de clases de Tailwind).
 */
import { isPartColor, partColorCss } from "./parts";
import { getActiveBreakpoints, mediaFor } from "./siteBreakpoints";

export const CHROME_ADV_STYLE_ID = "site-chrome-adv";

export const DEVICE_KEYS = ["desktop", "tablet", "mobile"] as const;
export type DeviceKey = (typeof DEVICE_KEYS)[number];
export type PerDevice<T> = Partial<Record<DeviceKey, T>>;

/** Mismos tramos que el resto de Studio (shared/studio/responsive.ts), repetidos aquí para no arrastrar dependencias. */
export const CHROME_MEDIA = {
  get desktop() { return mediaFor("desktop", getActiveBreakpoints()); },
  get tablet() { return mediaFor("tablet", getActiveBreakpoints()); },
  get mobile() { return mediaFor("mobile", getActiveBreakpoints()); },
} as Record<DeviceKey, string>;

export const HEADER_SCROLL_MODES = ["fixed", "hide", "shrink"] as const;
export const LOGO_POSITIONS = ["left", "center"] as const;
export const NAV_ALIGNS = ["left", "center", "right"] as const;
/** Anchos (px) desde los que se usa el menú de escritorio. «all» = siempre menú móvil. Lista cerrada. */
export const MOBILE_BREAKPOINTS = ["1024", "1280", "1536", "all"] as const;
export const MOBILE_PANELS = ["dropdown", "side", "full"] as const;
export const SUBMENU_OPEN = ["hover", "click"] as const;
export const SUBMENU_STYLES = ["card", "flat", "wide"] as const;
export const FEATURED_STYLES = ["solid", "outline", "soft"] as const;
export const ACTIVE_STYLES = ["underline", "pill", "color"] as const;
export const SHADOWS = ["none", "s", "m", "l"] as const;
export const FOOTER_WIDTHS = ["equal", "first", "last"] as const;
export const FOOTER_ORDERS = ["normal", "reverse", "firstLast"] as const;
export const BOTTOM_ALIGNS = ["between", "left", "center", "right"] as const;
export const SOCIAL_SHAPES = ["round", "square", "plain"] as const;

export type HeaderScrollMode = (typeof HEADER_SCROLL_MODES)[number];
export type MobileBreakpoint = (typeof MOBILE_BREAKPOINTS)[number];
export type Shadow = (typeof SHADOWS)[number];

/** Rangos (px) de cada medida: lo que sale de estos límites se recorta, nunca se rechaza todo el ajuste. */
export const CHROME_RANGES = {
  height: [40, 240], padX: [0, 120], padY: [0, 60], maxWidth: [320, 2400], logoHeight: [16, 200],
  gap: [0, 64], after: [0, 2000], shrinkHeight: [40, 200], socialSize: [28, 64], columns: [1, 6],
} as const;

export interface HeaderAdv {
  height?: PerDevice<number>;
  padX?: PerDevice<number>;
  padY?: PerDevice<number>;
  maxWidth?: PerDevice<number>;
  logoHeight?: PerDevice<number>;
  logoPos?: (typeof LOGO_POSITIONS)[number];
  navAlign?: (typeof NAV_ALIGNS)[number];
  gap?: number;
  scroll?: HeaderScrollMode;
  /** Píxeles de desplazamiento tras los que la cabecera se reduce / cambia de fondo / pasa a sólida */
  after?: number;
  shrinkHeight?: number;
  scrolledBg?: string;
  /** Transparente mientras se está arriba del todo (antes de `after` px) */
  transparentTop?: boolean;
  /** Con la cabecera transparente arriba, el contenido sube por debajo de ella (portada a pantalla completa) */
  overlap?: boolean;
  bg?: string;
  text?: string;
  border?: string;
  shadow?: Shadow;
  mobile?: { breakpoint?: MobileBreakpoint; panel?: (typeof MOBILE_PANELS)[number]; bg?: string; text?: string };
  submenu?: { open?: (typeof SUBMENU_OPEN)[number]; style?: (typeof SUBMENU_STYLES)[number]; bg?: string; text?: string };
  /** Elemento del menú que se pinta como botón de acción: el de esta dirección */
  featured?: { url: string; style?: (typeof FEATURED_STYLES)[number]; bg?: string; text?: string };
  active?: { page?: boolean; section?: boolean; style?: (typeof ACTIVE_STYLES)[number]; color?: string };
}

export interface FooterAdv {
  columns?: PerDevice<number>;
  widths?: (typeof FOOTER_WIDTHS)[number];
  order?: PerDevice<(typeof FOOTER_ORDERS)[number]>;
  bottomAlign?: (typeof BOTTOM_ALIGNS)[number];
  bottomBorder?: boolean;
  social?: { size?: number; shape?: (typeof SOCIAL_SHAPES)[number] };
  bg?: string;
  text?: string;
  border?: string;
  shadow?: Shadow;
}

export interface ChromeAdv {
  header?: HeaderAdv;
  footer?: FooterAdv;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const num = (v: unknown, [lo, hi]: readonly [number, number]): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : undefined;
};
const color = (v: unknown): string | undefined => (isPartColor(v) ? (v.startsWith("#") ? v.toLowerCase() : v) : undefined);
const perDevice = <T>(v: unknown, one: (x: unknown) => T | undefined): PerDevice<T> | undefined => {
  if (!isObj(v)) return undefined;
  const out: PerDevice<T> = {};
  for (const d of DEVICE_KEYS) {
    const x = one(v[d]);
    if (x !== undefined) out[d] = x;
  }
  return Object.keys(out).length ? out : undefined;
};
const pdNum = (v: unknown, r: readonly [number, number]) => perDevice(v, (x) => num(x, r));
const put = <T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined) => { if (v !== undefined) o[k] = v; };
/** Mismo criterio que `headerLinkUrl` de siteUi.ts (no se importa para evitar una dependencia circular). */
function headerLinkUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, "") : "";
  if (!s || s.length > 300) return "";
  return /^\/(?![/\\])/.test(s) || /^#[\w-]+$/.test(s) || /^https:\/\/[^\s]+$/i.test(s) || /^(mailto|tel):[^\s]+$/i.test(s) ? s : "";
}
const empty = (o: object) => Object.keys(o).length === 0;

export function parseHeaderAdv(raw: unknown): HeaderAdv | undefined {
  if (!isObj(raw)) return undefined;
  const h: HeaderAdv = {};
  put(h, "height", pdNum(raw.height, CHROME_RANGES.height));
  put(h, "padX", pdNum(raw.padX, CHROME_RANGES.padX));
  put(h, "padY", pdNum(raw.padY, CHROME_RANGES.padY));
  put(h, "maxWidth", pdNum(raw.maxWidth, CHROME_RANGES.maxWidth));
  put(h, "logoHeight", pdNum(raw.logoHeight, CHROME_RANGES.logoHeight));
  put(h, "logoPos", oneOf(LOGO_POSITIONS, raw.logoPos));
  put(h, "navAlign", oneOf(NAV_ALIGNS, raw.navAlign));
  put(h, "gap", num(raw.gap, CHROME_RANGES.gap));
  const scroll = oneOf(HEADER_SCROLL_MODES, raw.scroll);
  if (scroll && scroll !== "fixed") h.scroll = scroll;
  put(h, "after", num(raw.after, CHROME_RANGES.after));
  put(h, "shrinkHeight", num(raw.shrinkHeight, CHROME_RANGES.shrinkHeight));
  put(h, "scrolledBg", color(raw.scrolledBg));
  if (raw.transparentTop === true) h.transparentTop = true;
  if (raw.overlap === true && h.transparentTop) h.overlap = true; // solo tiene sentido con la cabecera transparente
  put(h, "bg", color(raw.bg));
  put(h, "text", color(raw.text));
  put(h, "border", color(raw.border));
  const shadow = oneOf(SHADOWS, raw.shadow);
  if (shadow) h.shadow = shadow;
  if (isObj(raw.mobile)) {
    const m: NonNullable<HeaderAdv["mobile"]> = {};
    const bp = oneOf(MOBILE_BREAKPOINTS, typeof raw.mobile.breakpoint === "number" ? String(raw.mobile.breakpoint) : raw.mobile.breakpoint);
    if (bp && bp !== "1024") m.breakpoint = bp;
    const panel = oneOf(MOBILE_PANELS, raw.mobile.panel);
    if (panel && panel !== "dropdown") m.panel = panel;
    put(m, "bg", color(raw.mobile.bg));
    put(m, "text", color(raw.mobile.text));
    if (!empty(m)) h.mobile = m;
  }
  if (isObj(raw.submenu)) {
    const s: NonNullable<HeaderAdv["submenu"]> = {};
    const open = oneOf(SUBMENU_OPEN, raw.submenu.open);
    if (open && open !== "hover") s.open = open;
    const style = oneOf(SUBMENU_STYLES, raw.submenu.style);
    if (style && style !== "card") s.style = style;
    put(s, "bg", color(raw.submenu.bg));
    put(s, "text", color(raw.submenu.text));
    if (!empty(s)) h.submenu = s;
  }
  if (isObj(raw.featured)) {
    const url = headerLinkUrl(raw.featured.url);
    if (url) {
      const f: NonNullable<HeaderAdv["featured"]> = { url };
      put(f, "style", oneOf(FEATURED_STYLES, raw.featured.style));
      put(f, "bg", color(raw.featured.bg));
      put(f, "text", color(raw.featured.text));
      h.featured = f;
    }
  }
  if (isObj(raw.active)) {
    const a: NonNullable<HeaderAdv["active"]> = {};
    if (raw.active.page === true) a.page = true;
    if (raw.active.section === true) a.section = true;
    put(a, "style", oneOf(ACTIVE_STYLES, raw.active.style));
    put(a, "color", color(raw.active.color));
    if (!empty(a)) h.active = a;
  }
  return empty(h) ? undefined : h;
}

export function parseFooterAdv(raw: unknown): FooterAdv | undefined {
  if (!isObj(raw)) return undefined;
  const f: FooterAdv = {};
  put(f, "columns", pdNum(raw.columns, CHROME_RANGES.columns));
  const widths = oneOf(FOOTER_WIDTHS, raw.widths);
  if (widths && widths !== "equal") f.widths = widths;
  const order = perDevice(raw.order, (x) => { const o = oneOf(FOOTER_ORDERS, x); return o && o !== "normal" ? o : undefined; });
  put(f, "order", order);
  const align = oneOf(BOTTOM_ALIGNS, raw.bottomAlign);
  if (align && align !== "between") f.bottomAlign = align;
  if (raw.bottomBorder === false) f.bottomBorder = false;
  if (isObj(raw.social)) {
    const s: NonNullable<FooterAdv["social"]> = {};
    put(s, "size", num(raw.social.size, CHROME_RANGES.socialSize));
    put(s, "shape", oneOf(SOCIAL_SHAPES, raw.social.shape));
    if (!empty(s)) f.social = s;
  }
  put(f, "bg", color(raw.bg));
  put(f, "text", color(raw.text));
  put(f, "border", color(raw.border));
  const shadow = oneOf(SHADOWS, raw.shadow);
  if (shadow) f.shadow = shadow;
  return empty(f) ? undefined : f;
}

/** Valor guardado → ajustes válidos; lo desconocido se descarta. `undefined` = sin ajustes (la web se ve como siempre). */
export function parseChromeAdv(raw: unknown): ChromeAdv | undefined {
  if (!isObj(raw)) return undefined;
  const out: ChromeAdv = {};
  put(out, "header", parseHeaderAdv(raw.header));
  put(out, "footer", parseFooterAdv(raw.footer));
  return empty(out) ? undefined : out;
}

// ── Lógica pura de comportamiento (la usa la cabecera y las pruebas) ──────────────────────────────────────────────────

export type HeaderScrollState = "top" | "scrolled" | "hidden";

/** Margen (px) de desplazamiento antes de ocultar o mostrar la cabecera: evita parpadeos con el rebote del trackpad. */
export const HIDE_DELTA = 6;

/**
 * Estado de la cabecera tras un desplazamiento. `menuOpen` o el foco dentro la mantienen visible. Sin modo «hide» nunca
 * se oculta; con «shrink», «scrolled» pasado `after`; con «transparentTop», «top» mientras no se pase `after`.
 */
export function nextHeaderState(prev: { y: number; state: HeaderScrollState }, y: number, cfg: Pick<HeaderAdv, "scroll" | "after" | "transparentTop" | "scrolledBg">, keepVisible = false): { y: number; state: HeaderScrollState } {
  const after = cfg.after ?? 80;
  const past = y > after;
  if (!past) return { y, state: "top" };
  if (cfg.scroll === "hide" && !keepVisible) {
    const dy = y - prev.y;
    if (dy > HIDE_DELTA) return { y, state: "hidden" };
    if (dy < -HIDE_DELTA) return { y, state: "scrolled" };
    return { y: prev.y, state: prev.state === "top" ? "scrolled" : prev.state };
  }
  return { y, state: "scrolled" };
}

/** ¿Alguno de los ajustes necesita seguir el desplazamiento? (si no, no se registra ningún oyente) */
export const needsScroll = (h: HeaderAdv | undefined): boolean => !!h && (h.scroll === "hide" || h.scroll === "shrink" || !!h.transparentTop || !!h.scrolledBg);

/** Identificador de la sección activa: la última cuyo borde superior ya pasó la cabecera (`offset` px); null si ninguna. */
export function activeSectionId(sections: ReadonlyArray<{ id: string; top: number }>, offset: number): string | null {
  let current: string | null = null;
  let best = -Infinity;
  for (const s of sections) {
    if (s.top <= offset + 1 && s.top > best) { best = s.top; current = s.id; }
  }
  return current;
}

/** Ancla (sin «#») de un enlace del menú que apunta a esta misma página; null si es otra página, otro sitio o no lleva ancla. */
export function sameDocumentHash(href: string, pathname: string): string | null {
  const i = href.indexOf("#");
  if (i < 0 || i === href.length - 1) return null;
  const path = href.slice(0, i);
  if (path && path !== pathname && path.replace(/\/$/, "") !== pathname.replace(/\/$/, "")) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) return null;
  const raw = href.slice(i + 1).split("?")[0];
  try { return decodeURIComponent(raw) || null; } catch { return raw || null; }
}

/** ¿El ancho de la ventana está por debajo del punto de ruptura elegido (menú móvil forzado)? 1024 no fuerza nada (es el de serie). */
export function forcesMobileMenu(bp: MobileBreakpoint | undefined, width: number): boolean {
  if (!bp || bp === "1024") return false;
  if (bp === "all") return true;
  return width < Number(bp);
}

// ── CSS ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Prefijo con más peso que la paleta del sitio (`html.site-palette [data-site-header]…`): lo elegido aquí manda. */
const P = ":root:root:root";
const H = `${P} [data-site-header]`;
const F = `${P} [data-hf="footer"]`;
const SHADOW_CSS: Record<Shadow, string> = {
  none: "none",
  s: "0 1px 3px rgba(0,0,0,.12)",
  m: "0 4px 14px rgba(0,0,0,.14)",
  l: "0 10px 30px rgba(0,0,0,.18)",
};
const px = (n: number) => `${n}px`;

function perDeviceRules(v: PerDevice<number> | undefined, rule: (n: number) => string): string {
  if (!v) return "";
  return DEVICE_KEYS.map((d) => (v[d] === undefined ? "" : `@media ${CHROME_MEDIA[d]}{${rule(v[d] as number)}}`)).join("");
}

/** CSS de la cabecera ("" si no hay ajustes). */
export function headerAdvCss(h: HeaderAdv | undefined): string {
  if (!h) return "";
  const css: string[] = [];
  const wrap = `${H} [data-hdr="wrap"]`;
  const row = `${H} [data-hdr="row"]`;
  // Altura: la de la cabecera completa; `--hdr-h` la usan el relleno del contenido y el panel móvil
  css.push(perDeviceRules(h.height, (n) => `:root{--hdr-h:${px(n)}}${wrap}{height:${px(n)}!important;box-sizing:border-box}${row}{height:100%!important}${P} [data-site-root]>main:not([data-hero-overlay]){padding-top:${px(n)}!important}`));
  css.push(perDeviceRules(h.padX, (n) => `${wrap}{padding-left:${px(n)}!important;padding-right:${px(n)}!important}`));
  css.push(perDeviceRules(h.padY, (n) => `${wrap}{padding-top:${px(n)}!important;padding-bottom:${px(n)}!important;box-sizing:border-box}`));
  css.push(perDeviceRules(h.maxWidth, (n) => `${wrap}{max-width:${px(n)}!important;margin-left:auto!important;margin-right:auto!important}`));
  css.push(perDeviceRules(h.logoHeight, (n) => `${H} [data-hdr="logo"] img{height:${px(n)}!important;width:auto!important;max-width:none}`));
  const classic = `${H}[data-hdr-layout="classic"]`;
  if (h.logoPos === "center") {
    css.push(`${classic} [data-hdr="row"]{display:grid!important;grid-template-columns:1fr auto 1fr;justify-content:normal}${classic} [data-hdr="logo"]{grid-column:2;grid-row:1;justify-self:center}${classic} [data-hdr="nav"]{grid-column:1;grid-row:1;margin:0!important}${classic} [data-hdr="end"],${classic} [data-hdr="mobile"]{grid-column:3;grid-row:1;justify-self:end}`);
  }
  if (h.navAlign) {
    const m = h.navAlign === "left" ? "margin-right:auto!important;margin-left:0!important" : h.navAlign === "right" ? "margin-left:auto!important;margin-right:0!important" : "margin-left:auto!important;margin-right:auto!important";
    const j = h.navAlign === "left" ? "start" : h.navAlign === "right" ? "end" : "center";
    css.push(h.logoPos === "center" ? `${classic} [data-hdr="nav"]{justify-self:${j}}` : `${classic} [data-hdr="nav"]{${m}}`);
  }
  if (h.gap !== undefined) css.push(`${H} [data-hdr="nav"],${H} [data-hdr="end"]{gap:${px(h.gap)}!important}`);
  // Aspecto de la barra
  const bar: string[] = [];
  if (h.bg) bar.push(`background:${partColorCss(h.bg)}!important`);
  if (h.text) bar.push(`color:${partColorCss(h.text)}`, `--foreground:${partColorCss(h.text)}`, `--muted-foreground:${partColorCss(h.text)}`);
  if (h.border) bar.push(`border-bottom:1px solid ${partColorCss(h.border)}!important`);
  if (h.shadow) bar.push(`box-shadow:${SHADOW_CSS[h.shadow]}!important`);
  if (bar.length) css.push(`${H}{${bar.join(";")}}`);
  // Comportamiento al desplazar (el estado lo pone la cabecera en `data-hdr-state`)
  const motion = `@media (prefers-reduced-motion:no-preference){${H}{transition:transform .28s ease,background-color .25s ease,box-shadow .25s ease}${wrap}{transition:height .25s ease}}`;
  if (needsScroll(h)) css.push(motion);
  if (h.scroll === "hide") css.push(`${H}[data-hdr-state="hidden"]:not(:focus-within){transform:translateY(-100%)}`);
  if (h.scroll === "shrink") {
    const s = h.shrinkHeight ?? 56;
    css.push(`${H}[data-hdr-state="scrolled"] [data-hdr="wrap"],${H}[data-hdr-state="hidden"] [data-hdr="wrap"]{height:${px(s)}!important;box-sizing:border-box}${H}[data-hdr-state="scrolled"] [data-hdr="logo"] img{height:${px(Math.max(16, s - 16))}!important;width:auto!important}`);
  }
  if (h.scrolledBg) css.push(`${H}[data-hdr-state="scrolled"],${H}[data-hdr-state="hidden"]{background:${partColorCss(h.scrolledBg)}!important}`);
  if (h.transparentTop) {
    css.push(`${H}[data-hdr-state="top"]:not([data-hdr-open]){background:transparent!important;box-shadow:none!important;border-color:transparent!important}`);
    if (h.overlap) css.push(`${P} [data-site-root]>main{padding-top:0!important}`);
  }
  // Menú móvil
  const mob = h.mobile;
  if (mob?.panel === "side" || mob?.panel === "full") {
    const side = mob.panel === "side";
    css.push(`${H} [data-hdr="panel"]{position:fixed!important;left:auto;right:0;top:var(--hdr-live,var(--hdr-h,80px));max-height:none!important;overflow-y:auto;${side ? "width:min(88vw,360px);height:calc(100dvh - var(--hdr-live,var(--hdr-h,80px)));transform:translateX(100%)" : "left:0;width:100%;height:calc(100dvh - var(--hdr-live,var(--hdr-h,80px)));transform:translateY(-12px);opacity:0"};visibility:hidden}${H} [data-hdr="panel"][data-open="true"]{transform:none;opacity:1;visibility:visible}`);
    css.push(`@media (prefers-reduced-motion:no-preference){${H} [data-hdr="panel"]{transition:transform .28s ease,opacity .2s ease,visibility 0s linear .28s}${H} [data-hdr="panel"][data-open="true"]{transition:transform .28s ease,opacity .2s ease}}`);
  }
  const panel: string[] = [];
  if (mob?.bg) panel.push(`background:${partColorCss(mob.bg)}!important`);
  if (mob?.text) panel.push(`color:${partColorCss(mob.text)}`, `--foreground:${partColorCss(mob.text)}`, `--muted-foreground:${partColorCss(mob.text)}`);
  if (panel.length) css.push(`${H} [data-hdr="panel"]{${panel.join(";")}}`);
  // Submenús
  const sm = h.submenu;
  const sub = `${H} [data-hdr="submenu"]`;
  if (sm?.style === "flat") css.push(`${sub}{border-radius:0!important;box-shadow:none!important;border:1px solid var(--border)!important;width:auto!important;min-width:14rem}`);
  if (sm?.style === "wide") css.push(`${sub}{width:20rem!important}`);
  if (sm?.bg) css.push(`${sub},${sub} [data-site-surface]{background:${partColorCss(sm.bg)}!important}`);
  if (sm?.text) css.push(`${sub} a,${sub} button{color:${partColorCss(sm.text)}!important}`);
  // Elemento destacado: botón de acción dentro del menú
  const ft = h.featured;
  if (ft) {
    const sel = `${H} [data-featured="true"]`;
    const bg = partColorCss(ft.bg ?? "accent");
    const fg = ft.text ? partColorCss(ft.text) : null;
    const style = ft.style ?? "solid";
    const base = "border-radius:9999px!important;padding:.5rem 1.25rem!important;font-weight:600!important";
    css.push(style === "solid" ? `${sel}{${base};background:${bg}!important;color:${fg ?? "var(--accent-foreground,#fff)"}!important}` : style === "outline" ? `${sel}{${base};background:transparent!important;border:2px solid ${bg}!important;color:${fg ?? bg}!important}` : `${sel}{${base};background:color-mix(in srgb,${bg} 16%,transparent)!important;color:${fg ?? bg}!important}`);
  }
  // Página y sección activas
  const act = h.active;
  if (act && (act.page || act.section)) {
    const c = partColorCss(act.color ?? "primary");
    const marks = [act.page ? `${H} [aria-current="page"]` : "", act.section ? `${H} [data-active-section="true"]` : ""].filter(Boolean);
    const sel = marks.join(",");
    const style = act.style ?? "underline";
    css.push(style === "pill" ? `${sel}{background:color-mix(in srgb,${c} 14%,transparent)!important;color:${c}!important;border-radius:9999px}` : style === "color" ? `${sel}{color:${c}!important;font-weight:700}` : `${sel}{color:${c}!important;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:8px}`);
  }
  // Los anclas de la página no quedan bajo la cabecera fija
  css.push(`${P} main [id]{scroll-margin-top:calc(var(--hdr-live,var(--hdr-h,80px)) + 12px)}`);
  // Accesibilidad: foco siempre visible dentro de la cabecera
  css.push(`${H} :is(a,button,[tabindex]):focus-visible{outline:2px solid currentColor;outline-offset:2px}`);
  return css.join("");
}

/** CSS del pie ("" si no hay ajustes). */
export function footerAdvCss(f: FooterAdv | undefined): string {
  if (!f) return "";
  const css: string[] = [];
  const cols = `${P} [data-hf="cols"]`;
  const widths = f.widths ?? "equal";
  if (f.columns) {
    css.push(perDeviceRules(f.columns, (n) => {
      const rest = Math.max(0, n - 1);
      const t = n === 1 ? "minmax(0,1fr)" : widths === "first" ? `minmax(0,2fr) repeat(${rest},minmax(0,1fr))` : widths === "last" ? `repeat(${rest},minmax(0,1fr)) minmax(0,2fr)` : `repeat(${n},minmax(0,1fr))`;
      return `${cols}{display:grid!important;grid-template-columns:${t}!important}`;
    }));
  }
  if (f.order) {
    css.push(DEVICE_KEYS.map((d) => {
      const o = f.order?.[d];
      if (!o) return "";
      const rules = o === "reverse" ? Array.from({ length: 8 }, (_, i) => `${cols}>:nth-child(${i + 1}){order:${8 - i}}`).join("") : `${cols}>:nth-child(1){order:9}`;
      return `@media ${CHROME_MEDIA[d]}{${rules}}`;
    }).join(""));
  }
  if (f.bottomAlign || f.bottomBorder === false) {
    const j = f.bottomAlign === "left" ? "flex-start" : f.bottomAlign === "right" ? "flex-end" : f.bottomAlign === "center" ? "center" : "space-between";
    css.push(`${P} [data-hf="bottom"]${f.bottomBorder === false ? "{border-top:0!important}" : "{}"}`);
    if (f.bottomAlign) css.push(`${P} [data-hf="bottom"]>div{justify-content:${j}!important}`);
  }
  if (f.social) {
    const s = f.social;
    const a = `${P} [data-hf="social"] a`;
    if (s.size) css.push(`${a}{width:${px(s.size)}!important;height:${px(s.size)}!important;min-height:0!important;padding:0!important;justify-content:center}${a} svg{width:${px(Math.round(s.size * 0.5))};height:${px(Math.round(s.size * 0.5))}}`);
    if (s.shape === "round") css.push(`${a}{border-radius:9999px!important}`);
    if (s.shape === "square") css.push(`${a}{border-radius:8px!important}`);
    if (s.shape === "plain") css.push(`${a}{border-color:transparent!important;background:transparent!important}`);
  }
  const box: string[] = [];
  if (f.bg) box.push(`background:${partColorCss(f.bg)}!important`);
  if (f.text) box.push(`color:${partColorCss(f.text)}!important`);
  if (f.border) box.push(`border-color:${partColorCss(f.border)}!important`);
  if (f.shadow) box.push(`box-shadow:${SHADOW_CSS[f.shadow]}!important`);
  if (box.length) css.push(`${F}{${box.join(";")}}`);
  if (f.text) css.push(`${F} :is(p,a,span,li,button,h2,small){color:${partColorCss(f.text)}!important}`);
  if (f.border) css.push(`${F} [data-hf="bottom"],${F} [class*="border-t"]{border-color:${partColorCss(f.border)}!important}`);
  css.push(`${F} :is(a,button):focus-visible{outline:2px solid currentColor;outline-offset:2px}`);
  return css.join("");
}

/** Hoja de estilos completa de cabecera y pie ("" si no hay ajustes: la web se ve igual que antes). */
export function chromeAdvCss(c: ChromeAdv | undefined | null): string {
  if (!c) return "";
  return `${headerAdvCss(c.header)}${footerAdvCss(c.footer)}`;
}

/** Escribe la hoja en el HTML que sirve el servidor, para que no haya un primer renderizado distinto. */
export function applyChromeAdvHtml(html: string, c: ChromeAdv | undefined | null): string {
  const css = chromeAdvCss(c);
  return css ? html.replace(/<\/head>/, () => `<style id="${CHROME_ADV_STYLE_ID}">${css}</style></head>`) : html;
}
