/**
 * Inicio del panel (Elephant Core): bloque de Elephant Academy (módulo `learning`).
 *
 *  - Se devuelve SOLO si el módulo está disponible para la empresa (licencia + dependencias + flag, comprobado en
 *    servidor con el mismo acceso que protege /admin/formacion) y el usuario es administración (la gestión del aula es
 *    `adminProcedure`). Si no, `null`: ni cifras ni bloque, aunque haya actividad histórica.
 *  - Definiciones iguales a las métricas del Resource Manager (server/_core/erm/tenantMetrics.ts): alumno activo =
 *    matrícula `active` dentro de su ventana; almacenamiento = ficheros vigentes del aula (stored_objects, categoría
 *    learning-content, activos y pendientes).
 *  - Cada cifra falla por separado (tabla ausente → «no disponible»; nunca un 0 inventado).
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getModuleAccess } from "./_core/modules/runtime";
import { learningStorageLimit } from "./_core/files/limits";
import { periodRange, ok, unavailable, type HomeAcademy, type HomePeriod, type Sourced } from "../shared/coreHomeSummary";

export const ACADEMY_HREF = "/admin/formacion";
/** Vencimientos: accesos que terminan en los próximos 7 días. */
export const ACADEMY_EXPIRING_DAYS = 7;
const DAY = 86_400_000;

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
async function one(d: Db, q: ReturnType<typeof sql>): Promise<Record<string, unknown> | undefined> {
  const [r] = (await d.execute(q)) as unknown as [Array<Record<string, unknown>>];
  return Array.isArray(r) ? r[0] : undefined;
}
const n = (v: unknown) => Number(v ?? 0) || 0;

async function read<T>(fn: () => Promise<T>, log: (e: unknown) => void): Promise<Sourced<T>> {
  try {
    return ok(await fn());
  } catch (e) {
    log(e);
    return unavailable<T>();
  }
}

export interface AcademyViewer {
  role: string;
  /** Puede ver el almacenamiento (recursos): hoy, administración. */
  canSeeStorage?: boolean;
}

/** ¿Puede este usuario ver el bloque de Academy? Módulo disponible en servidor y rol de administración. */
export async function canSeeAcademy(viewer: AcademyViewer): Promise<boolean> {
  if (viewer.role !== "admin") return false;
  try {
    return await getModuleAccess().isModuleAvailable("learning");
  } catch {
    return false;
  }
}

export async function homeAcademy(viewer: AcademyViewer, days: HomePeriod, now = Date.now(), log: (e: unknown) => void = () => undefined): Promise<HomeAcademy | null> {
  if (!(await canSeeAcademy(viewer))) return null;
  const d = await getDb();
  if (!d) return null;
  const period = periodRange(now, days);
  const expireTo = now + ACADEMY_EXPIRING_DAYS * DAY;
  const [activeStudents, newEnrollments, expiring, publishedCourses, storage] = await Promise.all([
    read(async () => ({ count: n((await one(d, sql`SELECT COUNT(DISTINCT user_id) AS n FROM learning_enrollments WHERE status = 'active' AND starts_at <= ${now} AND (ends_at IS NULL OR ends_at > ${now})`))?.n) }), log),
    read(async () => {
      const r = await one(d, sql`SELECT COUNT(*) AS n, COALESCE(SUM(source = 'demo'), 0) AS demo FROM learning_enrollments WHERE created_at >= ${period.from} AND created_at < ${period.to}`);
      return { count: n(r?.n), demo: n(r?.demo) };
    }, log),
    read(async () => ({ count: n((await one(d, sql`SELECT COUNT(*) AS n FROM learning_enrollments WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at > ${now} AND ends_at <= ${expireTo}`))?.n), days: ACADEMY_EXPIRING_DAYS }), log),
    read(async () => ({ count: n((await one(d, sql`SELECT COUNT(*) AS n FROM learning_courses WHERE status = 'published'`))?.n) }), log),
    viewer.canSeeStorage === false
      ? Promise.resolve(null)
      : read(async () => {
        const r = await one(d, sql`SELECT COALESCE(SUM(size_bytes), 0) AS b, COUNT(*) AS files FROM stored_objects WHERE category = 'learning-content' AND status IN ('pending', 'active')`);
        const limit = await learningStorageLimit();
        return { bytes: n(r?.b), files: n(r?.files), limitBytes: limit && typeof limit.limitGb === "number" && limit.limitGb > 0 ? Math.round(limit.limitGb * 1024 ** 3) : null };
      }, log),
  ]);
  return { activeStudents, newEnrollments, expiring, publishedCourses, storage, href: ACADEMY_HREF };
}
