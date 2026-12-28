/**
 * ES-023 — Direcciones jerárquicas de página (`servicios/consultoria`).
 *
 * La jerarquía vive en la propia dirección (sin columna nueva): una página es hija de otra si su dirección empieza por la de
 * la madre y «/». Así las direcciones de siempre (un solo tramo) no cambian ni un byte y cada página sigue siendo una fila.
 * Funciones puras: las usan el servidor (alta, cambio de dirección, resolución, mapa del sitio) y el editor.
 */

/** Un tramo de la dirección (igual que la dirección de una página de siempre). */
export const PAGE_SEGMENT_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
export const PAGE_PATH_LIMITS = { depth: 3, length: 200 } as const;

/** Dirección completa: de 1 a 3 tramos separados por «/», sin barras al principio ni al final. */
export function isPagePath(path: string): boolean {
  if (typeof path !== "string" || !path || path.length > PAGE_PATH_LIMITS.length) return false;
  const parts = path.split("/");
  return parts.length <= PAGE_PATH_LIMITS.depth && parts.every((p) => PAGE_SEGMENT_RE.test(p));
}

/** Acepta lo que escribe la persona (con tildes, mayúsculas, barras repetidas o en los extremos) y lo deja en una dirección válida. */
export function slugifyPath(input: string): string {
  return input
    .split("/")
    .map((s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/g, ""))
    .filter(Boolean)
    .slice(0, PAGE_PATH_LIMITS.depth)
    .join("/");
}

export const pathDepth = (path: string): number => (path ? path.split("/").length : 0);
export const isNestedPath = (path: string): boolean => path.includes("/");
export const firstSegment = (path: string): string => path.split("/")[0] ?? "";
export const lastSegment = (path: string): string => path.split("/").pop() ?? "";

