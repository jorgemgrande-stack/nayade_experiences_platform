/**
 * Constructor de la web de cada empresa (Web › Páginas): páginas por bloques con borrador y publicado, portada
 * elegible, menú y plantillas. Todo en la base de datos de la propia empresa (`getDb()` resuelve la suya).
 *
 * Almacenamiento, sin tablas nuevas:
 *   - `static_pages`: la página (título, dirección, descripción para buscadores, publicada o no). Su `content` guarda
 *     el HTML equivalente a los bloques publicados (buscadores, mapa del sitio, búsqueda del panel) o, en las páginas
 *     antiguas aún sin convertir, su HTML de siempre.
 *   - `page_blocks` con `pageSlug = <dirección>`: los bloques PUBLICADOS, uno por fila y en orden.
 *   - `page_blocks` con `pageSlug = "borrador:<dirección>"`: el BORRADOR, una sola fila con la lista completa. Los
 *     dos puntos no caben en una dirección, así que nunca coincide con una página real ni se sirve en la web.
 *   - `page_blocks` con `pageSlug = "version:<dirección>"`: el HISTORIAL de versiones publicadas (Elephant Studio),
 *     una fila por publicación con la lista completa; se conservan las últimas `MAX_VERSIONS`.
 *   - `system_settings.site_home_page`: la página elegida como portada (vacío = «inicio»).
 */
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { withNamedLock } from "./_core/poolHolders";
import { menuItems, pageBlocks, staticPages, systemSettings } from "../drizzle/schema";
import { getDb, savePageBlocks } from "./db";
import { findBlock, walk } from "../shared/studio/tree";
import { sameContent } from "../shared/studio/sameContent";
import { prePublishIssues } from "../shared/studio/prePublish";
import { assertSummaryFits, blocksToHtml, htmlToBlocks, normalizeBlocks, readStoredBlocks, renderBlockTokens, PageBlocksError } from "./_core/pageBlocks";
import type { BlockDataMap } from "../shared/pageBlocks";
import { HOME_PAGE_SETTING_KEY, HOME_SLUG, hiddenEverywhere, newBlockId, pageSlugProblem, templateBlocks, duplicateBlocks, type PageBlock, type PageTemplateKey } from "../shared/pageBlocks";
import { isLegalPageSlug } from "../shared/tenantNav";
import { DEFAULT_BREAKPOINTS, SITE_BREAKPOINTS_KEY, isDefaultBreakpoints, normalizeBreakpoints, type SiteBreakpoints } from "../shared/studio/siteBreakpoints";
import { planPageMove, parentPath, lastSegment, pathProblem } from "../shared/studio/pagePaths";
import { isCollectionTemplateSlug } from "../shared/studio/collections";
import { plainTextToHtml, type SiteTokenData } from "./_core/templates/starterSite";

export { PageBlocksError };

const DRAFT_PREFIX = "borrador:";
const draftKey = (slug: string) => `${DRAFT_PREFIX}${slug}`;
const VERSION_PREFIX = "version:";
const versionKey = (slug: string) => `${VERSION_PREFIX}${slug}`;
const POINT_PREFIX = "punto:";
const pointKey = (slug: string) => `${POINT_PREFIX}${slug}`;
/** Versiones publicadas que se conservan por página. */
export const MAX_VERSIONS = 30;
/** Dirección del menú que lleva a una página (la portada, a «/»). */
const pageUrl = (slug: string, home: string) => (slug === home ? "/" : `/${slug}`);

async function db() {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d;
}

/** Si una dirección pertenece a una página real (sin el prefijo del borrador). */
export function isPageSlug(slug: string): boolean {
  return !slug.includes(":");
}

// ─── Portada ──────────────────────────────────────────────────────────────────

/** Página que la empresa ha elegido como portada («inicio» si no ha elegido otra). Sin caché: cambia al momento. */
export async function getHomeSlug(): Promise<string> {
  const d = await getDb();
  if (!d) return HOME_SLUG;
  const [row] = await d.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, HOME_PAGE_SETTING_KEY)).limit(1);
  return row?.value?.trim() || HOME_SLUG;
}

/** Página que se sirve en «/»: la elegida si existe y está publicada; si no, «inicio». */
export async function resolvePublicSlug(slug: string): Promise<string> {
  if (slug !== HOME_SLUG) return slug;
  const home = await getHomeSlug();
  if (home === HOME_SLUG) return HOME_SLUG;
  const d = await db();
  const [row] = await d.select({ isPublished: staticPages.isPublished }).from(staticPages).where(eq(staticPages.slug, home)).limit(1);
  return row?.isPublished ? home : HOME_SLUG;
}

export async function setHomePage(slug: string) {
  assertNotCollectionTemplate(slug, "no puede ser la portada");
  const d = await db();
  const page = await getPage(slug);
  if (!page) throw new PageBlocksError("La página no existe.");
  const value = slug === HOME_SLUG ? "" : slug;
  await d.insert(systemSettings).values({ key: HOME_PAGE_SETTING_KEY, value, label: "Página de portada de la web", category: "web" }).onDuplicateKeyUpdate({ set: { value } });
  // El menú no cambia: la página sigue viéndose también en su propia dirección
  return { success: true };
}

// ─── Puntos de ruptura del sitio (ES-047) ────────────────────────────────────

/** Cortes de tableta y escritorio del sitio (`system_settings.site_breakpoints`). Sin ajuste: 768 / 1024, como siempre. */
export async function getSiteBreakpoints(): Promise<SiteBreakpoints> {
  const d = await getDb();
  if (!d) return { ...DEFAULT_BREAKPOINTS };
  const [row] = await d.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SITE_BREAKPOINTS_KEY)).limit(1);
  return normalizeBreakpoints(row?.value);
}

/** Guarda los cortes (solo de la lista cerrada, tableta < escritorio). Los de siempre se guardan como vacío. */
export async function setSiteBreakpoints(raw: unknown) {
  const bp = normalizeBreakpoints(raw);
  const wanted = raw as { tablet?: unknown; desktop?: unknown } | null;
  if (!wanted || wanted.tablet !== bp.tablet || wanted.desktop !== bp.desktop) throw new PageBlocksError("Elige cortes de la lista y que la tableta empiece antes que el escritorio.");
  const d = await db();
  const value = isDefaultBreakpoints(bp) ? "" : JSON.stringify(bp);
  await d.insert(systemSettings).values({ key: SITE_BREAKPOINTS_KEY, value, label: "Puntos de ruptura de la web (Studio)", category: "web" }).onDuplicateKeyUpdate({ set: { value } });
  return { success: true, breakpoints: bp };
}

// ─── Lectura ──────────────────────────────────────────────────────────────────

async function getPage(slug: string) {
  const d = await db();
  const [row] = await d.select().from(staticPages).where(eq(staticPages.slug, slug)).limit(1);
  return row ?? null;
}

async function publishedBlockRows(slug: string) {
  const d = await db();
  return d.select().from(pageBlocks).where(eq(pageBlocks.pageSlug, slug)).orderBy(pageBlocks.sortOrder);
}

