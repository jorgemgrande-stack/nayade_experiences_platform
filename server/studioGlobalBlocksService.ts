/**
 * Elephant Studio · CAP-20: servicio de bloques globales (lógica de negocio sobre un repositorio).
 *
 * Decisiones de diseño (documentadas también en el informe de entrega):
 *  - ALMACÉN: `studio_global_blocks` (borrador + publicado) y `studio_global_block_versions` (historial = registro de cambios), en la
 *    base de datos de CADA empresa. El servicio nunca recibe una empresa: opera sobre el repositorio de la petición, que ya
 *    está ligado a la BD de la empresa validada en servidor (nada de parámetros del cliente, nada de fallback a otro catálogo).
 *  - REFERENCIAS: sin tabla. La página guarda `{type:"global_ref", globalKey}` (publicada en page_blocks, borrador en su fila de
 *    borrador) y el uso se calcula por escaneo. Una tabla de referencias habría exigido tocar cada ruta de escritura de páginas
 *    (guardar, publicar, restaurar versión, importar, duplicar, traducir…) y puede descuadrarse; el escaneo es siempre exacto y su
 *    coste solo se paga al abrir el panel o el alcance (lectura de administración), nunca al servir la web.
 *  - PUBLICADO vs BORRADOR: la web y la vista previa ven SIEMPRE el contenido publicado del global. Publicar el global lo refleja
 *    en las páginas YA publicadas que lo usan (la referencia se expande al servir), regenera el HTML resumido de esas páginas
 *    (buscadores, mapa del sitio, búsqueda) y actualiza su fecha de modificación. Antes hay que CONFIRMAR el alcance.
 *  - Un global sin publicar o eliminado nunca rompe una página: en la web no se pinta; en el editor se avisa y se puede desvincular.
 */
import { normalizeBlocks, readStoredBlocks } from "./_core/pageBlocks";
import { normalizeComp, pruneDef, type CompInstance } from "../shared/studio/components";
import { PageBlocksError } from "./_core/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";
import {
  GLOBAL_CATEGORIES, GLOBAL_LIMITS, collectGlobalRefs, computeScope, expandGlobalRefs, globalContentProblem, globalKeyFromName, scopeNeedsConfirmation,
  unlinkAllRefs, unlinkedCopy, type ExpandMode, type GlobalAccent, type GlobalCategory, type GlobalLookupEntry, type GlobalScope, type GlobalStatus, type GlobalUsage,
} from "../shared/studio/globalBlocks";

export type GlobalErrorCode = "NOT_FOUND" | "INVALID" | "CONFLICT" | "CONFIRM_REQUIRED" | "SCOPE_CHANGED" | "IN_USE" | "LIMIT";
export class GlobalBlocksError extends PageBlocksError {
  constructor(readonly code: GlobalErrorCode, message: string, readonly detail?: { scope?: GlobalScope; currentVersion?: number }) {
    super(message);
    this.name = "GlobalBlocksError";
  }
}

export interface GlobalRow {
  id: number;
  key: string;
  name: string;
  description: string | null;
  category: GlobalCategory;
  status: GlobalStatus;
  draft: PageBlock[];
  published: PageBlock[] | null;
  /** Contador del borrador (control de concurrencia) */
  version: number;
  /** Número de la última publicación */
  publishedVersion: number;
  createdBy: string | null;
  updatedBy: string | null;
  publishedBy: string | null;
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
}

export interface AffectedPage { slug: string; title: string; live: boolean }
export interface GlobalVersionRow {
  id: number;
  globalId: number;
  versionNumber: number;
  action: "publish" | "unpublish";
  name: string;
  blocks: PageBlock[];
  note: string | null;
  author: string | null;
  affected: AffectedPage[];
  createdAt: number;
}