/** Dirección de la madre (`a/b/c` → `a/b`); vacía si es de primer nivel. */
export function parentPath(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

/** Todas las madres, de la más lejana a la más cercana (`a/b/c` → [`a`, `a/b`]). */
export function ancestorPaths(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** ¿`path` cuelga de `ancestor` (en cualquier nivel)? */
export const isDescendantOf = (path: string, ancestor: string): boolean => !!ancestor && path.startsWith(`${ancestor}/`);

/** Páginas que cuelgan de `path` (todos los niveles), de las direcciones dadas. */
export const descendantsOf = (path: string, all: readonly string[]): string[] => all.filter((p) => isDescendantOf(p, path)).sort();

export interface PathProblemContext {
  /** Primeros tramos que usa la web para otra cosa (tienda, blog, panel…). */
  reserved?: readonly string[];
  /** Códigos de los idiomas de la empresa: `/de/…` es la página en alemán, no una carpeta. */
  locales?: readonly string[];
  /** Prefijos de las colecciones de la empresa (`/prefijo/ficha`). */
  collectionPrefixes?: readonly string[];
}

/**
 * Por qué no vale una dirección (texto para la persona) o null. Para un solo tramo solo comprueba la forma: las reservas de
 * siempre las sigue aplicando `pageSlugProblem`. Para direcciones con «/» evita además lo que ya ocupa otra parte de la web.
 */
export function pathProblem(path: string, ctx: PathProblemContext = {}): string | null {
  if (!path) return "Indica la dirección de la página";
  if (!isPagePath(path)) {
    if (path.split("/").length > PAGE_PATH_LIMITS.depth) return `La dirección admite como máximo ${PAGE_PATH_LIMITS.depth} niveles (por ejemplo, servicios/consultoria/precios)`;
    return "Usa solo minúsculas sin tildes, números y guiones; los niveles se separan con «/» (por ejemplo, servicios/consultoria)";
  }
  if (!isNestedPath(path)) return null;
  const first = firstSegment(path);
  if (LOCALE_SEGMENT_RE.test(first)) return "El primer nivel parece un código de idioma (/de/…, /es/…). Elige otro";
  if (LOCALE_ROUTE_SEGMENTS.includes(path.split("/")[1] ?? "")) return "El segundo nivel «blog» y «tienda» lo usan las rutas con idioma. Elige otro";
  if (ctx.reserved?.includes(first)) return "El primer nivel de esa dirección ya lo usa otra parte de tu web. Elige otro";
  if (ctx.locales?.includes(first)) return "El primer nivel coincide con un idioma de tu web (sus páginas ya cuelgan de él). Elige otro";
  if (ctx.collectionPrefixes?.includes(first)) return "El primer nivel coincide con una colección de tu web (sus fichas ya cuelgan de él). Elige otro";
  return null;
}

export interface PageMove {
  from: string;
  to: string;
}

/**
 * Cambio de dirección de una página con todo lo que cuelga de ella: la página y cada descendiente pasan a la dirección nueva
 * manteniendo su parte propia. Devuelve null si no hay cambio; lanza el motivo si el cambio no es posible
 * (a sí misma o a un descendiente suyo, o dirección nueva ocupada).
 */
export function planPageMove(from: string, to: string, all: readonly string[]): PageMove[] | null {
  if (from === to) return null;
  if (isDescendantOf(to, from)) throw new Error("Una página no puede colgar de una de sus propias subpáginas");
  const moves: PageMove[] = [{ from, to }, ...descendantsOf(from, all).map((p) => ({ from: p, to: `${to}${p.slice(from.length)}` }))];
  const moving = new Set(moves.map((m) => m.from));
  for (const m of moves) {
    if (!isPagePath(m.to)) throw new Error(`La dirección «${m.to}» no es válida (máximo ${PAGE_PATH_LIMITS.depth} niveles)`);
    if (all.includes(m.to) && !moving.has(m.to)) throw new Error(`La dirección «${m.to}» ya la usa otra página`);
  }
  return moves;
}

/** Migas de pan de una página a partir de su dirección: cada madre con su dirección y, si existe, su título. */
export function pathCrumbs(path: string, titles: Readonly<Record<string, string>> = {}): { path: string; label: string }[] {
  const humanize = (seg: string) => seg.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  const parts = path.split("/");
  return parts.map((seg, i) => {
    const p = parts.slice(0, i + 1).join("/");
    return { path: p, label: titles[p] ?? humanize(seg) };
  });
}

/** URL pública de una página (la portada es «/»; en otro idioma, con su prefijo). */
export function publicPathOf(slug: string, opts: { home?: string; locale?: string; defaultLocale?: string } = {}): string {
  const base = slug === (opts.home ?? "inicio") ? "" : `/${slug}`;
  const prefix = opts.locale && opts.locale !== opts.defaultLocale ? `/${opts.locale}` : "";
  return `${prefix}${base}` || "/";
}

/** Para validar entradas de la API (un tramo o hasta tres): la validación fina la hace `isPagePath`. */
export const PAGE_INPUT_RE = /^[a-z0-9-]{1,64}(\/[a-z0-9-]{1,64}){0,2}$/;

/** Código de idioma al principio de una URL pública (`/de/…`, `/pt-br/…`). Ninguna página con niveles puede empezar así (ver pathProblem). */
export const LOCALE_SEGMENT_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;
/** Segundo tramo que las rutas con idioma (`/:idioma/tienda`, `/:idioma/blog`) ya ocupan: una página con niveles no puede usarlo. */
export const LOCALE_ROUTE_SEGMENTS: readonly string[] = ["blog", "tienda"];

/** Dirección de la página a partir de la ruta del navegador: sin el prefijo de idioma, con todos los niveles; «inicio» en la portada. */
export function pageSlugFromPathname(pathname: string): string {
  const parts = pathname.split("?")[0].split("#")[0].split("/").filter(Boolean);
  // «/de/a/b» → a/b (las páginas con niveles no pueden empezar por un código de idioma); una sola parte es la página tal cual
  if (parts.length > 1 && LOCALE_SEGMENT_RE.test(parts[0])) parts.shift();
  const slug = parts.join("/");
  return isPagePath(slug) ? slug : "inicio";
}
