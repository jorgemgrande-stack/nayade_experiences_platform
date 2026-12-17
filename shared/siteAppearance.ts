/**
 * Apariencia de la web pública de una empresa: su paleta (fondo, textos y acento), los colores de la cabecera y del
 * pie y si es fija o el visitante puede cambiarla. Es independiente del panel y de la pantalla de acceso.
 *
 * Sin ningún ajuste `site_*` de esta lista no devuelve nada y la web se ve como hasta ahora. El mismo CSS lo escribe
 * el servidor en el HTML (primer renderizado) y lo mantiene el cliente; todo va bajo `html.site-palette`, una clase
 * que solo llevan las páginas públicas.
 */

export const SITE_APPEARANCE_MODES = ["fixed", "choice"] as const;
export const SITE_COLOR_KEYS = ["site_bg_color", "site_text_color", "site_muted_color", "site_accent_color", "site_header_bg_color", "site_header_text_color", "site_footer_bg_color", "site_footer_text_color"] as const;
export const SITE_APPEARANCE_KEYS = ["site_appearance", ...SITE_COLOR_KEYS] as const;
/** Clave del navegador donde el visitante guarda su elección (solo si la web ofrece el selector). */
export const SITE_CHOICE_KEY = "site-public-choice";
export const SITE_STYLE_ID = "site-appearance";

export type SiteMode = "light" | "dark";

export interface SiteAppearance {
  choice: boolean;
  /** Modo de la paleta configurada: oscuro si su fondo es oscuro. */
  mode: SiteMode;
  bg: string | null;
  text: string | null;
  muted: string | null;
  accent: string | null;
  headerBg: string | null;
  headerText: string | null;
  footerBg: string | null;
  footerText: string | null;
}

