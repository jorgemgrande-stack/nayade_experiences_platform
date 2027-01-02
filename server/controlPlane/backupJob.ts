/**
 * Copias de seguridad de Elephant Source: trabajo programable y órdenes de operación.
 * Se empaqueta con `pnpm build:cp` en `dist-cp/backup-job.js` (misma imagen que el plano de control).
 *
 *   node dist-cp/backup-job.js run [--only a,b] [--no-platform]      copia todas las empresas + registro + CRM
 *   node dist-cp/backup-job.js list [--tenant id] [--kind tenant|registry|crm|files|config] [--destination primary|secondary] [--limit 50]
 *   node dist-cp/backup-job.js objects <prefijo> [--source primary|secondary]   objetos del almacenamiento (sin registro)
 *   node dist-cp/backup-job.js retention [--destination primary|secondary] [--apply]   retención 30/12/12 por destino
 *   node dist-cp/backup-job.js restore-tenant <empresa> [--source primary|secondary] [--backup <id>] [--server <alias>] [--apply] [--switch]
 *   node dist-cp/backup-job.js restore-tenant --any --apply              prueba de restauración con la primera empresa con copia
 *                                                                        verificada (sin ninguna: se omite, sin fallar)
 *   node dist-cp/backup-job.js restore-platform <registry|crm> --admin-url-env VAR --database <nueva>
 *        [--source primary|secondary] [--backup <id> | --manifest <clave>] [--apply]
 *   node dist-cp/backup-job.js restore-files <empresa> (--out <directorio> | --to-media) [--source primary|secondary]
 *   node dist-cp/backup-job.js recovery-package [--source primary|secondary]      paquete de configuración (sin secretos)
 *   node dist-cp/backup-job.js estimate [--days 7] [--runs-per-day 96] [--price-gb N --price-a N --price-b N]
 *   node dist-cp/backup-job.js restores [--limit 50]                              registro de restauraciones
 *   node dist-cp/backup-job.js rebuild --admin-url-env VAR --server <alias> [--source secondary] [--registry-db es_registry]
 *        [--crm-db es_crm] [--to-media] [--only a,b] [--apply]                     reconstrucción total (RECUPERACION_TOTAL.md)
 *   node dist-cp/backup-job.js migrate-tenants [--only a] [--apply]     carril de la app (red privada). Aplicar exige UNA empresa;
 *                                                                        antes copia y comprueba su base (preMigrationCopy) y después
 *                                                                        verifica el esquema. --entorno-de-pruebas: en bloque, solo en «live»
 *   node dist-cp/backup-job.js verify-tenant-schema [--only a,b]        esquema de 0106 en adelante (solo lectura)
 *   node dist-cp/backup-job.js pre-migration-copies <empresa>            copias previas a migración (no las poda la retención)
 *   node dist-cp/backup-job.js restore-tenant <empresa> --pre-migration <copia> [--apply] [--switch --accept-loss <filas>]
 *   node dist-cp/backup-job.js knowledge-usage estado|simular <empresa> --entorno live|production   migración 0121 (solo lectura)
 *   node dist-cp/backup-job.js knowledge-usage copia|revertir <empresa> --entorno <e> --actor gh:<n>:<usuario>
 *   node dist-cp/backup-job.js knowledge-usage aplicar <empresa> --copia <id> --entorno <e> --actor gh:<n>:<usuario>
 *   node dist-cp/backup-job.js check-data-exports [--only a,b]          verificación (solo lectura) de 0011/0012/0013
 *   node dist-cp/backup-job.js invoice-integrity [--only a,b]           integridad de facturas y cobros por empresa (SOLO LECTURA, sin datos personales)
 *   node dist-cp/backup-job.js conciliacion-pagos [--only a,b]          conciliación de pagos, pedidos y facturas por empresa (SOLO LECTURA, sin datos personales)
 *   node dist-cp/backup-job.js diagnostico-economico [--only a,b]      TPV, reserva 0, facturas huérfanas o duplicadas y cobros sin apunte (SOLO LECTURA)
 *   node dist-cp/backup-job.js erm-setup [--apply]                       base de medición es_erm (idempotente; ES_ERM_PASSWORD)
 *   node dist-cp/backup-job.js plan-price-reader [--apply]               usuario MySQL de SOLO LECTURA y vistas del catálogo publicado (ES_PLAN_PRICE_RO_PASSWORD)
 *   node dist-cp/backup-job.js plan-price-reader-revert [--apply]        borra ese usuario y las vistas (simulación salvo --apply)
 *   node dist-cp/backup-job.js catalog-grants-big-elephant [--apply]     4 concesiones del catálogo publicado a big-elephant (lista cerrada)
 *   node dist-cp/backup-job.js catalog-grants-big-elephant-revert [--apply]   revoca esas 4 (simulación salvo --apply)
 *   node dist-cp/backup-job.js purge-test-companies [--apply]             purga DEFINITIVA de las empresas de prueba (lista
 *                                                                        cerrada; simulación salvo --apply; ver purgeTestCompanies.ts)
 *   node dist-cp/backup-job.js orphans                                   recursos huérfanos del aprovisionamiento (solo lectura)
 *
 * (en desarrollo: `pnpm exec tsx server/controlPlane/backupJob.ts <orden>`)
 *
 * Variables: REGISTRY_ADMIN_DATABASE_URL, REGISTRY_KEYS/REGISTRY_ACTIVE_KEY_ID (DSN de las empresas),
 * BACKUP_KEYS/BACKUP_ACTIVE_KEY_ID (cifrado de copias), BACKUP_STORAGE + BACKUP_S3_* o BACKUP_FS_DIR,
 * BACKUP_SECONDARY_* (destino secundario, opcional), CRM_DATABASE_URL (opcional), BACKUP_MEDIA=1 + S3_*
 * (ficheros, opcional), BACKUP_APPLY_RETENTION=1 / BACKUP_SECONDARY_APPLY_RETENTION=1 (retención tras
 * cada copia, por destino), PROVISIONING_DB_SERVERS / PROVISIONING_DB_ADMIN_URL (restauración).
 *
 * Garantías: las restauraciones son simulación salvo `--apply`; solo `--switch` apunta el registro a la
 * base restaurada. Las salidas no contienen DSN, contraseñas ni claves (solo identificadores y huellas).
 * Código de salida 1 si falla cualquier copia, también solo en el secundario (la copia primaria ya hecha
 * sigue siendo válida).
 */
import fs from "node:fs";
import path from "node:path";
import { runErmSetup } from "../_core/erm/setup";
import { PLAN_PRICE_PASSWORD_VAR, describePlan, parseDbUrl, planPriceProbeOk, redact, runPlanPriceRevert, runPlanPriceSetup } from "../../scripts/deploy/planPriceLectura";
import { readDbStatus } from "./dbStatus";
import { DataGrantService } from "../dataSources/service";
import { MysqlDataGrantStore } from "../dataSources/store";
import { SOURCE_DESCRIPTORS } from "../dataSources/descriptors";
import { runBigElephantGrants } from "../dataSources/catalogGrantsBigElephant";
import { orphanReport } from "../_core/provisioning/orphans";
import mysql from "mysql2/promise";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { MysqlTenantRegistryStore } from "../_core/tenantRegistry/mysqlStore";
import { TenantRegistryService, type Actor } from "../_core/tenantRegistry/service";
import { backupKeyringFromEnv } from "../_core/ops/backupCrypto";
import {
  backupStorageFromEnv,
  mediaSourceFromEnv,
  mediaTargetFromEnv,
  secondaryBackupStorageFromEnv,
  type BackupStorage,
  type MediaTarget,
} from "../_core/ops/backupStorage";
import { MysqlBackupInventory, safeError, type BackupTargetKind } from "../_core/ops/backupInventory";
import { MysqlBackupCopyLedger, type BackupDestination, type CopyTargetKind } from "../_core/ops/backupCopies";
import { formatVerifyFilesLines, restoreTenantFiles, runBackupJob, verifyTenantFiles, type SecondaryTarget } from "../_core/ops/backupJob";
import { applyBackupRetention, applyCopyRetention, gfsPolicyFromEnv } from "../_core/ops/backupRetention";
import { restorePlatformDatabase, restoreTenant, restoredDatabaseName } from "../_core/ops/backupRestore";
import { buildRecoveryPackage, readRecoveryPackage } from "../_core/ops/recoveryPackage";
import { estimateMonthly } from "../_core/ops/backupEstimate";
import { rebuildPlatform } from "../_core/ops/disasterRecovery";
import { DatabaseServers, MultiServerDatabaseProvisioner, parseDatabaseServers } from "../_core/provisioning/servers";
import { MysqlSchemaApplier, databaseNameFor } from "../_core/provisioning/mysqlAdapters";
import { applyPurge, planPurge, purgeDatabaseDroppers, purgeMediaDeleter, verifyPurge } from "../_core/ops/purgeTestCompanies";
import { includeHeldProblem, loadMigrations } from "../../scripts/db/migrationLib";
import { migrateTenantsSafely } from "../_core/ops/safeTenantMigrations";
import { COPY_ID_RE, listPreMigrationCopies, preMigrationKeys, takePreMigrationCopy, type PreMigrationCopy } from "../_core/ops/preMigrationCopy";
import { restoreImpact, type RestoreImpact } from "../_core/ops/restoreImpact";
import { verifyTenantSchema } from "../_core/ops/schemaVerify";
import {
  PAYMENT_RECOVERY_MIGRATION,
  PaymentRecoveryRefused,
  applyPaymentRecovery,
  paymentRecoveryStatus,
  preflight,
  rehearseCopy,
  type TargetIdentity,
  requireEnvironment,
  requireTenantId,
} from "../_core/ops/paymentRecoveryOps";
import {
  KNOWLEDGE_USAGE_MIGRATION,
  KnowledgeUsageRefused,
  applyKnowledgeUsage,
  copyForKnowledgeUsage,
  knowledgeUsageStatus,
  preflightKnowledgeUsage,
  requireKnowledgeUsageScope,
  revertKnowledgeUsage,
} from "../_core/ops/knowledgeUsageOps";
import { dataExportSchemaStatus } from "../_core/ops/dataExportCheck";
import { invoiceIntegrity } from "./invoiceIntegrity";
import { codigoError, conciliacionPagos } from "./conciliacionPagos";
import { diagnosticoEconomico } from "./diagnosticoEconomico";
import { inventarioPlataforma } from "./diagnosticoInventario";
import { BUILTIN_MODULES } from "../_core/modules/builtin";
import { MysqlWebStore } from "../web/store";
import { WebAdminService } from "../web/service";
import { applyStatusReview, fillEvidence } from "../catalog/review";
import { EVIDENCE_2026_10_25, REVIEW_ID, STATUS_REVIEW_2026_10_25 } from "../catalog/review20261025";
import { REVIEW_ID_2026_11_07, STATUS_REVIEW_2026_11_07 } from "../catalog/review20261107";
import { REVIEW_ID_2026_11_08, applyCatalogAdditions } from "../catalog/review20261108";
import { DIRECT_SALE_2026_11_08, REVIEW_ID_2026_11_08_CONNECT, applyDirectSaleReview } from "../catalog/review20261108connect";
import { CAMPAIGNS_LISTING_2026_11_08, FINANCE_SYNC_DIRECT_SALE, REVIEW_ID_2026_11_08_CAMPAIGNS } from "../catalog/review20261108campaigns";
import { MARKETING_LISTINGS_2026_11_09, REVIEW_ID_2026_11_09_MARKETING } from "../catalog/review20261109marketing";
import { REVIEW_ID_2026_11_09_WHATSAPP, WHATSAPP_LISTING_2026_11_09 } from "../catalog/review20261109whatsapp";
import { REVIEW_ID_2026_12_11_WHATSAPP, WHATSAPP_LISTING_2026_12_11 } from "../catalog/review20261211whatsapp";
import { REVIEW_ID_2026_12_15_WHATSAPP_IA, WHATSAPP_LISTING_2026_12_15 } from "../catalog/review20261215whatsappIa";
import { REVIEW_ID_2026_12_22_VOICE_TEXTOS, VOICE_LISTING_2026_12_22 } from "../catalog/review20261222voiceTextos";
import { TEXTOS_PACK_2026_12_28, TEXTOS_VOICE_2026_12_28, TEXTOS_RECEPTION_2026_12_28, TEXTOS_VOICE_BENEFICIOS_2026_12_28, REVIEW_ID_2026_12_28_TEXTOS_VOICE_BENEFICIOS, REVIEW_ID_2026_12_28_TEXTOS_PACK, REVIEW_ID_2026_12_28_TEXTOS_VOICE, REVIEW_ID_2026_12_28_TEXTOS_RECEPTION } from "../catalog/review20261228textos";
import { REVIEW_ID_2027_01_01_ENTERPRISE, applyEnterpriseReview } from "../catalog/review20270101enterprise";
import { REVIEW_ID_2027_01_01_WEBS, applyWebsCapabilityReview, applyWebsTextReview } from "../catalog/review20270101webs";
import { REVIEW_ID_2027_01_01_SEDES, applySitesReview } from "../catalog/review20270101sedes";
import { WHATSAPP_FAQ_2026_12_27, REVIEW_ID_2026_12_27_WHATSAPP_FAQ } from "../catalog/review20261227whatsappFaq";
import { PHONE_RETIRADA_2026_12_27, REVIEW_ID_2026_12_27_PHONE_RETIRADA } from "../catalog/review20261227phone";
import { PACK_CONNECT_2026_12_27, PACK_CONNECT_NOMBRE_2026_12_27, REVIEW_ID_2026_12_27_PACK_CONNECT, REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE } from "../catalog/review20261227pack";
import { AUTOMATIONS_LISTING_2026_11_09, REVIEW_ID_2026_11_09_AUTOMATIONS } from "../catalog/review20261109automations";
import { PACK_MARKETING_LISTING_2026_11_09, REVIEW_ID_2026_11_09_PACK_MARKETING } from "../catalog/review20261109packmarketing";
import { REVIEW_ID_2026_11_09_TPV, TPV_LISTINGS_2026_11_09 } from "../catalog/review20261109tpv";
import { REVIEW_ID_2026_11_08_FICHAS, applyListingReview } from "../catalog/review20261108fichas";
import { mysqlSeedCandidates, mysqlSeedMarkerWriter, seedTpvAcquiredRights } from "../licensing/tpvAcquiredRights";
import { MysqlCapabilityStore } from "../_core/capabilities/store";
import { NET_LISTINGS_2026_11_08, REVIEW_ID_2026_11_08_NET } from "../catalog/review20261108net";
import { MysqlStripeStore } from "../stripe/store";
import { IMPORT_AUTHOR, importCommercialSpecs } from "../catalog/commercial/importSpecs";
import { publishBatch, revertLastBatch } from "../catalog/commercial/publishBatch";
import { commercialIntegrity, netContracts } from "../catalog/commercial/integrity";
import { REVIEW_ID_2026_11_09_NET_UNIFICATION, applyNetUnification, catalogGuard, guardDiff } from "../catalog/review20261109netunificacion";
import { REVIEW_ID_2026_11_10_STN, applyStnScopeReview } from "../catalog/review20261110stn";
import { NET_LEGACY_LISTINGS_2026_11_10, REVIEW_ID_2026_11_10_NET_LEGACY } from "../catalog/review20261110netheredados";
import { REVIEW_ID_2026_12_09_ACADEMY, applyAcademyListing } from "../catalog/review20261209academy";
import { REVIEW_ID_2026_12_09_ACADEMY_COVER, applyAcademyCover } from "../catalog/review20261209academyCover";
import { REVIEW_ID_2026_12_12_WHATSAPP_SALE, applyWhatsappSale } from "../catalog/review20261212whatsappSale";
import { REVIEW_ID_2026_12_12_WHATSAPP_ALIGN, alignWhatsappSeed } from "../catalog/review20261212whatsappLiveAlign";
import { REVIEW_ID_2026_12_10_ACADEMY_SALE, applyAcademySale } from "../catalog/review20261210academySale";
import { REVIEW_ID_2026_12_14_ACADEMY_TIERS, applyAcademyTiers } from "../catalog/review20261214academyTiers";
import { REVIEW_ID_2026_12_15_ELEPHANT_IA, applyElephantIa } from "../catalog/review20261215elephantIa";
import { MediaService, MysqlMediaStore } from "../web/media";

