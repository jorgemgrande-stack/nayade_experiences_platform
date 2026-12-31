/**
 * Repositorio SQL de los bloques globales (migración 0116) sobre la base de datos de la empresa en curso: `getDb()` resuelve la
 * suya, no hay caché ni estado compartido entre empresas, y la empresa nunca llega como parámetro.
 *
 * El uso de un global se calcula por ESCANEO de las páginas (ver el encabezado de studioGlobalBlocksService.ts):
 *   - lo publicado: filas de `page_blocks` con `blockType = 'global_ref'` (una fila por bloque de primer nivel);
 *   - los borradores: la fila `borrador:<dirección>` de cada página con una referencia (la lista completa en JSON).
 * Las referencias solo existen a nivel de página, así que no hace falta recorrer columnas para lo publicado.
 */
import { sql } from "drizzle-orm";
import { getDb, savePageBlocks } from "./db";
import { withNamedLock } from "./_core/poolHolders";
import { assertSummaryFits, blocksToHtml, readStoredBlocks } from "./_core/pageBlocks";
import { blockToRowData, getPublishedBlocks, withPageLock } from "./pageBuilderDb";
import { collectGlobalRefs, GLOBAL_KEY_RE, type GlobalUsage } from "../shared/studio/globalBlocks";
import type { PageBlock } from "../shared/pageBlocks";
import { GlobalBlocksError, type AffectedPage, type GlobalRow, type GlobalVersionRow, type GlobalsRepo } from "./studioGlobalBlocksService";
import { isMissingTable } from "./knowledge/store";

type Row = Record<string, unknown>;
const DRAFT_PREFIX = "borrador:";

/** Falta la migración 0116 en la base de datos de la empresa. */
export class GlobalBlocksNotInstalled extends Error {
  constructor() {
    super("Los bloques globales aún no están preparados: falta aplicar la actualización 0116_studio_global_blocks en la base de datos de la empresa.");
    this.name = "GlobalBlocksNotInstalled";
  }
}

async function exec() {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d;
}
const rowsOf = (res: unknown): Row[] => ((res as [Row[]])[0] ?? []) as Row[];
const num = (v: unknown): number | null => (v == null ? null : Number(v));
const str = (v: unknown): string | null => (v == null ? null : String(v));

function parseJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === "string") {
    try { return JSON.parse(v) as T; } catch { return fallback; }
  }
  return v as T;
}

function toRow(r: Row): GlobalRow {
  return {
    id: Number(r.id), key: String(r.block_key), name: String(r.name), description: str(r.description), category: String(r.category ?? "other") as GlobalRow["category"],
    status: String(r.status ?? "draft") as GlobalRow["status"], draft: readStoredBlocks(parseJson(r.draft_blocks, [])), published: r.published_blocks == null ? null : readStoredBlocks(parseJson(r.published_blocks, [])),
    version: Number(r.version ?? 1), publishedVersion: Number(r.published_version ?? 0), createdBy: str(r.created_by), updatedBy: str(r.updated_by), publishedBy: str(r.published_by),
    createdAt: Number(r.created_at ?? 0), updatedAt: Number(r.updated_at ?? 0), publishedAt: num(r.published_at),
  };
}

function toVersion(r: Row): GlobalVersionRow {
  return {
    id: Number(r.id), globalId: Number(r.global_id), versionNumber: Number(r.version_number), action: String(r.action) === "unpublish" ? "unpublish" : "publish", name: String(r.name),
    blocks: readStoredBlocks(parseJson(r.blocks, [])), note: str(r.note), author: str(r.author), affected: parseJson<AffectedPage[]>(r.affected, []), createdAt: Number(r.created_at ?? 0),
  };
}

/** Columnas actualizables (lista cerrada: el nombre de columna nunca viene del exterior). */
const COLS = {
  name: "name", description: "description", category: "category", status: "status", draft: "draft_blocks", published: "published_blocks", version: "version", publishedVersion: "published_version",
  updatedBy: "updated_by", publishedBy: "published_by", updatedAt: "updated_at", publishedAt: "published_at",
} as const;
const JSON_COLS = new Set(["draft", "published"]);

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isMissingTable(e)) throw new GlobalBlocksNotInstalled();
    throw e;
  }
}

