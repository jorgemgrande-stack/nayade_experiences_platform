/**
 * Elephant Academy · siembra CONTROLADA del permiso `learning.manage` en el catálogo RBAC (`rbac_permissions`).
 *
 * Solo define el permiso (una fila, INSERT IGNORE: idempotente). NO lo asigna a ningún rol ni usuario (no toca `rbac_role_permissions`
 * ni `rbac_user_roles`) y no cambia el efecto de nadie: el administrador ya escribe por semántica implícita (server/learningAccess.ts).
 *
 * Importante: las tablas `rbac_*` NO existen en las bases de las empresas ni en production A PROPÓSITO (KNOWN_ABSENT_TABLES). En una base sin
 * ellas la siembra no hace nada (estado `tables_absent`), nunca las crea. Por eso NO es una migración de `db/migrations/` (fallaría en
 * las bases de empresa): se aplica a mano, solo donde existan, con `scripts/seed-learning-manage-permission.ts` (simulación por defecto).
 */
import { RBAC_TABLES } from "./rbacAvailability";

export const LEARNING_MANAGE_KEY = "learning.manage";
const DEF = { module: "learning", action: "manage", description: "Gestionar cursos, matrículas y recursos de formación" } as const;

export type SeedExecutor = { query: (sql: string, params?: unknown[]) => Promise<[unknown, unknown?]> };
export type SeedPlan = { state: "tables_absent" | "already_present" | "to_insert"; missingTables: string[] };

/** Solo lectura. */
export async function planLearningManageSeed(db: SeedExecutor): Promise<SeedPlan> {
  const [t] = (await db.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (?)", [[...RBAC_TABLES]])) as [Array<{ t: string }>];
  const have = new Set(t.map((r) => String(r.t).toLowerCase()));
  const missingTables = RBAC_TABLES.filter((x) => !have.has(x));
  if (missingTables.length) return { state: "tables_absent", missingTables };
  const [rows] = (await db.query("SELECT COUNT(*) AS n FROM rbac_permissions WHERE `key` = ?", [LEARNING_MANAGE_KEY])) as [Array<{ n: number | string }>];
  return { state: Number(rows[0]?.n ?? 0) > 0 ? "already_present" : "to_insert", missingTables: [] };
}

/** Escribe como mucho UNA fila en `rbac_permissions`. Nunca crea tablas ni asigna el permiso. */
export async function applyLearningManageSeed(db: SeedExecutor): Promise<SeedPlan & { inserted: boolean }> {
  const plan = await planLearningManageSeed(db);
  if (plan.state !== "to_insert") return { ...plan, inserted: false };
  await db.query("INSERT IGNORE INTO `rbac_permissions` (`key`, `module`, `action`, `description`) VALUES (?, ?, ?, ?)", [LEARNING_MANAGE_KEY, DEF.module, DEF.action, DEF.description]);
  return { ...plan, inserted: true };
}
