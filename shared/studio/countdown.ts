/**
 * Cuenta atrás: fecha y hora «de pared» (2026-12-31T23:59) en una zona horaria concreta, para que el plazo sea el
 * mismo instante para todos los visitantes, estén donde estén. Lógica pura (cliente, servidor y pruebas).
 */
export const COUNTDOWN_ZONES = [
  { value: "Europe/Madrid", label: "Península y Baleares (Madrid)" },
  { value: "Atlantic/Canary", label: "Canarias" },
  { value: "Europe/Berlin", label: "Alemania, Austria y Suiza (Berlín)" },
  { value: "Europe/London", label: "Reino Unido (Londres)" },
  { value: "UTC", label: "Hora universal (UTC)" },
];

const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Fecha y hora válidas (no admite 31 de febrero ni las 25:00) o "". */
export function normalizeLocalDateTime(v: unknown): string {
  const m = typeof v === "string" ? LOCAL_DATETIME_RE.exec(v.trim()) : null;
  if (!m) return "";
  const [, y, mo, d, h, mi] = m.map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d && h < 24 && mi < 60 ? m[0] : "";
}

/** Diferencia (ms) entre la hora de pared de la zona y UTC en ese instante. */
function zoneOffset(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - Math.floor(instant / 1000) * 1000;
}

/** Instante (ms) de una hora de pared en una zona, o null si no hay fecha válida. */
export function zonedTime(local: string, timeZone: string): number | null {
  const m = LOCAL_DATETIME_RE.exec(normalizeLocalDateTime(local));
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const zone = COUNTDOWN_ZONES.some((z) => z.value === timeZone) ? timeZone : "Europe/Madrid";
  // Dos pasadas: la segunda corrige el cambio de hora entre la primera estimación y el instante real
  const first = wall - zoneOffset(wall, zone);
  return wall - zoneOffset(first, zone);
}

export function remaining(target: number, now: number): { done: boolean; days: number; hours: number; minutes: number; seconds: number } {
  const s = Math.max(0, Math.floor((target - now) / 1000));
  return { done: target <= now, days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}
