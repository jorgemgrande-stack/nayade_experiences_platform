/**
 * Cambio de horario de convocatorias (lógica de BD): vista previa, aplicación atómica y puesta al día de los bonos ya vendidos.
 *
 *  - Solo cambia la HORA (mismo día local, duración conservada). Mismo id, plazas, inscripciones, solicitudes, precio y estado.
 *  - TODO o nada: las convocatorias se actualizan en una transacción y cada una con una guarda optimista (su inicio anterior);
 *    si alguien la cambió mientras tanto, no se aplica nada.
 *  - No envía NINGUNA comunicación. Devuelve a quién afecta (inscripciones, bonos vendidos) para que la persona responsable decida.
 *  - Los bonos vendidos (sesiones recurrentes) guardan una copia de las fechas: se pone al día con la hora del calendario.
 *  - Deja registro de cada operación (quién, cuándo, qué cambió) en `edition_time_changes`.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { EditionError, isMissingEditionsSchema } from "./editionsDb";
import { normalizeTimeText, planRetime, reconcileSlots, retimeText, RETIME_MAX_EDITIONS, hmOf, isHm, type DayEdition, type RetimeEdition, type RetimeItem, type SlotLike } from "../shared/editionRetime";
import type { EditionStatus } from "../shared/editions";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Exec = Pick<Db, "execute">;
type Row = Record<string, any>;

async function db(): Promise<Db> {
  const d = await getDb();
  if (!d) throw new Error("Base de datos no disponible");
  return d;
}
async function rows(exec: Exec, q: SQL): Promise<Row[]> {
  const [r] = (await exec.execute(q)) as unknown as [Row[]];
  return Array.isArray(r) ? r : [];
}
async function run(exec: Exec, q: SQL): Promise<number> {
  const [r] = (await exec.execute(q)) as unknown as [{ affectedRows?: number }];
  return Number(r?.affectedRows ?? 0);
}
const missing = (e: unknown) => isMissingEditionsSchema(e) || /ER_NO_SUCH_TABLE|doesn't exist/i.test(String((e as { message?: string })?.message ?? ""));
const num = (v: unknown) => (v == null ? null : Number(v));

export const RETIME_LOG_KEY = "edition_time_changes";
const LOG_KEEP = 60;

// ─── Bonos vendidos ───────────────────────────────────────────────────────────────────────────

/** Bono relacionado con las fechas elegidas: `needsUpdate` = hay que corregir sesiones; si no, ya está al día y no se toca. */
export interface RelatedBond extends BondChange {
  needsUpdate: boolean;
}

export interface BondChange {
  entitlementId: number;
  customerName: string;
  /** Sesiones cuya hora se ha puesto al día */
  sessions: number;
}

function parseJson(v: unknown): unknown {
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return null;
  }
}

/**
 * Pone al día, con la hora actual del calendario, las sesiones FUTURAS de los bonos vendidos del producto (derechos activos) y la
 * copia de fechas de su línea de pedido. Idempotente. No envía avisos. Con `apply = false` solo cuenta.
 */