/** Bloques publicados de una página, o null si la página sigue siendo HTML (antigua) o no tiene bloques. */
export async function getPublishedBlocks(slug: string): Promise<PageBlock[] | null> {
  const rows = await publishedBlockRows(slug);
  if (!rows.length) return null;
  const blocks = readStoredBlocks(rows.filter((r) => r.isVisible).map((r) => rowToBlock({ ...(r.data as Record<string, unknown>), type: r.blockType })));
  // Filas de un formato anterior que no se reconoce: la página se sirve con su HTML
  return blocks.length ? blocks : null;
}

/** Propiedades del registro `blockExt`: de la fila (`_clave`) al bloque y al revés. */
function extFromRow(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of BLOCK_EXT_KEYS) if (r[`_${k}`]) out[k] = r[`_${k}`];
  return out;
}
function extToRow(b: PageBlock): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of BLOCK_EXT_KEYS) if (b[k]) out[`_${k}`] = b[k];
  return out;
}

export function rowToBlock(r: Record<string, unknown>): unknown {
  const { id, type, _style, _responsive, _group, _effects, _parts, _space, _layers, _divider, _label, ...data } = r;
  // Las propiedades del registro (`_clave`) no son datos del bloque
  for (const k of BLOCK_EXT_KEYS) delete (data as Record<string, unknown>)[`_${k}`];
  return { id, type, data, style: _style, ...(_responsive ? { responsive: _responsive } : {}), ...(_group ? { group: _group } : {}), ...(_effects ? { effects: _effects } : {}), ...(_parts ? { parts: _parts } : {}), ...(_space ? { space: _space } : {}), ...(_layers ? { layers: _layers } : {}), ...(_divider ? { divider: _divider } : {}), ...(_label ? { label: _label } : {}), ...extFromRow(r) };
}

/** Fila publicada de un bloque: sus datos con el identificador y, si lo tiene, su diseño. */
export function blockToRowData(b: PageBlock): Record<string, unknown> {
  return { id: b.id, ...b.data, ...(b.style ? { _style: b.style } : {}), ...(b.responsive ? { _responsive: b.responsive } : {}), ...(b.group ? { _group: b.group } : {}), ...(b.effects ? { _effects: b.effects } : {}), ...(b.parts ? { _parts: b.parts } : {}), ...(b.space ? { _space: b.space } : {}), ...(b.layers ? { _layers: b.layers } : {}), ...(b.divider ? { _divider: b.divider } : {}), ...(b.label ? { _label: b.label } : {}), ...extToRow(b) };
}

async function getDraft(slug: string): Promise<{ blocks: PageBlock[]; savedAt: string | null; rev: number } | null> {
  const d = await db();
  const [row] = await d.select().from(pageBlocks).where(eq(pageBlocks.pageSlug, draftKey(slug))).limit(1);
  if (!row) return null;
  const data = (row.data ?? {}) as { blocks?: unknown; savedAt?: string; rev?: number };
  return { blocks: readStoredBlocks(data.blocks), savedAt: data.savedAt ?? (row.updatedAt ? new Date(row.updatedAt).toISOString() : null), rev: typeof data.rev === "number" ? data.rev : 0 };
}

/** Lista de páginas para el panel, con su estado (borrador pendiente, portada, en el menú). */
export async function listSitePages() {
  const d = await db();
  const [pages, drafts, home, menu] = await Promise.all([
    d.select().from(staticPages).orderBy(staticPages.id),
    d.select({ pageSlug: pageBlocks.pageSlug }).from(pageBlocks).where(like(pageBlocks.pageSlug, `${DRAFT_PREFIX}%`)),
    getHomeSlug(),
    d.select({ url: menuItems.url, menuZone: menuItems.menuZone }).from(menuItems),
  ]);
  const draftSet = new Set(drafts.map((r) => r.pageSlug.slice(DRAFT_PREFIX.length)));
  const { readChromeDraft, effectiveMenu } = await import("./studioChromeDraftDb");
  const chrome = await readChromeDraft().catch(() => null);
  const links = chrome
    ? (await Promise.all((["header", "footer"] as const).map(async (z) => (await effectiveMenu(z, chrome)).map((m) => ({ url: m.url, menuZone: z }))))).flat()
    : menu;
  return pages.map((p) => {
    const url = pageUrl(p.slug, home);
    return {
      id: p.id,
      slug: p.slug,
      title: p.title,
      isPublished: !!p.isPublished,
      metaTitle: p.metaTitle,
      metaDescription: p.metaDescription,
      updatedAt: p.updatedAt,
      hasDraft: draftSet.has(p.slug),
      isHome: p.slug === home,
      isLegal: isLegalPageSlug(p.slug),
      inHeader: links.some((m) => m.menuZone === "header" && (m.url === url || m.url === `/${p.slug}`)),
      inFooter: links.some((m) => m.menuZone === "footer" && (m.url === url || m.url === `/${p.slug}`)),
    };
  });
}

/**
 * Lo que abre el editor: el borrador si hay; si no, lo publicado; y una página antigua en HTML, convertida a bloques
 * (sin guardar nada: la web sigue mostrando la versión actual hasta que se publique).
 */
/**
 * Solo título y descripción para buscadores de una página: no toca el contenido, los bloques ni la publicación.
 * `undefined` = no cambia; `null` o vacío = se borra.
 */
export function normalizeMetaPatch(input: { metaTitle?: string | null; metaDescription?: string | null }): { metaTitle?: string | null; metaDescription?: string | null } {
  const clean = (v: string | null | undefined, max: number) => (v === undefined ? undefined : (v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) || null);
  const out: { metaTitle?: string | null; metaDescription?: string | null } = {};
  const t = clean(input.metaTitle, 200);
  const d = clean(input.metaDescription, 300);
  if (t !== undefined) out.metaTitle = t;
  if (d !== undefined) out.metaDescription = d;
  return out;
}

export async function setPageMeta(slug: string, input: { metaTitle?: string | null; metaDescription?: string | null }) {
  const page = await getPage(slug);
  if (!page) throw new PageBlocksError("La página no existe.");
  const set = normalizeMetaPatch(input);
  if (!Object.keys(set).length) return { success: true };
  const d = await db();
  await d.update(staticPages).set({ ...set, updatedAt: new Date() }).where(eq(staticPages.slug, slug));
  return { success: true };
}

export async function getPageEditor(slug: string) {
  const page = await getPage(slug);
  if (!page) return null;
  const [draft, published, list] = await Promise.all([getDraft(slug), getPublishedBlocks(slug), listSitePages()]);
  const info = list.find((p) => p.slug === slug)!;
  let source: "draft" | "published" | "converted" | "empty";
  let blocks: PageBlock[];
  if (draft) {
    source = "draft";
    blocks = draft.blocks;
  } else if (published) {
    source = "published";
    blocks = published;
  } else if ((page.content ?? "").trim()) {
    source = "converted";
    blocks = htmlToBlocks(plainTextToHtml(page.content ?? ""));
  } else {
    source = "empty";
    blocks = [];
  }
  return { page: info, blocks, source, draftSavedAt: draft?.savedAt ?? null, token: await pageToken(slug) };
}

