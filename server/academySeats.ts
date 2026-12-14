/**
 * Cupo de alumnos de Elephant Academy en el Core (empresa en curso). Ver shared/academyTiers.ts.
 *
 *  - Se aplica a las altas MANUALES (matricular, reactivar, prorrogar una vencida). Quien ya tiene plaza la conserva
 *    siempre, y las matrículas de una compra ya pagada nunca se niegan: si llenan o superan el cupo, se avisa por
 *    correo al administrador para que lo amplíe.
 *  - Solo en modo `multi`. Si las licencias no se pueden leer, no se bloquea.
 */
import { sql } from "drizzle-orm";
import { notifyOwner } from "./adapters/notification";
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

/** Aviso al administrador cuando una compra pagada ocupa la última plaza o supera el cupo. Nunca detiene la concesión. */
export function warnSeats(limit: number, used: number): void {
  const over = used > limit;
  if (over) opsLog("warn", "AcademySeats", "paid_over_limit", { limit, used });
  void notifyOwner({
    title: over ? "Academy: cupo de alumnos superado" : "Academy: cupo de alumnos completo",
    content: `Tu academia tiene cupo para ${limit} alumnos activos y ya hay ${used}. Todos conservan su acceso, también quien acaba de pagar. Para dar de alta a más alumnos, amplía el cupo en «Suscripción › Módulos».`,
  }).catch((e) => opsLog("warn", "AcademySeats", "notice_failed", { error: e instanceof Error ? e.name : "error" }));
}