/** Acceso a los datos de UNA empresa. La implementación SQL usa su BD; la de memoria sirve a las pruebas. */
export interface GlobalsRepo {
  list(): Promise<GlobalRow[]>;
  getById(id: number): Promise<GlobalRow | null>;
  getByKeys(keys: string[]): Promise<GlobalRow[]>;
  insert(row: Omit<GlobalRow, "id">): Promise<GlobalRow>;
  /** Con `expectVersion`, solo escribe si el contador del borrador coincide; devuelve si escribió */
  update(id: number, patch: Partial<Omit<GlobalRow, "id" | "key">>, expectVersion?: number): Promise<boolean>;
  remove(id: number): Promise<void>;
  addVersion(v: Omit<GlobalVersionRow, "id">): Promise<void>;
  listVersions(globalId: number): Promise<GlobalVersionRow[]>;
  getVersion(globalId: number, versionNumber: number): Promise<GlobalVersionRow | null>;
  pruneVersions(globalId: number, keep: number): Promise<void>;
  /** Usos de un global (clave) o de todos (sin clave), en lo publicado y en los borradores de página */
  usages(key?: string): Promise<GlobalUsage[]>;
  /** Regenera el HTML resumido y la fecha de las páginas PUBLICADAS indicadas, expandiendo sus referencias con lo vigente */
  refreshPublishedPages(slugs: string[], expand: (blocks: PageBlock[]) => Promise<PageBlock[]>): Promise<void>;
  /** Sustituye las referencias a `key` por copias independientes en lo publicado y en los borradores; devuelve las páginas tocadas */
  rewriteRefs(key: string, replace: (blocks: PageBlock[]) => PageBlock[]): Promise<{ published: string[]; drafts: string[] }>;
  /** Exclusión mutua por global (publicar, retirar y eliminar no se pisan) */
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export interface Actor { id: string | null }

const now = () => Date.now();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ─── Resolución (web pública, vista previa, HTML) ─────────────────────────────

/** Entradas de búsqueda para el expansor a partir de las filas de ESTA empresa. */
export function lookupFrom(rows: readonly GlobalRow[]): (key: string) => GlobalLookupEntry | undefined {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return (key) => {
    const r = byKey.get(key);
    return r ? { key: r.key, name: r.name, status: r.status, published: r.published } : undefined;
  };
}

/**
 * Expande las referencias de una lista de bloques con el contenido PUBLICADO de los globales de esta empresa. Sin referencias no
 * consulta nada (la web sin bloques globales no paga nada).
 */
export async function resolveBlocks(repo: GlobalsRepo, blocks: PageBlock[], mode: ExpandMode = "flat"): Promise<PageBlock[]> {
  const refs = collectGlobalRefs(blocks);
  if (!refs.length) return blocks;
  const rows = await repo.getByKeys(Array.from(new Set(refs.map((r) => r.key).filter(Boolean))));
  return expandGlobalRefs(blocks, lookupFrom(rows), mode);
}

/** Comprobación previa a publicar una PÁGINA: no se publica una página que apunta a un global eliminado o sin publicar. */
export async function assertRefsPublishable(repo: GlobalsRepo, blocks: PageBlock[]): Promise<void> {
  const keys = Array.from(new Set(collectGlobalRefs(blocks).map((r) => r.key)));
  if (!keys.length) return;
  if (keys.some((k) => !k)) throw new GlobalBlocksError("INVALID", "Hay un bloque global sin elegir. Elige uno o quítalo antes de publicar.");
  const byKey = new Map((await repo.getByKeys(keys)).map((r) => [r.key, r]));
  for (const k of keys) {
    const r = byKey.get(k);
    if (!r) throw new GlobalBlocksError("NOT_FOUND", `El bloque global «${k}» ya no existe. Desvincúlalo (para conservar su contenido como copia) o quítalo antes de publicar.`);
    if (r.status !== "published") throw new GlobalBlocksError("INVALID", `El bloque global «${r.name}» no está publicado. Publícalo en Bloques globales o desvincúlalo antes de publicar la página.`);
  }
}

// ─── Lectura ──────────────────────────────────────────────────────────────────

export interface GlobalSummary {
  id: number;
  key: string;
  name: string;
  description: string | null;
  category: GlobalCategory;
  status: GlobalStatus;
  version: number;
  publishedVersion: number;
  /** El borrador difiere de lo publicado (o nunca se publicó) */
  pending: boolean;
  /** Páginas publicadas cuya web visible usa este global / páginas que lo usan solo en borrador o sin publicar */
  livePages: number;
  draftPages: number;
  updatedAt: number;
  publishedAt: number | null;
  /** Lo que se ve: el contenido publicado o, si nunca se publicó, el borrador (solo para miniaturas) */
  blocks: PageBlock[];
  /** `blocks` es contenido publicado (el lienzo solo pinta globales publicados) */
  blocksArePublished: boolean;
}

const isPending = (r: GlobalRow) => (r.status === "published" ? !same(r.draft, r.published) : true);

export async function listGlobals(repo: GlobalsRepo): Promise<GlobalSummary[]> {
  const [rows, usages] = await Promise.all([repo.list(), repo.usages()]);
  return rows.map((r) => {
    const s = computeScope(r.key, usages);
    const published = r.status === "published" && !!r.published;
    return {
      id: r.id, key: r.key, name: r.name, description: r.description, category: r.category, status: r.status, version: r.version, publishedVersion: r.publishedVersion,
      pending: isPending(r), livePages: s.livePages.length, draftPages: s.draftPages.length, updatedAt: r.updatedAt, publishedAt: r.publishedAt,
      blocks: (published ? r.published : r.draft) ?? [], blocksArePublished: published,
    };
  });
}

async function need(repo: GlobalsRepo, id: number): Promise<GlobalRow> {
  const r = await repo.getById(id);
  if (!r) throw new GlobalBlocksError("NOT_FOUND", "Ese bloque global ya no existe.");
  return r;
}

export async function getGlobal(repo: GlobalsRepo, id: number) {
  const r = await need(repo, id);
  return { ...r, pending: isPending(r) };
}

export async function globalScope(repo: GlobalsRepo, id: number): Promise<GlobalScope> {
  const r = await need(repo, id);
  return computeScope(r.key, await repo.usages(r.key));
}

export async function globalVersions(repo: GlobalsRepo, id: number) {
  const r = await need(repo, id);
  return (await repo.listVersions(r.id)).map(({ blocks, ...v }) => ({ ...v, blockCount: blocks.length, isCurrent: r.status === "published" && v.action === "publish" && v.versionNumber === r.publishedVersion }));
}

export async function globalVersionPreview(repo: GlobalsRepo, id: number, versionNumber: number) {
  const v = await repo.getVersion(id, versionNumber);
  if (!v) throw new GlobalBlocksError("NOT_FOUND", "Esa versión ya no existe.");
  return { blocks: v.blocks, name: v.name };
}

// ─── Escritura ────────────────────────────────────────────────────────────────

function cleanName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) throw new GlobalBlocksError("INVALID", "Ponle un nombre al bloque global.");
  if (name.length > GLOBAL_LIMITS.name) throw new GlobalBlocksError("INVALID", `El nombre admite hasta ${GLOBAL_LIMITS.name} caracteres.`);
  return name;
}
function cleanDescription(raw: string | null | undefined): string | null {
  const d = (raw ?? "").trim().replace(/\s+/g, " ");
  if (d.length > GLOBAL_LIMITS.description) throw new GlobalBlocksError("INVALID", `La descripción admite hasta ${GLOBAL_LIMITS.description} caracteres.`);
  return d || null;
}
function cleanCategory(raw: string | undefined): GlobalCategory {
  return (GLOBAL_CATEGORIES as readonly string[]).includes(raw ?? "") ? (raw as GlobalCategory) : "other";
}
/** Contenido de un global: validado como el de una página (mismo saneado) y sin marcas de conjunto, que son de la página de origen. */
function cleanContent(raw: unknown): PageBlock[] {
  // ES-039: si es un componente, se quitan de su definición los enlaces a bloques o campos que ya no existen
  const blocks = pruneDef(normalizeBlocks(raw).map(({ group: _g, ...b }) => b as PageBlock));
  const problem = globalContentProblem(blocks);
  if (problem) throw new GlobalBlocksError("INVALID", problem);
  return blocks;
}