// ─── Borrador y publicación ───────────────────────────────────────────────────

async function requirePage(slug: string) {
  const page = await getPage(slug);
  if (!page) throw new PageBlocksError("La página no existe.");
  return page;
}

async function writeDraft(slug: string, blocks: PageBlock[]): Promise<number> {
  const d = await db();
  const prev = await getDraft(slug);
  // La revisión solo crece (también tras descartar o publicar): un editor que cargó una versión antigua nunca coincide por azar.
  const rev = Math.max((prev?.rev ?? 0) + 1, Date.now());
  await d.delete(pageBlocks).where(eq(pageBlocks.pageSlug, draftKey(slug)));
  await d.insert(pageBlocks).values({ pageSlug: draftKey(slug), blockType: "borrador", sortOrder: 0, data: { blocks, savedAt: new Date().toISOString(), rev } as never, isVisible: false });
  return rev;
}

/**
 * Identificador de lo que hay en el servidor para esta página: la revisión del borrador y la última publicación.
 * Cambia con cada guardado, publicación, recuperación o descarte, venga de la pestaña, el navegador o la persona que venga.
 */
export async function pageToken(slug: string): Promise<string> {
  const [draft, versions] = await Promise.all([getDraft(slug), versionRows(slug)]);
  // Cualificado por página: dos páginas con la misma revisión no pueden confundirse (un editor con datos de otra página no pasa la guarda)
  return `${slug}:${draft?.rev ?? 0}.${versions[0]?.sortOrder ?? 0}`;
}

/** Otra sesión ha cambiado la página desde que este editor la cargó: no se sobrescribe sin que la persona lo decida. */
export class PageConflictError extends Error {
  constructor(readonly current: { token: string; savedAt: string | null; blocks: PageBlock[] }) {
    super("Esta página ha cambiado en otra pestaña, navegador o por otra persona desde que la abriste.");
    this.name = "PageConflictError";
  }
}

export type WriteGuard = { baseToken?: string | null; force?: boolean; /** Quién guarda (id de usuario): dueño de sus puntos de restauración */ owner?: string | null; /** Editor: si lo guardado es lo publicado, no queda borrador (quien guarda para publicar después no lo pide) */ dropUnchanged?: boolean };

// ─── Puntos de restauración (ST-03): propios de cada persona y de cada página ────────────────────────────────────
export const MAX_POINTS = 50;
export const POINT_DAYS = 30;
export const POINT_MIN_GAP_MS = 5 * 60 * 1000;
export type PointReason = "auto" | "publicar" | "recuperar" | "conflicto" | "importar";
interface PointData { blocks: PageBlock[]; savedAt: string; reason: PointReason; owner: string }

async function ownPointRows(slug: string, owner: string) {
  const d = await db();
  const rows = await d.select().from(pageBlocks).where(eq(pageBlocks.pageSlug, pointKey(slug))).orderBy(desc(pageBlocks.sortOrder));
  return rows.filter((r) => (r.data as unknown as PointData | null)?.owner === owner);
}

/**
 * Guarda lo que está a punto de sustituirse como punto de restauración de ESTA persona. Los automáticos se espacian
 * (uno cada 5 min como máximo); los de publicar, recuperar o conflicto se guardan siempre. Se conservan los 50 últimos
 * y los de los últimos 30 días, solo de esta persona y página: el historial de publicaciones no se toca. No impide
 * nunca guardar: si falla, la operación sigue.
 */
export async function addRestorePoint(slug: string, owner: string | null | undefined, blocks: PageBlock[] | null | undefined, reason: PointReason): Promise<boolean> {
  try {
    if (!owner || !blocks?.length) return false;
    const d = await db();
    const own = await ownPointRows(slug, owner);
    const last = own[0]?.data as unknown as PointData | undefined;
    const now = Date.now();
    if (last) {
      if (JSON.stringify(last.blocks) === JSON.stringify(blocks)) return false;
      if (reason === "auto" && now - Date.parse(last.savedAt) < POINT_MIN_GAP_MS) return false;
    }
    const [top] = await d.select({ n: pageBlocks.sortOrder }).from(pageBlocks).where(eq(pageBlocks.pageSlug, pointKey(slug))).orderBy(desc(pageBlocks.sortOrder)).limit(1);
    await d.insert(pageBlocks).values({ pageSlug: pointKey(slug), blockType: "punto", sortOrder: (top?.n ?? 0) + 1, isVisible: false, data: { blocks, savedAt: new Date(now).toISOString(), reason, owner } as never });
    const cutoff = now - POINT_DAYS * 24 * 3600 * 1000;
    const drop = [...own].filter((r, i) => i >= MAX_POINTS - 1 || Date.parse((r.data as unknown as PointData).savedAt) < cutoff).map((r) => r.id);
    if (drop.length) await d.delete(pageBlocks).where(inArray(pageBlocks.id, drop));
    return true;
  } catch (e) {
    console.warn("[studio] no se pudo guardar el punto de restauración:", e instanceof Error ? e.message : e);
    return false;
  }
}

export async function listRestorePoints(slug: string, owner: string) {
  await requirePage(slug);
  return (await ownPointRows(slug, owner)).map((r) => {
    const p = r.data as unknown as PointData;
    return { id: r.id, savedAt: p.savedAt, reason: p.reason, blockCount: Array.isArray(p.blocks) ? p.blocks.length : 0 };
  });
}

/** El contenido de un punto, solo si es de esta persona y de esta página. */
export async function getRestorePoint(slug: string, owner: string, id: number) {
  await requirePage(slug);
  const row = (await ownPointRows(slug, owner)).find((r) => r.id === id);
  if (!row) throw new PageBlocksError("Ese punto de restauración no existe o no es tuyo.");
  return { id, blocks: normalizeBlocks((row.data as unknown as PointData).blocks), savedAt: (row.data as unknown as PointData).savedAt, reason: (row.data as unknown as PointData).reason };
}

/**
 * Recuperar un punto de restauración: ANTES de entregarlo se guarda siempre el borrador vigente como punto «recuperar»
 * (sin el espaciado de 5 minutos), de modo que recuperar dos puntos seguidos nunca deja sin copia lo que se sustituye.
 * El punto pedido se lee antes de guardar (guardar puede purgar el más antiguo si se llegó al tope).
 */
export async function recoverRestorePoint(slug: string, owner: string, id: number) {
  const point = await getRestorePoint(slug, owner, id);
  const current = await getDraft(slug);
  await addRestorePoint(slug, owner, current?.blocks, "recuperar");
  return point;
}

/** Exclusión mutua por página: quien guarda o publica espera a quien ya está comprobando la versión. */
export async function withPageLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  const d = await db();
  // Cerrojo con nombre (no bloquea filas: el trabajo de dentro escribe en otras conexiones sin esperar a esta), en una
  // conexión propia y dentro del cupo del pool: esa conexión se retiene mientras `fn` pide otras (_core/poolHolders).
  // El nombre se resume con MD5: MySQL admite 64 caracteres como máximo y «base:studio-page:slug» los superaba con
  // direcciones largas (guardar y publicar fallaban con «Error interno»).
  return withNamedLock(
    d.$client,
    {
      get: 'SELECT GET_LOCK(MD5(CONCAT(DATABASE(), ":studio-page:", ?)), ?) AS ok',
      release: 'SELECT RELEASE_LOCK(MD5(CONCAT(DATABASE(), ":studio-page:", ?)))',
      params: [slug],
    },
    { key: `studio-page:${slug}`, waitMs: 20_000, busy: () => new PageBlocksError("Otra sesión está guardando esta página en este momento. Inténtalo de nuevo en unos segundos.") },
    fn,
  );
}

