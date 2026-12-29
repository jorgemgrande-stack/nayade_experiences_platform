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
import { sanitizeSvg } from "./svgSafe";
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
/** Acciones de la cabecera que se pueden ordenar, ocultar por dispositivo y llevar un icono propio (cada una lleva `data-hdr-act`). */
export const ACTION_KEYS = ["phone", "social", "lang", "shop", "contact", "coupon", "cta", "account", "mode", "cart"] as const;
export type ActionKey = (typeof ACTION_KEYS)[number];
export const ACTION_LABELS: Record<ActionKey, string> = { phone: "Teléfono", social: "Redes sociales", lang: "Idioma", shop: "Tienda", contact: "Contacto", coupon: "Canjear cupón", cta: "Botón destacado", account: "Acceso y segundo botón", mode: "Claro/oscuro", cart: "Carrito" };
export const ACTIONS_POS = ["end", "afterLogo", "start"] as const;
export const VSEP_SLOTS = ["afterLogo", "navItems", "beforeActions", "actionItems"] as const;
export const HSEP_SLOTS = ["top", "bottom", "panelItems"] as const;
export const SEP_STYLES = ["solid", "dashed", "dotted"] as const;
export const LOGO_FITS = ["contain", "cover"] as const;
export const MOBILE_EFFECTS = ["slide", "fade", "none"] as const;
export const SUBMENU_EFFECTS = ["default", "fade", "none"] as const;
export const EASINGS = ["ease", "ease-in-out", "linear", "snappy"] as const;
export const EASING_CSS: Record<(typeof EASINGS)[number], string> = { ease: "ease", "ease-in-out": "ease-in-out", linear: "linear", snappy: "cubic-bezier(.2,.8,.2,1)" };
export const MEGA_WIDTHS = ["item", "container", "full"] as const;
export const COMPOSE_MODES = ["replace", "above", "below"] as const;
export const CHROME_PAGES_MAX = 12;
export const CHROME_ICONS_MAX = 24;
export const CHROME_MEGA_MAX = 8;

export type HeaderScrollMode = (typeof HEADER_SCROLL_MODES)[number];
export type MobileBreakpoint = (typeof MOBILE_BREAKPOINTS)[number];
export type Shadow = (typeof SHADOWS)[number];

/** Rangos (px) de cada medida: lo que sale de estos límites se recorta, nunca se rechaza todo el ajuste. */
export const CHROME_RANGES = {
  height: [40, 240], padX: [0, 120], padY: [0, 60], maxWidth: [320, 2400], logoHeight: [16, 200],
  gap: [0, 64], after: [0, 2000], shrinkHeight: [40, 200], socialSize: [28, 64], columns: [1, 6],
  logoWidth: [16, 600], order: [-20, 20], sepThickness: [1, 6], sepLength: [8, 64], iconSize: [12, 48], mobileMs: [0, 800], submenuMs: [0, 600], closeDelay: [0, 1500],
} as const;

/** Acción de la cabecera: orden (CSS `order`, por dispositivo) y ocultación por dispositivo. */
export interface ActionAdv { order?: PerDevice<number>; hidden?: PerDevice<boolean> }
/** Separadores: verticales entre grupos o elementos y horizontales (filetes). Un solo estilo para todos. */
export interface SeparatorsAdv {
  vertical?: (typeof VSEP_SLOTS)[number][];
  horizontal?: (typeof HSEP_SLOTS)[number][];
  color?: string;
  thickness?: number;
  length?: number;
  style?: (typeof SEP_STYLES)[number];
}
/** Icono propio de un enlace del menú (por su dirección) o de una acción (`action:<clave>`): uno de serie o un SVG propio saneado. */
export interface ChromeIconAdv { target: string; icon?: string; svg?: string; only?: boolean; size?: number; after?: boolean }
/** Megamenú: el elemento del menú con esta dirección abre el contenido de un bloque global (diseñado libremente en Studio). */
export interface MegaMenuAdv { url: string; globalKey: string; width?: (typeof MEGA_WIDTHS)[number] }
/** Cabecera o pie compuestos con contenedores: el bloque global sustituye o acompaña a la estructura de serie. */
export interface ComposeAdv { globalKey: string; mode: (typeof COMPOSE_MODES)[number] }

