/**
 * Inicio del panel (Elephant Core): agenda inmediata (próximos 7 días) de convocatorias, agrupada por producto.
 * Reglas puras en shared/coreHomeSummary.ts (groupAgenda, isAgendaEdition).
 *
 *  - Solo con la capacidad de catálogo (`shop-catalog`) contratada; sin la migración de convocatorias (0070) la
 *    agenda está vacía, no rota.
 *  - El total se cuenta en la BD ANTES de recortar la lista: el número nunca depende del límite de la vista.
 *  - Plazas: `reserved` son las confirmadas (lo mantiene editionsDb); se enseñan solo con aforo definido.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { isMissingEditionsSchema } from "./editionsDb";
import { productEditionsHref } from "../shared/leadWebRequest";
import { AGENDA_DAYS, groupAgenda, type AgendaEditionRow, type HomeAgenda } from "../shared/coreHomeSummary";

const DAY = 86_400_000;
const ROW_LIMIT = 200;
export const CALENDAR_HREF = "/admin/operaciones/calendario";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function rows<T = Record<string, any>>(d: Db, q: ReturnType<typeof sql>): Promise<T[]> {
  const [r] = (await d.execute(q)) as unknown as [T[]];
  return Array.isArray(r) ? r : [];
}
const n = (v: unknown) => Number(v ?? 0) || 0;

export const EMPTY_AGENDA = (now: number): HomeAgenda => ({ days: AGENDA_DAYS, from: now, to: now + AGENDA_DAYS * DAY, total: 0, groups: [], nextAfter: null, calendarHref: CALENDAR_HREF });

/** Agenda de la empresa en curso. `null` = sin licencia de catálogo (no se enseña). */
export async function homeAgenda(now = Date.now()): Promise<HomeAgenda | null> {
  let licensed = false;
  try {
    licensed = (await getCapabilityAccess().check("shop-catalog", { write: false })).allowed;
  } catch {
    licensed = false;
  }
  if (!licensed) return null;
  const d = await getDb();
  if (!d) return null;
  const to = now + AGENDA_DAYS * DAY;
  // Publicadas (ni borrador ni canceladas), sin terminar, que empiezan antes del fin de la ventana
  const where = sql`e.status NOT IN ('draft', 'cancelled') AND COALESCE(e.ends_at, e.starts_at + 86400000) >= ${now} AND e.starts_at < ${to}`;
  try {
    const [c] = await rows<{ n: number }>(d, sql`SELECT COUNT(*) AS n FROM product_editions e WHERE ${where}`);
    const r = await rows(
      d,
      sql`SELECT e.id, e.experience_id, e.label, e.status, e.starts_at, e.ends_at, e.timezone, e.capacity, e.reserved, x.title
          FROM product_editions e JOIN experiences x ON x.id = e.experience_id
          WHERE ${where} ORDER BY e.starts_at ASC, e.id ASC LIMIT ${ROW_LIMIT}`,
    );
    const list: AgendaEditionRow[] = r.map((x) => ({
      id: n(x.id), experienceId: n(x.experience_id), productTitle: String(x.title ?? ""), label: String(x.label ?? ""), status: String(x.status),
      startsAt: n(x.starts_at), endsAt: x.ends_at == null ? null : n(x.ends_at), timezone: String(x.timezone || "Europe/Madrid"),
      capacity: x.capacity == null ? null : n(x.capacity), reserved: n(x.reserved),
    }));
    const groups = groupAgenda(list, now, productEditionsHref);
    let nextAfter: HomeAgenda["nextAfter"] = null;
    if (groups.length === 0) {
      const [nx] = await rows(
        d,
        sql`SELECT e.id, e.experience_id, e.label, e.starts_at, e.timezone, x.title FROM product_editions e JOIN experiences x ON x.id = e.experience_id
            WHERE e.status NOT IN ('draft', 'cancelled') AND e.starts_at >= ${to} ORDER BY e.starts_at ASC, e.id ASC LIMIT 1`,
      );
      if (nx) nextAfter = { editionId: n(nx.id), experienceId: n(nx.experience_id), productTitle: String(nx.title ?? ""), label: String(nx.label ?? ""), startsAt: n(nx.starts_at), timezone: String(nx.timezone || "Europe/Madrid"), href: productEditionsHref(n(nx.experience_id)) };
    }
    return { days: AGENDA_DAYS, from: now, to, total: n(c?.n), groups, nextAfter, calendarHref: CALENDAR_HREF };
  } catch (e) {
    if (isMissingEditionsSchema(e)) return EMPTY_AGENDA(now);
    throw e;
  }
}
