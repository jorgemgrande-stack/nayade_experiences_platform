/**
 * Aplicación de migraciones de empresas tal como la lanza `backup-job migrate-tenants`:
 *
 *  - Se niega a aplicar sin elegir UNA empresa (`only`), que es el piloto de esa ejecución. Sin elegirla solo
 *    pasa si no hay nada pendiente en ninguna (las publicaciones siguen funcionando cuando no hay que migrar).
 *  - Antes de tocar una empresa con pendientes: copia individual restaurada y comprobada (preMigrationCopy).
 *    Si la copia falla, no se migra.
 *  - Después: verificación del esquema (schemaVerify) desde 0106, incluida cualquier migración posterior.
 *  - Una migración retenida (`-- held:`) solo entra nombrándola (`includeHeld`) y con UNA empresa, también en pruebas.
 *  - La aplicación en bloque (canario genérico) solo existe en el entorno de pruebas «live», y también copia.
 */
import { migrateAllTenants, MIGRATABLE, type MigrationDeps, type TenantMigrationResult } from "./tenantMigrations";
import type { PreMigrationCopy } from "./preMigrationCopy";

export class MigrationSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationSelectionError";
  }
}

export async function migrateTenantsSafely(
  d: MigrationDeps & Required<Pick<MigrationDeps, "beforeApply" | "afterApply">>,
  opts: { apply?: boolean; only?: string[]; testEnvironmentBulk?: boolean; environmentName?: string; includeHeld?: string[] },
): Promise<TenantMigrationResult[]> {
  if (opts.includeHeld?.length && opts.only?.length !== 1) throw new MigrationSelectionError("Una migración retenida solo se pide para UNA empresa (--only)");
  if (!opts.apply) return migrateAllTenants(d, { only: opts.only });

  if (opts.testEnvironmentBulk) {
    if (opts.environmentName !== "live") throw new MigrationSelectionError("La aplicación en bloque solo existe en el entorno de pruebas «live»: elige UNA empresa (--only)");
    return migrateAllTenants(d, { apply: true, only: opts.only });
  }

  if (opts.only?.length) {
    if (opts.only.length !== 1) throw new MigrationSelectionError("Se migra UNA empresa por ejecución: indica solo una en --only");
    const t = (await d.reader.listTenants()).find((x) => x.id === opts.only![0]);
    if (!t || !MIGRATABLE.has(t.status)) throw new MigrationSelectionError("La empresa indicada no existe o no admite migraciones");
    return migrateAllTenants(d, { apply: true, only: opts.only });
  }

  const plan = await migrateAllTenants(d, {});
  if (plan.every((r) => r.outcome === "up_to_date" || r.outcome === "skipped")) return plan;
  const pending = plan.filter((r) => r.outcome !== "up_to_date").map((r) => r.tenantId);
  throw new MigrationSelectionError(`Sin empresa piloto no se aplica nada. Con pendientes o sin poder comprobar: ${pending.join(", ")}. Indica UNA en --only`);
}

export type { PreMigrationCopy };