export interface CreateInput { name: string; description?: string | null; category?: string; blocks: unknown[] }

export async function createGlobal(repo: GlobalsRepo, actor: Actor, input: CreateInput): Promise<GlobalRow> {
  const name = cleanName(input.name);
  const blocks = cleanContent(input.blocks);
  const rows = await repo.list();
  if (rows.length >= GLOBAL_LIMITS.perCompany) throw new GlobalBlocksError("LIMIT", `Puedes tener hasta ${GLOBAL_LIMITS.perCompany} bloques globales. Elimina alguno que no uses.`);
  const key = globalKeyFromName(name, new Set(rows.map((r) => r.key)));
  const t = now();
  return repo.insert({
    key, name, description: cleanDescription(input.description), category: cleanCategory(input.category), status: "draft", draft: blocks, published: null,
    version: 1, publishedVersion: 0, createdBy: actor.id, updatedBy: actor.id, publishedBy: null, createdAt: t, updatedAt: t, publishedAt: null,
  });
}

export interface SaveInput { id: number; expectedVersion: number; blocks?: unknown[]; name?: string; description?: string | null; category?: string }

/** Guarda el BORRADOR del global (nunca toca lo publicado). Si otra sesión lo cambió antes, avisa en lugar de pisarlo. */
export async function saveGlobalDraft(repo: GlobalsRepo, actor: Actor, input: SaveInput): Promise<GlobalRow> {
  const r = await need(repo, input.id);
  const patch: Partial<GlobalRow> = { updatedBy: actor.id, updatedAt: now(), version: r.version + 1 };
  if (input.blocks !== undefined) patch.draft = cleanContent(input.blocks);
  if (input.name !== undefined) patch.name = cleanName(input.name);
  if (input.description !== undefined) patch.description = cleanDescription(input.description);
  if (input.category !== undefined) patch.category = cleanCategory(input.category);
  const ok = await repo.update(r.id, patch, input.expectedVersion);
  if (!ok) throw new GlobalBlocksError("CONFLICT", "Este bloque global ha cambiado en otra pestaña o por otra persona desde que lo abriste.", { currentVersion: (await need(repo, r.id)).version });
  return need(repo, r.id);
}

