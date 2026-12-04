/**
 * Inicio del panel (Elephant Core), resumen del negocio: reglas puras compartidas por el servidor y la portada.
 *
 *  - Periodo: 7, 30 o 90 días civiles de Madrid, terminando hoy (día en curso incluido). El periodo anterior es el
 *    tramo inmediatamente anterior de la misma longitud: solo se compara cuando los dos tramos tienen datos.
 *  - Cada cifra lleva su estado: `ok` (la fuente respondió, aunque sea 0), `partial` (cobertura incompleta, con la
 *    razón) o `unavailable` (lectura fallida o sin fuente). Un bloque sin licencia no se devuelve (`null`).
 *  - Registros de prueba: se excluyen solo con una señal verificable (`is_test`, o un correo de dominio reservado
 *    RFC 2606). Lo que no lleva marca cuenta: nunca se adivina por el nombre.
 *  - Agenda: próximos 7 días; las convocatorias de un mismo producto se agrupan (una oferta recurrente como
 *    MORNING IMPULSE sale una vez, con su próxima fecha y cuántas más hay en la ventana).
 */
import { utcMsToLocal } from "./editions";

export const HOME_PERIODS = [7, 30, 90] as const;
export type HomePeriod = (typeof HOME_PERIODS)[number];
export const DEFAULT_HOME_PERIOD: HomePeriod = 30;
/** Días de la agenda inmediata. */
export const AGENDA_DAYS = 7;
export const HOME_TIMEZONE = "Europe/Madrid";

const DAY = 86_400_000;

export type SourceStatus = "ok" | "partial" | "unavailable";
export interface Sourced<T> {
  status: SourceStatus;
  data: T | null;
  /** Explicación de una cobertura parcial o de la ausencia del dato (clave de texto del panel). */
  note?: string;
}
export const ok = <T>(data: T): Sourced<T> => ({ status: "ok", data });
export const partial = <T>(data: T, note: string): Sourced<T> => ({ status: "partial", data, note });
export const unavailable = <T>(note = "home.source.unavailable"): Sourced<T> => ({ status: "unavailable", data: null, note });

// ─── Periodo ────────────────────────────────────────────────────────────────

/** Inicio (ms) del día civil de `tz` que contiene `ms`. */
export function dayStartIn(ms: number, tz: string): number {
  const local = utcMsToLocal(ms, tz); // "YYYY-MM-DDTHH:mm"
  const [d, t] = local.split("T");
  const [h, m] = t.split(":").map(Number);
  // Diferencia entre la hora local y UTC en ese instante; con ella se vuelve al inicio del día local
  const [y, mo, da] = d.split("-").map(Number);
  const asUtc = Date.UTC(y, mo - 1, da, h, m);
  const offset = asUtc - Math.floor(ms / 60_000) * 60_000;
  return Date.UTC(y, mo - 1, da) - offset;
}

export interface PeriodRange {
  days: HomePeriod;
  /** Inicio del primer día del periodo (incluido). */
  from: number;
  /** Fin exclusivo: inicio de mañana. */
  to: number;
  prevFrom: number;
  prevTo: number;
  tz: string;
}

/** Periodo de `days` días terminando hoy (incluido), y el tramo anterior equivalente. Pura. */
export function periodRange(now: number, days: HomePeriod, tz = HOME_TIMEZONE): PeriodRange {
  const todayStart = dayStartIn(now, tz);
  const to = dayStartIn(todayStart + DAY + DAY / 2, tz);
  const from = dayStartIn(todayStart - (days - 1) * DAY + DAY / 2, tz);
  const prevFrom = dayStartIn(from - days * DAY + DAY / 2, tz);
  return { days, from, to, prevFrom, prevTo: from, tz };
}

/** Día civil «YYYY-MM-DD» en la zona. */
export const dayKey = (ms: number, tz = HOME_TIMEZONE): string => utcMsToLocal(ms, tz).slice(0, 10);

/** Lista de días del periodo (claves locales), para que la serie no tenga huecos. */
export function periodDays(range: Pick<PeriodRange, "from" | "to" | "tz">): string[] {
  const out: string[] = [];
  for (let t = range.from + DAY / 2; t < range.to; t += DAY) out.push(dayKey(t, range.tz));
  return out;
}