export async function reconcileBonds(exec: Exec, productId: number, now: number, apply = true): Promise<BondChange[]> {
  let ents: Row[];
  try {
    ents = await rows(exec, sql`SELECT en.id, en.customer_name, en.reservation_id, en.timezone, en.sessions_json FROM recurring_session_entitlements en
      JOIN recurring_session_offers o ON o.id = en.offer_id WHERE o.product_id = ${productId} AND en.status = 'active' AND en.last_session_at >= ${now}`);
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
  if (!ents.length) return [];
  const eds = (await rows(exec, sql`SELECT starts_at, ends_at, status FROM product_editions WHERE experience_id = ${productId} AND starts_at > ${now}`)).map((r): DayEdition => ({
    startsAt: Number(r.starts_at), endsAt: num(r.ends_at), status: r.status as EditionStatus,
  }));
  const out: BondChange[] = [];
  for (const en of ents) {
    const slots = parseJson(en.sessions_json);
    if (!Array.isArray(slots) || !slots.length) continue;
    const tz = String(en.timezone);
    const fixed = reconcileSlots(slots as SlotLike[], eds, tz, now);
    if (!fixed.changed) continue;
    out.push({ entitlementId: Number(en.id), customerName: String(en.customer_name ?? ""), sessions: fixed.changed });
    if (!apply) continue;
    const t = Date.now();
    await run(exec, sql`UPDATE recurring_session_entitlements SET sessions_json = ${JSON.stringify(fixed.slots)}, first_session_at = ${fixed.slots[0].startsAt},
      last_session_at = ${fixed.slots[fixed.slots.length - 1].startsAt}, updated_at = ${t} WHERE id = ${Number(en.id)}`);
    // La copia de fechas de la línea de pedido (la que usan el correo, el bono y el pedido)
    const [res] = await rows(exec, sql`SELECT id, changes_log FROM reservations WHERE id = ${Number(en.reservation_id)}`);
    const log = res ? parseJson(res.changes_log) : null;
    if (Array.isArray(log)) {
      for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i] as { action?: string; slots?: SlotLike[] } | null;
        if (e && e.action === "recurring_plan" && Array.isArray(e.slots)) {
          e.slots = reconcileSlots(e.slots, eds, tz, now).slots;
          break;
        }
      }
      await run(exec, sql`UPDATE reservations SET changes_log = ${JSON.stringify(log)} WHERE id = ${Number(res.id)}`);
    }
  }
  return out;
}

// ─── Traducciones de la convocatoria ───────────────────────────────────────────────────────────

/**
 * El nombre y el horario de cada convocatoria también están traducidos (`content_translations`, tipo «edition»; la web sirve la copia
 * PUBLICADA). Solo se sustituye la hora antigua por la nueva en las formas que escribe el sistema; el resto del texto no se toca.
 */
export const retimeTranslations = (exec: Exec, editionId: number, old: { start: string; end: string | null }, nw: { start: string; end: string | null }) => mapTranslations(exec, editionId, (v) => retimeText(v, old, nw));

/** Aplica `fix` al nombre y al horario de las traducciones de la convocatoria (copia de trabajo y copia publicada). */
export async function mapTranslations(exec: Exec, editionId: number, fix: (text: string) => string): Promise<number> {
  let list: Row[];
  try {
    list = await rows(exec, sql`SELECT id, fields, published_fields FROM content_translations WHERE entity_type = 'edition' AND entity_key = ${String(editionId)}`);
  } catch (e) {
    if (missing(e) || /published_fields/i.test(String((e as { message?: string })?.message ?? ""))) return 0;
    throw e;
  }
  let changed = 0;
  const fixRow = (raw: unknown): { json: string; changed: boolean } | null => {
    const o = parseJson(raw);
    if (!o || typeof o !== "object") return null;
    const obj = { ...(o as Record<string, unknown>) };
    let ch = false;
    for (const k of ["label", "scheduleNote"]) {
      const v = obj[k];
      if (typeof v === "string") {
        const nv = fix(v);
        if (nv !== v) { obj[k] = nv; ch = true; }
      }
    }
    return { json: JSON.stringify(obj), changed: ch };
  };
  for (const r of list) {
    const f = fixRow(r.fields);
    const pf = r.published_fields == null ? null : fixRow(r.published_fields);
    if (!f?.changed && !pf?.changed) continue;
    await run(exec, sql`UPDATE content_translations SET fields = ${f?.json ?? JSON.stringify(parseJson(r.fields))}, published_fields = ${pf ? pf.json : null} WHERE id = ${Number(r.id)}`);
    changed++;
  }
  return changed;
}

// ─── Vista previa y aplicación ────────────────────────────────────────────────────────────────

