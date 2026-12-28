/**
 * Copia individual de UNA empresa justo antes de migrarla (copia «previa a migración»).
 *
 *  - Va a `pre-migration/<empresa>/<copia>.sql.gz.enc` + manifiesto firmado, FUERA del inventario y de las
 *    carpetas del trabajo programado: la retención (que solo borra filas del inventario) no puede podarla,
 *    tampoco la de una imagen de `backup-job` anterior a este código. Nunca se borra sola.
 *  - No vale sin restauración comprobada: se restaura en una base desechable del mismo servidor, se comparan
 *    filas, CHECKSUM TABLE, triggers, SHA-256 y la huella del origen (restoreChecks.ts) y la base desechable se borra.
 *  - Si algo falla, lanza: quien migra no debe tocar la empresa.
 */
import crypto from "node:crypto";
import os from "node:os";
import mysql from "mysql2/promise";
import { backupTarget } from "./backupJob";
import type { Keyring } from "./backupCrypto";
import { MemoryBackupInventory } from "./backupInventory";
import { restoreIntoNewDatabase, type RestoreMetrics } from "./backupRestore";
import type { BackupStorage } from "./backupStorage";

export const PRE_MIGRATION_DIR = "pre-migration";
export const COPY_ID_RE = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
/** Base desechable de la comprobación: el único nombre que este módulo borra, y solo si lo ha creado él. */
const SCRATCH_RE = /^es_vfy_[0-9a-f]{16}$/;

export function preMigrationKeys(tenantId: string, copyId: string) {
  if (!COPY_ID_RE.test(copyId)) throw new Error("Identificador de copia previa no válido");
  const base = `${PRE_MIGRATION_DIR}/${tenantId}/${copyId}`;
  return { object: `${base}.sql.gz.enc`, manifest: `${base}.manifest.json`, verified: `${base}.verified.json` };
}

export interface PreMigrationCopy {
  copyId: string;
  manifestKey: string;
  createdAt: string;
  tables: number;
  rows: number;
  bytes: number;
  metrics?: RestoreMetrics;
}

export async function takePreMigrationCopy(
  d: { storage: BackupStorage; ring: Keyring; now?: () => number; tmpDir?: string },
  input: { tenantId: string; dsn: string; adminUrl: string; serverAlias?: string | null; schemaVersion?: string | null },
): Promise<PreMigrationCopy> {
  const now = d.now ?? Date.now;
  const at = now();
  const runId = crypto.randomUUID();
  const copyId = `${new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${runId.slice(0, 8)}`;
  const keys = preMigrationKeys(input.tenantId, copyId);

  const r = await backupTarget(
    { kind: "tenant", id: input.tenantId, dsn: input.dsn, serverAlias: input.serverAlias, schemaVersion: input.schemaVersion },
    { storage: d.storage, ring: d.ring, inventory: new MemoryBackupInventory(), runId, tmpDir: d.tmpDir ?? os.tmpdir(), now },
    keys,
  );
  if (r.status !== "ok") throw new Error(`Copia previa fallida: ${r.error ?? "error"}`);

  const scratch = `es_vfy_${crypto.randomBytes(8).toString("hex")}`;
  let problems: string[] = [];
  let tables = 0;
  let rows = 0;
  let createdAt = new Date(at).toISOString();
  let alreadyExisted = false;
  let metrics: RestoreMetrics | undefined;
  let checks: unknown = null;
  try {
    const { manifest, verification, metrics: m } = await restoreIntoNewDatabase(
      { storage: d.storage, ring: d.ring },
      { manifestKey: keys.manifest, adminUrl: input.adminUrl, database: scratch, expectTarget: { kind: "tenant", id: input.tenantId }, tmpDir: d.tmpDir },
    );
    problems = verification.problems;
    tables = verification.tables;
    rows = verification.rows;
    createdAt = manifest.createdAt;
    metrics = m;
    checks = verification.checks ?? null;
  } catch (e) {
    alreadyExisted = /ya existe/.test((e as Error).message);
    problems = [(e as Error).message.slice(0, 160)];
  } finally {
    if (!alreadyExisted) await dropScratch(input.adminUrl, scratch);
  }
  if (problems.length) {
    await d.storage.delete(keys.manifest).catch(() => undefined);
    await d.storage.delete(keys.object).catch(() => undefined);
    throw new Error(`Copia previa NO verificada: ${problems.slice(0, 3).join("; ")}`);
  }
  await d.storage.putBuffer(keys.verified, Buffer.from(JSON.stringify({ copyId, verifiedAt: new Date(now()).toISOString(), tables, rows, metrics, checks }), "utf8"));
  // Evidencia en el registro de la orden: recuentos, tiempos y tamaños (sin datos de filas)
  console.log(JSON.stringify({ ctx: "Backups", event: "pre_migration_copy_verified", tenant: input.tenantId, copyId, tables, rows, metrics, checks }));
  return { copyId, manifestKey: keys.manifest, createdAt, tables, rows, bytes: r.bytes ?? 0, metrics };
}

async function dropScratch(adminUrl: string, database: string): Promise<void> {
  if (!SCRATCH_RE.test(database)) throw new Error("Solo se borra la base desechable de la comprobación");
  const conn = await mysql.createConnection({ uri: adminUrl });
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${database}\``);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

/** Copias previas de una empresa, de la más antigua a la más reciente. */
export async function listPreMigrationCopies(storage: BackupStorage, tenantId: string): Promise<Array<{ copyId: string; verified: boolean }>> {
  const prefix = `${PRE_MIGRATION_DIR}/${tenantId}/`;
  const keys = (await storage.list(prefix)).map((o) => o.key);
  const have = new Set(keys);
  return keys
    .filter((k) => k.endsWith(".manifest.json"))
    .map((k) => k.slice(prefix.length, -".manifest.json".length))
    .filter((id) => COPY_ID_RE.test(id))
    .sort()
    .map((copyId) => ({ copyId, verified: have.has(preMigrationKeys(tenantId, copyId).verified) }));
}