export class SqlGlobalsRepo implements GlobalsRepo {
  list() {
    return guarded(async () => rowsOf(await (await exec()).execute(sql`SELECT * FROM studio_global_blocks ORDER BY name`)).map(toRow));
  }

  getById(id: number) {
    return guarded(async () => {
      const r = rowsOf(await (await exec()).execute(sql`SELECT * FROM studio_global_blocks WHERE id = ${id}`))[0];
      return r ? toRow(r) : null;
    });
  }

  getByKeys(keys: string[]) {
    return guarded(async () => {
      const valid = keys.filter((k) => GLOBAL_KEY_RE.test(k)).slice(0, 100);
      if (!valid.length) return [];
      const list = sql.join(valid.map((k) => sql`${k}`), sql`, `);
      return rowsOf(await (await exec()).execute(sql`SELECT * FROM studio_global_blocks WHERE block_key IN (${list})`)).map(toRow);
    });
  }

  insert(row: Omit<GlobalRow, "id">) {
    return guarded(async () => {
      const d = await exec();
      const res = (await d.execute(sql`
        INSERT INTO studio_global_blocks (block_key, name, description, category, status, draft_blocks, published_blocks, version, published_version, created_by, updated_by, published_by, created_at, updated_at, published_at)
        VALUES (${row.key}, ${row.name}, ${row.description}, ${row.category}, ${row.status}, ${JSON.stringify(row.draft)}, ${row.published ? JSON.stringify(row.published) : null}, ${row.version}, ${row.publishedVersion},
          ${row.createdBy}, ${row.updatedBy}, ${row.publishedBy}, ${row.createdAt}, ${row.updatedAt}, ${row.publishedAt})`)) as unknown as [{ insertId?: number }];
      return { ...row, id: Number(res[0]?.insertId) };
    });
  }

  update(id: number, patch: Partial<Omit<GlobalRow, "id" | "key">>, expectVersion?: number) {
    return guarded(async () => {
      const d = await exec();
      const sets = Object.entries(patch)
        .filter(([k, v]) => k in COLS && v !== undefined)
        .map(([k, v]) => {
          const col = sql.raw(COLS[k as keyof typeof COLS]);
          return sql`${col} = ${JSON_COLS.has(k) ? (v == null ? null : JSON.stringify(v)) : v}`;
        });
      if (!sets.length) return true;
      const guard = expectVersion === undefined ? sql`` : sql` AND version = ${expectVersion}`;
      const res = (await d.execute(sql`UPDATE studio_global_blocks SET ${sql.join(sets, sql`, `)} WHERE id = ${id}${guard}`)) as unknown as [{ affectedRows?: number }];
      return Number(res[0]?.affectedRows ?? 0) > 0;
    });
  }

  remove(id: number) {
    return guarded(async () => {
      await (await exec()).execute(sql`DELETE FROM studio_global_blocks WHERE id = ${id}`);
    });
  }

  addVersion(v: Omit<GlobalVersionRow, "id">) {
    return guarded(async () => {
      await (await exec()).execute(sql`
        INSERT INTO studio_global_block_versions (global_id, version_number, action, name, blocks, note, author, affected, created_at)
        VALUES (${v.globalId}, ${v.versionNumber}, ${v.action}, ${v.name}, ${JSON.stringify(v.blocks)}, ${v.note}, ${v.author}, ${JSON.stringify(v.affected)}, ${v.createdAt})`);
    });
  }

  listVersions(globalId: number) {
    return guarded(async () => rowsOf(await (await exec()).execute(sql`SELECT * FROM studio_global_block_versions WHERE global_id = ${globalId} ORDER BY version_number DESC`)).map(toVersion));
  }

  getVersion(globalId: number, n: number) {
    return guarded(async () => {
      const r = rowsOf(await (await exec()).execute(sql`SELECT * FROM studio_global_block_versions WHERE global_id = ${globalId} AND version_number = ${n}`))[0];
      return r ? toVersion(r) : null;
    });
  }

