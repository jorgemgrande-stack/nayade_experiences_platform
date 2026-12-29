/**
 * Elephant Studio ES-043 / BE-05: marcas de texto dentro de un mismo párrafo o titular (color o color del tema, degradado,
 * tamaño, grosor, espaciado, cursiva, subrayado, tachado, «no separar» y ajustes solo para móvil).
 * El editor las escribe como `style` (y `class`) de un `span`; el servidor las vuelve a sanear con su lista blanca (`cleanRunStyle`), con los mismos límites.
 */
export interface RunGradient { stops: string[]; angle: number }
export type RunMobile = "nograd" | "w400" | "w700";
export interface RunMarks {
  color?: string; size?: number; weight?: number; spacing?: number; noBreak?: boolean;
  /** Color del tema (--primary…); si hay color #rrggbb manda este último */
  token?: RunToken;
  /** Degradado lineal de 2 o 3 paradas #rrggbb y ángulo 0-360 */
  gradient?: RunGradient;
  italic?: boolean; underline?: boolean; strike?: boolean;
  /** Ajuste solo en móvil (menos de 640 px): quitar el degradado o fijar el grosor */
  mobile?: RunMobile;
}

/** Colores del tema que se admiten en un fragmento. */
export const RUN_TOKENS = ["primary", "secondary", "accent", "foreground", "muted-foreground"] as const;
export type RunToken = (typeof RUN_TOKENS)[number];
export const RUN_MOBILE: readonly RunMobile[] = ["nograd", "w400", "w700"];

/** Límites de las marcas: los mismos que admite el saneado del servidor. */
export const RUN_LIMITS = { size: [50, 300], weight: [100, 900], spacing: [-0.2, 1] } as const;

const HEX6 = /^#[0-9a-f]{6}$/i;

/** `linear-gradient(90deg,#7c3aed,#ec4899)` con 2 o 3 paradas #rrggbb; vacío si algo no es válido. */
export function gradientCss(g: RunGradient | undefined): string {
  if (!g || !Array.isArray(g.stops) || g.stops.length < 2 || g.stops.length > 3 || !g.stops.every((c) => HEX6.test(c))) return "";
  const a = Number.isFinite(g.angle) ? Math.round(Math.min(360, Math.max(0, g.angle))) : 90;
  return `linear-gradient(${a}deg,${g.stops.map((c) => c.toLowerCase()).join(",")})`;
}

/** Estilo en línea de unas marcas (solo valores dentro de los límites). Vacío si no hay ninguna. */
export function runStyle(m: RunMarks): string {
  const out: string[] = [];
  const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));
  const grad = gradientCss(m.gradient);
  if (m.color && HEX6.test(m.color)) out.push(`color:${m.color.toLowerCase()}`);
  else if (m.token && (RUN_TOKENS as readonly string[]).includes(m.token) && !grad) out.push(`color:var(--${m.token})`);
  // Con degradado, el color de respaldo (si el navegador no recorta el fondo al texto) es la primera parada salvo que se elija otro
  if (grad) {
    if (!(m.color && HEX6.test(m.color))) out.push(`color:${m.gradient!.stops[0].toLowerCase()}`);
    out.push(`background-image:${grad}`);
  }
  if (m.size !== undefined && Number.isFinite(m.size)) out.push(`font-size:${Math.round(clamp(m.size, RUN_LIMITS.size) * 100) / 100}%`);
  if (m.weight !== undefined && Number.isFinite(m.weight)) out.push(`font-weight:${Math.round(clamp(m.weight, RUN_LIMITS.weight))}`);
  if (m.spacing !== undefined && Number.isFinite(m.spacing)) out.push(`letter-spacing:${Math.round(clamp(m.spacing, RUN_LIMITS.spacing) * 1000) / 1000}em`);
  if (m.italic) out.push("font-style:italic");
  const deco = [m.underline ? "underline" : "", m.strike ? "line-through" : ""].filter(Boolean).join(" ");
  if (deco) out.push(`text-decoration:${deco}`);
  if (m.noBreak) out.push("white-space:nowrap");
  return out.join(";");
}

/** Clases de un fragmento: `be-grad` si hay degradado y las de móvil. Vacío si no hay ninguna. */
export function runClass(m: RunMarks): string {
  const c: string[] = [];
  if (gradientCss(m.gradient)) c.push("be-grad");
  if (m.mobile && RUN_MOBILE.includes(m.mobile)) c.push(`be-m-${m.mobile}`);
  return c.join(" ");
}