async function assertFresh(slug: string, guard: WriteGuard | undefined) {
  if (!guard || guard.force || guard.baseToken == null) return;
  const token = await pageToken(slug);
  if (token === guard.baseToken) return;
  const [draft, published] = await Promise.all([getDraft(slug), getPublishedBlocks(slug)]);
  throw new PageConflictError({ token, savedAt: draft?.savedAt ?? null, blocks: draft?.blocks ?? published ?? [] });
}

export async function savePageDraft(slug: string, raw: unknown, guard?: WriteGuard) {
  const page = await requirePage(slug);
  const blocks = normalizeBlocks(raw);
  // El token de la respuesta se calcula DENTRO del cerrojo: si otra sesión guarda justo después, esta no adopta su base sin haber visto sus cambios
  const { token, hasDraft } = await withPageLock(slug, async () => {
    const forced = !!guard?.force && guard.baseToken != null && (await pageToken(slug)) !== guard.baseToken;
    await assertFresh(slug, guard);
    const prev = await getDraft(slug);
    // Lo que se va a sustituir queda recuperable: «conservar la mía» sobre lo de otra sesión, siempre; si no, cada 5 min
    if (prev) await addRestorePoint(slug, guard?.owner, prev.blocks, forced ? "conflicto" : "auto");
    // Deshecho todo: lo guardado es lo que ya se ve en la web, así que no queda un borrador «sin publicar»
    const published = guard?.dropUnchanged && page.isPublished ? await getPublishedBlocks(slug) : null;
    const same = !!published && sameContent(blocks, published);
    if (same) await discardPageDraft(slug);
    else await writeDraft(slug, blocks);
    return { token: await pageToken(slug), hasDraft: !same };
  });
  return { success: true, blocks, token, hasDraft };
}

export async function discardPageDraft(slug: string) {
  const d = await db();
  await d.delete(pageBlocks).where(eq(pageBlocks.pageSlug, draftKey(slug)));
  return { success: true };
}

/**
 * Publica los bloques (los indicados o el borrador guardado): pasan a la web, el borrador se descarta y la publicación
 * queda en el historial. La primera vez se guarda también lo que la web mostraba hasta entonces, para poder volver.
 */
export async function publishPage(slug: string, raw?: unknown, author?: string | null, guard?: WriteGuard) {
  return withPageLock(slug, async () => {
    await assertFresh(slug, guard);
    await addRestorePoint(slug, guard?.owner, (await getDraft(slug))?.blocks, "publicar");
    await publishPageUnlocked(slug, raw, author);
    return { success: true, token: await pageToken(slug) };
  });
}

/** HTML resumido que se guarda al publicar, con los bloques globales tal como se ven. Lo usan la publicación y el aviso previo. */
async function summaryHtmlOf(blocks: PageBlock[]): Promise<string> {
  const globals = await import("./studioGlobalBlocksSqlRepo");
  return blocksToHtml((await globals.resolvePublicGlobals(blocks)) ?? blocks);
}

/** Cuánto ocupará el resumen si se publica lo que hay en el editor (no guarda nada). */
export async function pageSummaryBytes(raw: unknown): Promise<{ bytes: number }> {
  return { bytes: Buffer.byteLength(await summaryHtmlOf(normalizeBlocks(raw)), "utf8") };
}

async function publishPageUnlocked(slug: string, raw?: unknown, author?: string | null) {
  const page = await requirePage(slug);
  let blocks: PageBlock[];
  if (raw !== undefined) blocks = normalizeBlocks(raw);
  else {
    const draft = await getDraft(slug);
    if (!draft) throw new PageBlocksError("No hay cambios pendientes de publicar.");
    blocks = draft.blocks;
  }
  const blocking = prePublishIssues(blocks).find((i) => i.blocking);
  if (blocking) throw new PageBlocksError(`${blocking.block}: ${blocking.message.replace(/\{(\w+)\}/g, (_, k) => String(blocking.params?.[k] ?? ""))} Corrígelo antes de publicar.`);
  // CAP-20: una página no se publica apuntando a un bloque global eliminado o sin publicar (la web no lo pintaría)
  const globals = await import("./studioGlobalBlocksSqlRepo");
  await (await import("./studioGlobalBlocksService")).assertRefsPublishable(globals.sqlGlobalsRepo(), blocks);
  const d = await db();
  if (!(await versionRows(slug)).length && page.isPublished) {
    const before = (await getPublishedBlocks(slug)) ?? ((page.content ?? "").trim() ? htmlToBlocks(plainTextToHtml(page.content ?? "")) : null);
    if (before?.length) await addVersion(slug, before, { author: null, note: "Versión publicada antes de Elephant Studio", at: page.updatedAt ? new Date(page.updatedAt) : new Date() });
  }
  // El HTML resumido (buscadores, mapa del sitio) lleva el texto de los bloques globales vinculados, tal como se ven; se calcula y se comprueba ANTES de escribir nada (columna TEXT de 64 KB)
  const summaryHtml = assertSummaryFits(await summaryHtmlOf(blocks));
  await savePageBlocks(slug, blocks.map((b, i) => ({ blockType: b.type, sortOrder: i, data: blockToRowData(b), isVisible: true })));
  await d.update(staticPages).set({ content: summaryHtml, isPublished: true, updatedAt: new Date() }).where(eq(staticPages.slug, slug));
  await discardPageDraft(slug);
  await addVersion(slug, blocks, { author: author ?? null, note: "Publicada" });
}

/** Bloque que no existe en la principal, buscado en las versiones de idioma PUBLICADAS de la misma página. */
async function translationOnlyBlock(pageId: number, blockId: string): Promise<{ block: PageBlock; locale: string } | null> {
  try {
    const { sqlI18nRepo } = await import("./i18nSqlRepo");
    for (const t of await sqlI18nRepo().listPageTranslations({ pageId, onlyValidated: true })) {
      const block = t.publishedBlocks ? findBlock(t.publishedBlocks, blockId)?.block : undefined;
      if (block) return { block, locale: t.locale };
    }
  } catch {
    /* sin multidioma en esta empresa */
  }
  return null;
}