export interface HeaderAdv {
  height?: PerDevice<number>;
  padX?: PerDevice<number>;
  padY?: PerDevice<number>;
  maxWidth?: PerDevice<number>;
  logoHeight?: PerDevice<number>;
  /** Anchura exacta del logotipo (independiente de la altura); con las dos, `logoFit` decide si se recorta */
  logoWidth?: PerDevice<number>;
  logoFit?: (typeof LOGO_FITS)[number];
  logoPos?: (typeof LOGO_POSITIONS)[number];
  navAlign?: (typeof NAV_ALIGNS)[number];
  gap?: number;
  /** Separación propia del grupo de acciones (sin ella, la de `gap`) */
  gapActions?: number;
  /** Dónde se colocan las acciones respecto al logotipo y el menú */
  actionsPos?: (typeof ACTIONS_POS)[number];
  actions?: Partial<Record<ActionKey, ActionAdv>>;
  separators?: SeparatorsAdv;
  icons?: ChromeIconAdv[];
  mega?: MegaMenuAdv[];
  compose?: ComposeAdv;
  /** Solo útil en una página concreta (`pages`): cabecera oculta */
  hidden?: boolean;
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
  mobile?: {
    breakpoint?: MobileBreakpoint; panel?: (typeof MOBILE_PANELS)[number]; bg?: string; text?: string;
    /** Animación de apertura y cierre: duración (ms), curva y efecto */
    duration?: number; easing?: (typeof EASINGS)[number]; effect?: (typeof MOBILE_EFFECTS)[number];
    /** Cierre: al elegir un enlace (de serie sí) y al pulsar fuera del panel (de serie no) */
    closeOnLink?: boolean; closeOnOutside?: boolean;
  };
  submenu?: { open?: (typeof SUBMENU_OPEN)[number]; style?: (typeof SUBMENU_STYLES)[number]; bg?: string; text?: string; duration?: number; effect?: (typeof SUBMENU_EFFECTS)[number]; closeDelay?: number };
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
  /** Separadores del pie: vertical entre columnas y filetes horizontales (arriba y sobre la franja inferior) */
  separators?: { vertical?: boolean; top?: boolean; color?: string; thickness?: number; style?: (typeof SEP_STYLES)[number] };
  compose?: ComposeAdv;
  hidden?: boolean;
  bg?: string;
  text?: string;
  border?: string;
  shadow?: Shadow;
}

