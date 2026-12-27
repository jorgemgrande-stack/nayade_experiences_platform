/**
 * Migraciones del registro aplicadas DESPUÉS del arranque del plano de control.
 *
 * El plano de control decide al arrancar qué capacidades monta según las tablas del registro que existen. En LIVE el servicio
 * se despliega de forma nativa y la migración se aplica minutos después (copia → `registry apply`), así que podía arrancar
 * sin una tabla recién añadida y dejar la función apagada hasta un reinicio manual.
 *
 * Esto vigila SOLO las tablas que faltaban al arrancar y, en cuanto aparece alguna, termina el proceso con código ≠ 0 para
 * que Railway lo reinicie (política ON_FAILURE) y las funciones se monten solas. Es acotado y no repite:
 *  - Si al arrancar no falta ninguna tabla (producción: migra ANTES de desplegar) no se programa nada.
 *  - Tras el reinicio la instantánea ya no contiene la tabla, de modo que no hay bucle.
 *  - Solo lee (`SELECT 1 … LIMIT 0`); nunca escribe ni migra.
 */
export interface MigrationProbe {
  query(sql: string): Promise<unknown>;
}

/** Tablas del registro que habilitan funciones del plano de control (una por migración que añade una función). */
export const REGISTRY_FEATURE_TABLES = [
  "backup_inventory", // 0010
  "tenant_capabilities", // 0008
  "tenant_entitlement_limits", // 0013
  "erm_cost_model", // 0014
  "erm_shared_cost_months",
  "tenant_courtesy_grants", // 0020
  "tenant_license_class", // 0021 (Mi Big Elephant)
  "tenant_payment_accounts",
  "tenant_quota_exceptions",
  "tenant_sites",
  "connect_requests", // 0026 (solicitudes de Elephant Connect)
] as const;

export async function missingTables(db: MigrationProbe, tables: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const t of tables) {
    if (!/^[a-z0-9_]+$/.test(t)) throw new Error("nombre de tabla no válido");
    if (!(await db.query(`SELECT 1 FROM ${t} LIMIT 0`).then(() => true, () => false))) out.push(t);
  }
  return out;
}

export interface LateMigrationWatch {
  /** Una pasada: devuelve las tablas que han aparecido desde la instantánea (y dispara onAppeared si hay alguna). */
  check(): Promise<string[]>;
  stop(): void;
}

export function watchLateMigrations(o: {
  db: MigrationProbe;
  /** Tablas que faltaban al arrancar. Vacío: no se vigila nada. */
  missingAtStart: readonly string[];
  intervalMs?: number;
  onAppeared: (appeared: string[]) => void;
  log?: (line: string) => void;
}): LateMigrationWatch {
  let pending = [...o.missingAtStart];
  let fired = false;
  const check = async (): Promise<string[]> => {
    if (fired || pending.length === 0) return [];
    const still = await missingTables(o.db, pending).catch(() => pending);
    const appeared = pending.filter((t) => !still.includes(t));
    pending = still;
    if (appeared.length > 0) {
      fired = true;
      o.onAppeared(appeared);
    }
    return appeared;
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  if (pending.length > 0) {
    timer = setInterval(() => void check().catch(() => undefined), o.intervalMs ?? 30_000);
    timer.unref?.();
    o.log?.(JSON.stringify({ ctx: "LateMigrations", watching: pending }));
  }
  return { check, stop: () => timer && clearInterval(timer) };
}
