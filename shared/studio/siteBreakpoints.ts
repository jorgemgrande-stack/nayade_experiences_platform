/**
 * Elephant Studio ES-047: puntos de ruptura PROPIOS del sitio.
 *
 * Un sitio tiene dos cortes: donde empieza la tableta (`tablet`) y donde empieza el escritorio (`desktop`). Móvil = por debajo
 * de `tablet`. Se eligen de una lista cerrada de anchos (320–2560) y se guardan en `system_settings` (`site_breakpoints`).
 * Sin ajuste valen los de siempre (768 / 1024) y NADA cambia en las páginas existentes.
 *
 * ALCANCE (fase 1, honesto): los cortes propios se aplican SOLO al CSS que genera Studio: visibilidad por dispositivo
 * (`style.hideOn`), espaciado y tipografía por dispositivo (`responsive.*`, `boxModel`, `buttonPrecision`). El resto del
 * renderizador usa prefijos de Tailwind (`md:` = 768 px, `lg:` = 1024 px) que se compilan con valores fijos: columnas de
 * rejilla, menús y componentes que cambian con `md:`/`lg:` siguen cortando en 768 y 1024 aunque el sitio defina otros.
 */
import type { Device } from "../pageBlocks";

export const SITE_BREAKPOINTS_KEY = "site_breakpoints";

/** Lista cerrada de cortes admitidos (las once referencias de Studio). */
export const BREAKPOINT_CHOICES = [320, 375, 390, 430, 768, 1024, 1280, 1366, 1440, 1920, 2560] as const;

export interface SiteBreakpoints { tablet: number; desktop: number }
export const DEFAULT_BREAKPOINTS: SiteBreakpoints = { tablet: 768, desktop: 1024 };

export const isDefaultBreakpoints = (bp: SiteBreakpoints): boolean => bp.tablet === DEFAULT_BREAKPOINTS.tablet && bp.desktop === DEFAULT_BREAKPOINTS.desktop;

const inList = (n: unknown): n is number => typeof n === "number" && (BREAKPOINT_CHOICES as readonly number[]).indexOf(n) >= 0;

/** Sanea lo que llegue (base de datos o red): fuera de la lista o incoherente (tableta ≥ escritorio) = los de siempre. */
export function normalizeBreakpoints(raw: unknown): SiteBreakpoints {
  let v: unknown = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return { ...DEFAULT_BREAKPOINTS }; } }
  if (!v || typeof v !== "object") return { ...DEFAULT_BREAKPOINTS };
  const { tablet, desktop } = v as Record<string, unknown>;
  if (!inList(tablet) || !inList(desktop) || tablet >= desktop) return { ...DEFAULT_BREAKPOINTS };
  return { tablet, desktop };
}

/** Consultas de medios de cada dispositivo para unos cortes dados. */
export function mediaFor(device: Device, bp: SiteBreakpoints = DEFAULT_BREAKPOINTS): string {
  if (device === "desktop") return `(min-width:${bp.desktop}px)`;
  if (device === "tablet") return `(min-width:${bp.tablet}px) and (max-width:${(bp.desktop - 0.02).toFixed(2)}px)`;
  return `(max-width:${(bp.tablet - 0.02).toFixed(2)}px)`;
}

export function deviceAtWidth(width: number, bp: SiteBreakpoints = DEFAULT_BREAKPOINTS): Device {
  return width < bp.tablet ? "mobile" : width < bp.desktop ? "tablet" : "desktop";
}

// ─── Cortes activos (los del sitio que se está pintando) ─────────────────────

let active: SiteBreakpoints = { ...DEFAULT_BREAKPOINTS };
const listeners: Array<() => void> = [];

export const getActiveBreakpoints = (): SiteBreakpoints => active;
export function setActiveBreakpoints(raw: unknown): void {
  const next = normalizeBreakpoints(raw);
  if (next.tablet === active.tablet && next.desktop === active.desktop) return;
  active = next;
  listeners.slice().forEach((l) => l());
}
export function subscribeBreakpoints(cb: () => void): () => void {
  listeners.push(cb);
  return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); };
}

/** CSS de visibilidad por dispositivo con los cortes del sitio (las clases `max-md:hidden` de Tailwind son fijas). */
export function hideCss(hideOn: readonly string[] | undefined, selectors: string[], bp: SiteBreakpoints = active): string {
  if (!hideOn || !hideOn.length || selectors.length === 0) return "";
  const devices = (["mobile", "tablet", "desktop"] as const).filter((d) => hideOn.indexOf(d) >= 0);
  return devices.map((d) => `@media ${mediaFor(d, bp)}{${selectors.join(",")}{display:none!important}}`).join("");
}