/** Ajustes distintos para las páginas que casan con `match` (una ruta o `/ruta/*`): se aplican sobre los generales. */
export interface PageChromeAdv { match: string; header?: HeaderAdv; footer?: FooterAdv }
export interface ChromeAdv {
  header?: HeaderAdv;
  footer?: FooterAdv;
  pages?: PageChromeAdv[];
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

const GLOBAL_KEY = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ICON_NAME = /^[a-z][a-z0-9-]{0,39}$/;

function parseActions(raw: unknown): HeaderAdv["actions"] | undefined {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<HeaderAdv["actions"]> = {};
  for (const k of ACTION_KEYS) {
    const a = raw[k];
    if (!isObj(a)) continue;
    const one: ActionAdv = {};
    put(one, "order", perDevice(a.order, (x) => { const n = num(x, CHROME_RANGES.order); return n === 0 ? undefined : n; }));
    put(one, "hidden", perDevice(a.hidden, (x) => (x === true ? true : undefined)));
    if (!empty(one)) out[k] = one;
  }
  return empty(out) ? undefined : out;
}

function parseSeparators(raw: unknown): SeparatorsAdv | undefined {
  if (!isObj(raw)) return undefined;
  const s: SeparatorsAdv = {};
  const pick = <T extends string>(list: readonly T[], v: unknown): T[] | undefined => {
    const got = list.filter((x) => Array.isArray(v) && (v as unknown[]).includes(x));
    return got.length ? got : undefined;
  };
  put(s, "vertical", pick(VSEP_SLOTS, raw.vertical));
  put(s, "horizontal", pick(HSEP_SLOTS, raw.horizontal));
  if (!s.vertical && !s.horizontal) return undefined; // sin posiciones no hay separadores
  put(s, "color", color(raw.color));
  put(s, "thickness", num(raw.thickness, CHROME_RANGES.sepThickness));
  put(s, "length", num(raw.length, CHROME_RANGES.sepLength));
  const st = oneOf(SEP_STYLES, raw.style);
  if (st && st !== "solid") s.style = st;
  return s;
}

function parseIcons(raw: unknown): ChromeIconAdv[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ChromeIconAdv[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || out.length >= CHROME_ICONS_MAX) continue;
    const t = typeof r.target === "string" ? r.target.trim() : "";
    const action = /^action:([a-z]+)$/.exec(t);
    const target = action ? ((ACTION_KEYS as readonly string[]).includes(action[1]) ? t : "") : headerLinkUrl(t);
    if (!target || seen.has(target)) continue;
    const icon = typeof r.icon === "string" && ICON_NAME.test(r.icon) ? r.icon : undefined;
    let svg: string | undefined;
    if (typeof r.svg === "string" && r.svg.trim()) {
      const res = sanitizeSvg(r.svg);
      if (res.ok) svg = res.svg;
    }
    if (!icon && !svg) continue;
    const one: ChromeIconAdv = { target };
    if (svg) one.svg = svg;
    else if (icon) one.icon = icon;
    if (r.only === true) one.only = true;
    put(one, "size", num(r.size, CHROME_RANGES.iconSize));
    if (r.after === true) one.after = true;
    seen.add(target);
    out.push(one);
  }
  return out.length ? out : undefined;
}

function parseMega(raw: unknown): MegaMenuAdv[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MegaMenuAdv[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || out.length >= CHROME_MEGA_MAX) continue;
    const url = headerLinkUrl(r.url);
    const key = typeof r.globalKey === "string" ? r.globalKey.trim() : "";
    if (!url || !GLOBAL_KEY.test(key) || seen.has(url)) continue;
    seen.add(url);
    const m: MegaMenuAdv = { url, globalKey: key };
    const w = oneOf(MEGA_WIDTHS, r.width);
    if (w && w !== "item") m.width = w;
    out.push(m);
  }
  return out.length ? out : undefined;
}

function parseCompose(raw: unknown): ComposeAdv | undefined {
  if (!isObj(raw)) return undefined;
  const key = typeof raw.globalKey === "string" ? raw.globalKey.trim() : "";
  const mode = oneOf(COMPOSE_MODES, raw.mode) ?? "replace";
  return GLOBAL_KEY.test(key) ? { globalKey: key, mode } : undefined;
}