// ─── Cobros ─────────────────────────────────────────────────────────────────

export interface PaidRow {
  /** Fecha efectiva del cobro (ms) o null si no consta. */
  paidAt: number | null;
  createdAt: number;
  /** Céntimos cobrados (0 o null si no consta). */
  amountPaid: number | null;
  /** Céntimos del total de la operación. */
  amountTotal: number | null;
  /** Clave de la operación: las líneas de un pedido comparten número de pedido y cuentan una sola vez. */
  key: string;
}

export interface CollectedSummary {
  amount: number;
  count: number;
  series: Array<{ date: string; amount: number }>;
  previous: { amount: number; count: number } | null;
  /** Variación frente al periodo anterior (fracción), solo si ambos son comparables. */
  change: number | null;
  coverage: { withoutPaidAt: number; amountFromTotal: number };
}

/**
 * Suma los cobros del periodo por la fecha efectiva del cobro. Una fila sin `paidAt` no entra en el periodo (no se
 * sustituye por la fecha de creación) pero se cuenta en `coverage` para rotular el dato como parcial. Pura.
 */
export function summarizeCollected(rows: PaidRow[], range: PeriodRange): CollectedSummary {
  const byDay = new Map<string, number>();
  for (const d of periodDays(range)) byDay.set(d, 0);
  const keys = new Set<string>();
  const prevKeys = new Set<string>();
  let amount = 0;
  let prevAmount = 0;
  let withoutPaidAt = 0;
  let amountFromTotal = 0;
  for (const r of rows) {
    if (r.paidAt == null) {
      withoutPaidAt++;
      continue;
    }
    const paid = Number(r.amountPaid) > 0 ? Number(r.amountPaid) : Number(r.amountTotal) || 0;
    if (!(Number(r.amountPaid) > 0)) amountFromTotal++;
    if (r.paidAt >= range.from && r.paidAt < range.to) {
      amount += paid;
      keys.add(r.key);
      const k = dayKey(r.paidAt, range.tz);
      byDay.set(k, (byDay.get(k) ?? 0) + paid);
    } else if (r.paidAt >= range.prevFrom && r.paidAt < range.prevTo) {
      prevAmount += paid;
      prevKeys.add(r.key);
    }
  }
  const previous = prevKeys.size > 0 ? { amount: Math.round(prevAmount) / 100, count: prevKeys.size } : null;
  const cur = Math.round(amount) / 100;
  return {
    amount: cur,
    count: keys.size,
    series: Array.from(byDay.entries()).map(([date, cents]) => ({ date, amount: Math.round(cents) / 100 })),
    previous,
    change: previous && previous.amount > 0 ? Math.round(((cur - previous.amount) / previous.amount) * 1000) / 1000 : null,
    coverage: { withoutPaidAt, amountFromTotal },
  };
}

// ─── Agenda ─────────────────────────────────────────────────────────────────

export interface AgendaEditionRow {
  id: number;
  experienceId: number;
  productTitle: string;
  label: string;
  status: string;
  startsAt: number;
  endsAt: number | null;
  timezone: string;
  capacity: number | null;
  /** Plazas confirmadas */
  reserved: number;
}

export interface AgendaGroup {
  experienceId: number;
  productTitle: string;
  next: { editionId: number; label: string; startsAt: number; endsAt: number | null; timezone: string; capacity: number | null; reserved: number };
  /** Convocatorias de este producto en la ventana (incluida la próxima). */
  count: number;
  href: string;
}

/** Publicada y sin terminar (ni borrador ni cancelada). */
export function isAgendaEdition(e: Pick<AgendaEditionRow, "status" | "startsAt" | "endsAt">, now: number): boolean {
  if (e.status === "draft" || e.status === "cancelled") return false;
  return (e.endsAt ?? e.startsAt + DAY) >= now;
}

