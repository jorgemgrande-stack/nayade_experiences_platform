/**
 * Cambio de horario de convocatorias (individual o masivo) — reglas puras, sin servidor ni navegador.
 *
 * Lo que cambia es SOLO la hora del día: la fecha, la duración, las plazas, el precio, el estado y el resto de la convocatoria
 * quedan como están. La hora se interpreta en la zona de cada convocatoria (nunca la del servidor ni la del navegador), de modo
 * que «08:00» sigue siendo 08:00 locales al cruzar el cambio de hora de invierno/verano.
 */
import { localToUtcMs, utcMsToLocal } from "./editions";
import type { EditionStatus } from "./editions";

export const RETIME_MAX_EDITIONS = 200;
const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHm = (s: unknown): s is string => typeof s === "string" && HM_RE.test(s);

/** «HH:mm» local de un instante en la zona dada. */
export const hmOf = (ms: number, tz: string): string => utcMsToLocal(ms, tz).slice(11, 16);
/** «YYYY-MM-DD» local de un instante en la zona dada. */
export const dayOf = (ms: number, tz: string): string => utcMsToLocal(ms, tz).slice(0, 10);

export interface RetimeEdition {
  id: number;
  label: string;
  scheduleNote: string;
  startsAt: number;
  endsAt: number | null;
  timezone: string;
  status: EditionStatus;
  /** Sesiones internas: sus fechas salen de las sesiones, no se tocan aquí */
  sessionCount: number;
}

export type RetimeSkip = "past" | "cancelled" | "sessions" | "same" | "invalid";

export interface RetimeItem {
  id: number;
  label: string;
  timezone: string;
  oldStartsAt: number;
  oldEndsAt: number | null;
  newStartsAt: number | null;
  newEndsAt: number | null;
  oldHm: string;
  newHm: string;
  durationMin: number | null;
  newLabel: string;
  newScheduleNote: string;
  /** Ya está a esa hora, pero sus textos de hora (nombre u horario) dicen otra: solo se corrigen los textos y los bonos vendidos */
  repair: boolean;
  /** Si se omite, el motivo (no se modifica) */
  skip: RetimeSkip | null;
}

/**
 * Sustituye la hora antigua por la nueva en los textos que la repiten (nombre y horario de la convocatoria): solo las formas
 * que escribe el propio sistema, «· 07:30» al final del nombre y «07:30–08:00 (30 min)» en el horario. Un texto que la persona
 * escribió a mano con otro formato no se toca.
 */
export function retimeText(text: string, old: { start: string; end: string | null }, nw: { start: string; end: string | null }): string {
  let out = text;
  if (old.end && nw.end) out = out.split(`${old.start}–${old.end}`).join(`${nw.start}–${nw.end}`).split(`${old.start}-${old.end}`).join(`${nw.start}-${nw.end}`);
  out = out.replace(new RegExp(`(·\\s*)${old.start}(\\s*)$`), `$1${nw.start}$2`);
  return out;
}

/**
 * Reescribe CUALQUIER hora de las formas que escribe el sistema («HH:mm–HH:mm» en el horario y «· HH:mm» al final del nombre) con
 * la hora real de la convocatoria. Sirve para reparar textos desfasados (p. ej. se movió la hora desde el formulario y el horario
 * escrito siguió diciendo otra). Un texto a mano con otro formato no se toca.
 */
export function normalizeTimeText(text: string, actual: { start: string; end: string | null }): string {
  let out = text;
  // Solo el horario que es ENTERO «HH:mm–HH:mm (N min)»: un rango dentro de una frase escrita a mano no se toca
  if (actual.end) out = out.replace(/^(\s*)([01]\d|2[0-3]):[0-5]\d([–-])([01]\d|2[0-3]):[0-5]\d(\s*(?:\(\s*\d+\s*min\s*\))?\s*)$/, `$1${actual.start}$3${actual.end}$5`);
  return out.replace(/(·\s*)([01]\d|2[0-3]):[0-5]\d(\s*)$/, `$1${actual.start}$3`);
}

/**
 * Plan de cambio de hora de las convocatorias indicadas: mismo día local, nueva hora de inicio y DURACIÓN CONSERVADA.
 * No toca las que ya empezaron, las canceladas, las que tienen sesiones internas ni las que ya están a esa hora.
 */