/** Ruta de una página: «/ruta» exacta o «/ruta/*» (esa y todo lo de debajo); «/» es la portada. */
export function normalizeChromeMatch(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase().replace(/[?#].*$/, "") : "";
  if (!/^\/[a-z0-9/_-]{0,98}(?:\/\*)?$/.test(s) && s !== "/*") return "";
  return s.length > 1 ? s.replace(/\/+$/, "").replace(/\/\*$/, "/*") || "/" : s;
}

function parsePages(raw: unknown): PageChromeAdv[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PageChromeAdv[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObj(r) || out.length >= CHROME_PAGES_MAX) continue;
    const match = normalizeChromeMatch(r.match);
    if (!match || seen.has(match)) continue;
    const header = parseHeaderAdv(r.header);
    const footer = parseFooterAdv(r.footer);
    if (!header && !footer) continue;
    seen.add(match);
    out.push({ match, ...(header ? { header } : {}), ...(footer ? { footer } : {}) });
  }
  return out.length ? out : undefined;
}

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
  put(h, "gapActions", num(raw.gapActions, CHROME_RANGES.gap));
  put(h, "logoWidth", pdNum(raw.logoWidth, CHROME_RANGES.logoWidth));
  put(h, "logoFit", oneOf(LOGO_FITS, raw.logoFit));
  const ap = oneOf(ACTIONS_POS, raw.actionsPos);
  if (ap && ap !== "end") h.actionsPos = ap;
  put(h, "actions", parseActions(raw.actions));
  put(h, "separators", parseSeparators(raw.separators));
  put(h, "icons", parseIcons(raw.icons));
  put(h, "mega", parseMega(raw.mega));
  put(h, "compose", parseCompose(raw.compose));
  if (raw.hidden === true) h.hidden = true;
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
    put(m, "duration", num(raw.mobile.duration, CHROME_RANGES.mobileMs));
    put(m, "easing", oneOf(EASINGS, raw.mobile.easing));
    const eff = oneOf(MOBILE_EFFECTS, raw.mobile.effect);
    if (eff && eff !== "slide") m.effect = eff;
    if (raw.mobile.closeOnLink === false) m.closeOnLink = false;
    if (raw.mobile.closeOnOutside === true) m.closeOnOutside = true;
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
    put(s, "duration", num(raw.submenu.duration, CHROME_RANGES.submenuMs));
    const se = oneOf(SUBMENU_EFFECTS, raw.submenu.effect);
    if (se && se !== "default") s.effect = se;
    put(s, "closeDelay", num(raw.submenu.closeDelay, CHROME_RANGES.closeDelay));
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
  if (isObj(raw.separators)) {
    const s: NonNullable<FooterAdv["separators"]> = {};
    if (raw.separators.vertical === true) s.vertical = true;
    if (raw.separators.top === true) s.top = true;
    put(s, "color", color(raw.separators.color));
    put(s, "thickness", num(raw.separators.thickness, CHROME_RANGES.sepThickness));
    const st = oneOf(SEP_STYLES, raw.separators.style);
    if (st && st !== "solid") s.style = st;
    if (s.vertical || s.top) f.separators = s;
  }
  put(f, "compose", parseCompose(raw.compose));
  if (raw.hidden === true) f.hidden = true;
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
  put(out, "pages", parsePages(raw.pages));
  return empty(out) ? undefined : out;
}

// ── Cabeceras y pies distintos por página ─────────────────────────────────────────────────────────────────────────────

