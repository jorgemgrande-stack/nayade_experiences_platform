/**
 * Ofertas de sesiones recurrentes de compra permanente (p. ej. MORNING IMPULSE: todos los lunes 07:30, 30 min, directo por
 * Zoom, 4 sesiones por compra). Reglas puras, sin servidor ni navegador.
 *
 *  - No hay convocatorias ni plazos: quien compra entra en cualquier momento y recibe SUS próximas N sesiones semanales.
 *  - La hora se interpreta en una zona horaria EXPLÍCITA de la oferta (nunca la del servidor ni la del navegador) y el día y la
 *    hora locales se conservan al cruzar un cambio de hora (DST): «lunes 07:30» sigue siendo 07:30 local.
 *  - Una compra hecha cuando la sesión de esta semana está a punto de empezar (margen `leadMinutes`) empieza la semana siguiente.
 *  - Nunca se inventa un enlace de videollamada: el enlace es opcional y, sin él, el aviso lo dice con claridad.
 */
import { isValidTimeZone, localToUtcMs, utcMsToLocal } from "./editions";

export const RECURRING_LIMITS = { sessionsMax: 52, durationMin: 5, durationMax: 480, leadMaxMinutes: 10_080, titleMax: 160, zoomMax: 500 } as const;
/** Valores de fábrica de MORNING IMPULSE (decisión de Indira, 27/11/2026). La zona horaria está PENDIENTE de validar con ella. */
export const MORNING_IMPULSE_DEFAULTS = { weekday: 1, startTime: "07:30", timezone: "Europe/Madrid", durationMinutes: 30, sessionsCount: 4, leadMinutes: 60 } as const;

/** Día de la semana ISO: 1 = lunes … 7 = domingo. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface RecurringSchedule {
  weekday: number;
  /** «HH:mm» en `timezone` */
  startTime: string;
  timezone: string;
  durationMinutes: number;
  sessionsCount: number;
  /** Minutos mínimos entre la compra y el inicio de la primera sesión */
  leadMinutes: number;
}

