/**
 * ES-024 — Páginas huérfanas: publicadas, pero a las que no lleva ningún enlace (ni del menú, ni de otra página publicada).
 * Funciones puras: el servidor reúne los datos (páginas, menú, contenido publicado) y aquí se decide.
 */

/** Direcciones internas (`/servicios/x`) que aparecen en cualquier texto del contenido (campos de bloque y enlaces dentro del HTML). */
export function collectInternalLinks(value: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (depth > 40) return out;
  if (typeof value === "string") {
    const s = value.trim();
    // Valor que ES una dirección interna
    if (/^\/[^\s"'<>]*$/.test(s) && !s.startsWith("//")) out.add(normalizeInternal(s));
    // href="/…" dentro de HTML enriquecido
    if (s.includes("href")) for (const m of Array.from(s.matchAll(/href\s*=\s*["'](\/(?!\/)[^"'#?\s]*)/gi))) out.add(normalizeInternal(m[1]));
  } else if (Array.isArray(value)) {
    for (const v of value) collectInternalLinks(v, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectInternalLinks(v, out, depth + 1);
  }
  return out;
}

/** `/a/b/?x=1#y` → `/a/b` (la portada es `/`). */
export function normalizeInternal(url: string): string {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, "");
  return (path || "/").toLowerCase();
}

export interface OrphanInput {
  /** Páginas publicadas (dirección sin barra inicial). */
  pages: ReadonlyArray<{ slug: string }>;
  /** Dirección de la portada (no puede ser huérfana). */
  home: string;
  /** Enlaces de los menús (cabecera, pie): direcciones tal como están guardadas. */
  menuUrls: readonly string[];
  /** Enlaces internos que contiene cada página publicada (clave = su dirección). */
  linksByPage: Readonly<Record<string, ReadonlySet<string> | readonly string[]>>;
  /** Páginas que no cuentan como huérfanas aunque nadie las enlace (textos legales, plantillas…). */
  exempt?: (slug: string) => boolean;
}

/**
 * Páginas publicadas sin ningún enlace entrante. Una página que solo se enlaza a sí misma sigue siendo huérfana, y una que
 * solo la enlaza una huérfana también cuenta como enlazada (no se razona por alcanzabilidad, que daría falsos avisos si la
 * persona enlaza desde una página en borrador a propósito).
 */
export function findOrphans(input: OrphanInput): string[] {
  const inbound = new Set<string>(input.menuUrls.map(normalizeInternal));
  for (const [from, links] of Object.entries(input.linksByPage)) {
    for (const l of Array.from(links as Iterable<string>)) {
      const n = normalizeInternal(l);
      if (n !== `/${from}`) inbound.add(n);
    }
  }
  const out: string[] = [];
  for (const p of input.pages) {
    if (p.slug === input.home || input.exempt?.(p.slug)) continue;
    if (!inbound.has(`/${p.slug}`)) out.push(p.slug);
  }
  return out.sort();
}