/** ¿La ruta `pathname` casa con el patrón `match`? También sin el prefijo de idioma («/es/precios» casa con «/precios»). */
export function chromeMatches(match: string, pathname: string): boolean {
  const clean = (p: string) => { const t = p.split(/[?#]/)[0].toLowerCase(); return t.length > 1 ? t.replace(/\/+$/, "") : t; };
  const p = clean(pathname);
  const unprefixed = p.replace(/^\/[a-z]{2}(?=\/|$)/, "") || "/";
  const test = (x: string) => (match.endsWith("/*") ? (match === "/*" ? true : x === match.slice(0, -2) || x.startsWith(match.slice(0, -1))) : x === match);
  return test(p) || test(unprefixed);
}

const mergeObj = <T extends object>(a: T | undefined, b: T | undefined): T | undefined => (a || b ? ({ ...(a ?? {}), ...(b ?? {}) } as T) : undefined);

/** Cabecera de una página: los ajustes generales con los de la página encima (por clave; los apartados anidados, mezclados). */
export function mergeHeaderAdv(base: HeaderAdv | undefined, over: HeaderAdv | undefined): HeaderAdv | undefined {
  if (!over) return base;
  if (!base) return over;
  const out: HeaderAdv = { ...base, ...over };
  for (const k of ["mobile", "submenu", "featured", "active", "actions", "separators"] as const) {
    const m = mergeObj(base[k] as object | undefined, over[k] as object | undefined);
    if (m) (out as Record<string, unknown>)[k] = m;
  }
  return out;
}
export function mergeFooterAdv(base: FooterAdv | undefined, over: FooterAdv | undefined): FooterAdv | undefined {
  if (!over) return base;
  if (!base) return over;
  const out: FooterAdv = { ...base, ...over };
  for (const k of ["social", "separators"] as const) {
    const m = mergeObj(base[k] as object | undefined, over[k] as object | undefined);
    if (m) (out as Record<string, unknown>)[k] = m;
  }
  return out;
}

/**
 * Ajustes que valen en una ruta: los generales y, encima, los de la primera página que casa. Sin `pages` devuelve el MISMO objeto
 * (la web existente no cambia ni un byte). Una cabecera o un pie ocultos solo se heredan de la página, nunca del conjunto general.
 */
export function chromeForPath(c: ChromeAdv | undefined | null, pathname: string): ChromeAdv | undefined {
  if (!c) return undefined;
  if (!c.pages?.length) return c;
  const page = c.pages.find((p) => chromeMatches(p.match, pathname));
  if (!page) return { ...(c.header ? { header: c.header } : {}), ...(c.footer ? { footer: c.footer } : {}) };
  const header = mergeHeaderAdv(c.header, page.header);
  const footer = mergeFooterAdv(c.footer, page.footer);
  return { ...(header ? { header } : {}), ...(footer ? { footer } : {}) };
}

/** Claves de bloques globales que usa el chrome (composición y megamenús): el servidor las resuelve para la web pública. */
export function chromeGlobalKeys(c: ChromeAdv | undefined | null): string[] {
  if (!c) return [];
  const keys = new Set<string>();
  const add = (h?: HeaderAdv, f?: FooterAdv) => {
    if (h?.compose) keys.add(h.compose.globalKey);
    h?.mega?.forEach((m) => keys.add(m.globalKey));
    if (f?.compose) keys.add(f.compose.globalKey);
  };
  add(c.header, c.footer);
  c.pages?.forEach((p) => add(p.header, p.footer));
  return Array.from(keys);
}

/** Icono propio de un destino (dirección del enlace o `action:<clave>`). */
export function chromeIconFor(h: HeaderAdv | null | undefined, target: string): ChromeIconAdv | undefined {
  return h?.icons?.find((i) => i.target === target);
}

/** Megamenú del elemento con esta dirección. */
export function megaFor(h: HeaderAdv | null | undefined, url: string): MegaMenuAdv | undefined {
  return h?.mega?.find((m) => m.url === url);
}

/** Cabecera avanzada que gobierna la web pública en esta ruta: nunca en el panel, en el inicio de sesión ni fuera de la web neutra. */
export function chromeAppliesTo(pathname: string, isPanel: (p: string) => boolean): boolean {
  return !isPanel(pathname);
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

/** Orden, ocultación por dispositivo y posición de las acciones de la cabecera. */
function actionsCss(h: HeaderAdv): string {
  const css: string[] = [];
  const act = (k: ActionKey) => `${H} [data-hdr-act="${k}"]`;
  for (const k of ACTION_KEYS) {
    const a = h.actions?.[k];
    if (!a) continue;
    css.push(perDeviceRules(a.order, (n) => `${act(k)}{order:${n}}`));
    css.push(DEVICE_KEYS.map((d) => (a.hidden?.[d] ? `@media ${CHROME_MEDIA[d]}{${act(k)}{display:none!important}}` : "")).join(""));
  }
  // En el menú móvil las acciones van en columna: con orden propio, el panel pasa a ser flexible para que `order` valga
  if (ACTION_KEYS.some((k) => h.actions?.[k]?.order)) css.push(`${H} [data-hdr="panel-actions"]{display:flex;flex-direction:column;gap:.5rem}${H} [data-hdr="panel-actions"]>*{margin-top:0!important}`);
  const classic = `${H}[data-hdr-layout="classic"]`;
  if (h.actionsPos === "afterLogo") css.push(`${classic} [data-hdr="logo"]{order:-2}${classic} [data-hdr="end"]{order:-1}`);
  if (h.actionsPos === "start") css.push(`${classic} [data-hdr="end"]{order:-3}`);
  return css.join("");
}

/** Separadores de la cabecera: verticales (entre grupos o elementos) y filetes horizontales. */
function separatorsCss(s: SeparatorsAdv | undefined, h: HeaderAdv): string {
  if (!s) return "";
  const c = partColorCss(s.color ?? h.border ?? "border");
  const t = s.thickness ?? 1;
  const len = s.length ?? 24;
  const style = s.style ?? "solid";
  const css: string[] = [];
  const bar = `content:"";display:block;flex:none;width:0;height:${px(len)};border-left:${t}px ${style} ${c};align-self:center`;
  const rule = `${t}px ${style} ${c}`;
  const classic = `${H}[data-hdr-layout="classic"]`;
  for (const v of s.vertical ?? []) {
    if (v === "afterLogo") css.push(`${classic} [data-hdr="logo"]::after{${bar};margin-left:1.25rem}`);
    if (v === "beforeActions") css.push(`${classic} [data-hdr="end"]::before{${bar};order:-100;margin-right:.25rem}`);
    if (v === "navItems") css.push(`${H} [data-hdr="nav"]>*+*{position:relative}${H} [data-hdr="nav"]>*+*::before{content:"";position:absolute;left:-.125rem;top:50%;height:${px(len)};transform:translateY(-50%);border-left:${t}px ${style} ${c};pointer-events:none}`);
    if (v === "actionItems") css.push(`${H} [data-hdr="end"]>*+*:not([data-hdr-act="none"]){position:relative}${H} [data-hdr="end"]>*+*::before{content:"";position:absolute;left:-.25rem;top:50%;height:${px(len)};transform:translateY(-50%);border-left:${t}px ${style} ${c};pointer-events:none}`);
  }
  for (const hz of s.horizontal ?? []) {
    if (hz === "top") css.push(`${H}{border-top:${rule}!important}`);
    if (hz === "bottom") css.push(`${H}{border-bottom:${rule}!important}`);
    if (hz === "panelItems") css.push(`${H} [data-hdr="panel"] .container>div+div{border-top:${rule}}`);
  }
  return css.join("");
}

/** Anchura del contenido libre de cada megamenú. */
function megaCss(h: HeaderAdv): string {
  const css: string[] = [`${H} [data-hdr="submenu"][data-mega]{width:max-content!important;min-width:20rem;max-width:min(94vw,64rem);padding:0!important}`];
  if (h.mega?.some((m) => m.width === "container" || m.width === "full")) {
    css.push(`${H} [data-hdr="dropdown"][data-mega-w="container"],${H} [data-hdr="dropdown"][data-mega-w="full"]{position:static!important}`);
    css.push(`${H} [data-hdr="submenu"][data-mega-w="container"]{left:50%!important;right:auto!important;transform:translateX(-50%);width:min(94vw,72rem)!important;max-width:none}`);
    css.push(`${H} [data-hdr="submenu"][data-mega-w="full"]{left:0!important;right:0!important;width:auto!important;max-width:none;border-radius:0!important}`);
  }
  return css.join("");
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
  // Anchura propia del logotipo (con altura fija a la vez, el ajuste decide si se recorta); va después y manda sobre «width:auto»
  css.push(perDeviceRules(h.logoWidth, (n) => `${H} [data-hdr="logo"] img{width:${px(n)}!important;max-width:none!important;object-fit:${h.logoFit ?? "contain"}}`));
  if (h.logoFit && !h.logoWidth) css.push(`${H} [data-hdr="logo"] img{object-fit:${h.logoFit}}`);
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
  if (h.gapActions !== undefined) css.push(`${H} [data-hdr="end"],${H} [data-hdr="end"]>div{gap:${px(h.gapActions)}!important}`);
  css.push(actionsCss(h), separatorsCss(h.separators, h));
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
  const dur = mob?.duration ?? 280;
  const ease = EASING_CSS[mob?.easing ?? "ease"];
  const ms = (n: number) => (n / 1000).toString().replace(/^0\./, ".");
  const fade = mob?.effect === "fade";
  if (mob?.panel === "side" || mob?.panel === "full") {
    const side = mob.panel === "side";
    const closed = side ? `width:min(88vw,360px);height:calc(100dvh - var(--hdr-live,var(--hdr-h,80px)));${fade ? "transform:none;opacity:0" : "transform:translateX(100%)"}` : `left:0;width:100%;height:calc(100dvh - var(--hdr-live,var(--hdr-h,80px)));transform:${fade ? "none" : "translateY(-12px)"};opacity:0`;
    css.push(`${H} [data-hdr="panel"]{position:fixed!important;left:auto;right:0;top:var(--hdr-live,var(--hdr-h,80px));max-height:none!important;overflow-y:auto;${closed};visibility:hidden}${H} [data-hdr="panel"][data-open="true"]{transform:none;opacity:1;visibility:visible}`);
    if (mob.effect !== "none") css.push(`@media (prefers-reduced-motion:no-preference){${H} [data-hdr="panel"]{transition:transform ${ms(dur)}s ${ease},opacity ${ms(Math.min(dur, 200))}s ${ease},visibility 0s linear ${ms(dur)}s}${H} [data-hdr="panel"][data-open="true"]{transition:transform ${ms(dur)}s ${ease},opacity ${ms(Math.min(dur, 200))}s ${ease}}}`);
  }
  // Desplegable de serie (altura animada): duración, curva y efecto propios
  if (mob && (mob.panel === undefined || mob.panel === "dropdown")) {
    if (mob.effect === "none") css.push(`${H} [data-hdr="panel"]{transition:none!important}`);
    else {
      if (mob.duration !== undefined || mob.easing) css.push(`${H} [data-hdr="panel"]{transition-duration:${dur}ms!important;transition-timing-function:${ease}!important}`);
      if (fade) css.push(`${H} [data-hdr="panel"]{transition-property:opacity,max-height!important}${H} [data-hdr="panel"][data-open="false"]{opacity:0}`);
    }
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
  if (sm?.duration !== undefined) css.push(`${sub}{transition-duration:${sm.duration}ms!important}`);
  if (sm?.effect === "none") css.push(`${sub}{transition:none!important}`);
  if (sm?.effect === "fade") css.push(`${sub}{transform:none!important}`);
  // Megamenú: el contenido libre ocupa la anchura elegida
  if (h.mega?.length) css.push(megaCss(h));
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
  if (h.hidden) css.push(`${H}{display:none!important}${P} [data-site-root]>main:not([data-hero-overlay]){padding-top:0!important}`);
  // Los anclas de la página no quedan bajo la cabecera fija (solo en la web pública)
  css.push(`${P} [data-site-root] main [id]{scroll-margin-top:calc(var(--hdr-live,var(--hdr-h,80px)) + 12px)}`);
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
  if (f.separators) {
    const sp = f.separators;
    const c = partColorCss(sp.color ?? "border");
    const rule = `${sp.thickness ?? 1}px ${sp.style ?? "solid"} ${c}`;
    if (sp.vertical) css.push(`${cols}>*+*{border-left:${rule};padding-left:1.5rem!important}`);
    if (sp.top) css.push(`${F}{border-top:${rule}!important}`);
  }
  if (f.hidden) css.push(`${F}{display:none!important}`);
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
