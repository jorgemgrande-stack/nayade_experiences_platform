/**
 * Nuevas convocatorias semanales con el horario HABITUAL del producto — reglas puras.
 *
 * El horario habitual (día de la semana, hora de inicio, duración y zona) es el de la oferta de sesiones recurrentes del producto
 * (`recurring_session_offers`, la misma que cambia «Cambiar horario» con «usar también como hora de partida»): no hay un segundo
 * sistema de recurrencia. Aquí solo se calculan las fechas; cada convocatoria creada es una convocatoria normal y se puede editar
 * después una a una o en bloque.
 */
import { localToUtcMs, utcMsToLocal } from "./editions";
import type { EditionStatus } from "./editions";
import { hmOf, isHm } from "./editionRetime";

export const WEEKLY_MAX = 52;

export interface WeeklyDefaults {
  /** 1 = lunes … 7 = domingo */
  weekday: number;
  startTime: string;
  durationMinutes: number;
  timezone: string;
}

export interface WeeklyPlanItem {
  day: string;
  startsAt: number;
  endsAt: number;
  label: string;
  scheduleNote: string;
}

export interface WeeklyPlan {
  items: WeeklyPlanItem[];
  /** Días que se saltan porque ya hay una convocatoria (no cancelada) ese día */
  skippedDays: string[];
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}
export function isoWeekdayOfDay(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

/** «PREFIJO · 04.01.2027 · 07:30» (el mismo formato que ya usan las convocatorias de Morning Impulse). */
export function weeklyLabel(prefix: string, day: string, hm: string): string {
  const [y, m, d] = day.split("-");
  return `${prefix} · ${d}.${m}.${y} · ${hm}`;
}
/** Prefijo del nombre de una convocatoria existente: lo anterior al primer « · » (o todo el nombre). */
export const labelPrefix = (label: string): string => (label.split(" · ")[0] || label).trim();

export function validateWeeklyDefaults(d: Partial<WeeklyDefaults>): string | null {
  if (!Number.isInteger(d.weekday) || (d.weekday as number) < 1 || (d.weekday as number) > 7) return "El día de la semana no es válido.";
  if (!isHm(d.startTime)) return "La hora habitual no es válida.";
  if (!Number.isInteger(d.durationMinutes) || (d.durationMinutes as number) < 5 || (d.durationMinutes as number) > 480) return "La duración no es válida.";
  if (!d.timezone) return "Falta la zona horaria.";
  return null;
}

/**
 * Las próximas `count` fechas (el día de la semana habitual) a partir de `fromDay` incluido, saltando los días en que ya hay una
 * convocatoria no cancelada. No devuelve fechas ya pasadas respecto de `now`.
 */
export function planWeeklyEditions(existing: ReadonlyArray<{ startsAt: number; status: EditionStatus }>, d: WeeklyDefaults, count: number, fromDay: string, prefix: string, now: number): WeeklyPlan {
  const items: WeeklyPlanItem[] = [];
  const skippedDays: string[] = [];
  if (validateWeeklyDefaults(d) || !Number.isInteger(count) || count < 1 || count > WEEKLY_MAX) return { items, skippedDays };
  const taken = new Set(existing.filter((e) => e.status !== "cancelled").map((e) => utcMsToLocal(e.startsAt, d.timezone).slice(0, 10)));
  let day = fromDay;
  while (isoWeekdayOfDay(day) !== d.weekday) day = addDays(day, 1);
  for (let guard = 0; items.length < count && guard < 400; guard++, day = addDays(day, 7)) {
    const startsAt = localToUtcMs(`${day}T${d.startTime}`, d.timezone);
    if (startsAt == null || startsAt <= now) continue;
    if (taken.has(day)) {
      skippedDays.push(day);
      continue;
    }
    const endsAt = startsAt + d.durationMinutes * 60_000;
    items.push({ day, startsAt, endsAt, label: weeklyLabel(prefix, day, d.startTime), scheduleNote: `${d.startTime}–${hmOf(endsAt, d.timezone)} (${d.durationMinutes} min)` });
  }
  return { items, skippedDays };
}
