/**
 * Elephant Studio · CAP-20: bloques globales y reutilizables (funciones puras; sin base de datos ni red).
 *
 * Tres conceptos distintos, cada uno visible y manejable en el editor:
 *   (a) BLOQUE GLOBAL VINCULADO: definido una vez (`studio_global_blocks`) e insertado por REFERENCIA en N páginas como un
 *       bloque `global_ref` ({ globalKey, accent }). Editar el global actualiza todas las páginas vinculadas al publicarlo.
 *   (b) COPIA INDEPENDIENTE: «Mis diseños» (`saveReusableBlock`, system_settings) y «Desvincular» (global → copia).
 *   (c) PLANTILLA: conjunto de bloques para CREAR páginas (PAGE_TEMPLATES); se copia, nunca se vincula.
 *
 * Reglas de este módulo:
 *   - la referencia solo existe a nivel de página (no dentro de columnas ni de ventanas) y un global NO puede contener
 *     otros globales (sin ciclos ni cascadas);
 *   - la web pública y la vista previa ven el contenido PUBLICADO del global (modo `flat`: se sustituye la referencia por sus
 *     bloques); el lienzo del editor lo ve igual pero marcado como global y de solo lectura (modo `annotate`);
 *   - un global eliminado o sin publicar NO rompe la página: en la web no se pinta nada; en el editor se avisa y se ofrece
 *     desvincular o quitar;
 *   - los identificadores de los bloques expandidos llevan el de la referencia como prefijo, así no chocan aunque el mismo
 *     global se use dos veces en una página.
 */
import { DEFAULT_BLOCK_STYLE, duplicateBlocks, type BlockOf, type PageBlock } from "../pageBlocks";
import { applyComponent, defOf, remapInteractIds, remapToCopy } from "./components";

export const GLOBAL_KEY_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
export const GLOBAL_ACCENTS = ["auto", "soft", "brand", "dark", "none"] as const;
export type GlobalAccent = (typeof GLOBAL_ACCENTS)[number];
export const GLOBAL_STATUSES = ["draft", "published", "unpublished"] as const;
export type GlobalStatus = (typeof GLOBAL_STATUSES)[number];
/** Para qué sirve (solo ordena y filtra la biblioteca; no cambia el comportamiento). */
export const GLOBAL_CATEGORIES = ["cta", "banner", "faq", "related", "header", "footer", "other"] as const;
export type GlobalCategory = (typeof GLOBAL_CATEGORIES)[number];
/** Textos de cada variante de acento y categoría (el editor los traduce con su diccionario). */
export const GLOBAL_ACCENT_LABELS: Record<GlobalAccent, string> = { auto: "Como el original", soft: "Fondo suave", brand: "Color de marca", dark: "Fondo oscuro", none: "Sin fondo" };
export const GLOBAL_CATEGORY_LABELS: Record<GlobalCategory, string> = {
  cta: "Llamada a la acción", banner: "Banner o aviso", faq: "Preguntas frecuentes", related: "Otras soluciones", header: "Cabecera propia", footer: "Pie propio", other: "Otro",
};

export const GLOBAL_LIMITS = { blocks: 12, name: 120, description: 300, versions: 30, perCompany: 200 } as const;

const isRef = (b: PageBlock): b is BlockOf<"global_ref"> => b.type === "global_ref";

// ─── Claves y contenido ───────────────────────────────────────────────────────

/** Clave estable (la que guardan las páginas) a partir del nombre; si ya existe, se le añade un número. */
export function globalKeyFromName(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56)
      .replace(/-+$/, "") || "bloque";
  let key = base;
  for (let i = 2; taken.has(key); i++) key = `${base}-${i}`;
  return key;
}

/** Problema del contenido de un global (null = válido). El servidor lo exige al guardar; el editor lo avisa antes de publicar. */
export function globalContentProblem(blocks: readonly PageBlock[]): string | null {
  if (!blocks.length) return "Un bloque global necesita al menos un bloque.";
  if (blocks.length > GLOBAL_LIMITS.blocks) return `Un bloque global admite hasta ${GLOBAL_LIMITS.blocks} bloques.`;
  const stack: PageBlock[] = [...blocks];
  while (stack.length) {
    const b = stack.pop()!;
    if (b.type === "global_ref") return "Un bloque global no puede contener otros bloques globales.";
    if (b.type === "section" || b.type === "modal") for (const c of b.data.columns) stack.push(...c.blocks);
  }
  return null;
}