/** Formulario a medida de una página PUBLICADA (para validar sus envíos), o null. */
export async function getPublishedFormBlock(slug: string, blockId: string) {
  // Multidioma (E-1): en una página traducida el cliente manda su dirección localizada (o el código del idioma en la
  // portada). La definición del formulario (campos, reglas, destino) es SIEMPRE la del principal.
  const { sqlI18nRepo } = await import("./i18nSqlRepo");
  const { principalSlugForLocalized } = await import("./i18nService");
  const principal = await principalSlugForLocalized(sqlI18nRepo(), slug).catch(() => null);
  const target = await resolvePublicSlug(principal ?? slug);
  const page = await getPage(target);
  if (!page?.isPublished) return null;
  // El formulario puede estar dentro de una sección con columnas
  const published = await getPublishedBlocks(target);
  const block = published ? findBlock(published, blockId)?.block : undefined;
  if (!block) {
    // Formulario que solo existe en una versión de idioma publicada de ESTA página: su definición es la de esa versión
    const own = await translationOnlyBlock(page.id, blockId);
    return own?.block.type === "form" ? { slug: target, data: own.block.data, localized: null } : null;
  }
  if (block.type !== "form") return null;
  // Un formulario oculto en todos los dispositivos (p. ej. recién importado de HTML) no admite envíos hasta que se active
  if (hiddenEverywhere(block.style)) return null;
  // Formulario traducido: sus opciones (por posición) permiten entender lo que la persona eligió en su idioma
  let localized: typeof block.data | null = null;
  if (principal) {
    try {
      const repo = sqlI18nRepo();
      for (const t of await repo.listPageTranslations({ onlyValidated: true })) {
        const mine = t.publishedSlug === slug || t.locale === slug;
        if (!mine || !t.publishedBlocks) continue;
        const tb = findBlock(t.publishedBlocks, blockId)?.block;
        if (tb?.type === "form") {
          localized = tb.data;
          break;
        }
      }
    } catch {
      localized = null;
    }
  }
  return { slug: target, data: block.data, localized };
}

/**
 * Cotizador o configurador PUBLICADO (CAP-09): la definición que manda al calcular y registrar una solicitud de presupuesto. Solo la versión
 * publicada de una página publicada (nunca un borrador) y nunca un bloque oculto en todos los dispositivos. Las opciones son SIEMPRE las
 * del idioma principal: el navegador no puede cambiarlas.
 */
export async function getPublishedQuoteBlock(slug: string, blockId: string) {
  const { sqlI18nRepo } = await import("./i18nSqlRepo");
  const { principalSlugForLocalized } = await import("./i18nService");
  const principal = await principalSlugForLocalized(sqlI18nRepo(), slug).catch(() => null);
  const target = await resolvePublicSlug(principal ?? slug);
  const page = await getPage(target);
  if (!page?.isPublished) return null;
  const published = await getPublishedBlocks(target);
  const block = published ? findBlock(published, blockId)?.block : undefined;
  if (!block || (block.type !== "quote" && block.type !== "configurator") || hiddenEverywhere(block.style)) return null;
  return { slug: target, type: block.type, data: block.data as BlockDataMap["quote"] };
}

/**
 * CAP-17: versión PUBLICADA del documento legal de una dirección del propio sitio (primer bloque «Documento legal» de esa página),
 * o null si no hay página publicada o no tiene ese bloque. Es lo que un formulario guarda como «versión aceptada».
 */
export async function getPublishedLegalDocRef(url: string): Promise<import("../shared/studio/legalDoc").LegalDocRef | null> {
  const { legalDocSlugFromUrl, cleanUpdatedAt, cleanVersionCode } = await import("../shared/studio/legalDoc");
  const slug = legalDocSlugFromUrl(url);
  if (!slug) return null;
  const target = await resolvePublicSlug(slug);
  const page = await getPage(target);
  if (!page?.isPublished) return null;
  const blocks = await getPublishedBlocks(target);
  let data: { versionCode?: unknown; updatedAt?: unknown } | null = null;
  if (blocks) walk(blocks, ({ block }) => { if (!data && block.type === "legal_doc") data = block.data; });
  const d = data as { versionCode?: unknown; updatedAt?: unknown } | null;
  return d ? { slug: target, version: cleanVersionCode(d.versionCode), updatedAt: cleanUpdatedAt(d.updatedAt) } : null;
}

/** Bloque de newsletter de una página PUBLICADA (texto legal y mensajes que vio la persona), o null. Misma resolución que el formulario. */
export async function getPublishedNewsletterBlock(slug: string, blockId: string) {
  const { sqlI18nRepo } = await import("./i18nSqlRepo");
  const { principalSlugForLocalized } = await import("./i18nService");
  const principal = await principalSlugForLocalized(sqlI18nRepo(), slug).catch(() => null);
  const target = await resolvePublicSlug(principal ?? slug);
  const page = await getPage(target);
  if (!page?.isPublished) return null;
  const published = await getPublishedBlocks(target);
  const block = published ? findBlock(published, blockId)?.block : undefined;
  if (!block) {
    const own = await translationOnlyBlock(page.id, blockId);
    return own?.block.type === "newsletter" ? { slug: target, data: own.block.data, localized: null, localizedLocale: own.locale } : null;
  }
  if (block.type !== "newsletter") return null;
  let localized: typeof block.data | null = null;
  /** Idioma de la traducción validada que se sirvió (base de la clasificación del suscriptor por idioma). */
  let localizedLocale: string | null = null;
  if (principal) {
    try {
      const repo = sqlI18nRepo();
      for (const t of await repo.listPageTranslations({ onlyValidated: true })) {
        const mine = t.publishedSlug === slug || t.locale === slug;
        if (!mine || !t.publishedBlocks) continue;
        const tb = findBlock(t.publishedBlocks, blockId)?.block;
        if (tb?.type === "newsletter") {
          localized = tb.data;
          localizedLocale = t.locale;
          break;
        }
      }
    } catch {
      localized = null;
    }
  }
  return { slug: target, data: block.data, localized, localizedLocale };
}

// ─── Historial de versiones ───────────────────────────────────────────────────

async function versionRows(slug: string) {
  const d = await db();
  return d.select().from(pageBlocks).where(eq(pageBlocks.pageSlug, versionKey(slug))).orderBy(desc(pageBlocks.sortOrder));
}

async function addVersion(slug: string, blocks: PageBlock[], meta: { author: string | null; note: string; at?: Date }) {
  const d = await db();
  const rows = await versionRows(slug);
  const number = (rows[0]?.sortOrder ?? 0) + 1;
  await d.insert(pageBlocks).values({
    pageSlug: versionKey(slug), blockType: "version", sortOrder: number, isVisible: false,
    data: { blocks, publishedAt: (meta.at ?? new Date()).toISOString(), author: meta.author, note: meta.note } as never,
  });
  const old = rows.slice(MAX_VERSIONS - 1).map((r) => r.id);
  if (old.length) await d.delete(pageBlocks).where(inArray(pageBlocks.id, old));
}

/** Versiones publicadas de una página, de la más reciente a la más antigua (sin su contenido). */
export async function listPageVersions(slug: string) {
  const page = await requirePage(slug);
  const rows = await versionRows(slug);
  return rows.map((r, i) => {
    const data = (r.data ?? {}) as { blocks?: unknown[]; publishedAt?: string; author?: string | null; note?: string };
    return {
      id: r.id,
      number: r.sortOrder,
      publishedAt: data.publishedAt ?? (r.createdAt ? new Date(r.createdAt).toISOString() : null),
      author: data.author ?? null,
      note: data.note ?? "Publicada",
      blockCount: Array.isArray(data.blocks) ? data.blocks.length : 0,
      // «En tu web» solo si la página está publicada: retirada, ninguna versión se está viendo
      isCurrent: i === 0 && !!page.isPublished,
    };
  });
}