const TEXTOS_FICHAS = [
  { id: REVIEW_ID_2026_12_28_TEXTOS_PACK, changes: TEXTOS_PACK_2026_12_28, tag: "TEXTOS-PACK" },
  { id: REVIEW_ID_2026_12_28_TEXTOS_VOICE, changes: TEXTOS_VOICE_2026_12_28, tag: "TEXTOS-VOICE" },
  { id: REVIEW_ID_2026_12_28_TEXTOS_RECEPTION, changes: TEXTOS_RECEPTION_2026_12_28, tag: "TEXTOS-RECEPTION" },
  { id: REVIEW_ID_2026_12_28_TEXTOS_VOICE_BENEFICIOS, changes: TEXTOS_VOICE_BENEFICIOS_2026_12_28, tag: "TEXTOS-VOICE-BENEFICIOS" },
] as const;

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith("--") ? args[0] : "run";
const BOOLEAN_FLAGS = new Set(["--apply", "--switch", "--no-platform", "--to-media", "--any", "--entorno-de-pruebas"]);
const pos: string[] = [];
for (let i = args[0] === cmd ? 1 : 0; i < args.length; i++) {
  if (args[i].startsWith("--")) {
    if (!BOOLEAN_FLAGS.has(args[i])) i++;
  } else pos.push(args[i]);
}
const flag = (n: string) => args.includes(n);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const actor: Actor = { type: "operator", id: opt("--actor") ?? process.env.USERNAME ?? process.env.USER ?? "backup-job" };
const actorLabel = `${actor.type}:${actor.id}`;

// «FIN-ORDEN codigo=N» marca el FINAL real del proceso con su código de salida (también tras process.exit y excepciones): el drill espera
// a esta marca, porque Railway da el despliegue por bueno al ARRANCAR el contenedor, no al terminar la orden.
process.on("exit", (code) => {
  try {
    fs.writeSync(1, `FIN-ORDEN codigo=${code}\n`);
  } catch {
    /* sin salida estándar: nada que marcar */
  }
});

// «Orden fallida:» marca el fallo en el registro: el drill lo detecta aunque Railway dé el despliegue por bueno
function die(msg: string): never {
  console.error(`Orden fallida: ${msg}`);
  process.exit(1);
}
const print = (o: unknown) => console.log(JSON.stringify(o, null, 2));
const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ ctx: "Backups", event, ...data }));

function storageOrDie(): BackupStorage {
  const s = backupStorageFromEnv(process.env);
  if (!s.storage) die(`Almacenamiento de copias no disponible: ${(s as { reason: string }).reason}`);
  return s.storage;
}

function destinationOpt(name: string, fallback: BackupDestination = "primary"): BackupDestination {
  const v = opt(name) ?? fallback;
  if (v !== "primary" && v !== "secondary") die(`${name} debe ser primary o secondary`);
  return v;
}

/** Almacenamiento del origen elegido; el secundario debe estar configurado y completo. */
function sourceStorageOrDie(source: BackupDestination): BackupStorage {
  if (source === "primary") return storageOrDie();
  const s = secondaryBackupStorageFromEnv(process.env);
  if (!s.storage) die(`Destino secundario no disponible: ${s.reason}`);
  return s.storage;
}

function secondaryTimeoutMs(): number {
  const n = Number(process.env.BACKUP_SECONDARY_TIMEOUT_SECONDS ?? 600);
  return (Number.isFinite(n) && n >= 5 ? n : 600) * 1000;
}

function filesOutOrDie(): string | MediaTarget {
  if (flag("--to-media")) {
    const t = mediaTargetFromEnv(process.env);
    if (!t.target) die((t as { reason: string }).reason);
    return t.target;
  }
  return path.resolve(opt("--out") ?? die("Falta --out <directorio> o --to-media"));
}

function dbNameOf(url: string): string | null {
  try {
    return new URL(url).pathname.slice(1) || null;
  } catch {
    return null;
  }
}