/** Referencias a globales de una lista de bloques (a cualquier profundidad: por si un archivo antiguo las trajera dentro). */
export function collectGlobalRefs(blocks: readonly PageBlock[]): Array<{ blockId: string; key: string; accent: GlobalAccent }> {
  const out: Array<{ blockId: string; key: string; accent: GlobalAccent }> = [];
  const walk = (list: readonly PageBlock[]) => {
    for (const b of list) {
      if (isRef(b)) out.push({ blockId: b.id, key: b.data.globalKey, accent: b.data.accent });
      else if (b.type === "section" || b.type === "modal") for (const c of b.data.columns) walk(c.blocks);
    }
  };
  walk(blocks);
  return out;
}

// ─── Expansión ────────────────────────────────────────────────────────────────

/** Lo que el expansor necesita saber de un global (el contenido que se ve es SIEMPRE el publicado). */
export interface GlobalLookupEntry {
  key: string;
  name: string;
  status: GlobalStatus;
  /** Contenido publicado; null mientras nunca se haya publicado */
  published: PageBlock[] | null;
}
export type GlobalLookup = (key: string) => GlobalLookupEntry | undefined;

/** Variante de acento de un uso: pone el fondo de cada bloque de primer nivel; «auto» deja el diseño original. */
export function applyAccent(blocks: readonly PageBlock[], accent: GlobalAccent): PageBlock[] {
  if (accent === "auto") return blocks.map((b) => ({ ...b }));
  return blocks.map((b) => ({ ...b, style: { ...DEFAULT_BLOCK_STYLE, ...(b.style ?? {}), background: accent === "none" ? "none" : accent } }));
}

/** Prefijo de los identificadores expandidos: nunca chocan con los de la página ni entre dos usos del mismo global. */
function prefixed(blocks: readonly PageBlock[], prefix: string): PageBlock[] {
  // Guion y no punto: las hojas propias de cada bloque (tipografía, partes, dispositivos, anchura) y las claves de estado solo admiten letras, números y guiones
  const re = (id: string) => `${prefix}-${id}`;
  // Las interacciones internas (ES-038: destinos y claves vis:/tab:) siguen apuntando a los bloques de ESTE uso
  const inner = new Set<string>();
  const collectIds = (l: readonly PageBlock[]) => l.forEach((b) => { inner.add(b.id); if (b.type === "section" || b.type === "modal") b.data.columns.forEach((c) => collectIds(c.blocks)); });
  collectIds(blocks);
  blocks = remapInteractIds(blocks, (id) => (inner.has(id) ? re(id) : undefined));
  const walk = (b: PageBlock): PageBlock => {
    const copy = { ...b, id: re(b.id) } as PageBlock;
    if (copy.type === "section" || copy.type === "modal") {
      (copy as BlockOf<"section">).data = { ...copy.data, columns: copy.data.columns.map((c) => ({ blocks: c.blocks.map(walk) })) } as BlockOf<"section">["data"];
    }
    return copy;
  };
  return blocks.map(walk);
}

/** Un identificador de ventana emergente expandido no debe repetirse en la página: se le añade el prefijo del uso. */
function uniqueModals(blocks: PageBlock[], used: Set<string>, tag: string): PageBlock[] {
  return blocks.map((b) => {
    if (b.type !== "modal") return b;
    let slug = b.data.slug;
    if (used.has(slug)) slug = `${slug}-${tag}`.slice(0, 40).replace(/-+$/, "");
    used.add(slug);
    return slug === b.data.slug ? b : ({ ...b, data: { ...b.data, slug } } as PageBlock);
  });
}

/** ES-039: el contenido del global con los valores y la variante de ESTA instancia (sin definición solo se quitan las marcas). */
function componentOf(source: readonly PageBlock[], ref: BlockOf<"global_ref">): PageBlock[] {
  return applyComponent(source, defOf(source), ref.comp?.inst);
}