  pruneVersions(globalId: number, keep: number) {
    return guarded(async () => {
      const d = await exec();
      const rows = rowsOf(await d.execute(sql`SELECT version_number FROM studio_global_block_versions WHERE global_id = ${globalId} ORDER BY version_number DESC`));
      const drop = rows.slice(keep).map((r) => Number(r.version_number));
      if (drop.length) await d.execute(sql`DELETE FROM studio_global_block_versions WHERE global_id = ${globalId} AND version_number IN (${sql.join(drop.map((n) => sql`${n}`), sql`, `)})`);
    });
  }

  usages(key?: string): Promise<GlobalUsage[]> {
    return guarded(async () => {
      const d = await exec();
      const pages = new Map(rowsOf(await d.execute(sql`SELECT slug, title, isPublished FROM static_pages`)).map((p) => [String(p.slug), { title: String(p.title), published: !!Number(p.isPublished) }]));
      const out: GlobalUsage[] = [];
      // Lo publicado: una fila por bloque de primer nivel
      const filter = key ? sql` AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.globalKey')) = ${key}` : sql``;
      for (const r of rowsOf(await d.execute(sql`SELECT pageSlug, data FROM page_blocks WHERE blockType = 'global_ref' AND pageSlug NOT LIKE '%:%'${filter}`))) {
        const page = pages.get(String(r.pageSlug));
        if (!page) continue;
        const data = parseJson<Record<string, unknown>>(r.data, {});
        const k = String(data.globalKey ?? "");
        if (!k) continue;
        out.push({ key: k, pageSlug: String(r.pageSlug), pageTitle: page.title, pagePublished: page.published, in: "published", blockId: String(data.id ?? ""), accent: (data.accent as GlobalUsage["accent"]) ?? "auto" });
      }
      // Borradores: se filtran en SQL por el texto y se leen en servidor (la lista completa va en una sola fila JSON)
      const like = `%"global_ref"%`;
      for (const r of rowsOf(await d.execute(sql`SELECT pageSlug, data FROM page_blocks WHERE pageSlug LIKE ${`${DRAFT_PREFIX}%`} AND CAST(data AS CHAR) LIKE ${like}`))) {
        const slug = String(r.pageSlug).slice(DRAFT_PREFIX.length);
        const page = pages.get(slug);
        if (!page) continue;
        const blocks = readStoredBlocks(parseJson<{ blocks?: unknown }>(r.data, {}).blocks);
        for (const ref of collectGlobalRefs(blocks)) if (ref.key && (!key || ref.key === key)) out.push({ key: ref.key, pageSlug: slug, pageTitle: page.title, pagePublished: page.published, in: "draft", blockId: ref.blockId, accent: ref.accent });
      }
      return out;
    });
  }

  refreshPublishedPages(slugs: string[], expand: (blocks: PageBlock[]) => Promise<PageBlock[]>) {
    return guarded(async () => {
      const d = await exec();
      // Se calculan y comprueban todos antes de escribir ninguno (columna TEXT de 64 KB): sin actualizaciones a medias
      const todo: { slug: string; html: string }[] = [];
      for (const slug of slugs) {
        const blocks = await getPublishedBlocks(slug);
        if (!blocks) continue;
        todo.push({ slug, html: assertSummaryFits(blocksToHtml(await expand(blocks))) });
      }
      // El HTML resumido (buscadores, mapa del sitio, búsqueda del panel) refleja lo que se ve; `updatedAt` mueve la fecha del mapa del sitio
      for (const { slug, html } of todo) await d.execute(sql`UPDATE static_pages SET content = ${html}, updatedAt = NOW() WHERE slug = ${slug} AND isPublished = 1`);
    });
  }