export interface SessionSlot {
  /** 1..N dentro de la compra */
  n: number;
  /** «YYYY-MM-DD» (día local) */
  startsOn: string;
  /** «HH:mm» local */
  startTime: string;
  startsAt: number;
  endsAt: number;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function validateSchedule(s: Partial<RecurringSchedule>): string[] {
  const e: string[] = [];
  if (!Number.isInteger(s.weekday) || (s.weekday as number) < 1 || (s.weekday as number) > 7) e.push("weekday");
  if (typeof s.startTime !== "string" || !TIME_RE.test(s.startTime)) e.push("startTime");
  if (typeof s.timezone !== "string" || !isValidTimeZone(s.timezone)) e.push("timezone");
  if (!Number.isInteger(s.durationMinutes) || (s.durationMinutes as number) < RECURRING_LIMITS.durationMin || (s.durationMinutes as number) > RECURRING_LIMITS.durationMax) e.push("durationMinutes");
  if (!Number.isInteger(s.sessionsCount) || (s.sessionsCount as number) < 1 || (s.sessionsCount as number) > RECURRING_LIMITS.sessionsMax) e.push("sessionsCount");
  if (!Number.isInteger(s.leadMinutes) || (s.leadMinutes as number) < 0 || (s.leadMinutes as number) > RECURRING_LIMITS.leadMaxMinutes) e.push("leadMinutes");
  return e;
}

/** Suma `days` días a una fecha «YYYY-MM-DD» (calendario, sin horas: inmune al DST). */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/** Día de la semana ISO de una fecha «YYYY-MM-DD». */
export function isoWeekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

/**
 * Las próximas `sessionsCount` sesiones semanales de quien paga en `paidAtMs`. Primera sesión: la primera ocurrencia
 * del día y hora de la oferta con al menos `leadMinutes` de antelación; las demás, una por semana a la misma hora LOCAL.
 * Lanza si la configuración no es válida.
 */
export function upcomingSessions(paidAtMs: number, sched: RecurringSchedule): SessionSlot[] {
  const bad = validateSchedule(sched);
  if (bad.length) throw new Error(`Configuración de sesiones no válida: ${bad.join(", ")}`);
  const today = utcMsToLocal(paidAtMs, sched.timezone).slice(0, 10);
  let date = addDays(today, (sched.weekday - isoWeekdayOf(today) + 7) % 7);
  const at = (d: string) => localToUtcMs(`${d}T${sched.startTime}`, sched.timezone) as number;
  if (at(date) - paidAtMs < sched.leadMinutes * 60_000) date = addDays(date, 7);
  const out: SessionSlot[] = [];
  for (let i = 0; i < sched.sessionsCount; i++) {
    const startsAt = at(date);
    out.push({ n: i + 1, startsOn: date, startTime: sched.startTime, startsAt, endsAt: startsAt + sched.durationMinutes * 60_000 });
    date = addDays(date, 7);
  }
  return out;
}

// ─── Calendario publicado (convocatorias abiertas) ──────────────────────────────────────────────

/** Fecha abierta del calendario publicado del producto (convocatoria `open`), en milisegundos UTC. */
export interface CalendarDate {
  startsAt: number;
  endsAt?: number | null;
}

/**
 * Las `sessionsCount` sesiones de quien paga en `paidAtMs` según el CALENDARIO PUBLICADO: las próximas fechas abiertas con
 * al menos `leadMinutes` de antelación, en orden. Así se respetan las pausas (p. ej. del 23/12 al 07/01: no hay fecha abierta)
 * y una compra hecha después de empezar la sesión del día salta a la siguiente fecha. Si el calendario tiene menos fechas
 * futuras que sesiones, se completa con la regla semanal a partir de la última fecha (semanas siguientes a la misma hora local).
 * Devuelve `null` si el calendario no tiene ninguna fecha válida: entonces se aplica `upcomingSessions`.
 */
export function sessionsFromCalendar(paidAtMs: number, sched: RecurringSchedule, calendar: readonly CalendarDate[]): SessionSlot[] | null {
  const bad = validateSchedule(sched);
  if (bad.length) throw new Error(`Configuración de sesiones no válida: ${bad.join(", ")}`);
  const lead = sched.leadMinutes * 60_000;
  const valid = Array.from(new Set(calendar.map((c) => Number(c.startsAt)).filter((ms) => Number.isFinite(ms) && ms - paidAtMs >= lead))).sort((a, b) => a - b);
  if (!valid.length) return null;
  const endOf = new Map<number, number>();
  for (const c of calendar) if (c.endsAt != null && Number.isFinite(Number(c.endsAt)) && Number(c.endsAt) > Number(c.startsAt)) endOf.set(Number(c.startsAt), Number(c.endsAt));
  const out: SessionSlot[] = [];
  for (const startsAt of valid.slice(0, sched.sessionsCount)) {
    const localStart = utcMsToLocal(startsAt, sched.timezone);
    out.push({ n: out.length + 1, startsOn: localStart.slice(0, 10), startTime: localStart.slice(11, 16), startsAt, endsAt: endOf.get(startsAt) ?? startsAt + sched.durationMinutes * 60_000 });
  }
  // Calendario más corto que el bono: continúa con la regla semanal después de la última fecha publicada
  let date = out[out.length - 1].startsOn;
  while (out.length < sched.sessionsCount) {
    date = addDays(date, 7);
    const startsAt = localToUtcMs(`${date}T${sched.startTime}`, sched.timezone) as number;
    out.push({ n: out.length + 1, startsOn: date, startTime: sched.startTime, startsAt, endsAt: startsAt + sched.durationMinutes * 60_000 });
  }
  return out;
}

/**
 * ÚNICO punto de cálculo de las fechas de un bono: lo usan la ficha, el carrito, el checkout, la concesión al pagar y el aviso
 * posterior, para que lo mostrado antes de pagar sea exactamente lo confirmado después. Con calendario publicado, sus fechas;
 * sin él, la regla semanal.
 */
export function planSessions(paidAtMs: number, sched: RecurringSchedule, calendar?: readonly CalendarDate[] | null): SessionSlot[] {
  if (calendar && calendar.length) {
    const fromCalendar = sessionsFromCalendar(paidAtMs, sched, calendar);
    if (fromCalendar) return fromCalendar;
  }
  return upcomingSessions(paidAtMs, sched);
}

/**
 * Margen del checkout: la sesión de pago de Stripe de un pedido de tienda caduca a los 31 minutos. Las fechas que se enseñan
 * antes de pagar se calculan como si se pagara al final de ese margen, de modo que lo visto al abrir el checkout sigue
 * siendo válido cuando llega el pago aunque entre medias se cruce el límite de antelación de la primera sesión.
 */
export const CHECKOUT_PLAN_TTL_MS = 31 * 60_000;

export interface CheckoutPlan {
  slots: SessionSlot[];
  /** Hasta cuándo (ms UTC) la selección sigue siendo válida: inicio de la primera sesión menos la antelación mínima */
  validUntil: number;
}

/**
 * Fechas que verá y recibirá quien abra el checkout en `nowMs`: si la primera sesión quedaría dentro del margen del checkout
 * (podría cruzarse el límite de antelación antes de pagar), se parte directamente de la siguiente. Resultado: la selección
 * enseñada es válida al menos hasta `nowMs + CHECKOUT_PLAN_TTL_MS`, cuando ya habrá caducado la sesión de pago.
 */
export function planForCheckout(nowMs: number, sched: RecurringSchedule, calendar?: readonly CalendarDate[] | null, ttlMs = CHECKOUT_PLAN_TTL_MS): CheckoutPlan {
  const lead = sched.leadMinutes * 60_000;
  let slots = planSessions(nowMs, sched, calendar);
  if (slots[0].startsAt - lead < nowMs + ttlMs) slots = planSessions(nowMs + ttlMs, sched, calendar);
  return { slots, validUntil: slots[0].startsAt - lead };
}

// ─── El cliente elige su primera sesión (calendario publicado) ──────────────────────────────────

/** Sesión del calendario publicado: abierta o no, y plazas libres (`null` = sin límite). */
export interface CalendarSession extends CalendarDate {
  open: boolean;
  seatsLeft: number | null;
}

export interface StartOption {
  startsAt: number;
  slots: SessionSlot[];
}

/**
 * Las `sessionsCount` sesiones SEGUIDAS (una por semana) que empiezan en `startMs`. Cada semana se busca en el calendario por
 * DÍA LOCAL (el mismo día de la semana de la oferta): cada sesión conserva SU propia hora, la que fije la administración en esa
 * convocatoria. La hora de la oferta (`sched.startTime`) es solo el valor de partida para crear fechas nuevas, NO una condición
 * para poder elegir una fecha: cambiar la hora de una sola convocatoria no la retira de la venta. Todas tienen que estar en el
 * calendario, abiertas y con plaza para `people`; si falta, está cerrada, cancelada o completa alguna, no hay bono: `null`.
 * Nunca se salta a una semana posterior.
 */
export function weeklyBlock(startMs: number, sched: RecurringSchedule, calendar: readonly CalendarSession[], people = 1): SessionSlot[] | null {
  if (validateSchedule(sched).length || !Number.isFinite(startMs)) return null;
  let date = utcMsToLocal(startMs, sched.timezone).slice(0, 10);
  if (isoWeekdayOf(date) !== sched.weekday) return null;
  // Por día local; con varias a la misma fecha (p. ej. una cancelada y otra abierta) vale la abierta y, entre abiertas, la primera
  const byDay = new Map<string, CalendarSession>();
  for (const c of [...calendar].sort((x, y) => Number(x.startsAt) - Number(y.startsAt))) {
    const day = utcMsToLocal(Number(c.startsAt), sched.timezone).slice(0, 10);
    const cur = byDay.get(day);
    if (!cur || (!cur.open && c.open)) byDay.set(day, c);
  }
  // La primera sesión es exactamente la elegida (misma hora), no otra convocatoria del mismo día
  const chosen = calendar.find((c) => Number(c.startsAt) === startMs && c.open);
  if (!chosen) return null;
  const out: SessionSlot[] = [];
  for (let i = 0; i < sched.sessionsCount; i++) {
    const c = i === 0 ? chosen : byDay.get(date);
    if (!c || !c.open || (c.seatsLeft != null && c.seatsLeft < people)) return null;
    const startsAt = Number(c.startsAt);
    const endsAt = c.endsAt != null && Number(c.endsAt) > startsAt ? Number(c.endsAt) : startsAt + sched.durationMinutes * 60_000;
    out.push({ n: i + 1, startsOn: date, startTime: utcMsToLocal(startsAt, sched.timezone).slice(11, 16), startsAt, endsAt });
    date = addDays(date, 7);
  }
  return out;
}

/** Inicios que se pueden elegir ahora para `people` participantes: futuros, con la antelación de la oferta y bloque completo. */
export function startOptions(nowMs: number, sched: RecurringSchedule, calendar: readonly CalendarSession[], people = 1, ttlMs = 0): StartOption[] {
  const min = nowMs + sched.leadMinutes * 60_000 + ttlMs;
  const seen = new Set<number>();
  const out: StartOption[] = [];
  for (const c of [...calendar].sort((a, b) => a.startsAt - b.startsAt)) {
    const startsAt = Number(c.startsAt);
    if (startsAt < min || seen.has(startsAt)) continue;
    seen.add(startsAt);
    const slots = weeklyBlock(startsAt, sched, calendar, people);
    if (slots) out.push({ startsAt, slots });
  }
  return out;
}

// ─── Fechas fijadas en una línea de pedido ──────────────────────────────────────────────────────

/** Entrada del registro de cambios de una línea con las fechas fijadas al abrir el pago. */
export interface RecurringPlanLogEntry {
  ts: number;
  actor: "sistema";
  action: "recurring_plan";
  offerId: number;
  validUntil: number;
  slots: SessionSlot[];
  /** Quien compra eligió su primera sesión: estas fechas son las contratadas y no se recalculan */
  chosen?: boolean;
  timezone?: string;
}

/** Última entrada «recurring_plan» del registro de una línea (la más reciente manda: cada apertura del pago la renueva). */
export function planFromLog(raw: unknown): RecurringPlanLogEntry | null {
  let log: unknown = raw;
  if (typeof log === "string") {
    try {
      log = JSON.parse(log);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(log)) return null;
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i] as Partial<RecurringPlanLogEntry> | null;
    if (e && e.action === "recurring_plan" && Array.isArray(e.slots) && e.slots.length && Number.isFinite(Number(e.validUntil))) return e as RecurringPlanLogEntry;
  }
  return null;
}

