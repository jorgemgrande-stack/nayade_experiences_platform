/**
 * Elephant Studio BE-14: enlace de COMPONENTE COMPLETO. Propiedad opcional `link` de cualquier bloque (registro `blockExt`):
 * toda la superficie del bloque (fondo, imágenes, iconos, rellenos y textos) lleva a un destino. Sin `link` el bloque se
 * pinta exactamente igual que siempre.
 *
 * Técnica («stretched link»): un `<a href>` real de posición absoluta (`inset:0`) como ÚLTIMO hijo del bloque, sin envolver el
 * contenido en un `<a>` (así no hay enlaces anidados). Los controles propios del contenido (enlaces, botones, campos…) se elevan
 * por encima del enlace del componente y siguen funcionando: PRECEDENCIA = el control más interno gana; el enlace del
 * componente solo recibe lo que no es un control. Un bloque dentro de otro con enlace propio gana al del contenedor.
 *
 * El destino pasa por `safeHref` (la misma lista de esquemas que los botones: ruta propia, ancla, http(s), mailto, tel,
 * `{{campo.x}}` de una plantilla). Nunca `javascript:` ni `data:`.
 */
import { PAGE_LIMITS, readBlockText } from "../pageBlocks";

const FIELD_LINK_RE = /^\{\{campo\.[a-z][a-z0-9_]{0,39}(\.(url|alt|label))?\}\}$/;

/** Dirección de un enlace de la web: ruta propia (/contacto), ancla, http(s), correo o teléfono. Lo demás, vacío. */
export function safeHref(v: unknown, max: number = PAGE_LIMITS.url): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const s = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max).replace(/\s+/g, "");
  if (!s) return "";
  if (FIELD_LINK_RE.test(s)) return s;
  // Un «#» suelto es un valor provisional, no un destino
  if (s === "#") return "";
  if (/^\/(?!\/)/.test(s) || s.startsWith("#")) return s;
  if (/^https?:\/\/[^\s]+$/i.test(s)) return s;
  if (/^(mailto|tel):[^\s]+$/i.test(s)) return s;
  // Escrito sin el protocolo («www.ejemplo.es»): enlace externo seguro
  if (/^www\.[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(s)) return `https://${s}`;
  return "";
}

export interface BlockLink {
  /** Destino (ver `safeHref`) */
  url: string;
  /** Abrir en una pestaña nueva (`noopener noreferrer`). Ausente = la misma pestaña */
  newTab?: true;
  /** Nombre accesible del enlace (`aria-label`). Ausente = el título o texto del componente */
  label?: string;
}

export const BLOCK_LINK_LABEL_MAX = 120;

export function normalizeBlockLink(raw: unknown): BlockLink | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const url = safeHref(r.url);
  if (!url) return undefined;
  const label = typeof r.label === "string" ? r.label.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, BLOCK_LINK_LABEL_MAX) : "";
  return { url, ...(r.newTab === true ? { newTab: true as const } : {}), ...(label ? { label } : {}) };
}

/** Destino de un clic de interacción («Ir a una página/URL»): misma dirección saneada y apertura. */
export function normalizeNavigateTarget(raw: { url?: unknown; newTab?: unknown }): { url: string; newTab?: true } | null {
  const url = safeHref(raw.url);
  return url ? { url, ...(raw.newTab === true ? { newTab: true as const } : {}) } : null;
}

/**
 * Nombre accesible del enlace: el configurado; si no, el título o texto del componente (sin etiquetas); si no, el nombre del tipo.
 * Un solo nombre para el enlace (el contenido sigue leyéndose por su cuenta: no se duplica porque el `<a>` no lo envuelve).
 */
export function blockLinkName(link: BlockLink, data: unknown, fallback: string): string {
  if (link.label) return link.label;
  for (const k of ["title", "heading", "label", "text", "name"]) {
    const t = readBlockText(data, k)?.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (t) return t.slice(0, BLOCK_LINK_LABEL_MAX);
  }
  return fallback;
}

/** Profundidad máxima con z-index propio: un enlace de un bloque interno queda por encima del de su contenedor. */
export const BLOCK_LINK_MAX_DEPTH = 6;
export const blockLinkZ = (depth: number): number => 1 + Math.min(Math.max(0, depth), BLOCK_LINK_MAX_DEPTH);
/** Los controles del contenido se elevan por encima de cualquier enlace de componente. */
export const BLOCK_LINK_CONTROL_Z = BLOCK_LINK_MAX_DEPTH + 3;

/**
 * Hoja de estilos del enlace de componente (una sola vez por página). `:where()` deja la especificidad en cero: un control que ya
 * está posicionado por su propio estilo conserva su posición y solo gana el z-index.
 */
export const BLOCK_LINK_CSS = `[data-blk-link]{position:relative}` +
  `[data-blk-link]>a[data-blk-cover]{position:absolute;inset:0;display:block;border-radius:inherit;cursor:pointer;text-decoration:none;color:inherit}` +
  `[data-blk-link]>a[data-blk-cover]:focus-visible{outline:3px solid var(--ring,currentColor);outline-offset:-3px}` +
  `:where([data-blk-link]) :where(a:not([data-blk-cover]),button,input,select,textarea,summary,label,iframe,video,audio,[role=button],[role=link],[role=tab],[role=switch],[role=checkbox],[contenteditable=true],[data-blk-keep]){position:relative;z-index:${BLOCK_LINK_CONTROL_Z}}` +
  `:where([data-blk-link]) :where([data-animate].opacity-100){transform:none;translate:none;scale:none}` +
  `@media (forced-colors:active){[data-blk-link]>a[data-blk-cover]:focus-visible{outline-color:Highlight}}`;