/** Solo colores #rgb o #rrggbb (van a una hoja de estilos). */
export function hex6(v: string | undefined | null): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((v ?? "").trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((n) => {
    const c = n / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const isDarkColor = (hex: string) => luminance(hex) < 0.2;
/** Texto legible sobre un color: blanco o casi negro, el que más contraste dé. */
export const textOn = (hex: string) => (luminance(hex) > 0.179 ? "#111111" : "#ffffff");

/** Razón de contraste WCAG entre dos colores #rrggbb. */
export function contrastOf(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  const [hi, lo] = x > y ? [x, y] : [y, x];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Texto de un botón sobre el acento de la marca: blanco o negro puro, el que más contraste dé. Con negro y blanco el peor
 * caso es 4,58:1, así que cumple AA (4,5:1) para cualquier acento. No cambia el acento: solo el color del texto encima.
 */
export function accentInk(hex: string): "#ffffff" | "#000000" {
  return contrastOf(hex, "#ffffff") >= contrastOf(hex, "#000000") ? "#ffffff" : "#000000";
}

/** Mezcla `b` sobre `a` en la proporción dada (0-1). */
export function mixHex(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

export function parseSiteAppearance(get: (key: string) => string | undefined): SiteAppearance | null {
  const mode = get("site_appearance") ?? "";
  const known = (SITE_APPEARANCE_MODES as readonly string[]).includes(mode);
  const [bg, text, muted, accent, headerBg, headerText, footerBg, footerText] = SITE_COLOR_KEYS.map((k) => hex6(get(k)));
  if (!known && !bg && !text && !muted && !accent && !headerBg && !headerText && !footerBg && !footerText) return null;
  return { choice: mode === "choice", mode: bg && isDarkColor(bg) ? "dark" : "light", bg, text, muted, accent, headerBg, headerText, footerBg, footerText };
}

const decl = (vars: Array<[string, string | null]>) => vars.filter(([, v]) => !!v).map(([k, v]) => `${k}:${v}!important`).join(";");
const scope = (suffix: string) => ["html.site-palette", "html.site-palette.dark", "html.site-palette .force-light", "html.site-palette .dark"].map((s) => `${s}${suffix}`).join(",");

/** Colores de acento (botones, enlaces destacados). Valen también cuando el visitante cambia de modo. */
export function siteAccentVars(a: SiteAppearance): Record<string, string> {
  if (!a.accent) return {};
  const on = textOn(a.accent);
  return { "--primary": a.accent, "--primary-foreground": on, "--ring": a.accent, "--accent": a.accent, "--accent-foreground": on, "--accent-text": a.accent, "--brand-accent": a.accent, "--brand-accent-foreground": accentInk(a.accent), "--cta-fg": accentInk(a.accent) };
}

export function siteAppearanceCss(a: SiteAppearance): string {
  const bg = a.bg ?? (a.mode === "dark" ? "#000000" : null);
  const text = a.text ?? (bg ? textOn(bg) : null);
  const surface: Array<[string, string | null]> = [];
  if (bg && text) {
    const card = mixHex(bg, text, 0.045);
    const muted = a.muted ?? mixHex(text, bg, 0.28);
    surface.push(
      ["--background", bg], ["--foreground", text], ["--card", card], ["--card-foreground", text], ["--popover", card], ["--popover-foreground", text],
      ["--muted", mixHex(bg, text, 0.07)], ["--muted-foreground", muted], ["--secondary", mixHex(bg, text, 0.1)], ["--secondary-foreground", text],
      ["--border", mixHex(bg, text, 0.16)], ["--input", mixHex(bg, text, 0.45)],
    );
  } else {
    surface.push(["--foreground", a.text], ["--card-foreground", a.text], ["--popover-foreground", a.text], ["--muted-foreground", a.muted]);
  }
  const rules: string[] = [];
  const palette = decl([...surface, ...Object.entries(siteAccentVars(a))]);
  if (palette) rules.push(`${scope("")}{${palette}}`);
  if (bg && text) rules.push(`html.site-palette body{background:${bg}!important;color:${text}!important}`);
  // Cabecera (con su desplegable y el menú móvil) y pie: su color propio o el de la paleta
  const headerBg = a.headerBg ?? bg;
  const headerText = a.headerText ?? (a.headerBg ? textOn(a.headerBg) : null);
  if (headerBg) rules.push(`html.site-palette [data-site-header]:not([data-over-hero]),html.site-palette [data-site-surface]{background:${headerBg}!important}`);
  if (headerText) {
    rules.push(`html.site-palette [data-site-header]:not([data-over-hero]){${decl([["--foreground", headerText], ["--muted-foreground", headerText], ["color", headerText]])}}`);
  }
  const footerBg = a.footerBg ?? (bg && text ? mixHex(bg, text, 0.07) : null);
  const footerText = a.footerText ?? (a.footerBg ? textOn(a.footerBg) : footerBg ? text : null);
  if (footerBg) rules.push(`html.site-palette footer{background:${footerBg}!important}`);
  if (footerText) rules.push(`html.site-palette footer,html.site-palette footer :is(h2,h3,p,a,li,span,button){color:${footerText}!important}`);
  return rules.join("");
}

/** ¿El pie queda oscuro? (para elegir el logotipo claro) */
export function footerIsDark(a: SiteAppearance): boolean | null {
  const bg = a.footerBg ?? a.bg;
  return bg ? isDarkColor(bg) : null;
}

/** Rutas del panel y de acceso: la apariencia de la web nunca se aplica en ellas. */
export function isPanelPath(pathname: string): boolean {
  if (pathname.startsWith("/admin/cms/paginas/vista-previa/")) return false;
  return /^\/(admin|login|recuperar-contrasena|nueva-contrasena|establecer-contrasena|cambiar-contrasena)(\/|$)/.test(pathname);
}

/** Escribe la apariencia en el HTML que sirve el servidor, para que se vea desde el primer renderizado. */
export function applySiteAppearanceHtml(html: string, a: SiteAppearance): string {
  const css = siteAppearanceCss(a);
  const classes = `site-palette${a.mode === "dark" ? " dark" : ""}`;
  // Con selector: quien eligió el otro modo no ve un destello de la paleta
  const restore = a.choice
    ? `<script>try{var c=localStorage.getItem("${SITE_CHOICE_KEY}");if(c&&c!=="${a.mode}"){var r=document.documentElement;r.classList.remove("site-palette");r.classList.toggle("dark",c==="dark")}}catch(e){}</script>`
    : "";
  return html
    .replace(/<html(?=[\s>])/, `<html class="${classes}" data-site-mode="${a.mode}"`)
    .replace(/<\/head>/, () => `<style id="${SITE_STYLE_ID}">${css}</style>${restore}</head>`);
}