// ─── Aviso de compra (de/es/en/fr) ───────────────────────────────────────────────────────────────

export type RecurringLang = "de" | "es" | "en" | "fr";
export const recurringLang = (l: unknown): RecurringLang => {
  const s = typeof l === "string" ? l.trim().toLowerCase().slice(0, 2) : "";
  return s === "de" || s === "es" || s === "en" || s === "fr" ? s : "de";
};

const T: Record<RecurringLang, {
  badge: string; subject: (p: string) => string; title: string; intro: (p: string, n: number) => string; when: string;
  withZoom: string; zoomCta: string; withoutZoom: string; seats: (k: number) => string; note: string;
  zoomSubject: (p: string) => string; zoomTitle: string; zoomIntro: (p: string) => string;
}> = {
  de: {
    badge: "Live-Sessions",
    subject: (p) => `${p}: deine Live-Sessions`,
    title: "Deine Teilnahme ist bestätigt",
    intro: (p, n) => `Danke für deine Buchung von ${p}. Du nimmst an ${n} Live-Sessions teil:`,
    when: "Deine Termine",
    withZoom: "Hier findest du den Zugang zur Live-Session über Zoom:",
    zoomCta: "Zur Zoom-Session",
    withoutZoom: "Die Zugangsdaten für Zoom erhältst du in einer weiteren E-Mail, sobald sie bereitstehen. Bis dahin gibt es noch keinen Zoom-Link.",
    seats: (k) => `Gebuchte Plätze: ${k}.`,
    note: "Die Uhrzeit gilt in der angegebenen Zeitzone.",
    zoomSubject: (p) => `${p}: Zugang zu Zoom`,
    zoomTitle: "Dein Zugang zu den Live-Sessions",
    zoomIntro: (p) => `Hier sind die Zoom-Zugangsdaten für ${p}.`,
  },
  es: {
    badge: "Sesiones en directo",
    subject: (p) => `${p}: tus sesiones en directo`,
    title: "Tu participación está confirmada",
    intro: (p, n) => `Gracias por reservar ${p}. Participarás en ${n} sesiones en directo:`,
    when: "Tus fechas",
    withZoom: "Aquí tienes el acceso a la sesión en directo por Zoom:",
    zoomCta: "Ir a la sesión de Zoom",
    withoutZoom: "Te enviaremos los datos de acceso a Zoom en otro correo en cuanto estén disponibles. Todavía no hay enlace de Zoom.",
    seats: (k) => `Plazas reservadas: ${k}.`,
    note: "La hora corresponde a la zona horaria indicada.",
    zoomSubject: (p) => `${p}: acceso a Zoom`,
    zoomTitle: "Tu acceso a las sesiones en directo",
    zoomIntro: (p) => `Estos son los datos de acceso a Zoom para ${p}.`,
  },
  en: {
    badge: "Live sessions",
    subject: (p) => `${p}: your live sessions`,
    title: "Your participation is confirmed",
    intro: (p, n) => `Thank you for booking ${p}. You will join ${n} live sessions:`,
    when: "Your dates",
    withZoom: "Here is your access to the live session on Zoom:",
    zoomCta: "Join the Zoom session",
    withoutZoom: "We will send you the Zoom access details in another email as soon as they are available. There is no Zoom link yet.",
    seats: (k) => `Places booked: ${k}.`,
    note: "Times are shown in the time zone indicated.",
    zoomSubject: (p) => `${p}: Zoom access`,
    zoomTitle: "Your access to the live sessions",
    zoomIntro: (p) => `Here are the Zoom access details for ${p}.`,
  },
  fr: {
    badge: "Sessions en direct",
    subject: (p) => `${p} : vos sessions en direct`,
    title: "Votre participation est confirmée",
    intro: (p, n) => `Merci d'avoir réservé ${p}. Vous participerez à ${n} sessions en direct :`,
    when: "Vos dates",
    withZoom: "Voici l'accès à la session en direct sur Zoom :",
    zoomCta: "Rejoindre la session Zoom",
    withoutZoom: "Nous vous enverrons les informations d'accès à Zoom dans un autre e-mail dès qu'elles seront disponibles. Il n'y a pas encore de lien Zoom.",
    seats: (k) => `Places réservées : ${k}.`,
    note: "Les horaires sont indiqués dans le fuseau horaire précisé.",
    zoomSubject: (p) => `${p} : accès à Zoom`,
    zoomTitle: "Votre accès aux sessions en direct",
    zoomIntro: (p) => `Voici les informations d'accès à Zoom pour ${p}.`,
  },
};