/** Vuelve a lo publicado: descarta los cambios del borrador. */
export async function discardGlobalDraft(repo: GlobalsRepo, actor: Actor, id: number): Promise<GlobalRow> {
  const r = await need(repo, id);
  if (!r.published) throw new GlobalBlocksError("INVALID", "Este bloque global aún no se ha publicado: no hay una versión a la que volver.");
  await repo.update(r.id, { draft: r.published, updatedBy: actor.id, updatedAt: now(), version: r.version + 1 });
  return need(repo, r.id);
}

/** Recupera una versión anterior como BORRADOR (la web no cambia hasta publicar). */
export async function revertGlobalDraft(repo: GlobalsRepo, actor: Actor, id: number, versionNumber: number): Promise<GlobalRow> {
  const r = await need(repo, id);
  const v = await repo.getVersion(r.id, versionNumber);
  if (!v) throw new GlobalBlocksError("NOT_FOUND", "Esa versión ya no existe.");
  const blocks = readStoredBlocks(v.blocks);
  if (!blocks.length) throw new GlobalBlocksError("INVALID", "Esa versión no tiene contenido que recuperar.");
  await repo.update(r.id, { draft: blocks, updatedBy: actor.id, updatedAt: now(), version: r.version + 1 });
  return need(repo, r.id);
}

function checkConfirmation(scope: GlobalScope, confirmLivePages: number | undefined) {
  if (!scopeNeedsConfirmation(scope)) return;
  if (confirmLivePages === undefined) throw new GlobalBlocksError("CONFIRM_REQUIRED", `Este cambio afecta a ${scope.livePages.length} página(s) publicada(s). Revisa el alcance y confirma.`, { scope });
  if (confirmLivePages !== scope.livePages.length) throw new GlobalBlocksError("SCOPE_CHANGED", "Las páginas que usan este bloque han cambiado desde que revisaste el alcance. Revísalo de nuevo.", { scope });
}

const affectedOf = (scope: GlobalScope): AffectedPage[] => [
  ...scope.livePages.map((p) => ({ slug: p.slug, title: p.title, live: true })),
  ...scope.draftPages.map((p) => ({ slug: p.slug, title: p.title, live: false })),
];

export interface PublishInput { id: number; confirmLivePages?: number; note?: string | null }

/**
 * Publica el borrador del global. Las páginas ya publicadas que lo usan pasan a mostrar el contenido nuevo (la referencia se
 * expande al servir) y su HTML resumido se regenera. Exige confirmar el alcance si cambia la web visible de alguna página.
 */
export async function publishGlobal(repo: GlobalsRepo, actor: Actor, input: PublishInput): Promise<{ publishedVersion: number; scope: GlobalScope }> {
  const first = await need(repo, input.id);
  return repo.withLock(first.key, async () => {
    const r = await need(repo, input.id);
    const problem = globalContentProblem(r.draft);
    if (problem) throw new GlobalBlocksError("INVALID", problem);
    const scope = computeScope(r.key, await repo.usages(r.key));
    checkConfirmation(scope, input.confirmLivePages);
    const n = r.publishedVersion + 1;
    const t = now();
    await repo.update(r.id, { status: "published", published: r.draft, publishedVersion: n, publishedBy: actor.id, publishedAt: t, updatedAt: t });
    // Primero el contenido vivo de las páginas (se calcula y comprueba entero antes de escribir ninguna); si no cabe, se deshace el global y no queda nada publicado ni versionado
    try {
    await repo.refreshPublishedPages(scope.livePages.map((p) => p.slug), (blocks) => resolveBlocks(repo, blocks, "flat"));
    } catch (e) {
      await repo.update(r.id, { status: r.status, published: r.published, publishedVersion: r.publishedVersion, publishedBy: r.publishedBy, publishedAt: r.publishedAt, updatedAt: r.updatedAt });
      throw e;
    }
    await repo.addVersion({ globalId: r.id, versionNumber: n, action: "publish", name: r.name, blocks: r.draft, note: input.note?.trim().slice(0, 300) || null, author: actor.id, affected: affectedOf(scope), createdAt: t });
    await repo.pruneVersions(r.id, GLOBAL_LIMITS.versions);
    return { publishedVersion: n, scope };
  });
}

