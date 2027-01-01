/**
 * Migración retenida 0121 (uso del contenido de Elephant Knowledge) para UNA empresa, tal como la lanza
 * `backup-job knowledge-usage`. Operación propia y estrecha: no admite otra migración ni generaliza la de pagos.
 *
 *  - Entorno obligatorio y contrastado con el real. En production, SOLO `big-elephant` (también la lectura); en «live»,
 *    cualquier empresa (ensayo).
 *  - La base tiene que ser la registrada para esa empresa (verifyTargetIdentity).
 *  - copia: copia individual restaurada y comparada (preMigrationCopy), anotada en el historial de la empresa.
 *  - aplicar: SOLO con una de esas copias (de esa empresa, esa base y ese entorno, reciente y posterior al último
 *    cambio) y solo si lo único que entraría es la 0121. Después verifica el esquema.
 *  - revertir: copia comprobada primero, ejecuta 0121_knowledge_usage.down.sql y quita su anotación. Completa también
 *    una aplicación o una reversión cortadas.
 *  - Toda escritura lleva operador (`gh:<ejecución>:<usuario>`) y queda en `tenant_events` (`knowledge_usage.*`).
 */
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements, type Migration } from "../../../scripts/db/migrationLib";
import { verifyTargetIdentity, type PaymentRecoveryDeps, type TargetIdentity } from "./paymentRecoveryOps";
import { verifyTenantSchema } from "./schemaVerify";
import { COPY_ID_RE, type PreMigrationCopy } from "./preMigrationCopy";
import type { Actor } from "../tenantRegistry/service";
import type { TenantEvent } from "../tenantRegistry/contract";

export const KNOWLEDGE_USAGE_MIGRATION = "0121_knowledge_usage";
/** Única empresa admitida en production. */
export const KNOWLEDGE_USAGE_PRODUCTION_TENANT = "big-elephant";
/** Una copia más antigua ya no vale para aplicar: se toma otra. */
export const KNOWLEDGE_USAGE_COPY_MAX_AGE_MS = 24 * 3_600_000;
const TENANT_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
const OPERATOR = /^gh:\d{1,20}:[A-Za-z0-9-]{1,39}$/;
const LOCK = "es_knowledge_usage_migration";
const LEDGER = "__elephant_migrations";

export class KnowledgeUsageRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeUsageRefused";
  }
}

/** Se comprueba antes de abrir ninguna conexión. */
export function requireKnowledgeUsageScope(declared: string | undefined, actual: string | undefined, tenantId: string | undefined): { environment: string; tenantId: string } {
  if (declared !== "live" && declared !== "production") throw new KnowledgeUsageRefused("Falta --entorno live|production");
  if (actual !== declared) throw new KnowledgeUsageRefused(`El entorno declarado (${declared}) no es el de este servicio (${actual ?? "desconocido"})`);
  if (!tenantId || !TENANT_ID.test(tenantId)) throw new KnowledgeUsageRefused("Indica UNA empresa (identificador exacto; nunca una lista ni «*»)");
  if (declared === "production" && tenantId !== KNOWLEDGE_USAGE_PRODUCTION_TENANT)
    throw new KnowledgeUsageRefused(`En production la 0121 solo se trata en ${KNOWLEDGE_USAGE_PRODUCTION_TENANT}`);
  return { environment: declared, tenantId };
}

export function requireOperator(actor: Actor): Actor {
  if (actor.type !== "operator" || !OPERATOR.test(actor.id)) throw new KnowledgeUsageRefused("Falta --actor gh:<ejecución>:<usuario>: toda escritura lleva operador");
  return actor;
}

export interface KnowledgeUsageDeps extends PaymentRecoveryDeps {
  /** Historial de la empresa en el registro. */
  events(tenantId: string): Promise<Array<Pick<TenantEvent, "id" | "at" | "action" | "details">>>;
  now?: () => number;
}

export interface KnowledgeUsageWriteDeps extends KnowledgeUsageDeps {
  /** Conexión dedicada al registro: sostiene el bloqueo mientras dura la ejecución. */
  lockConnection(): Promise<{ query(sql: string): Promise<unknown>; release(): void }>;
  /** Copia individual restaurada y comparada; si lanza, no se toca la base. */
  takeCopy(target: TargetIdentity): Promise<PreMigrationCopy>;
}

