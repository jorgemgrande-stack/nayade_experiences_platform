/**
 * Migración retenida 0119 (recuperación de pagos) para UNA empresa, tal como la lanza `backup-job payment-recovery`.
 *
 *  - Entorno obligatorio y contrastado con el real (`RAILWAY_ENVIRONMENT_NAME`). APLICAR existe en «live» y, en
 *    production, SOLO para la empresa del piloto (`big-elephant`); para cualquier otra se rechaza antes de abrir nada
 *    (simulación y estado, de solo lectura, sí se admiten).
 *  - La base a la que se conecta tiene que ser la registrada para esa empresa (servidor, nombre y sin compartir).
 *  - Dependencias: todo el carril normal (0106-0118 incluidas) aplicado y verificado; 0119 no arrastra nada más.
 *  - Ensayo de copia (`rehearseCopy`): copia la empresa y la restaura en una base NUEVA con la verificación profunda,
 *    sin conmutar ni migrar; la base restaurada se conserva para inspección.
 *  - Antes de aplicar: copia individual restaurada en una base desechable y comparada (preMigrationCopy).
 *  - Una sola ejecución a la vez (bloqueo en el registro), idempotente, con historial en `tenant_events`.
 *  - Ante cualquier inconsistencia (historial y tablas que no cuadran, huella distinta) se detiene sin tocar nada.
 */
import mysql from "mysql2/promise";
import { loadMigrations } from "../../../scripts/db/migrationLib";
import { expectedSchema, verifyTenantSchema } from "./schemaVerify";
import { MIGRATABLE } from "./tenantMigrations";
import type { PreMigrationCopy } from "./preMigrationCopy";
import type { RestoreReport } from "./backupRestore";
import { databaseNameFor } from "../provisioning/mysqlAdapters";
import type { SchemaApplier } from "../provisioning/ports";
import type { Actor, TenantRegistryService } from "../tenantRegistry/service";
import type { TenantRegistryReader } from "../tenantRegistry/store";

export const PAYMENT_RECOVERY_MIGRATION = "0119_payment_recovery";
export const PAYMENT_RECOVERY_TABLES = ["payment_notifications", "post_payment_effects"] as const;
/** Única empresa en la que se puede escribir (copiar, aplicar, activar) en production: piloto autorizado el 28/12. */
export const PAYMENT_RECOVERY_PRODUCTION_PILOT = "big-elephant";
const TENANT_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
const LOCK = "es_payment_recovery_migration";

export class PaymentRecoveryRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentRecoveryRefused";
  }
}

/** Entorno declarado = entorno real. Sin declararlo o sin poder comprobarlo, no se hace nada. */
export function requireEnvironment(declared: string | undefined, actual: string | undefined, opts: { writes: boolean; tenantId?: string }): string {
  if (declared !== "live" && declared !== "production") throw new PaymentRecoveryRefused("Falta --entorno live|production");
  if (actual !== declared) throw new PaymentRecoveryRefused(`El entorno declarado (${declared}) no es el de este servicio (${actual ?? "desconocido"})`);
  if (opts.writes && declared === "production" && opts.tenantId !== PAYMENT_RECOVERY_PRODUCTION_PILOT)
    throw new PaymentRecoveryRefused(`En production la recuperación de pagos solo se aplica y se activa en ${PAYMENT_RECOVERY_PRODUCTION_PILOT}; para las demás, solo simulación y estado`);
  return declared;
}

export function requireTenantId(id: string | undefined): string {
  if (!id || !TENANT_ID.test(id)) throw new PaymentRecoveryRefused("Indica UNA empresa (identificador exacto; nunca una lista ni «*»)");
  return id;
}

export interface PaymentRecoveryDeps {
  reader: TenantRegistryReader;
  registry: Pick<TenantRegistryService, "getActiveDsn" | "recordEvent">;
  migrationsDir: string;
  /** Aplicador SIN retenidas (dependencias) y con la 0119 (aplicación). */
  schema: { normal: SchemaApplier & { plan(dsn: string): Promise<string[]> }; held: SchemaApplier & { plan(dsn: string): Promise<string[]> } };
  /** URL de administración del servidor registrado para la empresa. */
  adminUrl(serverAlias: string): string;
}