/** Agrupa por producto: una fila por oferta con su próxima fecha y cuántas más caen en la ventana. Pura. */
export function groupAgenda(rows: AgendaEditionRow[], now: number, href: (experienceId: number) => string): AgendaGroup[] {
  const sorted = rows.filter((e) => isAgendaEdition(e, now)).sort((a, b) => a.startsAt - b.startsAt || a.id - b.id);
  const groups = new Map<number, AgendaGroup>();
  for (const e of sorted) {
    const g = groups.get(e.experienceId);
    if (g) {
      g.count++;
      continue;
    }
    groups.set(e.experienceId, {
      experienceId: e.experienceId,
      productTitle: e.productTitle,
      next: { editionId: e.id, label: e.label, startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone, capacity: e.capacity, reserved: e.reserved },
      count: 1,
      href: href(e.experienceId),
    });
  }
  return Array.from(groups.values()).sort((a, b) => a.next.startsAt - b.next.startsAt);
}

/** Ocupación de una convocatoria: solo con aforo definido (denominador real). */
export function occupancy(e: { capacity: number | null; reserved: number }): { pct: number; full: boolean } | null {
  if (e.capacity == null || e.capacity <= 0) return null;
  const pct = Math.min(100, Math.round((e.reserved / e.capacity) * 100));
  return { pct, full: e.reserved >= e.capacity };
}

// ─── Resultado del resumen ──────────────────────────────────────────────────

export interface HomeSummary {
  period: PeriodRange;
  /** Cobros del periodo (pedidos cobrados; la caja genera su pedido). null = sin licencia de pedidos ni caja. */
  collected: Sourced<CollectedSummary> | null;
  /** Saldo abierto de facturas (acumulado, no del periodo). null = sin facturación. */
  receivable: Sourced<{ count: number; amount: number }> | null;
  /** Solicitudes (oportunidades) recibidas en el periodo y sin atender ahora. null = sin CRM. */
  requests: Sourced<{ received: number; unattended: number }> | null;
  /** Pedidos de la tienda cobrados y aún en gestión (situación actual). null = sin tienda. */
  paidOrdersInProgress: Sourced<{ count: number }> | null;
  /** Presupuestos enviados sin respuesta (situación actual). null = sin presupuestos. */
  awaitingQuotes: Sourced<{ count: number; amount: number }> | null;
  /** Clientes dados de alta en el periodo. null = sin contactos. */
  newClients: Sourced<{ count: number }> | null;
  /** Solicitudes recibidas en el periodo y hasta dónde han llegado. null = sin CRM de oportunidades y presupuestos. */
  funnel: Sourced<{ received: number; quoted: number; accepted: number; paid: number }> | null;
}

/** Pendiente propio del Inicio; `count: null` = no se pudo leer (se dice, no se esconde). */
export interface HomePendingItem {
  key: "requestsUnanswered" | "leadsUnattended" | "quotesWaiting" | "paidOrders";
  count: number | null;
}

/** La etiqueta de una convocatoria sin repetir el nombre de su oferta («MORNING IMPULSE · 07.12» → «07.12»). Pura. */
export function editionLabelWithout(label: string, productTitle: string): string {
  const t = productTitle.trim().toLowerCase();
  const l = label.trim();
  if (!t || !l.toLowerCase().startsWith(t)) return l;
  const rest = l.slice(t.length).replace(/^\s*[·\-–—:|,]\s*/, "");
  // Si solo queda la fecha o la hora, ya las dice la fila
  return /^[\d\s.:/·–-]*$/.test(rest) ? "" : rest;
}

export interface HomeAgenda {
  days: number;
  from: number;
  to: number;
  /** Convocatorias en la ventana (contadas antes de recortar). */
  total: number;
  groups: AgendaGroup[];
  /** Sin nada en la ventana: la siguiente convocatoria publicada, si existe. */
  nextAfter: { editionId: number; experienceId: number; productTitle: string; label: string; startsAt: number; timezone: string; href: string } | null;
  calendarHref: string;
}

export interface HomeAcademy {
  activeStudents: Sourced<{ count: number }>;
  newEnrollments: Sourced<{ count: number; demo: number }>;
  expiring: Sourced<{ count: number; days: number }>;
  publishedCourses: Sourced<{ count: number }>;
  /** Solo para quien puede ver recursos; null si no procede. */
  storage: Sourced<{ bytes: number; files: number; limitBytes: number | null }> | null;
  href: string;
}