async function getVersion(slug: string, id: number): Promise<PageBlock[]> {
  const d = await db();
  const [row] = await d.select().from(pageBlocks).where(and(eq(pageBlocks.id, id), eq(pageBlocks.pageSlug, versionKey(slug)))).limit(1);
  if (!row) throw new PageBlocksError("Esa versión ya no existe.");
  return readStoredBlocks(((row.data ?? {}) as { blocks?: unknown }).blocks);
}

/** Contenido de una versión, con los datos de la empresa (para verla antes de recuperarla). */
export async function getPageVersionPreview(slug: string, id: number, tokens: SiteTokenData) {
  const { resolvePublicGlobals } = await import("./studioGlobalBlocksSqlRepo");
  const version = await getVersion(slug, id);
  return { blocks: renderBlockTokens((await resolvePublicGlobals(version)) ?? version, tokens) };
}

/**
 * Recupera una versión anterior como BORRADOR: la web no cambia hasta que se publique. El borrador que hubiera se
 * sustituye (el editor lo avisa antes).
 */
export async function restorePageVersion(slug: string, id: number, guard?: WriteGuard) {
  await requirePage(slug);
  const blocks = await getVersion(slug, id);
  await withPageLock(slug, async () => {
    await assertFresh(slug, guard);
    await addRestorePoint(slug, guard?.owner, (await getDraft(slug))?.blocks, "recuperar");
    await writeDraft(slug, blocks);
  });
  return { success: true, blocks, token: await pageToken(slug) };
}

/** Retira la página de la web (deja de verse y de salir en el menú); su contenido se conserva. */
export async function setPagePublished(slug: string, isPublished: boolean) {
  const page = await requirePage(slug);
  // «Volver a publicar» una página que nunca se publicó dejaría una página vacía a la vista de todos
  if (isPublished && !page.isPublished && !(page.content ?? "").trim() && !(await versionRows(slug)).length) throw new PageBlocksError("Esta página aún no se ha publicado nunca. Ábrela en Elephant Studio, revisa su contenido y pulsa «Publicar».");
  if (!isPublished && slug === (await getHomeSlug())) throw new PageBlocksError("Es la portada de tu web. Elige otra portada antes de retirarla.");
  const d = await db();
  await d.update(staticPages).set({ isPublished, updatedAt: new Date() }).where(eq(staticPages.slug, slug));
  return { success: true };
}

/** Página para la vista previa: el borrador (o lo actual) con los datos de la empresa, igual que en la web. */
export async function getPagePreview(slug: string, tokens: SiteTokenData) {
  const editor = await getPageEditor(slug);
  if (!editor) return null;
  // La vista previa de la página ve lo PUBLICADO de cada bloque global, igual que la web
  const { resolvePublicGlobals } = await import("./studioGlobalBlocksSqlRepo");
  return { slug, title: editor.page.title, blocks: renderBlockTokens((await resolvePublicGlobals(editor.blocks)) ?? editor.blocks, tokens) };
}

// ─── Gestión de páginas ───────────────────────────────────────────────────────

async function assertFreeSlug(slug: string) {
  const problem = pageSlugProblem(slug);
  if (problem) throw new PageBlocksError(problem);
  if (await getPage(slug)) throw new PageBlocksError("Ya tienes una página con esa dirección. Elige otra.");
  // Multidioma (E-1): una dirección igual al código de un idioma de la web quedaría tapada por su prefijo
  const { sqlI18nRepo } = await import("./i18nSqlRepo");
  const locales = await sqlI18nRepo().listLocales().catch(() => []);
  if (locales.some((l) => l.locale === slug)) throw new PageBlocksError(`«${slug}» es el código de uno de los idiomas de tu web y se usa como prefijo de dirección (/${slug}/…). Elige otra dirección.`);
  // ES-023: con niveles, el primer tramo tampoco puede ser un idioma ni el prefijo de una colección (quedarían tapadas)
  if (slug.includes("/")) {
    const { collectionsService } = await import("./studioCollectionsRuntime");
    const prefixes = (await collectionsService().list().catch(() => [])).map((c: { prefix: string }) => c.prefix);
    const problem = pathProblem(slug, { locales: locales.map((l) => l.locale), collectionPrefixes: prefixes });
    if (problem) throw new PageBlocksError(problem);
  }
}

async function nextMenuOrder(zone: "header" | "footer") {
  const d = await db();
  const rows = await d.select({ sortOrder: menuItems.sortOrder }).from(menuItems).where(eq(menuItems.menuZone, zone));
  return rows.reduce((m, r) => Math.max(m, r.sortOrder), -1) + 1;
}

async function addMenuLink(zone: "header" | "footer", label: string, url: string) {
  const d = await db();
  const [exists] = await d.select({ id: menuItems.id }).from(menuItems).where(and(eq(menuItems.menuZone, zone), eq(menuItems.url, url))).limit(1);
  if (exists) return;
  await d.insert(menuItems).values({ label: label.slice(0, 128), url, parentId: null, target: "_self", sortOrder: await nextMenuOrder(zone), isActive: true, menuZone: zone });
}

/** Página nueva, en borrador, con los bloques de su plantilla. Opcionalmente, con su enlace en el menú. */
export async function createSitePage(input: { title: string; slug: string; template: PageTemplateKey; metaDescription?: string | null; addToMenu: boolean }) {
  const title = input.title.trim();
  if (!title) throw new PageBlocksError("Indica el título de la página.");
  await assertFreeSlug(input.slug);
  const d = await db();
  await d.insert(staticPages).values({ slug: input.slug, title, content: "", isPublished: false, metaTitle: title, metaDescription: input.metaDescription?.trim() || null });
  await writeDraft(input.slug, normalizeBlocks(templateBlocks(input.template, title)));
  // La página ya está creada: si el borrador de cabecera y pie no admite el enlace, se avisa (sin publicarlo en vivo)
  let menuWarning: string | undefined;
  if (input.addToMenu) {
    const chrome = await import("./studioChromeDraftDb");
    try {
      if (!(await chrome.draftPageInMenu("header", title, [`/${input.slug}`], true))) await addMenuLink("header", title, `/${input.slug}`);
    } catch (e) {
      if (!(e instanceof chrome.ChromeDraftError)) throw e;
      menuWarning = `La página se ha creado, pero no se ha añadido al menú: ${e.message}`;
    }
  }
  return { success: true, slug: input.slug, ...(menuWarning ? { menuWarning } : {}) };
}