async function query(dsn: string, sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const conn = await mysql.createConnection({ uri: dsn });
  try {
    return (await conn.query(sql, params))[0] as Array<Record<string, unknown>>;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export interface TargetIdentity {
  tenantId: string;
  dsn: string;
  database: string;
  serverAlias: string;
}

/** La base conectada es la registrada para ESTA empresa: mismo servidor, su nombre y sin compartir con ninguna otra. */
export async function verifyTargetIdentity(d: PaymentRecoveryDeps, tenantId: string): Promise<TargetIdentity> {
  const tenants = await d.reader.listTenants();
  const tenant = tenants.find((t) => t.id === tenantId);
  if (!tenant || !MIGRATABLE.has(tenant.status)) throw new PaymentRecoveryRefused("La empresa indicada no existe o no admite migraciones");
  const ref = await d.reader.getActiveDatabase(tenantId);
  const dsn = await d.registry.getActiveDsn(tenantId);
  if (!ref || !dsn) throw new PaymentRecoveryRefused("La empresa no tiene base de datos activa registrada");
  if (!ref.serverAlias) throw new PaymentRecoveryRefused("No consta en qué servidor está la base de la empresa");
  const database = decodeURIComponent(new URL(dsn).pathname.slice(1));
  const own = databaseNameFor(tenantId);
  if (database !== own && !new RegExp(`^${own}_r\\d{14}$`).test(database))
    throw new PaymentRecoveryRefused("El nombre de la base registrada no corresponde a esta empresa");
  const identity = "SELECT DATABASE() AS db, @@server_uuid AS uuid";
  const [mine] = await query(dsn, identity);
  const [server] = await query(d.adminUrl(ref.serverAlias), identity);
  if (mine.db !== database) throw new PaymentRecoveryRefused("La conexión no está en la base registrada");
  if (mine.uuid !== server.uuid) throw new PaymentRecoveryRefused("La conexión no llega al servidor registrado para la empresa");
  for (const other of tenants) {
    if (other.id === tenantId) continue;
    const otherDsn = await d.registry.getActiveDsn(other.id);
    const otherRef = otherDsn ? await d.reader.getActiveDatabase(other.id) : null;
    if (otherDsn && otherRef?.serverAlias === ref.serverAlias && decodeURIComponent(new URL(otherDsn).pathname.slice(1)) === database)
      throw new PaymentRecoveryRefused(`La base está registrada también para otra empresa (${other.id})`);
  }
  return { tenantId, dsn, database, serverAlias: ref.serverAlias };
}

export interface RecoverySchema {
  /** 0119 anotada en el historial de la empresa. */
  recorded: boolean;
  tables: Record<string, { present: boolean; rows: number }>;
  /** Diferencias con lo que declara la migración (de las tablas presentes) y huella del historial. */
  problems: string[];
  state: "pendiente" | "aplicada" | "inconsistente";
}

/** Índices únicos declarados (además de la clave primaria): su unicidad es lo que impide repetir avisos y efectos. */
function uniqueKeys(up: string): string[] {
  return up.match(/UNIQUE KEY `\w+`/g)?.map((s) => s.slice(12, -1)) ?? [];
}

/** SOLO LECTURA: estado de la 0119 en una base, comparado con el propio fichero SQL. */
export async function inspectRecoverySchema(dsn: string, migrationsDir: string): Promise<RecoverySchema> {
  const migration = loadMigrations(migrationsDir).migrations.find((m) => m.id === PAYMENT_RECOVERY_MIGRATION);
  if (!migration) throw new PaymentRecoveryRefused("La imagen no lleva la migración 0119");
  const expected = expectedSchema([migration]);
  const problems = expected.unrecognized.map((s) => `sin comprobar ${s}`);
  const history = await query(dsn, "SELECT checksum FROM __elephant_migrations WHERE id = ?", [PAYMENT_RECOVERY_MIGRATION]);
  const recorded = history.length > 0;
  if (recorded && history[0].checksum !== migration.checksum) problems.push("huella distinta en el historial");
  const unique = new Set(uniqueKeys(migration.up));
  const tables: RecoverySchema["tables"] = {};
  for (const name of PAYMENT_RECOVERY_TABLES) {
    const want = expected.tables.get(name)!;
    const info = await query(dsn, "SELECT ENGINE AS e, TABLE_COLLATION AS c FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [name]);
    if (!info.length) {
      tables[name] = { present: false, rows: 0 };
      continue;
    }
    tables[name] = { present: true, rows: Number((await query(dsn, `SELECT COUNT(*) AS n FROM \`${name}\``))[0].n) };
    if (info[0].e !== "InnoDB" || !String(info[0].c).startsWith("utf8mb4")) problems.push(`${name}: motor o codificación distintos (${info[0].e}, ${info[0].c})`);
    const cols = new Map(
      (await query(dsn, "SELECT COLUMN_NAME AS c, COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [name])).map((r) => [String(r.c), String(r.t).toLowerCase()]),
    );
    for (const [col, w] of Array.from(want.columns)) {
      const got = cols.get(col);
      if (!got) problems.push(`falta la columna ${name}.${col}`);
      else if (w.type && !got.startsWith(w.type)) problems.push(`${name}.${col} es ${got} y debía ser ${w.type}`);
    }
    for (const col of Array.from(cols.keys())) if (!want.columns.has(col)) problems.push(`columna no prevista: ${name}.${col}`);
    const idx = new Map(
      (await query(dsn, "SELECT INDEX_NAME AS i, NON_UNIQUE AS nu FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [name])).map((r) => [String(r.i), Number(r.nu)]),
    );
    for (const i of Array.from(want.indexes)) {
      if (!idx.has(i)) problems.push(`falta el índice ${name}.${i}`);
      else if ((i === "PRIMARY" || unique.has(i)) && idx.get(i) !== 0) problems.push(`el índice ${name}.${i} no es único`);
    }
  }
  const present = PAYMENT_RECOVERY_TABLES.filter((t) => tables[t].present);
  let state: RecoverySchema["state"];
  if (recorded) {
    for (const t of PAYMENT_RECOVERY_TABLES) if (!tables[t].present) problems.push(`consta aplicada y falta la tabla ${t}`);
    state = problems.length ? "inconsistente" : "aplicada";
  } else {
    // Sin historial solo se admite lo que deja una aplicación cortada: tablas idénticas a las declaradas y vacías
    for (const t of present) if (tables[t].rows) problems.push(`${t} tiene filas y la 0119 no consta en el historial`);
    state = problems.length ? "inconsistente" : "pendiente";
  }
  return { recorded, tables, problems, state };
}

export interface Preflight {
  target: TargetIdentity;
  schema: RecoverySchema;
  /** Lo que aplicaría la ejecución (vacío si ya está). */
  pending: string[];
  problems: string[];
}

/** Todas las comprobaciones previas, sin escribir nada. Es la simulación. */
export async function preflight(d: PaymentRecoveryDeps, tenantId: string): Promise<Preflight> {
  const target = await verifyTargetIdentity(d, tenantId);
  const problems: string[] = [];
  const others = (await d.schema.normal.plan(target.dsn)).map((id) => `dependencia sin aplicar: ${id}`);
  problems.push(...others);
  // Desde 0106: huella, tablas, columnas, índices y restricciones de las dependencias
  if (!others.length) problems.push(...(await verifyTenantSchema(target.dsn, d.migrationsDir)).problems.filter((p) => !PAYMENT_RECOVERY_TABLES.some((t) => p.includes(t)) && !p.includes(PAYMENT_RECOVERY_MIGRATION)));
  const schema = await inspectRecoverySchema(target.dsn, d.migrationsDir);
  problems.push(...schema.problems);
  const pending = await d.schema.held.plan(target.dsn);
  if (!problems.length && pending.length && pending.join() !== PAYMENT_RECOVERY_MIGRATION)
    problems.push(`la ejecución aplicaría algo más que la 0119: ${pending.join(", ")}`);
  return { target, schema, pending, problems };
}

/** Sostiene el bloqueo de la 0119 (una ejecución a la vez) mientras dura `work`. */
async function withLock<T>(lockConnection: () => Promise<{ query(sql: string): Promise<unknown>; release(): void }>, work: () => Promise<T>): Promise<T> {
  const lock = await lockConnection();
  try {
    const [rows] = (await lock.query(`SELECT GET_LOCK('${LOCK}', 0) AS got`)) as [Array<{ got: number }>, unknown];
    if (Number(rows[0]?.got) !== 1) throw new PaymentRecoveryRefused("Ya hay otra ejecución de la 0119 en curso: no se hace nada");
    return await work();
  } finally {
    await lock.query(`SELECT RELEASE_LOCK('${LOCK}')`).catch(() => undefined);
    lock.release();
  }
}

export interface CopyRehearsal {
  /** Base original (sigue siendo la activa). */
  database: string;
  copy: PreMigrationCopy;
  /** Restauración de esa copia en una base nueva: verificación profunda, aislamiento, tiempos y espacio. */
  restore: RestoreReport;
  ok: boolean;
  problems: string[];
  durationMs: { copy: number; restore: number; total: number };
}

/**
 * Acredita copia y restauración de UNA empresa antes de migrarla. No migra ni conmuta; la base restaurada se conserva.
 */
export async function rehearseCopy(
  d: PaymentRecoveryDeps & {
    lockConnection(): Promise<{ query(sql: string): Promise<unknown>; release(): void }>;
    takeCopy(target: TargetIdentity): Promise<PreMigrationCopy>;
    /** Restaura la copia en una base nueva SIN conmutar. */
    restoreCopy(target: TargetIdentity, copy: PreMigrationCopy): Promise<RestoreReport>;
  },
  input: { tenantId: string; environment: string | undefined; actualEnvironment: string | undefined; actor: Actor },
): Promise<CopyRehearsal> {
  const environment = requireEnvironment(input.environment, input.actualEnvironment, { writes: true, tenantId: input.tenantId });
  const tenantId = requireTenantId(input.tenantId);
  return withLock(d.lockConnection, async () => {
    const audit = (action: string, details: Record<string, unknown>) =>
      d.registry.recordEvent(tenantId, input.actor, `payment_recovery.${action}`, { environment, ...details });
    let copyId: string | null = null;
    try {
      const target = await verifyTargetIdentity(d, tenantId);
      await audit("copy_rehearsal_started", { database: target.database });
      const t0 = Date.now();
      const copy = await d.takeCopy(target);
      copyId = copy.copyId;
      const t1 = Date.now();
      const restore = await d.restoreCopy(target, copy);
      const t2 = Date.now();
      const problems = [...restore.verification.problems];
      if (restore.switched || restore.database === target.database) problems.push("la restauración no quedó en una base nueva sin conmutar");
      if ((await verifyTargetIdentity(d, tenantId)).database !== target.database) problems.push("la base activa de la empresa ha cambiado");
      const ok = restore.verification.ok && !problems.length;
      await audit(ok ? "copy_rehearsal_verified" : "copy_rehearsal_failed", { copyId, restoredDatabase: restore.database, problems: problems.slice(0, 3) });
      return { database: target.database, copy, restore, ok, problems, durationMs: { copy: t1 - t0, restore: t2 - t1, total: t2 - t0 } };
    } catch (e) {
      await audit("copy_rehearsal_failed", { copyId, error: (e instanceof Error ? e.message : "error").slice(0, 200) }).catch(() => undefined);
      throw e;
    }
  });
}

export type ApplyResult = { outcome: "ya_aplicada" | "aplicada"; database: string; copyId: string | null; schema: RecoverySchema };

export async function applyPaymentRecovery(
  d: PaymentRecoveryDeps & {
    /** Conexión dedicada al registro: sostiene el bloqueo mientras dura la ejecución. */
    lockConnection(): Promise<{ query(sql: string): Promise<unknown>; release(): void }>;
    /** Copia individual restaurada y comparada; si lanza, no se migra. */
    takeCopy(target: TargetIdentity): Promise<PreMigrationCopy>;
  },
  input: { tenantId: string; environment: string | undefined; actualEnvironment: string | undefined; actor: Actor },
): Promise<ApplyResult> {
  // La guarda de entorno va antes que cualquier conexión
  const environment = requireEnvironment(input.environment, input.actualEnvironment, { writes: true, tenantId: input.tenantId });
  const tenantId = requireTenantId(input.tenantId);
  const lock = await d.lockConnection();
  try {
    const [rows] = (await lock.query(`SELECT GET_LOCK('${LOCK}', 0) AS got`)) as [Array<{ got: number }>, unknown];
    if (Number(rows[0]?.got) !== 1) throw new PaymentRecoveryRefused("Ya hay otra ejecución de la 0119 en curso: no se hace nada");
    const audit = (action: string, details: Record<string, unknown>) =>
      d.registry.recordEvent(tenantId, input.actor, `payment_recovery.${action}`, { migration: PAYMENT_RECOVERY_MIGRATION, environment, ...details });
    let copyId: string | null = null;
    try {
      const pre = await preflight(d, tenantId);
      if (pre.problems.length) throw new PaymentRecoveryRefused(`Inconsistencias, no se aplica: ${pre.problems.slice(0, 5).join("; ")}`);
      const database = pre.target.database;
      if (pre.schema.state === "aplicada") {
        await audit("migration_noop", { database });
        return { outcome: "ya_aplicada", database, copyId: null, schema: pre.schema };
      }
      await audit("migration_started", { database });
      copyId = (await d.takeCopy(pre.target)).copyId;
      // Entre la simulación y la copia nada puede haber cambiado lo que se va a aplicar
      const pending = await d.schema.held.plan(pre.target.dsn);
      if (pending.join() !== PAYMENT_RECOVERY_MIGRATION) throw new PaymentRecoveryRefused(`El plan cambió durante la copia: ${pending.join(", ") || "nada pendiente"}`);
      await d.schema.held.apply(pre.target.dsn);
      const schema = await inspectRecoverySchema(pre.target.dsn, d.migrationsDir);
      const after = (await verifyTenantSchema(pre.target.dsn, d.migrationsDir, { includeHeld: [PAYMENT_RECOVERY_MIGRATION] })).problems;
      if (schema.state !== "aplicada" || after.length) throw new Error(`Verificación posterior: ${[...schema.problems, ...after].slice(0, 5).join("; ") || schema.state}`);
      await audit("migration_applied", { database, copyId });
      return { outcome: "aplicada", database, copyId, schema };
    } catch (e) {
      await audit("migration_failed", { copyId, error: (e instanceof Error ? e.message : "error").slice(0, 200) }).catch(() => undefined);
      throw e;
    }
  } finally {
    await lock.query(`SELECT RELEASE_LOCK('${LOCK}')`).catch(() => undefined);
    lock.release();
  }
}

/** SOLO LECTURA: esquema, registros pendientes e historial de la empresa. */
export async function paymentRecoveryStatus(d: PaymentRecoveryDeps & { events(tenantId: string): Promise<Array<{ action: string }>> }, tenantId: string) {
  const target = await verifyTargetIdentity(d, tenantId);
  const schema = await inspectRecoverySchema(target.dsn, d.migrationsDir);
  const byStatus = async (table: string) =>
    schema.tables[table].present
      ? Object.fromEntries((await query(target.dsn, `SELECT status AS s, COUNT(*) AS n FROM \`${table}\` GROUP BY status`)).map((r) => [String(r.s), Number(r.n)]))
      : null;
  return {
    database: target.database,
    state: schema.state,
    complete: schema.state === "aplicada",
    problems: schema.problems,
    notifications: await byStatus("payment_notifications"),
    effects: await byStatus("post_payment_effects"),
    history: (await d.events(tenantId)).filter((e) => e.action.startsWith("payment_recovery.")),
  };
}
