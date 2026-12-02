/**
 * «Próximas fechas» con bonos de sesiones recurrentes (MORNING IMPULSE): las convocatorias semanales de un producto con
 * oferta de bono se agrupan en UNA tarjeta (próxima sesión, horario semanal, bono y botón a la ficha) en vez de una
 * tarjeta por lunes. Reglas puras, sin servidor ni navegador.
 */

/** Oferta pública de un bono (sin enlace de Zoom ni datos personales). */
export interface PublicRecurringOffer {
  productId: number;
  variantId: number;
  weekday: number;
  startTime: string;
  durationMinutes: number;
  sessionsCount: number;
  timezone: string;
  active: boolean;
}

export type UpcomingEntry<E extends { id: number; experienceId: number; startsAt: number }> =
  | { kind: "edition"; e: E }
  | { kind: "group"; e: E; offer: PublicRecurringOffer; total: number };

/**
 * Agrupa las convocatorias de los productos con bono: la primera (más próxima) representa al grupo y las demás se
 * pliegan. El resto de convocatorias se conserva tal cual. El orden es el de llegada (ya viene por fecha).
 */
export function groupRecurringUpcoming<E extends { id: number; experienceId: number; startsAt: number }>(items: readonly E[], offers: readonly PublicRecurringOffer[]): UpcomingEntry<E>[] {
  const byProduct = new Map<number, PublicRecurringOffer>();
  for (const o of offers) if (!byProduct.has(o.productId)) byProduct.set(o.productId, o);
  const out: UpcomingEntry<E>[] = [];
  const grouped = new Map<number, { index: number; total: number }>();
  for (const e of items) {
    const offer = byProduct.get(e.experienceId);
    if (!offer) {
      out.push({ kind: "edition", e });
      continue;
    }
    const g = grouped.get(e.experienceId);
    if (g) {
      g.total++;
      const entry = out[g.index];
      if (entry.kind === "group") {
        entry.total = g.total;
        if (e.startsAt < entry.e.startsAt) entry.e = e;
      }
      continue;
    }
    grouped.set(e.experienceId, { index: out.length, total: 1 });
    out.push({ kind: "group", e, offer, total: 1 });
  }
  return out;
}

/** «07:30» + 30 min → «08:00». */
export function endTimeOf(startTime: string, durationMinutes: number): string {
  const [h, m] = startTime.split(":").map(Number);
  const total = ((h * 60 + m + durationMinutes) % (24 * 60) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const LOCALE_TAG: Record<string, string> = { de: "de-DE", es: "es-ES", en: "en-GB", fr: "fr-FR" };

/** Nombre del día de la semana ISO (1 = lunes) en el idioma de la página, con inicial mayúscula («Lunes», «Montag»). */
export function weekdayName(weekday: number, locale: string): string {
  // 2024-01-01 fue lunes: sumando (weekday − 1) días se obtiene cada día ISO
  const d = new Date(Date.UTC(2024, 0, 1 + ((weekday - 1) % 7)));
  const s = new Intl.DateTimeFormat(LOCALE_TAG[(locale || "es").slice(0, 2)] ?? "es-ES", { weekday: "long", timeZone: "UTC" }).format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