/** Retira el global: deja de verse en las páginas (que siguen enteras) hasta que se vuelva a publicar. */
export async function unpublishGlobal(repo: GlobalsRepo, actor: Actor, input: { id: number; confirmLivePages?: number }): Promise<{ scope: GlobalScope }> {
  const first = await need(repo, input.id);
  return repo.withLock(first.key, async () => {
    const r = await need(repo, input.id);
    if (r.status !== "published") throw new GlobalBlocksError("INVALID", "Este bloque global no está publicado.");
    const scope = computeScope(r.key, await repo.usages(r.key));
    checkConfirmation(scope, input.confirmLivePages);
    const n = r.publishedVersion + 1;
    const t = now();
    await repo.update(r.id, { status: "unpublished", publishedVersion: n, updatedAt: t });
    try {
    await repo.refreshPublishedPages(scope.livePages.map((p) => p.slug), (blocks) => resolveBlocks(repo, blocks, "flat"));
    } catch (e) {
      await repo.update(r.id, { status: r.status, publishedVersion: r.publishedVersion, updatedAt: r.updatedAt });
      throw e;
    }
    await repo.addVersion({ globalId: r.id, versionNumber: n, action: "unpublish", name: r.name, blocks: r.published ?? r.draft, note: "Retirado", author: actor.id, affected: affectedOf(scope), createdAt: t });
    await repo.pruneVersions(r.id, GLOBAL_LIMITS.versions);
    return { scope };
  });
}

/**
 * Elimina el global. Mientras alguna página lo use se rechaza; con `unlinkAll` cada uso pasa a ser una copia independiente
 * del contenido vigente (publicado, o el borrador si nunca se publicó) y las páginas quedan exactamente como se veían.
 */
export async function deleteGlobal(repo: GlobalsRepo, actor: Actor, input: { id: number; unlinkAll?: boolean; confirmLivePages?: number }): Promise<{ unlinked: { published: string[]; drafts: string[] } }> {
  const first = await need(repo, input.id);
  return repo.withLock(first.key, async () => {
    const r = await need(repo, input.id);
    const scope = computeScope(r.key, await repo.usages(r.key));
    let unlinked = { published: [] as string[], drafts: [] as string[] };
    if (scope.totalUses > 0) {
      if (!input.unlinkAll) throw new GlobalBlocksError("IN_USE", `Este bloque global se usa en ${scope.livePages.length + scope.draftPages.length} página(s). Desvincúlalo en todas (se conserva su contenido como copia) o quítalo de ellas antes de eliminarlo.`, { scope });
      checkConfirmation(scope, input.confirmLivePages);
      const source = r.published ?? r.draft;
      unlinked = await repo.rewriteRefs(r.key, (blocks) => unlinkAllRefs(blocks, r.key, source).blocks);
      // Las páginas publicadas ya llevan las copias dentro: su HTML resumido se regenera igualmente (sin referencias que expandir)
      await repo.refreshPublishedPages(unlinked.published, (blocks) => resolveBlocks(repo, blocks, "flat"));
    }
    await repo.remove(r.id);
    void actor;
    return { unlinked };
  });
}

/** Copia independiente de un uso («Desvincular»): el contenido vigente del global con identificadores nuevos. No cambia nada en el servidor. */
export async function unlinkCopy(repo: GlobalsRepo, input: { key: string; accent?: GlobalAccent; comp?: unknown }): Promise<PageBlock[]> {
  const [r] = await repo.getByKeys([input.key]);
  if (!r) throw new GlobalBlocksError("NOT_FOUND", "Ese bloque global ya no existe: no se puede conservar su contenido. Quita el bloque de la página.");
  const source = r.published ?? r.draft;
  // ES-039: la copia lleva los valores y la variante de la instancia (saneados otra vez aquí)
  const inst: CompInstance | undefined = normalizeComp({ inst: input.comp })?.inst;
  const ref = { id: "ref", type: "global_ref" as const, data: { globalKey: r.key, accent: input.accent ?? ("auto" as const) }, ...(inst ? { comp: { inst } } : {}) };
  return unlinkedCopy(ref as never, source);
}