export type ExpandMode = "flat" | "annotate";

/**
 * ES-039: las instancias pueden ir dentro de secciones (a cualquier profundidad). Aplica `fn` a cada lista de bloques (la de la página
 * y la de cada columna), de dentro afuera; una sección sin cambios en sus columnas conserva su identidad (la web sin instancias anidadas no cambia).
 */
export function mapLists(list: readonly PageBlock[], fn: (l: readonly PageBlock[]) => PageBlock[]): PageBlock[] {
  const inner = list.map((b) => {
    if (b.type !== "section" && b.type !== "modal") return b;
    const cols = b.data.columns.map((c) => ({ ...c, blocks: mapLists(c.blocks, fn) }));
    const same = cols.every((c, i) => c.blocks.length === b.data.columns[i].blocks.length && c.blocks.every((x, j) => x === b.data.columns[i].blocks[j]));
    return same ? b : ({ ...b, data: { ...b.data, columns: cols } } as PageBlock);
  });
  return fn(inner);
}

/**
 * Sustituye cada referencia por el contenido PUBLICADO de su global.
 *  - `flat` (web pública, vista previa y HTML de la página): la referencia se reemplaza por sus bloques; si el global no existe o
 *    no está publicado, no se pinta nada (la página sigue entera).
 *  - `annotate` (lienzo del editor): la referencia se conserva y lleva `resolved`, `status` y `name` para pintarla como global
 *    de solo lectura. Estos campos no se guardan: el servidor los descarta al normalizar.
 */
export function expandGlobalRefs(blocks: readonly PageBlock[], lookup: GlobalLookup, mode: ExpandMode): PageBlock[] {
  const modalSlugs = new Set<string>();
  const collect = (list: readonly PageBlock[]) => {
    for (const b of list) {
      if (b.type === "modal") modalSlugs.add(b.data.slug);
      if (b.type === "section") for (const c of b.data.columns) collect(c.blocks);
    }
  };
  collect(blocks);
  return mapLists(blocks, (list) => {
  const out: PageBlock[] = [];
  for (const b of list) {
    if (!isRef(b)) {
      out.push(b);
      continue;
    }
    const entry = b.data.globalKey ? lookup(b.data.globalKey) : undefined;
    const usable = entry && entry.status === "published" && entry.published && entry.published.length ? entry.published : null;
    if (mode === "flat") {
      if (!usable) continue;
      out.push(...uniqueModals(prefixed(applyAccent(componentOf(usable, b), b.data.accent), b.id), modalSlugs, b.id.slice(-4)));
      continue;
    }
    const status: "ok" | "missing" | "unpublished" = !entry ? "missing" : usable ? "ok" : "unpublished";
    const resolved = usable ? prefixed(applyAccent(componentOf(usable, b), b.data.accent), b.id) : undefined;
    out.push({ ...b, data: { ...b.data, name: entry?.name ?? "", status, ...(resolved ? { resolved } : {}) } } as PageBlock);
  }
  return out;
  });
}

/** Quita lo que solo existe en el lienzo (nunca se guarda ni se envía al servidor). */
export function stripGlobalAnnotations<T extends PageBlock>(blocks: readonly T[]): T[] {
  return mapLists(blocks, (list) => list.map((b) => {
    if (!isRef(b)) return b;
    const { name: _n, status: _s, resolved: _r, ...rest } = b.data;
    return { ...b, data: rest } as PageBlock;
  })) as T[];
}

// ─── Desvincular: global → copia independiente ───────────────────────────────

/** Bloques de la copia independiente de un global (contenido publicado, con identificadores nuevos y sin marca de conjunto). */
export function unlinkedCopy(ref: BlockOf<"global_ref">, source: readonly PageBlock[]): PageBlock[] {
  const applied = applyAccent(componentOf(source, ref), ref.data.accent);
  return remapToCopy(applied, duplicateBlocks(applied)).map(({ group: _g, ...b }) => b as PageBlock);
}