const LOCALE_TAG: Record<RecurringLang, string> = { de: "de-DE", es: "es-ES", en: "en-GB", fr: "fr-FR" };

/** ¿Todas las sesiones del bono empiezan a la misma hora local? (Si no, cada una debe mostrar la suya.) */
export const sameStartTime = (slots: ReadonlyArray<{ startTime: string }>): boolean => slots.every((s) => s.startTime === slots[0]?.startTime);

/** «lunes, 7 de diciembre de 2026, 07:30 (Europe/Madrid)» en el idioma pedido. */
export function formatSlot(slot: SessionSlot, timezone: string, lang: RecurringLang): string {
  const day = new Intl.DateTimeFormat(LOCALE_TAG[lang], { timeZone: timezone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(slot.startsAt));
  return `${day}, ${slot.startTime} (${timezone})`;
}

export interface RecurringNotice {
  subject: string;
  badge: string;
  title: string;
  paragraphs: string[];
  cta: { label: string; url: string } | null;
  note: string;
}

/**
 * Contenido del aviso tras el pago. Con enlace real configurado lo incluye; SIN él lo dice y no promete acceso: el enlace
 * llegará por otro aviso cuando exista (estado interno «Zoom pendiente»).
 */
export function buildRecurringNotice(i: { lang: unknown; productName: string; slots: SessionSlot[]; timezone: string; seats: number; zoomUrl: string | null }): RecurringNotice {
  const lang = recurringLang(i.lang);
  const t = T[lang];
  const lines = i.slots.map((s) => `${s.n}. ${formatSlot(s, i.timezone, lang)}`);
  const paragraphs = [t.intro(i.productName, i.slots.length), ...lines, ...(i.seats > 1 ? [t.seats(i.seats)] : []), i.zoomUrl ? t.withZoom : t.withoutZoom];
  return { subject: t.subject(i.productName), badge: t.badge, title: t.title, paragraphs, cta: i.zoomUrl ? { label: t.zoomCta, url: i.zoomUrl } : null, note: t.note };
}

/** Aviso posterior con los datos de Zoom (cuando el enlace se configuró después de la compra). */
export function buildZoomAccessNotice(i: { lang: unknown; productName: string; slots: SessionSlot[]; timezone: string; zoomUrl: string }): RecurringNotice {
  const lang = recurringLang(i.lang);
  const t = T[lang];
  const lines = i.slots.map((s) => `${s.n}. ${formatSlot(s, i.timezone, lang)}`);
  return { subject: t.zoomSubject(i.productName), badge: t.badge, title: t.zoomTitle, paragraphs: [t.zoomIntro(i.productName), ...lines, t.withZoom], cta: { label: t.zoomCta, url: i.zoomUrl }, note: t.note };
}

/** Solo https y sin datos en la dirección (el enlace va en un correo a terceros). */
export function isSafeZoomUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > RECURRING_LIMITS.zoomMax) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && !x.username && !x.password;
  } catch {
    return false;
  }
}

/** Las fechas elegidas de una línea de pedido, una por elemento y en el idioma pedido (correo, bono y pedido). Sin elección: []. */
export function chosenSessionLines(changesLog: unknown, lang: unknown): string[] {
  const p = planFromLog(changesLog);
  if (!p?.chosen || !p.timezone) return [];
  const l = recurringLang(lang);
  return p.slots.map((s) => formatSlot(s, p.timezone as string, l));
}