export interface KnowledgeUsageRun {
  tenantId: string;
  environment: string | undefined;
  actualEnvironment: string | undefined;
  actor: Actor;
}

async function query(dsn: string, sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const conn = await mysql.createConnection({ uri: dsn });
  try {
    return (await conn.query(sql, params))[0] as Array<Record<string, unknown>>;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

function migrationOf(migrationsDir: string): Migration & { down: string } {
  const m = loadMigrations(migrationsDir).migrations.find((x) => x.id === KNOWLEDGE_USAGE_MIGRATION);
  if (!m?.down || !m.held) throw new KnowledgeUsageRefused("La imagen no lleva la migración 0121 retenida con su reversión");
  return m as Migration & { down: string };
}

export interface KnowledgeUsageSchema {
  /** 0121 anotada en el historial de la empresa. */
  recorded: boolean;
  column: boolean;
  /** «a_medias_*»: se cortó entre el cambio de la tabla y su anotación; lo resuelve `revertir`. */
  state: "pendiente" | "aplicada" | "a_medias_aplicacion" | "a_medias_reversion" | "inconsistente";
  /** Entradas por uso (null sin la columna): lo que deja de distinguirse al revertir. */
  uses: Record<string, number> | null;
  problems: string[];
}

/** SOLO LECTURA. */
export async function inspectKnowledgeUsageSchema(dsn: string, migrationsDir: string): Promise<KnowledgeUsageSchema> {
  const migration = migrationOf(migrationsDir);
  const history = await query(dsn, `SELECT checksum FROM ${LEDGER} WHERE id = ?`, [KNOWLEDGE_USAGE_MIGRATION]);
  const recorded = history.length > 0;
  const columns = await query(dsn, "SELECT COLUMN_NAME AS c, COLUMN_TYPE AS t, IS_NULLABLE AS n, COLUMN_DEFAULT AS d FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'knowledge_entries'");
  const col = columns.find((r) => r.c === "usage_class");
  const problems: string[] = [];
  if (!columns.length) problems.push("falta la tabla knowledge_entries");
  if (recorded && history[0].checksum !== migration.checksum) problems.push("huella distinta en el historial");
  if (col && (String(col.t).toLowerCase() !== "varchar(16)" || col.n !== "NO" || col.d !== "information"))
    problems.push("knowledge_entries.usage_class no es como la declara la 0121");
  const uses = col
    ? Object.fromEntries((await query(dsn, "SELECT usage_class AS u, COUNT(*) AS n FROM knowledge_entries GROUP BY usage_class")).map((r) => [String(r.u), Number(r.n)]))
    : null;
  const state = problems.length ? "inconsistente" : recorded ? (col ? "aplicada" : "a_medias_reversion") : col ? "a_medias_aplicacion" : "pendiente";
  return { recorded, column: !!col, state, uses, problems };
}

export interface KnowledgeUsagePreflight {
  target: TargetIdentity;
  schema: KnowledgeUsageSchema;
  /** Lo que aplicaría `aplicar` (vacío si ya está). */
  pending: string[];
  problems: string[];
}

/** Todas las comprobaciones previas a aplicar, sin escribir nada. Es la simulación. */
export async function preflightKnowledgeUsage(d: KnowledgeUsageDeps, tenantId: string): Promise<KnowledgeUsagePreflight> {
  const target = await verifyTargetIdentity(d, tenantId);
  const problems = (await d.schema.normal.plan(target.dsn)).map((id) => `dependencia sin aplicar: ${id}`);
  if (!problems.length) problems.push(...(await verifyTenantSchema(target.dsn, d.migrationsDir)).problems);
  const schema = await inspectKnowledgeUsageSchema(target.dsn, d.migrationsDir);
  problems.push(...schema.problems);
  if (schema.state.startsWith("a_medias")) problems.push(`quedó a medias (${schema.state}): ejecuta «revertir» antes de volver a aplicar`);
  const pending = await d.schema.held.plan(target.dsn);
  const expected = schema.state === "aplicada" ? "" : KNOWLEDGE_USAGE_MIGRATION;
  if (!problems.length && pending.join() !== expected) problems.push(`la ejecución aplicaría algo distinto de la 0121: ${pending.join(", ") || "nada"}`);
  return { target, schema, pending, problems };
}

export async function knowledgeUsageStatus(d: KnowledgeUsageDeps, tenantId: string) {
  const target = await verifyTargetIdentity(d, tenantId);
  const schema = await inspectKnowledgeUsageSchema(target.dsn, d.migrationsDir);
  return {
    database: target.database,
    state: schema.state,
    uses: schema.uses,
    problems: schema.problems,
    history: (await d.events(tenantId)).filter((e) => e.action.startsWith("knowledge_usage.")),
  };
}

/** Una escritura a la vez; toda ejecución que falla queda anotada. */
async function writing<T>(
  d: KnowledgeUsageWriteDeps,
  input: KnowledgeUsageRun,
  operation: string,
  work: (ctx: { tenantId: string; environment: string; audit(action: string, details: Record<string, unknown>): Promise<void> }) => Promise<T>,
): Promise<T> {
  // Guardas antes que cualquier conexión
  const { environment, tenantId } = requireKnowledgeUsageScope(input.environment, input.actualEnvironment, input.tenantId);
  const actor = requireOperator(input.actor);
  const lock = await d.lockConnection();
  try {
    const [rows] = (await lock.query(`SELECT GET_LOCK('${LOCK}', 0) AS got`)) as [Array<{ got: number }>, unknown];
    if (Number(rows[0]?.got) !== 1) throw new KnowledgeUsageRefused("Ya hay otra ejecución de la 0121 en curso: no se hace nada");
    const audit = (action: string, details: Record<string, unknown>) =>
      d.registry.recordEvent(tenantId, actor, `knowledge_usage.${action}`, { migration: KNOWLEDGE_USAGE_MIGRATION, environment, ...details });
    try {
      return await work({ tenantId, environment, audit });
    } catch (e) {
      await audit(`${operation}_failed`, { error: (e instanceof Error ? e.message : "error").slice(0, 200) }).catch(() => undefined);
      throw e;
    }
  } finally {
    await lock.query(`SELECT RELEASE_LOCK('${LOCK}')`).catch(() => undefined);
    lock.release();
  }
}

export async function copyForKnowledgeUsage(d: KnowledgeUsageWriteDeps, input: KnowledgeUsageRun): Promise<{ database: string; copy: PreMigrationCopy }> {
  return writing(d, input, "copy", async ({ tenantId, audit }) => {
    const target = await verifyTargetIdentity(d, tenantId);
    await audit("copy_started", { database: target.database });
    const copy = await d.takeCopy(target);
    await audit("copy_verified", { database: target.database, copyId: copy.copyId, tables: copy.tables, rows: copy.rows });
    return { database: target.database, copy };
  });
}

/** La copia indicada tiene que ser una verificada por `copia` para esta empresa, base y entorno, y seguir vigente. */
export async function requireVerifiedCopy(
  d: KnowledgeUsageDeps & { copies(tenantId: string): Promise<Array<{ copyId: string; verified: boolean }>> },
  o: { tenantId: string; environment: string; database: string; copyId: string | undefined },
): Promise<string> {
  const copyId = o.copyId;
  if (!copyId || !COPY_ID_RE.test(copyId)) throw new KnowledgeUsageRefused("Indica la copia verificada (--copia <identificador> que dio «copia»)");
  const events = await d.events(o.tenantId);
  const taken = events.find(
    (e) => e.action === "knowledge_usage.copy_verified" && e.details?.copyId === copyId && e.details?.database === o.database && e.details?.environment === o.environment,
  );
  if (!taken) throw new KnowledgeUsageRefused("Esa copia no consta como verificada para esta empresa, base y entorno: ejecuta «copia»");
  if (events.some((e) => e.id > taken.id && (e.action === "knowledge_usage.migration_applied" || e.action === "knowledge_usage.revert_started")))
    throw new KnowledgeUsageRefused("La base cambió después de esa copia: toma otra con «copia»");
  if ((d.now ?? Date.now)() - new Date(taken.at).getTime() > KNOWLEDGE_USAGE_COPY_MAX_AGE_MS) throw new KnowledgeUsageRefused("La copia tiene más de 24 horas: toma otra con «copia»");
  if (!(await d.copies(o.tenantId)).some((c) => c.copyId === copyId && c.verified)) throw new KnowledgeUsageRefused("La copia no está en el almacenamiento con su comprobación");
  return copyId;
}

export type KnowledgeUsageApplyResult = { outcome: "ya_aplicada" | "aplicada"; database: string; copyId: string | null };

export async function applyKnowledgeUsage(
  d: KnowledgeUsageWriteDeps & { copies(tenantId: string): Promise<Array<{ copyId: string; verified: boolean }>> },
  input: KnowledgeUsageRun & { copyId: string | undefined },
): Promise<KnowledgeUsageApplyResult> {
  return writing(d, input, "migration", async ({ tenantId, environment, audit }) => {
    const pre = await preflightKnowledgeUsage(d, tenantId);
    if (pre.problems.length) throw new KnowledgeUsageRefused(`Inconsistencias, no se aplica: ${pre.problems.slice(0, 5).join("; ")}`);
    const { database, dsn } = pre.target;
    if (pre.schema.state === "aplicada") {
      await audit("migration_noop", { database });
      return { outcome: "ya_aplicada", database, copyId: null };
    }
    const copyId = await requireVerifiedCopy(d, { tenantId, environment, database, copyId: input.copyId });
    await audit("migration_started", { database, copyId });
    const pending = await d.schema.held.plan(dsn);
    if (pending.join() !== KNOWLEDGE_USAGE_MIGRATION) throw new KnowledgeUsageRefused(`El plan cambió: ${pending.join(", ") || "nada pendiente"}`);
    await d.schema.held.apply(dsn);
    const schema = await inspectKnowledgeUsageSchema(dsn, d.migrationsDir);
    const after = (await verifyTenantSchema(dsn, d.migrationsDir, { includeHeld: [KNOWLEDGE_USAGE_MIGRATION] })).problems;
    if (schema.state !== "aplicada" || after.length) throw new Error(`Verificación posterior: ${[...schema.problems, ...after].slice(0, 5).join("; ") || schema.state}`);
    await audit("migration_applied", { database, copyId });
    return { outcome: "aplicada", database, copyId };
  });
}

export type KnowledgeUsageRevertResult = { outcome: "no_aplicada" | "revertida"; database: string; copyId: string | null; usesBefore: Record<string, number> | null };

export async function revertKnowledgeUsage(d: KnowledgeUsageWriteDeps, input: KnowledgeUsageRun): Promise<KnowledgeUsageRevertResult> {
  return writing(d, input, "revert", async ({ tenantId, audit }) => {
    const migration = migrationOf(d.migrationsDir);
    const target = await verifyTargetIdentity(d, tenantId);
    const { database, dsn } = target;
    const before = await inspectKnowledgeUsageSchema(dsn, d.migrationsDir);
    if (before.state === "inconsistente") throw new KnowledgeUsageRefused(`Inconsistencias, no se revierte: ${before.problems.join("; ")}`);
    if (before.state === "pendiente") {
      await audit("revert_noop", { database });
      return { outcome: "no_aplicada", database, copyId: null, usesBefore: null };
    }
    const problemsBefore = new Set((await verifyTenantSchema(dsn, d.migrationsDir)).problems);
    await audit("revert_started", { database, state: before.state, uses: before.uses });
    const copyId = (await d.takeCopy(target)).copyId;
    const now = await inspectKnowledgeUsageSchema(dsn, d.migrationsDir);
    if (now.state !== before.state) throw new KnowledgeUsageRefused(`El esquema cambió durante la copia (${before.state} → ${now.state})`);
    // Como `migrate.ts down`: las sentencias del .down.sql y después se quita la anotación. Cada paso es repetible desde su estado
    if (now.column) for (const stmt of splitStatements(migration.down)) await query(dsn, stmt);
    await query(dsn, `DELETE FROM ${LEDGER} WHERE id = ?`, [KNOWLEDGE_USAGE_MIGRATION]);
    const schema = await inspectKnowledgeUsageSchema(dsn, d.migrationsDir);
    const added = (await verifyTenantSchema(dsn, d.migrationsDir)).problems.filter((p) => !problemsBefore.has(p));
    if (schema.state !== "pendiente" || added.length) throw new Error(`Verificación posterior: ${[...schema.problems, ...added].slice(0, 5).join("; ") || schema.state}`);
    await audit("reverted", { database, copyId });
    return { outcome: "revertida", database, copyId, usesBefore: before.uses };
  });
}