export interface RetimeImpact {
  /** Inscripciones vivas (solicitada, confirmada, lista de espera) en las convocatorias que cambian */
  enrollments: number;
  /** Solicitudes de la web que citan esas convocatorias */
  requests: number;
  /** Bonos vendidos con sesiones en esos días: los que se corrigen y los que ya están al día (no se tocan) */
  bonds: RelatedBond[];
}

export interface RetimePreview {
  newHm: string;
  items: RetimeItem[];
  willChange: number;
  skipped: number;
  impact: RetimeImpact;
}

async function loadEditions(exec: Exec, experienceId: number, ids: number[]): Promise<RetimeEdition[]> {
  if (!ids.length) return [];
  const list = sql.join(ids.map((i) => sql`${i}`), sql`, `);
  const r = await rows(exec, sql`SELECT e.id, e.label, e.schedule_note, e.starts_at, e.ends_at, e.timezone, e.status,
      (SELECT COUNT(*) FROM edition_sessions s WHERE s.edition_id = e.id) AS session_count
    FROM product_editions e WHERE e.experience_id = ${experienceId} AND e.id IN (${list}) ORDER BY e.starts_at ASC`).catch(async (err) => {
    if (!missing(err)) throw err;
    // Empresa sin sesiones internas (migración 0077): ninguna convocatoria las tiene
    return rows(exec, sql`SELECT e.id, e.label, e.schedule_note, e.starts_at, e.ends_at, e.timezone, e.status, 0 AS session_count
      FROM product_editions e WHERE e.experience_id = ${experienceId} AND e.id IN (${list}) ORDER BY e.starts_at ASC`);
  });
  return r.map((x): RetimeEdition => ({
    id: Number(x.id), label: String(x.label ?? ""), scheduleNote: String(x.schedule_note ?? ""), startsAt: Number(x.starts_at), endsAt: num(x.ends_at),
    timezone: String(x.timezone ?? "Europe/Madrid"), status: x.status as EditionStatus, sessionCount: Number(x.session_count ?? 0),
  }));
}

function checkInput(ids: number[], newHm: string) {
  if (!isHm(newHm)) throw new EditionError("BAD_REQUEST", "La hora no es válida (usa el formato 08:00).");
  if (!ids.length) throw new EditionError("BAD_REQUEST", "Elige al menos una convocatoria.");
  if (ids.length > RETIME_MAX_EDITIONS) throw new EditionError("BAD_REQUEST", `Como máximo ${RETIME_MAX_EDITIONS} convocatorias a la vez.`);
}

async function impactOf(exec: Exec, experienceId: number, items: RetimeItem[], now: number): Promise<RetimeImpact> {
  const ids = items.filter((i) => !i.skip).map((i) => i.id);
  if (!ids.length) return { enrollments: 0, requests: 0, bonds: [] };
  const list = sql.join(ids.map((i) => sql`${i}`), sql`, `);
  let enrollments = 0;
  try {
    enrollments = Number((await rows(exec, sql`SELECT COUNT(*) AS n FROM edition_enrollments WHERE edition_id IN (${list}) AND status IN ('solicitada','confirmada','lista_espera')`))[0]?.n ?? 0);
  } catch (e) {
    if (!missing(e)) throw e;
  }
  let requests = 0;
  try {
    requests = Number((await rows(exec, sql`SELECT COUNT(*) AS n FROM leads WHERE edition_id IN (${list})`))[0]?.n ?? 0);
  } catch (e) {
    if (!missing(e)) throw e;
  }
  // Bonos con sesión en alguno de los días que cambian (se calcula como si el cambio ya estuviera hecho)
  const moved = new Map(items.filter((i) => !i.skip && i.newStartsAt != null).map((i) => [i.oldStartsAt, i]));
  let bonds: RelatedBond[] = [];
  try {
    // Bonos con una sesión desfasada respecto de su convocatoria: la reparación (o el cambio) los pone al día
    const stale = new Map((await reconcileBonds(exec, experienceId, now, false)).map((b) => [b.entitlementId, b.sessions]));
    const ents = await rows(exec, sql`SELECT en.id, en.customer_name, en.sessions_json FROM recurring_session_entitlements en JOIN recurring_session_offers o ON o.id = en.offer_id
      WHERE o.product_id = ${experienceId} AND en.status = 'active' AND en.last_session_at >= ${now}`);
    for (const en of ents) {
      const slots = parseJson(en.sessions_json);
      if (!Array.isArray(slots)) continue;
      const related = (slots as SlotLike[]).filter((s) => s.startsAt > now && moved.has(s.startsAt));
      // Cambia de verdad si su sesión está en el día que se mueve (no es una reparación) o si ya estaba desfasada
      const moving = related.filter((s) => { const it = moved.get(s.startsAt)!; return !it.repair && it.newStartsAt !== it.oldStartsAt; }).length;
      const outOfDate = stale.get(Number(en.id)) ?? 0;
      if (!related.length && !outOfDate) continue;
      bonds.push({ entitlementId: Number(en.id), customerName: String(en.customer_name ?? ""), sessions: moving || outOfDate || related.length, needsUpdate: moving > 0 || outOfDate > 0 });
    }
  } catch (e) {
    if (!missing(e)) throw e;
    bonds = [];
  }
  return { enrollments, requests, bonds };
}

