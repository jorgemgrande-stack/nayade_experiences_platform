/**
 * Cupo de alumnos de Elephant Academy en el Core (empresa en curso). Ver shared/academyTiers.ts.
 *
 *  - Se aplica a las altas MANUALES (matricular, reactivar, prorrogar una vencida). Quien ya tiene plaza la conserva
 *    siempre, y las matrículas de una compra ya pagada nunca se niegan.
 *  - Solo en modo `multi`. Si las licencias no se pueden leer, no se bloquea.
 */
import { sql } from "drizzle-orm";
import { studentLimit } from "../shared/academyTiers";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { opsLog } from "./_core/ops/log";
import { getTenantMode } from "./_core/tenant";

export async function currentStudentLimit(): Promise<number | null> {
  if (getTenantMode() !== "multi") return null;
  try {
    const access = getCapabilityAccess();
    return studentLimit((await access.grants()) ?? [], access.currentTime());
  } catch (e) {
    opsLog("warn", "AcademySeats", "grants_unavailable", { error: e instanceof Error ? e.name : "error" });
    return null;
  }
}

/** Alumnos distintos que ocupan plaza ahora. */
export async function occupiedSeats(exec: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }, now: number): Promise<Set<number>> {
  const [list] = (await exec.execute(sql`SELECT DISTINCT user_id FROM learning_enrollments WHERE status = 'active' AND source <> 'demo' AND (ends_at IS NULL OR ends_at > ${now}) FOR UPDATE`)) as unknown as [Array<{ user_id: number | string }>];
  return new Set(list.map((r) => Number(r.user_id)));
}

export const seatsFullMessage = (limit: number, used: number) =>
  `Tu academia tiene cupo para ${limit} alumnos activos y ya hay ${used}. Quienes tienen acceso lo conservan; para admitir más, amplía el cupo en «Suscripción › Módulos».`;