export function planRetime(editions: readonly RetimeEdition[], newHm: string, now: number): RetimeItem[] {
  return editions.map((e): RetimeItem => {
    const oldHm = hmOf(e.startsAt, e.timezone);
    const durationMs = e.endsAt != null && e.endsAt > e.startsAt ? e.endsAt - e.startsAt : null;
    const base: RetimeItem = {
      id: e.id, label: e.label, timezone: e.timezone, oldStartsAt: e.startsAt, oldEndsAt: e.endsAt, newStartsAt: null, newEndsAt: null, oldHm, newHm,
      durationMin: durationMs == null ? null : Math.round(durationMs / 60_000), newLabel: e.label, newScheduleNote: e.scheduleNote, repair: false, skip: null,
    };
    if (!isHm(newHm)) return { ...base, skip: "invalid" };
    if (e.status === "cancelled") return { ...base, skip: "cancelled" };
    if (e.startsAt <= now) return { ...base, skip: "past" };
    if (e.sessionCount > 0) return { ...base, skip: "sessions" };
    const newStartsAt = localToUtcMs(`${dayOf(e.startsAt, e.timezone)}T${newHm}`, e.timezone);
    if (newStartsAt == null) return { ...base, skip: "invalid" };
    if (newStartsAt === e.startsAt) {
      const actual = { start: oldHm, end: e.endsAt != null ? hmOf(e.endsAt, e.timezone) : null };
      const newLabel = normalizeTimeText(e.label, actual);
      const newScheduleNote = normalizeTimeText(e.scheduleNote, actual);
      if (newLabel === e.label && newScheduleNote === e.scheduleNote) return { ...base, skip: "same" };
      return { ...base, newStartsAt: e.startsAt, newEndsAt: e.endsAt, newLabel, newScheduleNote, repair: true };
    }
    // Una hora que ya habría pasado hoy no se acepta: el cambio no puede mandar una convocatoria al pasado
    if (newStartsAt <= now) return { ...base, skip: "past" };
    const newEndsAt = durationMs == null ? null : newStartsAt + durationMs;
    const oldEndHm = e.endsAt != null ? hmOf(e.endsAt, e.timezone) : null;
    const newEndHm = newEndsAt != null ? hmOf(newEndsAt, e.timezone) : null;
    const old = { start: oldHm, end: oldEndHm };
    const nw = { start: newHm, end: newEndHm };
    return { ...base, newStartsAt, newEndsAt, newLabel: retimeText(e.label, old, nw), newScheduleNote: retimeText(e.scheduleNote, old, nw) };
  });
}

// ─── Bonos vendidos: la copia de sus fechas debe seguir al calendario ────────────────────────────

export interface SlotLike {
  n?: number;
  startsOn: string;
  startTime: string;
  startsAt: number;
  endsAt: number;
}

export interface DayEdition {
  startsAt: number;
  endsAt: number | null;
  status: EditionStatus;
}

/**
 * Pone al día las sesiones FUTURAS de un bono vendido con la hora actual de su convocatoria del mismo día. Solo corrige la hora
 * (mismo día local): una sesión que no tiene convocatoria abierta ese día, o con dos abiertas a horas distintas (ambiguo), se
 * deja tal cual. Las sesiones pasadas no se tocan nunca.
 */
export function reconcileSlots<T extends SlotLike>(slots: readonly T[], editions: readonly DayEdition[], timezone: string, now: number): { slots: T[]; changed: number } {
  const open = editions.filter((e) => e.status === "open" || e.status === "waitlist" || e.status === "closed");
  let changed = 0;
  const out = slots.map((s) => {
    if (s.startsAt <= now) return s;
    if (open.some((e) => e.startsAt === s.startsAt)) return s;
    const sameDay = open.filter((e) => dayOf(e.startsAt, timezone) === s.startsOn);
    if (sameDay.length !== 1) return s;
    const e = sameDay[0];
    if (e.startsAt <= now) return s;
    changed++;
    const durationMs = s.endsAt - s.startsAt;
    return { ...s, startsAt: e.startsAt, startTime: hmOf(e.startsAt, timezone), endsAt: e.endsAt != null && e.endsAt > e.startsAt ? e.endsAt : e.startsAt + durationMs };
  });
  return { slots: out, changed };
}