export async function previewRetime(experienceId: number, ids: number[], newHm: string, now = Date.now()): Promise<RetimePreview> {
  checkInput(ids, newHm);
  const d = await db();
  const found = await loadEditions(d, experienceId, ids);
  if (found.length !== new Set(ids).size) throw new EditionError("NOT_FOUND", "Alguna convocatoria ya no existe o es de otro producto.");
  const items = planRetime(found, newHm, now);
  return { newHm, items, willChange: items.filter((i) => !i.skip).length, skipped: items.filter((i) => i.skip).length, impact: await impactOf(d, experienceId, items, now) };
}

export interface RetimeActor {
  id?: number | null;
  name?: string | null;
}

export interface RetimeResult extends RetimePreview {
  applied: number;
  defaultTimeUpdated: boolean;
  /** Bonos vendidos cuya copia de fechas se ha puesto al día (nadie ha sido avisado) */
  bondsUpdated: BondChange[];
}

/**
 * Aplica el cambio (todo o nada). `alsoDefault`: además cambia la hora de partida de la oferta de sesiones recurrentes del producto
 * (la que se usa para crear fechas nuevas); no cambia ninguna convocatoria ya existente por sí sola.
 */
export async function applyRetime(experienceId: number, ids: number[], newHm: string, opts: { alsoDefault?: boolean; actor?: RetimeActor } = {}, now = Date.now()): Promise<RetimeResult> {
  checkInput(ids, newHm);
  const d = await db();
  const result = await d.transaction(async (tx) => {
    const found = await loadEditions(tx, experienceId, ids);
    if (found.length !== new Set(ids).size) throw new EditionError("NOT_FOUND", "Alguna convocatoria ya no existe o es de otro producto.");
    const items = planRetime(found, newHm, now);
    const impact = await impactOf(tx, experienceId, items, now);
    let applied = 0;
    for (const it of items) {
      if (it.skip || it.newStartsAt == null) continue;
      // Guarda optimista: si cambió su inicio o se canceló mientras tanto, se aborta TODO
      const n = await run(tx, sql`UPDATE product_editions SET starts_at = ${it.newStartsAt}, ends_at = ${it.newEndsAt}, label = ${it.newLabel}, schedule_note = ${it.newScheduleNote || null}, updated_at = ${now}
        WHERE id = ${it.id} AND experience_id = ${experienceId} AND starts_at = ${it.oldStartsAt} AND status <> 'cancelled'`);
      if (n !== 1) throw new EditionError("CONFLICT", "Una convocatoria ha cambiado mientras confirmabas. No se ha modificado nada: vuelve a revisar y confirma de nuevo.");
      applied++;
      const tz = it.timezone;
      if (it.repair) {
        const actual = { start: it.newHm, end: it.newEndsAt != null ? hmOf(it.newEndsAt, tz) : null };
        await mapTranslations(tx, it.id, (v) => normalizeTimeText(v, actual));
        continue;
      }
      await retimeTranslations(tx, it.id, { start: it.oldHm, end: it.oldEndsAt != null ? hmOf(it.oldEndsAt, tz) : null }, { start: it.newHm, end: it.newEndsAt != null ? hmOf(it.newEndsAt, tz) : null });
    }
    const bondsUpdated = applied ? await reconcileBonds(tx, experienceId, now) : [];
    let defaultTimeUpdated = false;
    if (opts.alsoDefault) {
      try {
        defaultTimeUpdated = (await run(tx, sql`UPDATE recurring_session_offers SET start_time = ${newHm}, updated_at = ${now} WHERE product_id = ${experienceId}`)) > 0;
      } catch (e) {
        if (!missing(e)) throw e;
      }
    }
    if (applied || defaultTimeUpdated) {
      await writeLog(tx, {
        ts: now, actorId: opts.actor?.id ?? null, actor: (opts.actor?.name ?? "").slice(0, 80), experienceId, newHm, defaultTimeUpdated,
        changes: items.filter((i) => !i.skip).map((i) => ({ id: i.id, from: i.oldStartsAt, to: i.newStartsAt, fromHm: i.oldHm, toHm: i.newHm, oldLabel: i.label, oldNote: found.find((f) => f.id === i.id)?.scheduleNote ?? "" })),
        bonds: bondsUpdated.map((b) => b.entitlementId),
      });
    }
    return { newHm, items, willChange: items.filter((i) => !i.skip).length, skipped: items.filter((i) => i.skip).length, impact, applied, defaultTimeUpdated, bondsUpdated };
  });
  return result;
}