/** Sustituye en una lista las referencias a `key` por copias independientes (para «desvincular en todas las páginas»). */
export function unlinkAllRefs(blocks: readonly PageBlock[], key: string, source: readonly PageBlock[]): { blocks: PageBlock[]; changed: number } {
  let changed = 0;
  const out = mapLists(blocks, (list) => {
    const res: PageBlock[] = [];
    for (const b of list) {
      if (isRef(b) && b.data.globalKey === key) {
        changed++;
        res.push(...unlinkedCopy(b, source));
      } else res.push(b);
    }
    return res;
  });
  return { blocks: out, changed };
}

// ─── Alcance de un cambio global ──────────────────────────────────────────────

/** Un uso de un global en una página, en su estado publicado o en su borrador. */
export interface GlobalUsage {
  /** Clave del global usado */
  key: string;
  pageSlug: string;
  pageTitle: string;
  /** La página está publicada (visible en la web) */
  pagePublished: boolean;
  /** Dónde está la referencia: en lo publicado o solo en el borrador de la página */
  in: "published" | "draft";
  blockId: string;
  accent: GlobalAccent;
}

export interface GlobalScope {
  key: string;
  /** Páginas cuya web VISIBLE cambia al publicar el global (referencia en lo publicado de una página publicada) */
  livePages: Array<{ slug: string; title: string; uses: number }>;
  /** Páginas que lo usan solo en su borrador o que están sin publicar: cambiarán cuando se publiquen */
  draftPages: Array<{ slug: string; title: string; uses: number; reason: "draft" | "unpublished" }>;
  totalUses: number;
}

/** Calcula el alcance de un global a partir de sus usos (lo muestra la vista previa del alcance antes de aplicar un cambio). */
export function computeScope(key: string, all: readonly GlobalUsage[]): GlobalScope {
  const usages = all.filter((u) => u.key === key);
  const live = new Map<string, { slug: string; title: string; uses: number }>();
  const pending = new Map<string, { slug: string; title: string; uses: number; reason: "draft" | "unpublished" }>();
  for (const u of usages) {
    if (u.in === "published" && u.pagePublished) {
      const e = live.get(u.pageSlug) ?? { slug: u.pageSlug, title: u.pageTitle, uses: 0 };
      e.uses++;
      live.set(u.pageSlug, e);
    } else {
      const e = pending.get(u.pageSlug) ?? { slug: u.pageSlug, title: u.pageTitle, uses: 0, reason: u.in === "draft" ? ("draft" as const) : ("unpublished" as const) };
      e.uses++;
      pending.set(u.pageSlug, e);
    }
  }
  const byTitle = <T extends { title: string }>(a: T, b: T) => a.title.localeCompare(b.title);
  return { key, livePages: Array.from(live.values()).sort(byTitle), draftPages: Array.from(pending.values()).sort(byTitle), totalUses: usages.length };
}

/** Publicar o despublicar exige confirmar el alcance cuando cambia la web visible de alguna página. */
export const scopeNeedsConfirmation = (s: GlobalScope): boolean => s.livePages.length > 0;

// ─── Operaciones de página (editor) ───────────────────────────────────────────

/** Sustituye en una página los bloques de primer nivel `ids` por UNA referencia al global `key` (en el sitio del primero). */
export function replaceWithRef(blocks: readonly PageBlock[], ids: readonly string[], key: string, newId: string): PageBlock[] {
  const first = blocks.findIndex((b) => ids.includes(b.id));
  if (first < 0) return [...blocks];
  const ref = { id: newId, type: "global_ref", data: { globalKey: key, accent: "auto" } } as PageBlock;
  const out: PageBlock[] = [];
  blocks.forEach((b, i) => {
    if (i === first) out.push(ref);
    if (!ids.includes(b.id)) out.push(b);
  });
  return out;
}

/** Sustituye en una página la referencia `refId` por su copia independiente (desvincular). */
export function replaceRefWithCopy(blocks: readonly PageBlock[], refId: string, copy: readonly PageBlock[]): PageBlock[] {
  return mapLists(blocks, (list) => list.flatMap((b) => (b.id === refId ? [...copy] : [b])));
}
