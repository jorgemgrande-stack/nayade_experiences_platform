/**
 * Fuentes de la web pública de cada empresa, elegidas por separado para titulares y cuerpo. Solo fuentes que la
 * plataforma sirve desde su propio dominio (client/public/fonts). El CSS vale únicamente dentro de `[data-site-root]`
 * (la web y su vista previa, nunca el panel) y en la capa «components»: la fuente elegida en un bloque sigue mandando.
 */
export const SITE_FONTS = [
  { key: "inter", label: "Inter", stack: "'Inter', system-ui, sans-serif" },
  { key: "montserrat", label: "Montserrat", stack: "'Montserrat', system-ui, sans-serif" },
  { key: "dm-sans", label: "DM Sans", stack: "'DM Sans', system-ui, sans-serif" },
  { key: "playfair", label: "Playfair Display", stack: "'Playfair Display', Georgia, serif" },
  { key: "lato", label: "Lato", stack: "'Lato', system-ui, sans-serif" },
  { key: "be-vietnam-pro", label: "Be Vietnam Pro", stack: "'Be Vietnam Pro', system-ui, sans-serif" },
] as const;

export const SITE_FONT_KEYS = ["site_font_heading", "site_font_body"] as const;
export const SITE_FONT_STYLE_ID = "site-fonts";

export interface SiteFonts {
  heading: string | null;
  body: string | null;
}

const stack = (key: string | undefined) => SITE_FONTS.find((f) => f.key === key)?.stack ?? null;

export const isSiteFont = (key: string) => !!stack(key);

export function parseSiteFonts(get: (key: string) => string | undefined): SiteFonts | null {
  const [heading, body] = SITE_FONT_KEYS.map((k) => stack(get(k)));
  return heading || body ? { heading, body } : null;
}

export function siteFontsCss(f: SiteFonts): string {
  const rules: string[] = [];
  if (f.body) rules.push(`[data-site-root]{font-family:${f.body}}`);
  if (f.heading) rules.push(`[data-site-root] :is(h1,h2,h3,h4,h5,h6,.font-heading){font-family:${f.heading}}`);
  // El orden de capas se declara aquí porque esta hoja puede leerse antes que la de la aplicación
  return rules.length ? `@layer theme, base, components, utilities;@layer components{${rules.join("")}}` : "";
}