/** Título, dirección y textos para buscadores. Al cambiar la dirección se actualizan su contenido y su menú. */
export async function updatePageSettings(input: { slug: string; newSlug?: string; title: string; metaTitle?: string | null; metaDescription?: string | null }, actor: { id?: number | null; name?: string | null } = {}) {
  const page = await requirePage(input.slug);
  const title = input.title.trim();
  if (!title) throw new PageBlocksError("Indica el título de la página.");
  const d = await db();
  const target = input.newSlug && input.newSlug !== input.slug ? input.newSlug : input.slug;
  let moves: { from: string; to: string }[] = [];
  if (target !== input.slug) {
    if (input.slug === HOME_SLUG || isLegalPageSlug(input.slug)) throw new PageBlocksError("La dirección de esta página no se puede cambiar.");
    assertNotCollectionTemplate(input.slug, "su dirección se cambia");
    await assertFreeSlug(target);
    // ES-023: las subpáginas se mueven con ella (cada una conserva su parte propia de la dirección)
    const all = (await d.select({ slug: staticPages.slug }).from(staticPages)).map((r) => r.slug);
    try {
      moves = planPageMove(input.slug, target, all) ?? [];
    } catch (e) {
      throw new PageBlocksError((e as Error).message);
    }
    for (const m of moves.slice(1)) {
      if (isLegalPageSlug(m.from) || m.from === HOME_SLUG) throw new PageBlocksError("Una subpágina es un texto legal o la portada y su dirección no se puede cambiar.");
      await assertFreeSlug(m.to);
    }
  }
  await d.update(staticPages).set({ slug: target, title, metaTitle: input.metaTitle?.trim() || null, metaDescription: input.metaDescription?.trim() || null, updatedAt: new Date() }).where(eq(staticPages.id, page.id));
  for (const m of moves) {
    if (m.from !== input.slug) await d.update(staticPages).set({ slug: m.to, updatedAt: new Date() }).where(eq(staticPages.slug, m.from));
    await d.update(pageBlocks).set({ pageSlug: m.to }).where(eq(pageBlocks.pageSlug, m.from));
    await d.update(pageBlocks).set({ pageSlug: draftKey(m.to) }).where(eq(pageBlocks.pageSlug, draftKey(m.from)));
    await d.update(pageBlocks).set({ pageSlug: versionKey(m.to) }).where(eq(pageBlocks.pageSlug, versionKey(m.from)));
    await d.update(pageBlocks).set({ pageSlug: pointKey(m.to) }).where(eq(pageBlocks.pageSlug, pointKey(m.from)));
    await d.update(menuItems).set({ url: `/${m.to}`, updatedAt: new Date() }).where(eq(menuItems.url, `/${m.from}`));
    await (await import("./studioChromeDraftDb")).draftFollowPage(m.from, m.to);
    if ((await getHomeSlug()) === m.from) {
      await d.update(systemSettings).set({ value: m.to }).where(eq(systemSettings.key, HOME_PAGE_SETTING_KEY));
    }
    // El enlace antiguo sigue funcionando (301); nunca interrumpe el cambio. Cada subpágina conserva también su URL antigua
    const { redirectOnRename } = await import("./redirectsDb");
    const published = m.from === input.slug ? !!page.isPublished : !!(await getPage(m.to))?.isPublished;
    await redirectOnRename(`/${m.from}`, `/${m.to}`, actor, { published });
    // Sus ajustes de SEO (no indexar, imagen social, migas) la siguen a la nueva dirección
    await (await import("./studioPageSeo")).followPageSeo({ rename: { from: m.from, to: m.to } }, actor);
  }
  return { success: true, slug: target };
}

/** Copia de una página (en borrador, sin menú) con el contenido que se ve en su editor. */
export async function duplicateSitePage(slug: string) {
  const editor = await getPageEditor(slug);
  if (!editor) throw new PageBlocksError("La página no existe.");
  const parent = parentPath(slug);
  const base = `${parent ? `${parent}/` : ""}${lastSegment(slug)}-copia`.slice(0, parent ? 190 : 58).replace(/-+$/, "");
  let candidate = base;
  for (let i = 2; (await getPage(candidate)) || pageSlugProblem(candidate); i++) candidate = `${base}-${i}`;
  const d = await db();
  const title = `${editor.page.title} (copia)`.slice(0, 200);
  await d.insert(staticPages).values({ slug: candidate, title, content: "", isPublished: false, metaTitle: editor.page.metaTitle, metaDescription: editor.page.metaDescription });
  await writeDraft(candidate, duplicateBlocks(editor.blocks));
  return { success: true, slug: candidate, title };
}

/**
 * Elimina una página, sus bloques y sus enlaces del menú. La portada no se puede eliminar; un texto legal, solo con
 * confirmación expresa (`confirmLegal`), porque la web lo enlaza en su pie.
 */
export async function deleteSitePage(slug: string, opts: { confirmLegal?: boolean } = {}) {
  const pageToDelete = await requirePage(slug);
  assertNotCollectionTemplate(slug, "se elimina");
  // ES-023: no se deja huérfana una subpágina (su dirección y su menú dependen de la madre): primero se mueven o se eliminan
  const [child] = await (await db()).select({ slug: staticPages.slug }).from(staticPages).where(like(staticPages.slug, `${slug}/%`)).limit(1);
  if (child) throw new PageBlocksError(`Esta página tiene subpáginas (por ejemplo, «${child.slug}»). Muévelas o elimínalas antes.`);
  const home = await getHomeSlug();
  if (slug === home) throw new PageBlocksError("Es la portada de tu web. Elige otra portada antes de eliminarla.");
  if (isLegalPageSlug(slug) && !opts.confirmLegal) throw new PageBlocksError("Es un texto legal que tu web enlaza en el pie. Confirma que quieres eliminarlo.");
  const d = await db();
  await d.delete(pageBlocks).where(or(eq(pageBlocks.pageSlug, slug), eq(pageBlocks.pageSlug, draftKey(slug)), eq(pageBlocks.pageSlug, versionKey(slug)), eq(pageBlocks.pageSlug, pointKey(slug))));
  const links = await d.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.url, `/${slug}`));
  if (links.length) {
    const ids = links.map((l) => l.id);
    await d.delete(menuItems).where(inArray(menuItems.parentId, ids));
    await d.delete(menuItems).where(inArray(menuItems.id, ids));
  }
  await (await import("./studioChromeDraftDb")).draftFollowPage(slug, null);
  await (await import("./studioPageSeo")).followPageSeo({ remove: slug });
  // Multidioma (E-1): sus traducciones se van con ella (si la migración aún no está aplicada, no hay nada que borrar)
  // Las traducciones de la página borrada se archivan (no se borran): nunca se sirven y se conservan por si se restaura
  await d.execute(sql`UPDATE page_translations SET status = 'archived' WHERE page_id = ${pageToDelete.id}`).catch(() => undefined);
  await d.delete(staticPages).where(eq(staticPages.slug, slug));
  return { success: true };
}