async function main() {
  const regUrl = process.env.REGISTRY_ADMIN_DATABASE_URL;
  const source = destinationOpt("--source", cmd === "rebuild" ? "secondary" : "primary");
  // `objects`, `restore-files`, `recovery-package` y `rebuild` funcionan sin registro (recuperación ante desastre)
  if (cmd === "objects") {
    const prefix = pos[0] ?? "";
    for (const o of await sourceStorageOrDie(source).list(prefix)) console.log(`${o.bytes}\t${o.key}`);
    return;
  }
  if (cmd === "recovery-package") {
    const pkg = await readRecoveryPackage(sourceStorageOrDie(source), backupKeyringFromEnv(process.env), opt("--key") ?? undefined);
    if (!pkg) die("No hay paquete de recuperación en ese destino");
    print(pkg);
    return;
  }
  if (cmd === "restore-files" && !regUrl) {
    // Sin registro: no queda constancia en backup_restores (no hay dónde escribirla)
    const id = pos[0] ?? die("Falta <empresa>");
    print(await restoreTenantFiles({ storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env), source, actor: actorLabel }, id, filesOutOrDie()));
    return;
  }
  if (cmd === "restore-platform" && opt("--manifest")) {
    // Sin registro: restaurar el propio registro (o el CRM) a partir del manifiesto
    const kind = (pos[0] ?? die("Falta registry|crm")) as "registry" | "crm";
    if (kind !== "registry" && kind !== "crm") die("Destino no válido: registry o crm");
    const envName = opt("--admin-url-env") ?? die("Falta --admin-url-env <VARIABLE>");
    const adminUrl = process.env[envName] ?? die(`La variable ${envName} no está definida`);
    const database = opt("--database") ?? die("Falta --database <base nueva>");
    if (!flag("--apply")) return void console.log(`[dry-run] restaurar ${kind} (${opt("--manifest")}, origen ${source}) en la base NUEVA ${database} (usa --apply)`);
    const rep = await restorePlatformDatabase(
      { storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env) },
      { kind, manifestKey: opt("--manifest")!, source, adminUrl, database, actor: actorLabel },
    );
    print(rep);
    if (!rep.verification.ok) process.exitCode = 1;
    return;
  }
  if (cmd === "rebuild") return rebuild(source);

  if (!regUrl) die("Falta REGISTRY_ADMIN_DATABASE_URL");
  const pool = mysql.createPool({ uri: regUrl, connectionLimit: cmd === "conciliacion-pagos" || cmd === "diagnostico-economico" ? 1 : 3 });
  const servers = (() => {
    const cfg = parseDatabaseServers(process.env);
    return cfg ? new DatabaseServers(cfg) : null;
  })();
  try {
    const store = new MysqlTenantRegistryStore(pool);
    const inventory = new MysqlBackupInventory(pool);
    const ledger = new MysqlBackupCopyLedger(pool);
    const copies = (await ledger.ready()) ? ledger : null;
    const registry = new TenantRegistryService(store, () => keyringFromEnv(process.env));

    switch (cmd) {
      case "run": {
        const storage = storageOrDie();
        const ring = backupKeyringFromEnv(process.env);
        const media = mediaSourceFromEnv(process.env);
        const sec = secondaryBackupStorageFromEnv(process.env);
        let secondary: SecondaryTarget | undefined;
        if (sec.configured) {
          secondary = copies
            ? { storage: sec.storage, unavailableReason: sec.reason, copies, timeoutMs: secondaryTimeoutMs() }
            : { storage: null, unavailableReason: "Falta la migración 0011 del registro (backup_copies): el secundario no se usa", copies: null };
        }
        log("run_started", {
          storage: storage.describe(),
          secondary: secondary?.storage?.describe() ?? null,
          ...(secondary && !secondary.storage ? { secondaryReason: secondary.unavailableReason } : {}),
          keyId: ring.activeKeyId,
          media: media.media ? media.media.describe() : null,
          ...(media.media ? {} : { mediaReason: (media as { reason: string }).reason }),
        });
        const crmUrl = process.env.CRM_DATABASE_URL || undefined;
        const registryVersion = await pool
          .query<mysql.RowDataPacket[]>("SELECT v FROM registry_meta WHERE k = 'schema_version'")
          .then(([r]) => (r[0]?.v as string | undefined) ?? null, () => null);
        const rep = await runBackupJob({
          reader: store,
          tenantDsn: (id) => registry.getActiveDsn(id),
          registryDsn: regUrl,
          crmDsn: crmUrl,
          storage,
          ring,
          inventory,
          media: media.media ?? undefined,
          only: opt("--only")?.split(",").filter(Boolean),
          includePlatform: !flag("--no-platform"),
          secondary,
          copies,
          recovery: async (_results, runId) =>
            buildRecoveryPackage({
              runId,
              now: Date.now(),
              env: process.env,
              reader: store,
              registry: { database: dbNameOf(regUrl), schemaVersion: registryVersion },
              crm: { configured: !!crmUrl, database: crmUrl ? dbNameOf(crmUrl) : null },
              destinations: { primary: storage, ...(secondary ? { secondary: secondary.storage } : {}) },
              ring,
              retention: { primary: gfsPolicyFromEnv(process.env), ...(secondary ? { secondary: gfsPolicyFromEnv(process.env, "BACKUP_SECONDARY_KEEP_") } : {}) },
              latest: async (dest, tenantId) => {
                if (dest === "primary") {
                  const r = (await inventory.list({ targetKind: "tenant", targetId: tenantId, status: "ok", limit: 1 }))[0];
                  return r ? { manifestKey: r.manifestKey, createdAt: r.finishedAt } : null;
                }
                const r = copies ? (await copies.list({ destination: "secondary", targetKind: "tenant", targetId: tenantId, status: "ok", limit: 1 }))[0] : undefined;
                return r ? { manifestKey: r.manifestKey, createdAt: r.finishedAt } : null;
              },
            }),
          log,
        });
        log("run_finished", {
          runId: rep.runId,
          ok: rep.ok,
          durationMs: rep.finishedAt - rep.startedAt,
          copied: rep.results.filter((r) => r.status === "ok").length,
          failed: rep.results.filter((r) => r.status === "failed").length,
          skipped: rep.results.filter((r) => r.status === "skipped").map((r) => r.id),
          bytes: rep.results.reduce((n, r) => n + (r.bytes ?? 0), 0),
          bytesByKind: rep.metrics.bytes,
          msByKind: rep.metrics.durations,
          secondary: rep.secondary,
        });
        if (process.env.BACKUP_APPLY_RETENTION === "1") {
          const ret = await applyBackupRetention({ inventory, storage }, { apply: true, policy: gfsPolicyFromEnv(process.env) });
          log("retention", { destination: "primary", deleted: ret.deleted, errors: ret.errors.length });
        }
        if (secondary?.storage && copies) {
          // Simulación siempre; borrado solo con BACKUP_SECONDARY_APPLY_RETENTION=1 (activar tras revisar la simulación)
          const apply = process.env.BACKUP_SECONDARY_APPLY_RETENTION === "1";
          const ret = await applyCopyRetention({ copies, storage: secondary.storage, destination: "secondary" }, { apply, policy: gfsPolicyFromEnv(process.env, "BACKUP_SECONDARY_KEEP_") });
          log("retention", { destination: "secondary", applied: apply, toDelete: ret.toDelete.length, deleted: ret.deleted, skipped: ret.skipped.length, errors: ret.errors.length });
        }
        if (!rep.ok || (rep.secondary && !rep.secondary.ok)) process.exitCode = 1;
        break;
      }
      case "list": {
        if (destinationOpt("--destination") === "secondary") {
          if (!copies) die("Falta la migración 0011 del registro (backup_copies)");
          const rows = await copies.list({ destination: "secondary", targetKind: opt("--kind") as CopyTargetKind | undefined, targetId: opt("--tenant"), limit: Number(opt("--limit") ?? 50) });
          console.table(rows.map((r) => ({ copia: r.backupId ?? "", destino: `${r.targetKind}:${r.targetId}`, estado: r.status, inicio: new Date(r.startedAt).toISOString(), ms: r.durationMs, bytes: r.bytes, error: r.error ?? "" })));
          break;
        }
        const rows = await inventory.list({
          targetKind: opt("--kind") as BackupTargetKind | undefined,
          targetId: opt("--tenant"),
          limit: Number(opt("--limit") ?? 50),
        });
        console.table(rows.map((r) => ({ id: r.id, destino: `${r.targetKind}:${r.targetId}`, estado: r.status, inicio: new Date(r.startedAt).toISOString(), ms: r.durationMs, bytes: r.bytes, clave: r.keyId, servidor: r.serverAlias ?? "", error: r.error ?? "" })));
        break;
      }
      case "migrate-tenants": {
        // Carril de la app (db/migrations) en la base ACTIVA de cada empresa, con el mismo aplicador que el
        // aprovisionamiento (conoce la baseline). Se ejecuta dentro de la red privada; simulación salvo --apply.
        // Las retenidas solo se aplican nombrándolas y a empresas nombradas (piloto): nunca a todas de golpe
        const includeHeld = opt("--include-held")?.split(",").filter(Boolean);
        if (flag("--include-held")) {
          const bad = includeHeldProblem(loadMigrations(path.resolve(process.cwd(), "db/migrations")).migrations, includeHeld ?? []);
          if (bad) die(bad);
          if (!opt("--only")) die("--include-held exige --only <empresa>");
          if (flag("--apply") && includeHeld?.includes(PAYMENT_RECOVERY_MIGRATION) && process.env.RAILWAY_ENVIRONMENT_NAME !== "live")
            die("En esta versión la 0119 solo se aplica en «live»");
          if (flag("--apply") && includeHeld?.includes(KNOWLEDGE_USAGE_MIGRATION) && process.env.RAILWAY_ENVIRONMENT_NAME !== "live")
            die("Fuera de «live» la 0121 solo se aplica con knowledge-usage (copia verificada)");
        }
        const schema = new MysqlSchemaApplier({
          baselinePath: path.resolve(process.cwd(), "db/baseline/0000_baseline.sql"),
          migrationsDir: path.resolve(process.cwd(), "db/migrations"),
          includeHeld,
        });
        const migrationsDir = path.resolve(process.cwd(), "db/migrations");
        const res = await migrateTenantsSafely(
          {
            reader: store,
            registry,
            schema,
            actor,
            beforeApply: async (tenantId, dsn) => {
              if (!servers) throw new Error("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL (sin él no se puede comprobar la copia)");
              const active = await store.getActiveDatabase(tenantId);
              if (!active?.serverAlias) throw new Error("No se sabe en qué servidor está la base de la empresa");
              // Sin almacenamiento, esta empresa queda como fallida (no se corta el proceso sin informar)
              const { storage } = backupStorageFromEnv(process.env);
              if (!storage) throw new Error("Almacenamiento de copias no disponible: sin copia no se migra");
              const copy = await takePreMigrationCopy(
                { storage, ring: backupKeyringFromEnv(process.env) },
                { tenantId, dsn, adminUrl: servers.adminUrl(active.serverAlias), serverAlias: active.serverAlias, schemaVersion: (await store.getTenant(tenantId))?.schemaVersion },
              );
              log("pre_migration_copy", { tenant: tenantId, copy: copy.copyId, tables: copy.tables, rows: copy.rows, bytes: copy.bytes, verified: true });
              return copy;
            },
            afterApply: async (_tenantId, dsn) => (await verifyTenantSchema(dsn, migrationsDir, { includeHeld })).problems,
          },
          {
            apply: flag("--apply"),
            only: opt("--only")?.split(",").filter(Boolean),
            testEnvironmentBulk: flag("--entorno-de-pruebas"),
            environmentName: process.env.RAILWAY_ENVIRONMENT_NAME,
            includeHeld,
          },
        );
        // Una línea por empresa: el registro de Railway mezcla las salidas largas
        for (const r of res) console.log(JSON.stringify({ tenant: r.tenantId, resultado: r.outcome, pendientes: r.pending ?? [], esquema: r.schemaVersion ?? null, copiaPrevia: r.copy?.copyId ?? null, error: r.error ?? null }));
        if (res.some((r) => r.outcome === "failed")) process.exitCode = 1;
        break;
      }
      case "verify-tenant-schema": {
        const only = opt("--only")?.split(",").filter(Boolean);
        const includeHeld = opt("--include-held")?.split(",").filter(Boolean);
        if (flag("--include-held")) {
          const bad = includeHeldProblem(loadMigrations(path.resolve(process.cwd(), "db/migrations")).migrations, includeHeld ?? []);
          if (bad) die(bad);
        }
        for (const t of await store.listTenants()) {
          if (only && !only.includes(t.id)) continue;
          if (["provisioning", "archived", "deleting", "deleted"].includes(t.status)) continue;
          const dsn = await registry.getActiveDsn(t.id).catch(() => null);
          const rep = dsn
            ? await verifyTenantSchema(dsn, path.resolve(process.cwd(), "db/migrations"), { includeHeld }).catch((e) => ({ ok: false, problems: [codigoError(e)] }))
            : { ok: false, problems: ["sin base de datos activa"] };
          console.log(JSON.stringify({ orden: cmd, tenant: t.id, ...rep }));
          if (!rep.ok) process.exitCode = 1;
        }
        break;
      }
      case "payment-recovery": {
        // 0119 de UNA empresa (server/_core/ops/paymentRecoveryOps.ts): simular | copia | aplicar | estado | comprobar | anotar
        const [action, rawTenant, mark] = pos;
        if (!["simular", "copia", "aplicar", "estado", "comprobar", "anotar"].includes(action ?? "")) die("payment-recovery simular|copia|aplicar|estado|comprobar|anotar <empresa> --entorno live|production");
        try {
          const actual = process.env.RAILWAY_ENVIRONMENT_NAME;
          // Aplicar, habilitar y anotar una activación escriben (o abren la puerta a hacerlo): solo donde está autorizado
          const writes = action === "copia" || action === "aplicar" || action === "comprobar" || (action === "anotar" && mark === "activada");
          const environment = requireEnvironment(opt("--entorno"), actual, { writes, tenantId: rawTenant });
          const tenantId = requireTenantId(rawTenant);
          const migrationsDir = path.resolve(process.cwd(), "db/migrations");
          const applier = (includeHeld?: string[]) => new MysqlSchemaApplier({ baselinePath: path.resolve(process.cwd(), "db/baseline/0000_baseline.sql"), migrationsDir, includeHeld });
          const serverAdmin = (alias: string) => (servers ?? die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL")).adminUrl(alias);
          const deps = { reader: store, registry, migrationsDir, schema: { normal: applier(), held: applier([PAYMENT_RECOVERY_MIGRATION]) }, adminUrl: serverAdmin };
          const line = (data: Record<string, unknown>) => console.log(JSON.stringify({ orden: cmd, accion: action, tenant: tenantId, entorno: environment, ...data }));
          if (action === "simular") {
            const pre = await preflight(deps, tenantId);
            line({ base: pre.target.database, estado: pre.schema.state, aplicaria: pre.pending, problemas: pre.problems });
            if (pre.problems.length) die("La simulación encuentra inconsistencias: no se puede aplicar");
          } else if (action === "copia" || action === "aplicar") {
            const lockConnection = async () => {
              const c = await pool.getConnection();
              return { query: (sql: string) => c.query(sql), release: () => c.release() };
            };
            const takeCopy = async (target: TargetIdentity) => {
              const { storage } = backupStorageFromEnv(process.env);
              if (!storage) throw new PaymentRecoveryRefused("Almacenamiento de copias no disponible: sin copia no se migra");
              const copy = await takePreMigrationCopy(
                { storage, ring: backupKeyringFromEnv(process.env) },
                { tenantId, dsn: target.dsn, adminUrl: serverAdmin(target.serverAlias), serverAlias: target.serverAlias, schemaVersion: (await store.getTenant(tenantId))?.schemaVersion },
              );
              log("pre_migration_copy", { tenant: tenantId, copy: copy.copyId, tables: copy.tables, rows: copy.rows, bytes: copy.bytes, verified: true });
              return copy;
            };
            const run = { tenantId, environment: opt("--entorno"), actualEnvironment: actual, actor };
            if (action === "copia") {
              const restoreCopy = (target: TargetIdentity, copy: PreMigrationCopy) =>
                restoreTenant(
                  { storage: storageOrDie(), ring: backupKeyringFromEnv(process.env), inventory, copies, servers: servers!, registry, reader: store },
                  { tenantId, manifestKey: preMigrationKeys(tenantId, copy.copyId).manifest, serverAlias: target.serverAlias, switch: false, actor },
                );
              const res = await rehearseCopy({ ...deps, lockConnection, takeCopy, restoreCopy }, run);
              line({ resultado: res.ok ? "copia_y_restauracion_verificadas" : "fallida", base: res.database, baseRestaurada: res.restore.database, copia: res.copy, restauracion: res.restore, tiemposMs: res.durationMs, problemas: res.problems });
              if (!res.ok) die(`La restauración no se ha verificado: ${res.problems.slice(0, 3).join("; ")}`);
            } else {
              const res = await applyPaymentRecovery({ ...deps, lockConnection, takeCopy }, run);
              line({ resultado: res.outcome, base: res.database, copiaPrevia: res.copyId, tablas: res.schema.tables, verificado: true });
            }
          } else if (action === "anotar") {
            if (mark !== "activada" && mark !== "desactivada") die("anotar <empresa> activada|desactivada");
            await registry.recordEvent(tenantId, actor, mark === "activada" ? "payment_recovery.enabled" : "payment_recovery.disabled", { environment });
            line({ anotado: mark });
          } else {
            const status = await paymentRecoveryStatus({ ...deps, events: (id) => store.listEvents(id, 500) }, tenantId);
            line({ ...status });
            // «comprobar» es la puerta de la activación: esquema completo y dependencias al día
            if (action === "comprobar") {
              const pre = await preflight(deps, tenantId);
              if (!status.complete || pre.problems.length) die(`Esquema incompleto: no se puede activar (${pre.problems.slice(0, 3).join("; ") || status.state})`);
            }
          }
        } catch (e) {
          die(e instanceof PaymentRecoveryRefused ? e.message : codigoError(e));
        }
        break;
      }
      case "knowledge-usage": {
        // 0121 de UNA empresa (server/_core/ops/knowledgeUsageOps.ts): estado | simular | copia | aplicar | revertir
        const [action, rawTenant] = pos;
        if (!["estado", "simular", "copia", "aplicar", "revertir"].includes(action ?? "")) die("knowledge-usage estado|simular|copia|aplicar|revertir <empresa> --entorno live|production");
        try {
          const actualEnvironment = process.env.RAILWAY_ENVIRONMENT_NAME;
          const { environment, tenantId } = requireKnowledgeUsageScope(opt("--entorno"), actualEnvironment, rawTenant);
          const migrationsDir = path.resolve(process.cwd(), "db/migrations");
          const applier = (includeHeld?: string[]) => new MysqlSchemaApplier({ baselinePath: path.resolve(process.cwd(), "db/baseline/0000_baseline.sql"), migrationsDir, includeHeld });
          const serverAdmin = (alias: string) => (servers ?? die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL")).adminUrl(alias);
          const deps = {
            reader: store,
            registry,
            migrationsDir,
            schema: { normal: applier(), held: applier([KNOWLEDGE_USAGE_MIGRATION]) },
            adminUrl: serverAdmin,
            events: (id: string) => store.listEvents(id, 500),
            copies: (id: string) => listPreMigrationCopies(storageOrDie(), id),
            lockConnection: async () => {
              const c = await pool.getConnection();
              return { query: (sql: string) => c.query(sql), release: () => c.release() };
            },
            takeCopy: async (target: TargetIdentity) => {
              const { storage } = backupStorageFromEnv(process.env);
              if (!storage) throw new KnowledgeUsageRefused("Almacenamiento de copias no disponible: sin copia no se toca la base");
              const copy = await takePreMigrationCopy(
                { storage, ring: backupKeyringFromEnv(process.env) },
                { tenantId, dsn: target.dsn, adminUrl: serverAdmin(target.serverAlias), serverAlias: target.serverAlias, schemaVersion: (await store.getTenant(tenantId))?.schemaVersion },
              );
              log("pre_migration_copy", { tenant: tenantId, copy: copy.copyId, tables: copy.tables, rows: copy.rows, bytes: copy.bytes, verified: true });
              return copy;
            },
          };
          const line = (data: Record<string, unknown>) => console.log(JSON.stringify({ orden: cmd, accion: action, tenant: tenantId, entorno: environment, ...data }));
          const run = { tenantId, environment: opt("--entorno"), actualEnvironment, actor };
          if (action === "estado") {
            line({ ...(await knowledgeUsageStatus(deps, tenantId)) });
          } else if (action === "simular") {
            const pre = await preflightKnowledgeUsage(deps, tenantId);
            line({ base: pre.target.database, estado: pre.schema.state, aplicaria: pre.pending, problemas: pre.problems });
            if (pre.problems.length) die("La simulación encuentra inconsistencias: no se puede aplicar");
          } else if (action === "copia") {
            const res = await copyForKnowledgeUsage(deps, run);
            line({ resultado: "copia_verificada", base: res.database, copia: res.copy.copyId, tablas: res.copy.tables, filas: res.copy.rows });
          } else if (action === "aplicar") {
            const res = await applyKnowledgeUsage(deps, { ...run, copyId: opt("--copia") });
            line({ resultado: res.outcome, base: res.database, copiaPrevia: res.copyId, verificado: true });
          } else {
            const res = await revertKnowledgeUsage(deps, run);
            line({ resultado: res.outcome, base: res.database, copiaPrevia: res.copyId, usosAntes: res.usesBefore, verificado: true });
          }
        } catch (e) {
          die(e instanceof KnowledgeUsageRefused || e instanceof PaymentRecoveryRefused ? e.message : codigoError(e));
        }
        break;
      }
      case "pre-migration-copies": {
        const id = pos[0] ?? die("Falta <empresa>");
        console.log(JSON.stringify({ orden: cmd, tenant: id, copias: await listPreMigrationCopies(storageOrDie(), id) }));
        break;
      }
      case "check-data-exports": {
        // Solo lectura: ¿tiene cada empresa la tabla y las columnas de la exportación? (tras migrate-tenants --apply)
        const only = opt("--only")?.split(",").filter(Boolean);
        const out: Array<Record<string, unknown>> = [];
        for (const t of await store.listTenants()) {
          if (only && !only.includes(t.id)) continue;
          if (["provisioning", "archived", "deleting", "deleted"].includes(t.status)) continue;
          const dsn = await registry.getActiveDsn(t.id).catch(() => null);
          if (!dsn) {
            out.push({ tenant: t.id, ok: false, error: "sin base de datos activa" });
            continue;
          }
          const conn = await mysql.createConnection({ uri: dsn });
          try {
            const s = await dataExportSchemaStatus(async (q, p) => (await conn.query(q, p))[0] as Array<Record<string, unknown>>);
            out.push({ tenant: t.id, estado: t.status, ok: s.ok, faltan: s.missing, enCurso: s.pending });
          } catch (e) {
            out.push({ tenant: t.id, ok: false, error: e instanceof Error ? e.name : "error" });
          } finally {
            await conn.end().catch(() => undefined);
          }
        }
        print(out);
        if (out.some((r) => !r.ok)) process.exitCode = 1;
        break;
      }
      case "invoice-integrity": {
        // SOLO LECTURA: por empresa, abre una sesión MySQL de solo lectura y ejecuta únicamente SELECT (cualquier otra
        // sentencia se rechaza antes de enviarse). Sin datos personales: ids, números de documento, estados e importes.
        const only = opt("--only")?.split(",").filter(Boolean);
        const errors: Array<Record<string, unknown>> = [];
        for (const t of await store.listTenants()) {
          if (only && !only.includes(t.id)) continue;
          if (["provisioning", "archived", "deleting", "deleted"].includes(t.status)) continue;
          const dsn = await registry.getActiveDsn(t.id).catch(() => null);
          if (!dsn) {
            errors.push({ tenant: t.id, error: "sin base de datos activa" });
            continue;
          }
          const conn = await mysql.createConnection({ uri: dsn });
          try {
            await conn.query("SET SESSION TRANSACTION READ ONLY");
            await conn.query("START TRANSACTION READ ONLY");
            const rep = await invoiceIntegrity(async (sql, params) => {
              if (!/^\s*SELECT\b/i.test(sql)) throw new Error("invoice-integrity solo admite SELECT");
              return (await conn.query(sql, params))[0] as Array<Record<string, unknown>>;
            });
            await conn.query("ROLLBACK");
            // Una línea JSON por empresa (el registro de Railway la guarda en los atributos)
            console.log(JSON.stringify({ orden: cmd, tenant: t.id, estado: t.status, ...rep }));
          } catch (e) {
            errors.push({ tenant: t.id, error: e instanceof Error ? e.name : "error" });
          } finally {
            await conn.end().catch(() => undefined);
          }
        }
        if (errors.length) {
          console.log(JSON.stringify({ orden: cmd, errores: errors }));
          process.exitCode = 1;
        }
        break;
      }
      case "diagnostico-economico":
      case "conciliacion-pagos": {
        // SOLO LECTURA: conciliación de pagos, pedidos y facturas, una empresa y una conexión cada vez (conciliacionPagos.ts).
        // La salida va al registro de Actions: ni siquiera un error general muestra su mensaje.
        try {
          const res = await (cmd === "conciliacion-pagos" ? conciliacionPagos : diagnosticoEconomico)(
            {
              empresas: () => store.listTenants(),
              dsn: (id) => registry.getActiveDsn(id),
              conectar: async (dsn) => {
                const conn = await mysql.createConnection({ uri: dsn });
                conn.on("error", () => undefined);
                return conn;
              },
              out: (o) => console.log(JSON.stringify(o)),
              // Solo lo usa el diagnóstico económico: CRM y registro de la plataforma, en sesiones de solo lectura
              plataforma: (id: string) =>
                inventarioPlataforma(id, {
                  crm: process.env.CRM_DATABASE_URL ? () => mysql.createConnection({ uri: process.env.CRM_DATABASE_URL! }) : null,
                  registro: () => mysql.createConnection({ uri: regUrl }),
                  facturacionAntigua: process.env.BILLING_DATABASE_URL ? () => mysql.createConnection({ uri: process.env.BILLING_DATABASE_URL! }) : null,
                }),
            },
            opt("--only")?.split(",").filter(Boolean),
          );
          if (!res.ok) process.exitCode = 1;
        } catch (e) {
          die(`${cmd}: ${codigoError(e)}`);
        }
        break;
      }
      case "restores": {
        if (!copies) die("Falta la migración 0011 del registro (backup_restores)");
        console.table(
          (await copies.listRestores(Number(opt("--limit") ?? 50))).map((r) => ({
            id: r.id,
            inicio: new Date(r.startedAt).toISOString(),
            origen: r.source,
            destino: `${r.targetKind}:${r.targetId}`,
            base: r.databaseName ?? "",
            estado: r.status,
            verificada: r.verified,
            conmutada: r.switched,
            ficheros: r.filesCount ?? "",
            error: r.error ?? "",
          })),
        );
        break;
      }
      case "retention": {
        const dest = destinationOpt("--destination");
        const rep =
          dest === "secondary"
            ? await applyCopyRetention(
                { copies: copies ?? die("Falta la migración 0011 del registro (backup_copies)"), storage: secondaryBackupStorageFromEnv(process.env).storage, destination: "secondary" },
                { apply: flag("--apply"), policy: gfsPolicyFromEnv(process.env, "BACKUP_SECONDARY_KEEP_") },
              )
            : await applyBackupRetention({ inventory, storage: backupStorageFromEnv(process.env).storage }, { apply: flag("--apply"), policy: gfsPolicyFromEnv(process.env) });
        print({ destination: dest, ...rep, toDelete: rep.toDelete.length, sample: rep.toDelete.slice(0, 20) });
        if (!flag("--apply")) console.log("[dry-run] usa --apply para borrar");
        if (rep.errors.length) process.exitCode = 1;
        break;
      }
      case "estimate": {
        const days = Number(opt("--days") ?? 7);
        const since = Date.now() - days * 86_400_000;
        const rows = (await inventory.list({ status: "ok", limit: 5000 })).filter((r) => r.startedAt >= since);
        const db = new Map<string, { kind: string; id: string; total: number; n: number }>();
        const filesTenants = new Set<string>();
        const durations: number[] = [];
        for (const r of rows) {
          if (r.targetKind === "files") {
            filesTenants.add(r.targetId);
            continue;
          }
          const k = `${r.targetKind}:${r.targetId}`;
          const e = db.get(k) ?? { kind: r.targetKind, id: r.targetId, total: 0, n: 0 };
          e.total += r.bytes ?? 0;
          e.n++;
          db.set(k, e);
          if (r.durationMs) durations.push(r.durationMs);
        }
        const filesBytes = (await inventory.list({ targetKind: "files", status: "ok", limit: 5000 })).reduce((n, r) => n + (r.bytes ?? 0), 0);
        const prices = opt("--price-gb") ? { perGbMonth: Number(opt("--price-gb")), perMillionA: Number(opt("--price-a") ?? 0), perMillionB: Number(opt("--price-b") ?? 0) } : undefined;
        const est = estimateMonthly({
          policy: gfsPolicyFromEnv(process.env),
          runsPerDay: Number(opt("--runs-per-day") ?? 96),
          databases: Array.from(db.values()).map((e) => ({ kind: e.kind, id: e.id, avgBytes: e.n ? e.total / e.n : 0 })),
          filesBytes,
          tenantsWithFiles: filesTenants.size,
          prices,
        });
        print({ dias: days, copiasMedidas: rows.length, destinos: db.size, duracionMediaMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null, ...est });
        break;
      }
      case "restore-files": {
        const id = pos[0] ?? die("Falta <empresa>");
        print(await restoreTenantFiles({ storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env), copies, source, actor: actorLabel }, id, filesOutOrDie()));
        break;
      }
      case "verify-files": {
        // Simulacro de recuperación de ficheros SOLO de comprobación (no escribe nada). Líneas cortas (resumen + una por objeto): Railway recorta las largas.
        const id = pos[0] ?? die("Falta <empresa>");
        const r = await verifyTenantFiles({ storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env), copies, source, actor: actorLabel }, id);
        for (const line of formatVerifyFilesLines(r)) console.log(line);
        if (r.failed.length) process.exit(1);
        break;
      }
      case "purge-test-companies": {
        // Purga definitiva de las empresas de prueba (lista cerrada en el código, autorizada por el propietario):
        // simulación siempre; con --apply ejecuta el plan simulado y comprueba que no queda nada ni referencias huérfanas
        const apply = flag("--apply");
        // Huella del plan autorizado por Dirección (--expected-plan-hash=<64 hex>) y referencia de la ejecución (--audit-ref=<run>:<actor>)
        const argOf = (name: string) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
        const expectedPlanHash = argOf("--expected-plan-hash");
        const auditRef = argOf("--audit-ref");
        if (expectedPlanHash !== undefined && !/^[0-9a-f]{64}$/.test(expectedPlanHash)) die("--expected-plan-hash debe ser un sha256 en hexadecimal minúsculas (64 caracteres)");
        if (auditRef !== undefined && !/^[0-9]+:[A-Za-z0-9-]{1,39}$/.test(auditRef)) die("--audit-ref no válido (<id de ejecución>:<usuario>)");
        // Borrar exige la huella autorizada y la referencia de auditoría: sin ellas no se llega ni a calcular el plan
        if (apply && (!expectedPlanHash || !auditRef)) die("--apply exige --expected-plan-hash y --audit-ref: no se borra nada");
        const crmUrl = process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL");
        const crmPool = mysql.createPool({ uri: crmUrl, connectionLimit: 2 });
        try {
          const dbs = servers ? new MultiServerDatabaseProvisioner(servers, { usage: async () => ({}) }) : null;
          const tenantDbName = async (t: string) => {
            const dsn = await registry.getActiveDsn(t).catch(() => null);
            return dsn ? dbNameOf(dsn) : null;
          };
          // Bases sobrantes y medición en cada servidor; ficheros en el bucket de medios (solo lectura en la simulación)
          // BACKUP_MEDIA decide si las copias replican ficheros; la purga mira el bucket siempre que esté configurado
          const media = mediaSourceFromEnv({ ...process.env, BACKUP_MEDIA: "1" });
          const resources = {
            servers: servers ? servers.aliases().map((a) => ({ alias: a, admin: servers.admin(a) })) : [],
            media: media.media ?? { unavailable: (media as { reason: string }).reason },
          };
          const plan = await planPurge({ crm: crmPool, registry: pool, tenantDbName, expectedDbName: (t) => databaseNameFor(t), resources });
          // Una sola línea JSON: Railway desordena las líneas de una salida larga (llega en `attributes`)
          console.log(JSON.stringify({
            simulacion: true,
            problemas: plan.problems,
            empresas: plan.companies,
            yaNoEstan: plan.missing,
            yaNoEstanEmpresas: plan.missingCompanies,
            leadsTecnicos: plan.leads.map((l) => ({ id: l.id, name: l.name, convertedCompanyId: l.convertedCompanyId })),
            yaNoEstanLeads: plan.missingLeads,
            planHash: plan.planHash,
            planHashEsperado: expectedPlanHash ?? null,
            coincideConEsperado: expectedPlanHash ? plan.planHash === expectedPlanHash : null,
            aceptacionesPurgadas: plan.acceptanceEvidence,
            registros: plan.steps.map((s) => ({ base: s.db, tabla: s.table, filas: s.rows })),
            basesDeDatos: plan.databases,
            seRetiran: plan.retire,
            basesSobrantes: plan.extraDatabases,
            medicion: plan.measurement,
            ficheros: { comprobado: plan.files.checked, origen: plan.files.source, motivo: plan.files.reason ?? null, porEmpresa: plan.files.byTenant.map((f) => ({ empresa: f.tenantId, ficheros: f.objects, bytes: f.bytes })) },
            servidores: resources.servers.map((s) => s.alias),
            seConservan: plan.kept,
          }));
          if (plan.problems.length) die("La simulación tiene problemas: no se purga nada");
          // Bloqueo previo a cualquier borrado: la huella recalculada debe ser exactamente la autorizada (también en la simulación, para fallar pronto)
          if (expectedPlanHash && plan.planHash !== expectedPlanHash) die(`El plan recalculado (${plan.planHash}) no coincide con el autorizado (${expectedPlanHash}): no se borra nada`);
          if (!apply) break;
          if (!dbs && plan.databases.some((x) => x.action === "drop")) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL para borrar las bases de los tenants");
          // Borrado de las bases (propias y restauradas) desde el módulo de la purga: solo se ejecuta con esta orden
          const done = await applyPurge(
            { crm: crmPool, registry: pool, ...purgeDatabaseDroppers(dbs, servers ? servers.aliases().map((a) => servers.admin(a)) : null), servers: resources.servers, deleteMedia: purgeMediaDeleter(process.env) },
            plan,
            expectedPlanHash!,
            auditRef!,
          );
          const check = await verifyPurge({ crm: crmPool, registry: pool, resources });
          console.log(JSON.stringify({ aplicado: true, planHash: plan.planHash, planHashAutorizado: expectedPlanHash, referenciaAuditoria: auditRef, borrados: done.deleted, basesBorradas: done.droppedDatabases, ficherosBorrados: done.deletedFiles, comprobacion: check }));
          if (!check.ok) process.exitCode = 1;
        } finally {
          await crmPool.end();
        }
        break;
      }
      case "orphans": {
        // Solo lectura: bases y usuarios de los servidores frente al registro (nunca borra nada)
        if (!servers) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL");
        const serverDatabases: Record<string, string[]> = {};
        const serverUsers: Record<string, string[]> = {};
        for (const alias of servers.aliases()) {
          const admin = servers.admin(alias);
          serverDatabases[alias] = ((await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'es\\_%'"))[0]).map((r) => String(r.n));
          serverUsers[alias] = ((await admin.query<mysql.RowDataPacket[]>("SELECT DISTINCT User AS u FROM mysql.user WHERE User LIKE 'esu\\_%' OR User LIKE 'esr\\_%'"))[0]).map((r) => String(r.u));
        }
        const tenants = [];
        for (const t of await store.listTenants()) {
          if (t.status === "deleted") continue;
          const dsn = await registry.getActiveDsn(t.id).catch(() => null);
          tenants.push({ id: t.id, status: t.status, activeDatabase: dsn ? dbNameOf(dsn) : null });
        }
        const rep = orphanReport({ serverDatabases, serverUsers, tenants });
        print({ empresas: tenants.length, servidores: servers.aliases(), ...rep });
        if (!rep.ok) process.exitCode = 1;
        break;
      }
      case "catalog-review": {
        // Revisiones de estados comerciales del catálogo, en orden (server/catalog/review20261025.ts, review20261107.ts y el
        // alta del plan personal Life de review20261108.ts),
        // por el flujo normal del CRM, con autor e historial; simulación salvo --apply. Nunca toca precios, licencias,
        // Stripe ni cobros. Lo que una revisión posterior ya cambió figura como conflicto en la anterior (no es un fallo).
        const crmUrl = process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL (base del CRM con el catálogo)");
        const crmPool = mysql.createPool({ uri: crmUrl, connectionLimit: 2 });
        try {
          const webStore = new MysqlWebStore(crmPool);
          const svc = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null } });
          const author = `operacion:${REVIEW_ID}`;
          const apply = flag("--apply");
          // `--solo whatsapp`: solo Elephant WhatsApp AI (alineación de su ficha sembrada y venta del 12/12), en este orden. Para un entorno de
          // pruebas cuyo catálogo sembrado no admite el resto de la cadena (p. ej. el alta de Life); los demás productos no se tocan
          const only = opt("--solo");
          if (only !== undefined && only !== "whatsapp" && only !== "pack-connect" && only !== "phone-retirada" && only !== "whatsapp-faq" && only !== "textos-fichas") die(`--solo no válido: ${only} (whatsapp, pack-connect, phone-retirada o whatsapp-faq o textos-fichas)`);
          // `--solo pack-connect`: únicamente la disponibilidad del pack Elephant Connect (27/12); ningún otro producto se toca
          if (only === "pack-connect") {
            const rep = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PACK_CONNECT}`, changes: PACK_CONNECT_2026_12_27 });
            console.log(`PACK-CONNECT ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PACK_CONNECT, ...rep })}`);
            const repN = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE}`, changes: PACK_CONNECT_NOMBRE_2026_12_27 });
            console.log(`PACK-CONNECT-NOMBRE ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE, ...repN })}`);
            break;
          }
          if (only === "phone-retirada") {
            const rep = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PHONE_RETIRADA}`, changes: PHONE_RETIRADA_2026_12_27 });
            console.log(`PHONE-RETIRADA ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PHONE_RETIRADA, ...rep })}`);
            break;
          }
          if (only === "whatsapp-faq") {
            const rep = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_WHATSAPP_FAQ}`, changes: WHATSAPP_FAQ_2026_12_27 });
            console.log(`WHATSAPP-FAQ ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_WHATSAPP_FAQ, ...rep })}`);
            break;
          }
          if (only === "textos-fichas") {
            for (const t of TEXTOS_FICHAS) {
              const rep = await applyListingReview(svc, webStore, { apply, author: `operacion:${t.id}`, changes: t.changes });
              console.log(`${t.tag} ${JSON.stringify({ revision: t.id, ...rep })}`);
            }
            break;
          }
          if (only === "whatsapp") {
            const soloModeRaw = (opt("--stripe-mode") ?? "live").trim().toLowerCase();
            if (soloModeRaw !== "live" && soloModeRaw !== "test") die(`Modo de Stripe no válido: ${soloModeRaw} (live o test)`);
            const soloStripe = new MysqlStripeStore(crmPool, soloModeRaw);
            // La ficha sembrada de live no es la de partida de las revisiones del 09/11 y del 11/12: se lleva a su estado final y se abre la venta
            const soloAlign = await alignWhatsappSeed(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_ALIGN}` });
            console.log(`WHATSAPP-ALINEACION ${JSON.stringify({ revision: REVIEW_ID_2026_12_12_WHATSAPP_ALIGN, ...soloAlign })}`);
            const soloSale = await applyWhatsappSale(svc, webStore, async (id) => !!(await soloStripe.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_SALE}` });
            console.log(`WHATSAPP-VENTA ${JSON.stringify({ revision: REVIEW_ID_2026_12_12_WHATSAPP_SALE, modoStripe: soloModeRaw, ...soloSale })}`);
            break;
          }
          const rep = await applyStatusReview(svc, webStore, STATUS_REVIEW_2026_10_25, { apply, author });
          const evidence = await fillEvidence(svc, webStore, EVIDENCE_2026_10_25, { apply, author });
          const rep1107 = await applyStatusReview(svc, webStore, STATUS_REVIEW_2026_11_07, { apply, author: `operacion:${REVIEW_ID_2026_11_07}` });
          // 08/11/2026: alta del plan personal Life (con su único precio nuevo) y presentación de Life Net. Los precios que
          // ya existían deben quedar exactamente igual (estado e importe); si no, la orden termina en fallo
          const pricesBefore = new Map((await webStore.listPrices()).map((p) => [p.id, `${p.status}:${p.amountCents}`]));
          const rep1108 = await applyCatalogAdditions(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_08}` });
          const pricesAfter = new Map((await webStore.listPrices()).map((p) => [p.id, `${p.status}:${p.amountCents}`]));
          const otherPricesIntact = Array.from(pricesBefore).every(([id, v]) => pricesAfter.get(id) === v);
          // 08/11/2026 (activación del marketplace, tanda A): venta directa de Partners y Deals solo con su Price de Stripe
          // enlazado y activo en el modo de Stripe indicado (--stripe-mode; por defecto live, el de production); sin él,
          // informa del Price que falta
          const stripeModeRaw = (opt("--stripe-mode") ?? "live").trim().toLowerCase();
          if (stripeModeRaw !== "live" && stripeModeRaw !== "test") die(`Modo de Stripe no válido: ${stripeModeRaw} (live o test)`);
          const stripeMode: "live" | "test" = stripeModeRaw;
          const stripeStore = new MysqlStripeStore(crmPool, stripeMode);
          // Tanda B: fichas de GEO Control, Contratos y Finance Sync (antes de la venta directa, que parte de ellas)
          const repFichas = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_08_FICHAS}` });
          // Tanda C: fichas de Care, Ski, Restaurant y Travel Net al día (Hotel Net no: borrador ajeno en el CRM)
          const repNet = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_08_NET}`, changes: NET_LISTINGS_2026_11_08 });
          // Tandas D y E: Campaigns en implantación acompañada; Finance Sync entra en la venta directa (con su Price)
          const repCampaigns = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_08_CAMPAIGNS}`, changes: CAMPAIGNS_LISTING_2026_11_08 });
          // 09/11/2026: SEO Control, Ads Manager y Reception AI en implantación acompañada (portados de Skicenter)
          const repMarketing = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_MARKETING}`, changes: MARKETING_LISTINGS_2026_11_09 });
          // 09/11/2026: Elephant WhatsApp AI (WhatsApp Cloud API por empresa y respuestas con IA) en implantación acompañada
          const repWhatsapp = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_WHATSAPP}`, changes: WHATSAPP_LISTING_2026_11_09 });
          // 11/12/2026: Elephant WhatsApp AI, solo lo que hoy se puede usar (la IA deja de figurar como disponible)
          const repWhatsapp1211 = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_11_WHATSAPP}`, changes: WHATSAPP_LISTING_2026_12_11 });
          // 15/12/2026: Elephant WhatsApp AI vuelve a contar que la IA responde (con Elephant IA y créditos); solo textos
          const repWhatsapp1215 = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_15_WHATSAPP_IA}`, changes: WHATSAPP_LISTING_2026_12_15 });
          console.log(`WHATSAPP-IA ${JSON.stringify({ revision: REVIEW_ID_2026_12_15_WHATSAPP_IA, ...repWhatsapp1215 })}`);
          // 22/12/2026: Elephant Voice, textos que #1569 corrigió en el código y la BD aún conservaba (sin «Ninguna llamada sin atender» ni Netelip); sin precios ni estado
          const repVoice1222 = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_22_VOICE_TEXTOS}`, changes: VOICE_LISTING_2026_12_22 });
          console.log(`VOICE-TEXTOS ${JSON.stringify({ revision: REVIEW_ID_2026_12_22_VOICE_TEXTOS, ...repVoice1222 })}`);
          // 27/12/2026: Elephant Connect (pack) pasa de «En preparación» a contratación asistida (solo estado y nivel; sin precios, Stripe ni Checkout)
          const repPackConnect = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PACK_CONNECT}`, changes: PACK_CONNECT_2026_12_27 });
          console.log(`PACK-CONNECT ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PACK_CONNECT, ...repPackConnect })}`);
          // Solo el nombre público del pack («Paquete Communications» → «Elephant Connect»)
          const repPackConnectNombre = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE}`, changes: PACK_CONNECT_NOMBRE_2026_12_27 });
          console.log(`PACK-CONNECT-NOMBRE ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE, ...repPackConnectNombre })}`);
          // Retirada comercial reversible de la ficha histórica connect-phone (Elephant Voice es el producto de telefonía)
          const repPhoneRetirada = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_PHONE_RETIRADA}`, changes: PHONE_RETIRADA_2026_12_27 });
          console.log(`PHONE-RETIRADA ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_PHONE_RETIRADA, ...repPhoneRetirada })}`);
          // Preguntas frecuentes persistidas de WhatsApp AI (solo texto de la ficha; no activa respuestas automáticas)
          const repWhatsappFaq = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_27_WHATSAPP_FAQ}`, changes: WHATSAPP_FAQ_2026_12_27 });
          console.log(`WHATSAPP-FAQ ${JSON.stringify({ revision: REVIEW_ID_2026_12_27_WHATSAPP_FAQ, ...repWhatsappFaq })}`);
          // Textos persistidos de las fichas del pack, Voice y Reception AI (solo texto; una revisión por producto)
          const repTextos = [];
          for (const t of TEXTOS_FICHAS) {
            const rep = await applyListingReview(svc, webStore, { apply, author: `operacion:${t.id}`, changes: t.changes });
            console.log(`${t.tag} ${JSON.stringify({ revision: t.id, ...rep })}`);
            repTextos.push({ revision: t.id, ...rep });
          }
          // 09/11/2026: Automatizaciones avanzadas en implantación acompañada (motor de reglas por empresa, migración 0062)
          const repAutomations = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_AUTOMATIONS}`, changes: AUTOMATIONS_LISTING_2026_11_09 });
          // 09/11/2026: Paquete Marketing en implantación acompañada (sus cuatro componentes ya se contratan; sin Price de Stripe)
          const repPackMarketing = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_PACK_MARKETING}`, changes: PACK_MARKETING_LISTING_2026_11_09 });
          const repConnect = await applyDirectSaleReview(svc, webStore, async (id) => !!(await stripeStore.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_11_08_CONNECT}`, changes: [...DIRECT_SALE_2026_11_08, FINANCE_SYNC_DIRECT_SALE] });
          // 09/11/2026: unificación comercial de Elephant Net (7 soluciones completas; 19 módulos sueltos heredados). Fotos de
          // solo lectura antes y después: contratos y licencias Net (deben ser idénticos) y huella del catálogo fuera de lo previsto
          const netAt = Date.now();
          const netBefore = await netContracts(crmPool, pool, netAt);
          const guardBefore = await catalogGuard(webStore);
          // 10/11/2026: un producto con borrador ajeno ya no queda como conflicto (se aplica sobre lo publicado y el borrador se
          // conserva; en Hotel Net se publican también sus cambios, por decisión de Jorge) y se retira «Core incluido» de las
          // siete soluciones. El informe lleva el diff campo a campo (`borradores`) y los textos que anuncien Core (`anunciaCore`)
          const repNetUnification = await applyNetUnification(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_NET_UNIFICATION}` });
          const guardChanged = guardDiff(guardBefore, await catalogGuard(webStore));
          const netAfter = await netContracts(crmPool, pool, netAt);
          const netIntact = JSON.stringify(netBefore) === JSON.stringify(netAfter);
          // 10/11/2026: Social Token Net por empresa (ámbito del catálogo y descripción larga); sin precios ni licencias
          const repStn = await applyStnScopeReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_10_STN}` });
          // 09/11/2026: estrategia del TPV (caja de cada plan y TPV Advanced, la ficha de connect-pos), después de la
          // unificación de Elephant Net. Sin precios: exige que el de connect-pos ya sea 19 € (aprobado antes en el CRM) y
          // cambia ella su ámbito a «por empresa». Con borrador ajeno (planes), se aplica sobre lo publicado y lo conserva
          const repTpv = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_09_TPV}`, changes: TPV_LISTINGS_2026_11_09, overDraft: true });
          // 10/11/2026: restos de texto en los módulos Net heredados («próximamente» y comparaciones con módulos sueltos).
          // Solo textos, cada campo desde su valor publicado de partida; con borrador ajeno, sobre lo publicado y lo conserva
          const repNetLegacy = await applyListingReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_11_10_NET_LEGACY}`, changes: NET_LEGACY_LISTINGS_2026_11_10, overDraft: true });
          // 01/01/2027: varias webs previstas (capacidad `multi-websites` y textos de Essential y Business; sin cupos ni precios).
          // Va después de la estrategia del TPV, de cuya regla de capacidad de Essential parte
          const repWebsCapability = await applyWebsCapabilityReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2027_01_01_WEBS}` });
          const repWebsTextos = await applyWebsTextReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2027_01_01_WEBS}` });
          console.log(`WEBS ${JSON.stringify({ revision: REVIEW_ID_2027_01_01_WEBS, capacidad: repWebsCapability, textos: repWebsTextos })}`);
          // 01/01/2027: Enterprise solo con lo que funciona hoy (textos, límites de presentación y `audit-advanced`). Va después de la estrategia del TPV
          const repEnterprise = await applyEnterpriseReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2027_01_01_ENTERPRISE}` });
          console.log(`ENTERPRISE ${JSON.stringify({ revision: REVIEW_ID_2027_01_01_ENTERPRISE, ...repEnterprise })}`);
          // 01/01/2027: varias sedes e inventario de Business disponibles (capacidades y descripción). Va después de la estrategia del TPV
          const repSites = await applySitesReview(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2027_01_01_SEDES}` });
          console.log(`SEDES ${JSON.stringify({ revision: REVIEW_ID_2027_01_01_SEDES, ...repSites })}`);
          // 09/12/2026: Elephant Academy visible en «Amplía tu empresa»: capacidad `learning` y ficha `connect-academy` («Próximamente»,
          // sin precio). Solo crea lo que falta; lo existente o en borrador ajeno se respeta
          const repAcademy = await applyAcademyListing(svc, webStore, { apply, author: `operacion:${REVIEW_ID_2026_12_09_ACADEMY}` });
          // Línea corta aparte: el informe completo de abajo puede llegar recortado al registro de Railway
          console.log(`ACADEMY ${JSON.stringify({ revision: REVIEW_ID_2026_12_09_ACADEMY, ...repAcademy })}`);
          // 09/12/2026: portada de Academy (tres recortes WebP al almacén de imágenes y referencia en la ficha; solo `commercial.media`)
          const repAcademyCover = await applyAcademyCover(svc, webStore, new MediaService({ store: new MysqlMediaStore(crmPool), web: webStore }), { apply, author: `operacion:${REVIEW_ID_2026_12_09_ACADEMY_COVER}` });
          console.log(`ACADEMY-PORTADA ${JSON.stringify({ revision: REVIEW_ID_2026_12_09_ACADEMY_COVER, ...repAcademyCover })}`);
          // Qué cambiaría (o cambió) cada una de las demás revisiones: solo recuentos de lo que crea, actualiza o publica
          const others: Record<string, unknown> = { rep, rep1107, rep1108, repFichas, repNet, repCampaigns, repMarketing, repWhatsapp, repAutomations, repPackMarketing, repConnect, repNetUnification, repStn, repTpv, repNetLegacy };
          const touched = Object.entries(others).flatMap(([k, v]) => Object.entries(v as Record<string, unknown>).filter(([f, x]) => Array.isArray(x) && x.length > 0 && /creat|updat|publi|cambi|aplic|aprob|retir|prices/i.test(f)).map(([f, x]) => `${k}.${f}:${(x as unknown[]).length}`));
          console.log(`OTRAS-REVISIONES ${JSON.stringify({ apply, tocaria: touched })}`);
          const pricesFinal = new Map((await webStore.listPrices()).map((p) => [p.id, `${p.status}:${p.amountCents}`]));
          const pricesIntactConnect = pricesFinal.size === pricesAfter.size && Array.from(pricesAfter).every(([id, v]) => pricesFinal.get(id) === v);
          // 10/12/2026: Elephant Academy en venta directa (29 € al mes + IVA). Va DESPUÉS de comprobar que los precios existentes no han cambiado:
          // crea y aprueba su único precio nuevo y, con su Price de Stripe enlazado en este modo, abre la venta; sin él, informa del Price que falta
          const repAcademySale = await applyAcademySale(svc, webStore, async (id) => !!(await stripeStore.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_12_10_ACADEMY_SALE}` });
          console.log(`ACADEMY-VENTA ${JSON.stringify({ revision: REVIEW_ID_2026_12_10_ACADEMY_SALE, modoStripe: stripeMode, ...repAcademySale })}`);
          const pricesAfterSale = new Map((await webStore.listPrices()).map((p) => [p.id, `${p.status}:${p.amountCents}`]));
          const salePricesIntact = Array.from(pricesFinal).every(([id, v]) => pricesAfterSale.get(id) === v);
          // 12/12/2026: Elephant WhatsApp AI en venta directa (29 € al mes + IVA). Misma regla que Academy: solo se abre con su Price de Stripe enlazado
          const repWhatsappSale = await applyWhatsappSale(svc, webStore, async (id) => !!(await stripeStore.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_12_12_WHATSAPP_SALE}` });
          console.log(`WHATSAPP-VENTA ${JSON.stringify({ revision: REVIEW_ID_2026_12_12_WHATSAPP_SALE, modoStripe: stripeMode, ...repWhatsappSale })}`);
          // 14/12/2026: Academy por cupo de alumnos. Crea los tramos con el precio en borrador; solo abre los aprobados y enlazados
          const repAcademyTiers = await applyAcademyTiers(svc, webStore, async (id) => !!(await stripeStore.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_12_14_ACADEMY_TIERS}` });
          console.log(`ACADEMY-TRAMOS ${JSON.stringify({ revision: REVIEW_ID_2026_12_14_ACADEMY_TIERS, modoStripe: stripeMode, ...repAcademyTiers })}`);
          // 15/12/2026: Elephant IA. Crea la ficha, los tramos y la clave propia con el precio en borrador; solo abre lo aprobado y enlazado
          const repElephantIa = await applyElephantIa(svc, webStore, async (id) => !!(await stripeStore.priceForWebPrice(id)), { apply, author: `operacion:${REVIEW_ID_2026_12_15_ELEPHANT_IA}` });
          console.log(`ELEPHANT-IA ${JSON.stringify({ revision: REVIEW_ID_2026_12_15_ELEPHANT_IA, modoStripe: stripeMode, ...repElephantIa })}`);
          // Una sola línea (el registro de Railway la guarda en los atributos si es JSON)
          console.log(
            JSON.stringify({
              revisiones: [
                { revision: REVIEW_ID, ...rep, evidenciaRellenada: evidence },
                { revision: REVIEW_ID_2026_11_07, ...rep1107 },
                { revision: REVIEW_ID_2026_11_08, ...rep1108, preciosExistentesIntactos: otherPricesIntact },
                { revision: REVIEW_ID_2026_11_08_FICHAS, ...repFichas },
                { revision: REVIEW_ID_2026_11_08_NET, ...repNet },
                { revision: REVIEW_ID_2026_11_08_CAMPAIGNS, ...repCampaigns },
                { revision: REVIEW_ID_2026_11_09_MARKETING, ...repMarketing },
                { revision: REVIEW_ID_2026_11_09_WHATSAPP, ...repWhatsapp },
                { revision: REVIEW_ID_2026_12_11_WHATSAPP, ...repWhatsapp1211 },
                { revision: REVIEW_ID_2026_12_15_WHATSAPP_IA, ...repWhatsapp1215 },
                { revision: REVIEW_ID_2026_12_22_VOICE_TEXTOS, ...repVoice1222 },
                { revision: REVIEW_ID_2026_12_27_PACK_CONNECT, ...repPackConnect },
                { revision: REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE, ...repPackConnectNombre },
                { revision: REVIEW_ID_2026_12_27_PHONE_RETIRADA, ...repPhoneRetirada },
                { revision: REVIEW_ID_2026_12_27_WHATSAPP_FAQ, ...repWhatsappFaq },
                ...repTextos,
                { revision: REVIEW_ID_2026_11_09_AUTOMATIONS, ...repAutomations },
                { revision: REVIEW_ID_2026_11_09_PACK_MARKETING, ...repPackMarketing },
                { revision: REVIEW_ID_2026_11_08_CONNECT, modoStripe: stripeMode, ...repConnect, preciosIntactos: pricesIntactConnect },
                { revision: REVIEW_ID_2026_11_09_NET_UNIFICATION, ...repNetUnification, catalogoFueraDeLoPrevisto: guardChanged, contratosNetIntactos: netIntact, contratosNet: netAfter },
                { revision: REVIEW_ID_2026_11_10_STN, ...repStn },
                { revision: REVIEW_ID_2026_11_09_TPV, ...repTpv },
                { revision: REVIEW_ID_2026_11_10_NET_LEGACY, ...repNetLegacy },
                { revision: REVIEW_ID_2027_01_01_WEBS, capacidad: repWebsCapability, ...repWebsTextos },
                { revision: REVIEW_ID_2027_01_01_ENTERPRISE, ...repEnterprise },
                { revision: REVIEW_ID_2027_01_01_SEDES, ...repSites },
                { revision: REVIEW_ID_2026_12_10_ACADEMY_SALE, modoStripe: stripeMode, ...repAcademySale, preciosExistentesIntactos: salePricesIntact },
                { revision: REVIEW_ID_2026_12_12_WHATSAPP_SALE, modoStripe: stripeMode, ...repWhatsappSale },
              ],
            }),
          );
          if (!otherPricesIntact || !pricesIntactConnect || !salePricesIntact || guardChanged.length > 0 || !netIntact) process.exitCode = 1;
          // Un conflicto (estado cambiado desde el CRM o borrador ajeno) no es un fallo: se informa y se respeta
        } finally {
          await crmPool.end().catch(() => undefined);
        }
        break;
      }
      case "catalog-commercial-import": {
        // Fichas comerciales y política propuesta en los BORRADORES del catálogo (server/catalog/commercial/importSpecs.ts)
        // por el flujo normal del CRM, con autor e historial; simulación salvo --apply. Nunca publica ni toca precios,
        // licencias, Stripe ni cobros; un producto que cambiaría algo fuera de la ficha no se guarda.
        const crmUrl = process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL (base del CRM con el catálogo)");
        const crmPool = mysql.createPool({ uri: crmUrl, connectionLimit: 2 });
        try {
          const webStore = new MysqlWebStore(crmPool);
          const svc = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null } });
          const before = await svc.publicSite("published").catch(() => null);
          const rep = await importCommercialSpecs(svc, webStore, { dryRun: !flag("--apply"), author: IMPORT_AUTHOR });
          const after = await svc.publicSite("published").catch(() => null);
          // Una sola línea: el registro de Railway puede llegar desordenado o recortado si la salida ocupa muchas líneas
          const count = (m: Record<string, string[]>) => Object.values(m).flat().reduce<Record<string, number>>((o, k) => ((o[k] = (o[k] ?? 0) + 1), o), {});
          console.log(JSON.stringify({ simulacion: rep.dryRun, actualizables: rep.updated.length, sinCambios: rep.unchanged, faltan: rep.missing, fallos: rep.failed, campos: count(rep.fields), normalizados: count(rep.normalized), publicado: { antes: before?.version ?? null, despues: after?.version ?? null } }));
          if (rep.failed.length || rep.missing.length || before?.version !== after?.version) process.exitCode = 1;
        } finally {
          await crmPool.end().catch(() => undefined);
        }
        break;
      }
      case "catalog-commercial-publish":
      case "catalog-commercial-revert": {
        // Publicación por lotes de las fichas comerciales (server/catalog/commercial/publishBatch.ts) o reversión del último
        // lote; simulación salvo --apply. Solo vuelve a publicar productos ya publicados cuyo borrador solo cambia en la ficha;
        // lo bloqueado queda en borrador con su causa. Nunca toca precios, licencias, Stripe ni cobros.
        const crmUrl = process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL (base del CRM con el catálogo)");
        const crmPool = mysql.createPool({ uri: crmUrl, connectionLimit: 2 });
        try {
          const webStore = new MysqlWebStore(crmPool);
          const svc = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null } });
          const before = await svc.publicSite("published").catch(() => null);
          const prices = JSON.stringify((await webStore.listPrices()).map((p) => [p.id, p.status, p.amountCents]));
          const apply = flag("--apply");
          const rep = cmd === "catalog-commercial-publish" ? await publishBatch(svc, webStore, { apply }) : await revertLastBatch(svc, webStore, { apply });
          const after = await svc.publicSite("published").catch(() => null);
          const pricesSame = JSON.stringify((await webStore.listPrices()).map((p) => [p.id, p.status, p.amountCents])) === prices;
          // Una sola línea (el registro de Railway la guarda en los atributos si es JSON)
          console.log(JSON.stringify({ orden: cmd, ...rep, preciosIntactos: pricesSame, publicado: { antes: before?.version ?? null, despues: after?.version ?? null } }));
          if (rep.failed.length || !pricesSame) process.exitCode = 1;
        } finally {
          await crmPool.end().catch(() => undefined);
        }
        break;
      }
      case "studio-import": {
        // Importación remota de Studio (empresa fija big-elephant; solo borradores). Documentos, estado e informes en un prefijo
        // PRIVADO cifrado del bucket de copias; la salida son solo recuentos y huellas (server/controlPlane/studioImportOp.ts).
        const sub = args[1] ?? "";
        const argOf = (name: string) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
        const { runStudioOp, githubSource, STUDIO_TENANT } = await import("./studioImportOp");
        const op = (["preparar", "validar", "ensayo", "piloto", "lote", "verificar", "estado", "revertir", "piloto-completo", "lotes"] as const).find((o) => o === sub);
        if (!op) die("studio-import: orden no válida");
        if (argOf("--set") !== undefined && argOf("--set") !== "adicionales") die("studio-import: conjunto no válido");
        const { storage } = backupStorageFromEnv(process.env);
        if (!storage) die("studio-import: sin almacenamiento privado (BACKUP_STORAGE)");
        const { setConnectionResolver } = await import("../_core/dbRegistry");
        const { isMultiTenant } = await import("../_core/tenant");
        const res = await runStudioOp(
          { op: op!, apply: flag("--apply"), sha: argOf("--sha"), planHash: argOf("--plan-hash"), sourceRef: argOf("--source-ref"), docsHash: argOf("--docs-hash"), lote: argOf("--lote"), set: argOf("--set") === "adicionales" ? "adicionales" : undefined },
          {
            storage: storage!,
            ring: backupKeyringFromEnv(process.env),
            fetchSource: githubSource(),
            multiTenant: isMultiTenant,
            out: (o) => {
              console.log(JSON.stringify(o));
              // Texto plano además del JSON: Railway guarda el JSON en «attributes» y deja «message» vacío.
              const r = o as { ok?: boolean; motivo?: unknown };
              if (r && r.ok === false) console.log(`studio-import FALLO motivo=${String(r.motivo ?? "sin motivo")}`);
            },
            withDeps: async (fn) => {
              const dsn = await registry.getActiveDsn(STUDIO_TENANT);
              if (!dsn) throw new Error("empresa sin base activa");
              setConnectionResolver((id) => (id === STUDIO_TENANT ? dsn : null));
              const { withStudioBatchDeps } = await import("../studioImport/batch");
              return withStudioBatchDeps(STUDIO_TENANT, fn);
            },
          },
        );
        if (res.code !== 0) process.exitCode = 1;
        break;
      }
      case "commercial-integrity": {
        // Solo lectura: recuentos y huellas de suscripciones, partidas, pedidos, pagos, Stripe y licencias (sin datos
        // personales) para comprobar que una operación del catálogo no ha tocado nada de eso.
        const crmUrl = process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL (base del CRM)");
        const crmPool = mysql.createPool({ uri: crmUrl, connectionLimit: 2 });
        try {
          console.log(JSON.stringify({ orden: cmd, ...(await commercialIntegrity(crmPool, pool)) }));
        } finally {
          await crmPool.end().catch(() => undefined);
        }
        break;
      }
      case "tpv-acquired-rights": {
        // Derecho adquirido del TPV (opción A, 10/11/2026): concede la licencia tpv-acquired-rights a cada empresa con la
        // caja del plan (bill-cash active, read_only o suspended). Simulación salvo --apply; idempotente. Se ejecuta
        // ANTES de publicar el reparto por planes de la 0064 (server/licensing/tpvAcquiredRights.ts).
        const rep = await seedTpvAcquiredRights({ candidates: mysqlSeedCandidates(pool), store: new MysqlCapabilityStore(pool), writeMarker: mysqlSeedMarkerWriter(pool) }, { apply: flag("--apply") });
        print({ ...rep, concedidas: rep.concedidas.length, yaConcedidas: rep.yaConcedidas.length, empresas: rep.concedidas });
        break;
      }
      case "erm-setup": {
        // Base del Resource Manager en el servidor de BD de la plataforma (el primero o el por defecto), en la red privada
        if (!servers) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL (servidor de la base de medición)");
        const alias = process.env.PROVISIONING_DB_DEFAULT_SERVER || servers.aliases()[0];
        const srv = servers.server(alias);
        const res = await runErmSetup({ admin: servers.admin(alias), host: srv.host, port: srv.port, password: process.env.ES_ERM_PASSWORD, apply: flag("--apply") });
        print({ servidor: alias, ...res });
        if (res.grants === "excess" || (res.probe && !(res.probe.write && res.probe.deleteDenied && res.probe.ddlDenied && res.probe.otherDbDenied))) process.exitCode = 1;
        break;
      }
      case "plan-price-reader":
      case "plan-price-reader-revert": {
        // Usuario de solo lectura del catálogo publicado (scripts/deploy/planPriceLectura.ts). Red privada de Railway; la contraseña
        // llega por variable de entorno (referencia a MySQL.ES_PLAN_PRICE_RO_PASSWORD) y nunca se imprime. Simulación salvo --apply.
        if (!servers) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL (servidor de la base del CRM)");
        const crm = parseDbUrl(process.env.CRM_DATABASE_URL || die("Falta CRM_DATABASE_URL (base del CRM)"));
        // El servidor administrado que contiene la base del CRM (sin él no se toca nada)
        let alias: string | null = null;
        for (const a of servers.aliases()) {
          const [r] = await servers.admin(a).query<mysql.RowDataPacket[]>("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [crm.database]);
          if (r.length) {
            alias = a;
            break;
          }
        }
        if (!alias) die("La base del CRM no está en ningún servidor administrado de esta orden");
        const admin = servers.admin(alias);
        const password = process.env[PLAN_PRICE_PASSWORD_VAR];
        const apply = flag("--apply");
        const safe = (o: unknown) => print(JSON.parse(redact(JSON.stringify(o), [password])));
        try {
          if (cmd === "plan-price-reader") {
            for (const l of describePlan({ crmDb: crm.database }, "apply")) console.log(l);
            const res = await runPlanPriceSetup({ admin, crmDb: crm.database, conn: { host: crm.host, port: crm.port }, password, apply });
            safe({ servidor: alias, apply, ...res });
            if (res.grants === "excess" || (apply && !planPriceProbeOk(res))) process.exitCode = 1;
          } else {
            for (const l of describePlan({ crmDb: crm.database }, "revert")) console.log(l);
            safe({ servidor: alias, ...(await runPlanPriceRevert({ admin, crmDb: crm.database, apply })) });
          }
        } catch (e) {
          die(redact(String((e as Error).message), [password]));
        }
        break;
      }
      case "db-status": {
        // Foto de SOLO LECTURA de las conexiones de cada servidor administrado (dbStatus.ts): recuentos, sin consultas ni direcciones.
        if (!servers) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL");
        for (const a of servers.aliases()) {
          const admin = servers.admin(a);
          print({ servidor: a, ...(await readDbStatus({ query: async (sql) => (await admin.query<mysql.RowDataPacket[]>(sql))[0] })) });
        }
        break;
      }
      case "catalog-grants-big-elephant":
      case "catalog-grants-big-elephant-revert": {
        // Concesiones del catálogo publicado a big-elephant por la vía de la API (mismo servicio y validaciones), sin navegador.
        // Lista cerrada de 4 pares fuente+colección; simulación salvo --apply; idempotente; la inversa revoca solo esas 4.
        const dataStore = new MysqlDataGrantStore(pool);
        try {
          const rows = await runBigElephantGrants(
            {
              store: dataStore,
              service: new DataGrantService(dataStore),
              sources: SOURCE_DESCRIPTORS,
              tenantExists: async (id) => !!(await store.getTenant(id)),
              audit: (tenantId, action, details) => registry.recordEvent(tenantId, actor, action, details),
              actor: actorLabel,
            },
            { mode: cmd === "catalog-grants-big-elephant" ? "grant" : "revoke", apply: flag("--apply") },
          );
          print({ orden: cmd, apply: flag("--apply"), concesiones: rows });
        } catch (e) {
          die(String((e as Error).message));
        }
        break;
      }
      case "restore-tenant": {
        // --any: prueba de restauración sin depender de una empresa concreta (la primera no retirada con copia verificada)
        let picked: string | null = pos[0] ?? null;
        if (!picked && flag("--any")) {
          if (flag("--switch")) die("--any no admite --switch: solo restaura en una base nueva");
          for (const t of await store.listTenants()) {
            if (t.status === "deleted" || t.status === "deleting") continue;
            if ((await inventory.list({ targetKind: "tenant", targetId: t.id, status: "ok", limit: 1 }))[0]) {
              picked = t.id;
              break;
            }
          }
          if (!picked) {
            console.log(JSON.stringify({ omitido: true, motivo: "No hay ninguna empresa con copia verificada que restaurar" }));
            break;
          }
        }
        const id = picked ?? die("Falta <empresa> (o --any)");
        if (!servers) die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL (servidor donde restaurar)");
        const backupId = opt("--backup") ? Number(opt("--backup")) : undefined;
        const preCopy = opt("--pre-migration");
        if (preCopy !== undefined) {
          if (!COPY_ID_RE.test(preCopy) || backupId !== undefined || source !== "primary") die("--pre-migration <copia>: identificador de pre-migration-copies, sin --backup ni --source secondary");
          if (!(await listPreMigrationCopies(storageOrDie(), id)).some((c) => c.copyId === preCopy)) die("Esa copia previa no existe para la empresa");
        }
        const manifestKey = preCopy ? preMigrationKeys(id, preCopy).manifest : undefined;
        if (!flag("--apply")) {
          let copia: Record<string, unknown> | null = null;
          if (preCopy) copia = { id: preCopy, origen: "pre-migration" };
          else if (source === "secondary") {
            if (!copies) die("Falta la migración 0011 del registro (backup_copies)");
            const rows = await copies.list({ destination: "secondary", targetKind: "tenant", targetId: id, status: "ok", limit: backupId ? 5000 : 1 });
            const c = backupId ? rows.find((r) => r.backupId === backupId) : rows[0];
            copia = c ? { id: c.backupId, origen: "secondary", fecha: new Date(c.finishedAt).toISOString() } : null;
          } else {
            const rec = backupId ? await inventory.get(backupId) : (await inventory.list({ targetKind: "tenant", targetId: id, status: "ok", limit: 1 }))[0];
            copia = rec ? { id: rec.id, origen: "primary", estado: rec.status, fecha: new Date(rec.finishedAt ?? rec.startedAt).toISOString(), clave: rec.keyId } : null;
          }
          const alias = opt("--server") ?? (await store.getActiveDatabase(id))?.serverAlias ?? null;
          print({ simulacion: true, empresa: id, origen: source, copia, servidor: alias, baseNueva: restoredDatabaseName(id, Date.now()), conmutar: flag("--switch") });
          console.log("[dry-run] usa --apply para restaurar en una base nueva (y --switch para apuntar el registro a ella)");
          break;
        }
        // Qué se perdería al conmutar (mismo servidor que la base actual); null si no se puede comparar
        const impact = async (database: string, alias: string): Promise<RestoreImpact | null> => {
          const [dsn, active] = await Promise.all([registry.getActiveDsn(id).catch(() => null), store.getActiveDatabase(id)]);
          const live = dsn ? dbNameOf(dsn) : null;
          if (!live || active?.serverAlias !== alias) return null;
          return restoreImpact(servers!.adminUrl(alias), live, database).catch(() => null);
        };
        const report = (x: RestoreImpact | null) => console.log(JSON.stringify({ orden: cmd, tenant: id, seperderiaAlConmutar: x ?? "no se puede calcular" }));
        const rep = await restoreTenant(
          { storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env), inventory, copies, servers, registry, reader: store },
          {
            tenantId: id,
            backupId,
            manifestKey,
            source,
            serverAlias: opt("--server"),
            switch: flag("--switch"),
            actor,
            beforeSwitch: async (restored) => {
              const x = await impact(restored.database, restored.serverAlias);
              report(x);
              const accepted = opt("--accept-loss");
              const needed = x ? String(x.total) : "desconocida";
              if ((x === null || x.total > 0) && accepted !== needed) {
                throw new Error(`No se conmuta: se perderían datos posteriores a la copia. Con la empresa detenida, repite con --accept-loss ${needed}. Base restaurada conservada: ${restored.database}`);
              }
            },
          },
        );
        console.log(JSON.stringify({ orden: cmd, ...rep }));
        if (!rep.switched && rep.serverAlias) report(await impact(rep.database, rep.serverAlias));
        if (!rep.verification.ok) process.exitCode = 1;
        break;
      }
      case "restore-platform": {
        const kind = (pos[0] ?? die("Falta registry|crm")) as "registry" | "crm";
        if (kind !== "registry" && kind !== "crm") die("Destino no válido: registry o crm");
        const envName = opt("--admin-url-env") ?? die("Falta --admin-url-env <VARIABLE>");
        const adminUrl = process.env[envName] ?? die(`La variable ${envName} no está definida`);
        const database = opt("--database") ?? die("Falta --database <base nueva>");
        if (!flag("--apply")) {
          console.log(`[dry-run] restaurar ${kind} (origen ${source}) en la base NUEVA ${database} (usa --apply)`);
          break;
        }
        const rep = await restorePlatformDatabase(
          { storage: sourceStorageOrDie(source), ring: backupKeyringFromEnv(process.env), inventory, copies },
          { kind, backupId: opt("--backup") ? Number(opt("--backup")) : undefined, source, adminUrl, database, actor: actorLabel },
        );
        print(rep);
        if (!rep.verification.ok) process.exitCode = 1;
        break;
      }
      default:
        die(`Orden desconocida: ${cmd}`);
    }
  } finally {
    await servers?.end();
    await pool.end();
  }
}

/** Reconstrucción total desde un destino de copias a un servidor nuevo (docs/runbooks/RECUPERACION_TOTAL.md). */
async function rebuild(source: BackupDestination) {
  const envName = opt("--admin-url-env") ?? die("Falta --admin-url-env <VARIABLE> (servidor MySQL NUEVO)");
  const adminUrl = process.env[envName] ?? die(`La variable ${envName} no está definida`);
  const cfg = parseDatabaseServers(process.env) ?? die("Falta PROVISIONING_DB_SERVERS o PROVISIONING_DB_ADMIN_URL (servidores nuevos de las empresas)");
  const alias = opt("--server") ?? die("Falta --server <alias del servidor nuevo>");
  const registryDatabase = opt("--registry-db") ?? "es_registry";
  const crmDatabase = opt("--crm-db") ?? null;
  const storage = sourceStorageOrDie(source);
  const ring = backupKeyringFromEnv(process.env);
  keyringFromEnv(process.env); // REGISTRY_KEYS obligatorio: sin él no se puede volver a cifrar el DSN de cada empresa
  const media = flag("--to-media") ? (filesOutOrDie() as MediaTarget) : null;
  if (!flag("--apply")) {
    const pkg = await readRecoveryPackage(storage, ring).catch((e) => die(`Paquete de recuperación ilegible: ${safeError(e)}`));
    print({
      simulacion: true,
      origen: storage.describe(),
      paquete: pkg ? { generatedAt: pkg.generatedAt, empresas: pkg.tenants.map((t) => `${t.id} (${t.status})`) } : null,
      registro: registryDatabase,
      crm: crmDatabase,
      servidorEmpresas: alias,
      ficheros: media ? media.describe() : "no (falta --to-media)",
    });
    console.log("[dry-run] usa --apply para reconstruir (bases NUEVAS; no toca nada existente)");
    return;
  }
  const servers = new DatabaseServers(cfg);
  try {
    const rep = await rebuildPlatform({
      storage,
      source,
      ring,
      registryRing: () => keyringFromEnv(process.env),
      adminUrl,
      registryDatabase,
      crmDatabase,
      servers,
      serverAlias: alias,
      media,
      registryMigrationsDir: path.resolve(process.cwd(), "db/registry"),
      actor,
      only: opt("--only")?.split(",").filter(Boolean),
      log,
    });
    print(rep);
    if (!rep.ok) process.exitCode = 1;
  } finally {
    await servers.end();
  }
}

main().catch((e) => {
  // La conciliación nunca muestra mensajes de error (ni los de la conexión al registro), solo su código
  console.error(`Orden fallida: ${cmd === "conciliacion-pagos" || cmd === "diagnostico-economico" ? `${cmd} ${codigoError(e)}` : safeError(e)}`);
  process.exit(1);
});