// ─── Registro ─────────────────────────────────────────────────────────────────────────────────

export interface RetimeLogEntry {
  ts: number;
  actorId: number | null;
  actor: string;
  experienceId: number;
  newHm: string;
  defaultTimeUpdated: boolean;
  changes: Array<{ id: number; from: number; to: number | null; fromHm: string; toHm: string; oldLabel: string; oldNote: string }>;
  bonds: number[];
}

/** Añade una entrada al principio de un registro JSON de `system_settings` (los últimos ${LOG_KEEP}). */
export async function appendLog(exec: Exec, key: string, label: string, entry: unknown) {
  const cur = parseJson((await rows(exec, sql`SELECT value FROM system_settings WHERE \`key\` = ${key}`))[0]?.value);
  const list = [entry, ...(Array.isArray(cur) ? cur : [])].slice(0, LOG_KEEP);
  const v = JSON.stringify(list);
  await run(exec, sql`INSERT INTO system_settings (\`key\`, value, value_type, category, label, is_public, is_sensitive)
    VALUES (${key}, ${v}, 'json', 'convocatorias', ${label}, 0, 0) ON DUPLICATE KEY UPDATE value = ${v}`);
}
const writeLog = (exec: Exec, entry: RetimeLogEntry) => appendLog(exec, RETIME_LOG_KEY, "Convocatorias: registro de cambios de horario", entry);

export async function listRetimeLog(experienceId: number, limit = 20): Promise<RetimeLogEntry[]> {
  const d = await db();
  const cur = parseJson((await rows(d, sql`SELECT value FROM system_settings WHERE \`key\` = ${RETIME_LOG_KEY}`))[0]?.value);
  return (Array.isArray(cur) ? (cur as RetimeLogEntry[]) : []).filter((e) => e.experienceId === experienceId).slice(0, limit);
}

/** Hora local actual de una convocatoria (para rellenar el selector de la ventana). */
export { hmOf };