/** Añade o quita el enlace de una página en el menú de cabecera o en el pie. */
export async function setPageInMenu(slug: string, zone: "header" | "footer", inMenu: boolean, expectedDraft?: string | null) {
  const page = await requirePage(slug);
  const home = await getHomeSlug();
  const url = pageUrl(slug, home);
  // Con un borrador de cabecera y pie, el menú publicado no se toca
  const urls = Array.from(new Set([url, `/${slug}`]));
  const chrome = await import("./studioChromeDraftDb");
  try {
    if (await chrome.draftPageInMenu(zone, page.title, urls, inMenu, expectedDraft)) return { success: true, inChromeDraft: true };
  } catch (e) {
    if (e instanceof chrome.ChromeDraftError) throw new PageBlocksError(e.message);
    throw e;
  }
  const d = await db();
  if (inMenu) await addMenuLink(zone, page.title, url);
  else {
    const links = await d.select({ id: menuItems.id }).from(menuItems).where(and(eq(menuItems.menuZone, zone), inArray(menuItems.url, Array.from(new Set([url, `/${slug}`])))));
    if (links.length) {
      const ids = links.map((l) => l.id);
      await d.delete(menuItems).where(inArray(menuItems.parentId, ids));
      await d.delete(menuItems).where(inArray(menuItems.id, ids));
    }
  }
  return { success: true };
}

// ─── Mis bloques (Elephant Studio) ────────────────────────────────────────────

/**
 * Bloques que la empresa guarda para reutilizarlos en cualquier página (un módulo o una sección con sus columnas, con
 * su diseño). Cada uso inserta una copia independiente. Se guardan validados en `system_settings` (sin tabla nueva).
 */
const SAVED_BLOCKS_KEY = "studio_saved_blocks";
export const SAVED_BLOCKS_MAX = 20;
const SAVED_BLOCKS_MAX_CHARS = 60_000;
const SAVED_NAME_MAX = 60;

export interface SavedBlock {
  id: string;
  name: string;
  /** El primero (lo único que tenían los diseños guardados antes de admitir varios) */
  block: PageBlock;
  blocks: PageBlock[];
  savedAt: string;
}

async function readSavedBlocks(): Promise<SavedBlock[]> {
  const d = await db();
  const [row] = await d.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, SAVED_BLOCKS_KEY)).limit(1);
  let raw: unknown = [];
  try {
    raw = JSON.parse(row?.value || "[]");
  } catch {
    raw = [];
  }
  if (!Array.isArray(raw)) return [];
  const out: SavedBlock[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    // Lectura tolerante: un bloque que ya no se reconoce se omite sin romper la lista
    const blocks = readStoredBlocks(Array.isArray(o.blocks) && o.blocks.length ? o.blocks : [o.block]);
    const [block] = blocks;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, SAVED_NAME_MAX) : "";
    if (!block || !name || typeof o.id !== "string") continue;
    out.push({ id: o.id, name, block, blocks, savedAt: typeof o.savedAt === "string" ? o.savedAt : "" });
  }
  return out;
}

async function writeSavedBlocks(list: SavedBlock[]) {
  const value = JSON.stringify(list);
  if (value.length > SAVED_BLOCKS_MAX_CHARS) throw new PageBlocksError("Mis bloques ya ocupan todo el espacio disponible. Quita alguno para guardar otro.");
  const d = await db();
  await d.insert(systemSettings).values({ key: SAVED_BLOCKS_KEY, value, valueType: "json", label: "Mis bloques de Elephant Studio", category: "web" }).onDuplicateKeyUpdate({ set: { value } });
}

export async function listSavedBlocks(): Promise<SavedBlock[]> {
  return readSavedBlocks();
}

const SAVED_DESIGN_BLOCKS_MAX = 12;

function savedName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new PageBlocksError("Ponle un nombre al bloque.");
  if (name.length > SAVED_NAME_MAX) throw new PageBlocksError(`El nombre admite hasta ${SAVED_NAME_MAX} caracteres.`);
  return name;
}

export async function saveReusableBlock(nameRaw: string, raw: unknown[]): Promise<SavedBlock> {
  const name = savedName(nameRaw);
  if (!raw.length || raw.length > SAVED_DESIGN_BLOCKS_MAX) throw new PageBlocksError(`Un diseño guarda de 1 a ${SAVED_DESIGN_BLOCKS_MAX} bloques.`);
  // La marca de conjunto es de la página donde estaba: cada copia recibe la suya al insertarse
  const blocks = normalizeBlocks(raw).map(({ group: _g, ...b }) => b as PageBlock);
  const [block] = blocks;
  const list = await readSavedBlocks();
  if (list.length >= SAVED_BLOCKS_MAX) throw new PageBlocksError(`Puedes guardar hasta ${SAVED_BLOCKS_MAX} bloques. Quita alguno para guardar otro.`);
  const item: SavedBlock = { id: newBlockId(), name, block, blocks, savedAt: new Date().toISOString() };
  await writeSavedBlocks([item, ...list]);
  return item;
}

export async function renameSavedBlock(id: string, nameRaw: string) {
  const name = savedName(nameRaw);
  const list = await readSavedBlocks();
  if (!list.some((b) => b.id === id)) throw new PageBlocksError("Ese diseño ya no existe.");
  await writeSavedBlocks(list.map((b) => (b.id === id ? { ...b, name } : b)));
  return { success: true };
}

export async function deleteSavedBlock(id: string) {
  const list = await readSavedBlocks();
  await writeSavedBlocks(list.filter((b) => b.id !== id));
  return { success: true };
}

// ─── Plantillas de ficha de colección (CAP-03) ───────────────────────────────

/** Las plantillas de ficha se gestionan desde Colecciones: no se renombran, no se eliminan ni se ponen de portada desde Páginas. */
function assertNotCollectionTemplate(slug: string, what: string) {
  if (isCollectionTemplateSlug(slug)) throw new PageBlocksError(`Es la plantilla de una colección: ${what} desde Colecciones. Aquí solo se diseña.`);
}

/** Crea la página plantilla (en borrador, sin menú) con los bloques de partida. Si ya existe, no toca nada. */
export async function ensureCollectionTemplate(slug: string, title: string, blocks: PageBlock[]) {
  if (!isCollectionTemplateSlug(slug)) throw new PageBlocksError("La dirección de una plantilla de colección no es válida.");
  if (await getPage(slug)) return;
  const d = await db();
  await d.insert(staticPages).values({ slug, title: title.slice(0, 200), content: "", isPublished: false, metaTitle: title.slice(0, 200), metaDescription: null });
  await writeDraft(slug, normalizeBlocks(blocks));
}

/** Bloques de la plantilla: los publicados o, con `draft`, lo que abre su editor (borrador o lo publicado). */
export async function getCollectionTemplateBlocks(slug: string, draft: boolean): Promise<PageBlock[] | null> {
  if (!isCollectionTemplateSlug(slug)) return null;
  if (draft) return (await getPageEditor(slug))?.blocks ?? null;
  return getPublishedBlocks(slug);
}

/** Elimina la plantilla de una colección que se borra. */
export async function removeCollectionTemplate(slug: string) {
  if (!isCollectionTemplateSlug(slug)) return;
  const d = await db();
  await d.delete(pageBlocks).where(or(eq(pageBlocks.pageSlug, slug), eq(pageBlocks.pageSlug, draftKey(slug)), eq(pageBlocks.pageSlug, versionKey(slug)), eq(pageBlocks.pageSlug, pointKey(slug))));
  await d.delete(staticPages).where(eq(staticPages.slug, slug));
}