  rewriteRefs(key: string, replace: (blocks: PageBlock[]) => PageBlock[]) {
    return guarded(async () => {
      const d = await exec();
      const published: string[] = [];
      const drafts: string[] = [];
      // Lo publicado de cada página que lo usa
      const live = rowsOf(await d.execute(sql`SELECT DISTINCT pageSlug FROM page_blocks WHERE blockType = 'global_ref' AND pageSlug NOT LIKE '%:%' AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.globalKey')) = ${key}`));
      // Cada página se lee y se escribe DENTRO de su cerrojo (el mismo que usan guardar y publicar desde el editor): un guardado
      // simultáneo espera en lugar de perderse. Se toma de una en una y se suelta antes de pasar a la siguiente.
      // Primera pasada, SIN escribir: el HTML resumido de cada página reescrita debe caber (columna TEXT de 64 KB); si alguna no cabe, no se toca ninguna
      for (const r of live) {
        const blocks = await getPublishedBlocks(String(r.pageSlug));
        if (blocks) assertSummaryFits(blocksToHtml(replace(blocks)));
      }
      for (const r of live) {
        const slug = String(r.pageSlug);
        const done = await withPageLock(slug, async () => {
          const blocks = await getPublishedBlocks(slug);
          if (!blocks) return false;
          const next = replace(blocks);
          assertSummaryFits(blocksToHtml(next));
          await savePageBlocks(slug, next.map((b, i) => ({ blockType: b.type, sortOrder: i, data: blockToRowData(b), isVisible: true })));
          return true;
        });
        if (done) published.push(slug);
      }
      // Sus borradores
      const like = `%"global_ref"%`;
      for (const r of rowsOf(await d.execute(sql`SELECT pageSlug FROM page_blocks WHERE pageSlug LIKE ${`${DRAFT_PREFIX}%`} AND CAST(data AS CHAR) LIKE ${like}`))) {
        const slug = String(r.pageSlug).slice(DRAFT_PREFIX.length);
        // El borrador se vuelve a leer dentro del cerrojo: lo que otra sesión guardó mientras tanto es lo que se reescribe
        const done = await withPageLock(slug, async () => {
          const row = rowsOf(await d.execute(sql`SELECT id, data FROM page_blocks WHERE pageSlug = ${`${DRAFT_PREFIX}${slug}`}`))[0];
          if (!row) return false;
          const data = parseJson<{ blocks?: unknown } & Record<string, unknown>>(row.data, {});
          const blocks = readStoredBlocks(data.blocks);
          if (!collectGlobalRefs(blocks).some((x) => x.key === key)) return false;
          await d.execute(sql`UPDATE page_blocks SET data = ${JSON.stringify({ ...data, blocks: replace(blocks), rev: Date.now() })} WHERE id = ${Number(row.id)}`);
          return true;
        });
        if (done) drafts.push(slug);
      }
      return { published, drafts };
    });
  }

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const d = await exec();
    // Cerrojo con nombre por global (MD5: MySQL admite 64 caracteres). Mismo patrón que withPageLock.
    return withNamedLock(
      d.$client,
      {
        get: 'SELECT GET_LOCK(MD5(CONCAT(DATABASE(), ":studio-global:", ?)), ?) AS ok',
        release: 'SELECT RELEASE_LOCK(MD5(CONCAT(DATABASE(), ":studio-global:", ?)))',
        params: [key],
      },
      { key: `studio-global:${key}`, waitMs: 20_000, busy: () => new GlobalBlocksError("CONFLICT", "Otra sesión está cambiando este bloque global en este momento. Inténtalo de nuevo en unos segundos.") },
      fn,
    );
  }
}

/** Repositorio de la empresa de esta petición. */
export const sqlGlobalsRepo = (): GlobalsRepo => new SqlGlobalsRepo();

/**
 * Para la web pública: expande las referencias de una lista de bloques con lo PUBLICADO. Nunca falla la página: sin las tablas (migración
 * pendiente) o ante cualquier error, las referencias simplemente no se pintan y el error queda en el registro.
 */
export async function resolvePublicGlobals(blocks: PageBlock[] | null, mode: "flat" | "annotate" = "flat"): Promise<PageBlock[] | null> {
  if (!blocks || !collectGlobalRefs(blocks).length) return blocks;
  try {
    const { resolveBlocks } = await import("./studioGlobalBlocksService");
    return await resolveBlocks(sqlGlobalsRepo(), blocks, mode);
  } catch (e) {
    console.warn("[studio] bloques globales: no se pudieron resolver; se omiten en la página:", e instanceof Error ? e.message : e);
    const { expandGlobalRefs } = await import("../shared/studio/globalBlocks");
    return expandGlobalRefs(blocks, () => undefined, mode);
  }
}
