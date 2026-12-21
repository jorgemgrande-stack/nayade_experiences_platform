/**
 * Nuevas convocatorias semanales con el horario HABITUAL del producto (lógica de BD).
 *
 * El horario habitual es el de la oferta de sesiones recurrentes del producto (día, hora, duración y zona): el mismo valor que se
 * cambia con «Cambiar horario» → «usar también como hora de partida». Cada convocatoria creada es una convocatoria normal
 * (misma tabla, mismas reglas): no hay un sistema de recurrencia paralelo. Copia modalidad, lugar, plazas y precio de la última
 * convocatoria del producto. Vista previa sin escribir; creación todo o nada; sin avisos a nadie.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { EditionError, isMissingEditionsSchema } from "./editionsDb";
import { appendLog } from "./editionRetimeDb";
import { dayOf } from "../shared/editionRetime";
import { labelPrefix, planWeeklyEditions, validateWeeklyDefaults, WEEKLY_MAX, type WeeklyDefaults, type WeeklyPlanItem } from "../shared/editionWeekly";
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
const num = (v: unknown) => (v == null ? null : Number(v));
const missing = (e: unknown) => isMissingEditionsSchema(e) || /ER_NO_SUCH_TABLE|doesn't exist/i.test(String((e as { message?: string })?.message ?? ""));

export const WEEKLY_LOG_KEY = "edition_weekly_created";

export interface WeeklyContext {
  defaults: WeeklyDefaults;
  prefix: string;
  template: { mode: string; locationNote: string; capacity: number | null; showAvailability: boolean; priceOverride: number | null; status: EditionStatus } | null;
  existing: Array<{ startsAt: number; status: EditionStatus }>;
  /** Día local (YYYY-MM-DD) desde el que se proponen fechas: el siguiente a la última convocatoria, o hoy */
  suggestedFrom: string;
}

async function loadContext(exec: Exec, experienceId: number, now: number): Promise<WeeklyContext> {
  let offer: Row | undefined;
  try {
    offer = (await rows(exec, sql`SELECT weekday, start_time, duration_minutes, timezone FROM recurring_session_offers WHERE product_id = ${experienceId} ORDER BY active DESC, variant_id DESC, id ASC LIMIT 1`))[0];
  } catch (e) {
    if (!missing(e)) throw e;
  }
  if (!offer) throw new EditionError("BAD_REQUEST", "Este producto no tiene un horario habitual configurado. Defínelo en Sesiones recurrentes (día, hora y duración).");
  const defaults: WeeklyDefaults = { weekday: Number(offer.weekday), startTime: String(offer.start_time), durationMinutes: Number(offer.duration_minutes), timezone: String(offer.timezone) };
  const bad = validateWeeklyDefaults(defaults);
  if (bad) throw new EditionError("BAD_REQUEST", bad);
  const eds = await rows(exec, sql`SELECT label, starts_at, mode, location_note, capacity, show_availability, price_override, status FROM product_editions WHERE experience_id = ${experienceId} ORDER BY starts_at ASC`);
  const live = eds.filter((e) => e.status !== "cancelled");
  const last = live[live.length - 1];
  let prefix = last ? labelPrefix(String(last.label ?? "")) : "";
  if (!prefix) prefix = String((await rows(exec, sql`SELECT title FROM experiences WHERE id = ${experienceId}`))[0]?.title ?? "").trim();
  const addOne = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
  };
  return {
    defaults,
    prefix,
    template: last ? { mode: String(last.mode), locationNote: String(last.location_note ?? ""), capacity: num(last.capacity), showAvailability: Number(last.show_availability) === 1, priceOverride: num(last.price_override), status: last.status as EditionStatus } : null,
    existing: eds.map((e) => ({ startsAt: Number(e.starts_at), status: e.status as EditionStatus })),
    suggestedFrom: last ? addOne(dayOf(Number(last.starts_at), defaults.timezone)) : dayOf(now, defaults.timezone),
  };
}

export interface WeeklyPreview {
  defaults: WeeklyDefaults;
  prefix: string;
  fromDay: string;
  items: WeeklyPlanItem[];
  skippedDays: string[];
}

const checkCount = (n: number) => {
  if (!Number.isInteger(n) || n < 1 || n > WEEKLY_MAX) throw new EditionError("BAD_REQUEST", `Indica entre 1 y ${WEEKLY_MAX} semanas.`);
};
const checkDay = (d: string | null | undefined) => {
  if (d != null && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new EditionError("BAD_REQUEST", "La fecha de inicio no es válida.");
};

export async function previewWeekly(experienceId: number, count: number, fromDay: string | null, now = Date.now()): Promise<WeeklyPreview> {
  checkCount(count);
  checkDay(fromDay);
  const d = await db();
  const ctx = await loadContext(d, experienceId, now);
  const from = fromDay ?? ctx.suggestedFrom;
  const plan = planWeeklyEditions(ctx.existing, ctx.defaults, count, from, ctx.prefix, now);
  return { defaults: ctx.defaults, prefix: ctx.prefix, fromDay: from, items: plan.items, skippedDays: plan.skippedDays };
}

export interface WeeklyResult extends WeeklyPreview {
  createdIds: number[];
}

/** Crea las convocatorias (todo o nada). `status`: «open» las deja a la venta; «draft», sin publicar. */
export async function createWeekly(experienceId: number, count: number, fromDay: string | null, status: "open" | "draft", actor: { id?: number | null; name?: string | null } = {}, now = Date.now()): Promise<WeeklyResult> {
  checkCount(count);
  checkDay(fromDay);
  if (status !== "open" && status !== "draft") throw new EditionError("BAD_REQUEST", "El estado no es válido.");
  const d = await db();
  return d.transaction(async (tx) => {
    const ctx = await loadContext(tx, experienceId, now);
    const from = fromDay ?? ctx.suggestedFrom;
    const plan = planWeeklyEditions(ctx.existing, ctx.defaults, count, from, ctx.prefix, now);
    if (!plan.items.length) throw new EditionError("CONFLICT", "No hay fechas nuevas que crear con esos datos.");
    const t = ctx.template;
    const createdIds: number[] = [];
    for (const it of plan.items) {
      const [r] = (await tx.execute(
        sql`INSERT INTO product_editions (experience_id, label, starts_at, ends_at, timezone, schedule_note, mode, location_note, capacity, reserved, show_availability, status, price_override, date_precision, sort, created_at, updated_at)
            VALUES (${experienceId}, ${it.label}, ${it.startsAt}, ${it.endsAt}, ${ctx.defaults.timezone}, ${it.scheduleNote}, ${t?.mode ?? "online"}, ${t?.locationNote || null}, ${t?.capacity ?? null}, 0, ${t?.showAvailability ? 1 : 0}, ${status}, ${t?.priceOverride ?? null}, 'exact', 0, ${now}, ${now})`,
      )) as unknown as [{ insertId: number }];
      createdIds.push(Number(r.insertId));
    }
    await appendLog(tx, WEEKLY_LOG_KEY, "Convocatorias: registro de fechas creadas", {
      ts: now, actorId: actor.id ?? null, actor: (actor.name ?? "").slice(0, 80), experienceId, status, ids: createdIds, days: plan.items.map((i) => i.day), time: ctx.defaults.startTime,
    });
    return { defaults: ctx.defaults, prefix: ctx.prefix, fromDay: from, items: plan.items, skippedDays: plan.skippedDays, createdIds };
  });
}

