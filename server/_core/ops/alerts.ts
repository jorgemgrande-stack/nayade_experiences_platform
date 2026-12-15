/**
 * Alertas operativas: evalúa reglas sobre el estado real (registro, uso, cuotas, licencias,
 * copias) y abre/cierra incidencias de forma idempotente.
 */
import type { Entitlement } from "../modules/entitlements";
import type { Quota, UsageStore } from "../erm/types";
import { windowStart } from "../erm/quota";
import { collectorStatus } from "../erm/insights";
import type { TenantRegistryReader } from "../tenantRegistry/store";
import type { IncidentService } from "./incidents";

export interface AlertDeps {
  reader: Pick<TenantRegistryReader, "listTenants">;
  incidents: IncidentService;
  usage?: UsageStore;
  quotas?: { listQuotas(tenantId: string): Promise<Quota[]> };
  entitlements?: { listEntitlements(tenantId: string): Promise<Entitlement[]> };
  /** Último respaldo verificado por tenant (ms epoch). */
  lastBackupAt?: () => Promise<Record<string, number>>;
  /** ¿Algún intento de copia de la empresa terminó en fallo? Solo se consulta si aún no tiene ninguna copia correcta. */
  firstBackupFailed?: (tenantId: string) => Promise<boolean>;
  /** Tenants con alta fallida. */
  failedProvisioning?: () => Promise<string[]>;
  /**
   * Aviso INFORMATIVO interno de almacenamiento ocupado de Academy (aula) por empresa. Sin `thresholdBytes` (por defecto) no
   * se evalúa nada. No bloquea subidas, no cambia cuotas y no avisa a clientes: solo abre una incidencia `info` de operaciones.
   */
  academyStorage?: { thresholdBytes: number | null | undefined; read: (tenantId: string) => Promise<number | null> };
  now?: () => number;
  /** Horas sin consumo registrado de NINGUNA empresa para dar la medición por caída (por defecto 12 h; crítico al doble). */
  ermStaleHours?: number;
  /** Antigüedad máxima de un respaldo (por defecto 36 h; crítico al doble). */
  backupMaxAgeMs?: number;
  /**
   * Destino secundario de copias (registro 0011). Solo se evalúa si alguna vez hubo un intento en el
   * secundario: sin secundario configurado no hay alertas nuevas.
   */
  secondaryBackups?: {
    lastSuccessAt: () => Promise<Record<string, number>>;
    latestAttempts: () => Promise<Array<{ targetKind: string; targetId: string; status: string; error: string | null }>>;
    maxAgeMs?: number;
  };
}

export interface AlertRunResult {
  raised: number;
  resolved: number;
  active: string[];
}

const DAY = 86_400_000;

/** Umbral informativo de Academy en bytes desde `ACADEMY_STORAGE_INFO_GB`; ausente, vacío o ≤ 0 = apagado (por defecto). */
export function academyStorageInfoBytes(env: Record<string, string | undefined>): number | null {
  const gb = Number((env.ACADEMY_STORAGE_INFO_GB ?? "").trim().replace(",", "."));
  return Number.isFinite(gb) && gb > 0 ? Math.round(gb * 1024 ** 3) : null;
}

export async function runAlerts(d: AlertDeps): Promise<AlertRunResult> {
  const now = (d.now ?? Date.now)();
  const active = new Set<string>();
  let raised = 0;
  const raise = async (
    key: string,
    kind: string,
    severity: "info" | "warning" | "critical",
    title: string,
    tenantId: string | null,
    details: Record<string, string | number | boolean | null> = {},
  ) => {
    active.add(key);
    await d.incidents.raise({ dedupeKey: key, kind, severity, title, tenantId, details });
    raised++;
  };

  const tenants = await d.reader.listTenants();
  const backups = d.lastBackupAt ? await d.lastBackupAt() : null;
  const maxAge = d.backupMaxAgeMs ?? 36 * 3_600_000;

  for (const t of tenants) {
    if (t.status === "grace") await raise(`tenant.grace:${t.id}`, "tenant.grace", "warning", `Impago en gracia: ${t.displayName}`, t.id);
    if (t.status === "suspended") await raise(`tenant.suspended:${t.id}`, "tenant.suspended", "warning", `Tenant suspendido: ${t.displayName}`, t.id, { reason: t.statusReason });

    if (backups && (t.status === "active" || t.status === "trial" || t.status === "grace")) {
      const last = backups[t.id];
      if (last) {
        const age = now - last;
        if (age > maxAge) {
          await raise(`backup.stale:${t.id}`, "backup.stale", age > 2 * maxAge ? "critical" : "warning", `Sin copia reciente: ${t.displayName}`, t.id, { ageHours: Math.round(age / 3_600_000) });
        }
      } else {
        // Empresa sin ninguna copia: se espera a su primera ejecución programada, con el mismo plazo máximo desde el alta
        const failed = d.firstBackupFailed ? await d.firstBackupFailed(t.id) : false;
        const deadline = t.createdAt.getTime() + maxAge;
        if (!failed && now <= deadline) {
          await raise(`backup.first_pending:${t.id}`, "backup.first_pending", "info", `Primera copia pendiente: ${t.displayName}`, t.id, { hoursLeft: Math.ceil((deadline - now) / 3_600_000) });
        } else {
          await raise(`backup.stale:${t.id}`, "backup.stale", "critical", `${failed ? "Primera copia fallida" : "Primera copia fuera de plazo"}: ${t.displayName}`, t.id, { ageHours: null });
        }
      }
    }

    if (d.quotas && d.usage && (t.status === "active" || t.status === "trial" || t.status === "grace")) {
      for (const q of await d.quotas.listQuotas(t.id)) {
        if (q.period === "minute" || q.limit <= 0) continue;
        const from = windowStart(q.period, now);
        const used = await d.usage.sum(t.id, q.metric, from, now + 3_600_000);
        const ratio = used / q.limit;
        if (ratio >= 0.8) {
          await raise(
            `quota:${t.id}:${q.metric}:${q.period}`,
            "quota.near",
            ratio >= 1 ? "critical" : "warning",
            `Cuota ${ratio >= 1 ? "agotada" : "al " + Math.round(ratio * 100) + " %"}: ${q.metric} (${q.period})`,
            t.id,
            { used: Math.round(used), limit: q.limit },
          );
        }
      }
    }

    // Academy: ocupado ahora (acumulado, no lo subido este mes) frente a un umbral informativo; lectura fallida = sin aviso
    const academyLimit = d.academyStorage?.thresholdBytes;
    if (d.academyStorage && typeof academyLimit === "number" && academyLimit > 0 && (t.status === "active" || t.status === "trial" || t.status === "grace")) {
      const used = await d.academyStorage.read(t.id).catch(() => null);
      if (used !== null && used >= academyLimit) {
        await raise(`academy.storage_info:${t.id}`, "academy.storage_info", "info", `Academy: almacenamiento del aula ocupado ${(used / 1024 ** 3).toFixed(1)} GB (umbral informativo ${(academyLimit / 1024 ** 3).toFixed(1)} GB): ${t.displayName}`, t.id, {
          usedBytes: Math.round(used),
          thresholdBytes: Math.round(academyLimit),
          informationalOnly: true,
        });
      }
    }

    if (d.entitlements) {
      for (const e of await d.entitlements.listEntitlements(t.id)) {
        if (e.status === "active" && e.validUntil) {
          const left = e.validUntil.getTime() - now;
          if (left > 0 && left < 3 * DAY) {
            await raise(`entitlement.expiring:${t.id}:${e.moduleId}`, "entitlement.expiring", "info", `Licencia a punto de caducar: ${e.moduleId}`, t.id, { hoursLeft: Math.round(left / 3_600_000) });
          }
        }
      }
    }
  }

  // Destino secundario: retraso por empresa y fallo del último intento de cualquier destino
  if (d.secondaryBackups) {
    const attempts = await d.secondaryBackups.latestAttempts();
    if (attempts.length) {
      const last = await d.secondaryBackups.lastSuccessAt();
      const secMax = d.secondaryBackups.maxAgeMs ?? maxAge;
      for (const t of tenants) {
        if (t.status !== "active" && t.status !== "trial" && t.status !== "grace") continue;
        const at = last[t.id];
        const age = at ? now - at : Infinity;
        if (age > secMax) {
          await raise(`backup.secondary_stale:${t.id}`, "backup.secondary_stale", age > 2 * secMax ? "critical" : "warning", `Sin copia reciente en el destino secundario: ${t.displayName}`, t.id, {
            ageHours: at ? Math.round(age / 3_600_000) : null,
          });
        }
      }
      for (const a of attempts) {
        if (a.status !== "failed") continue;
        await raise(`backup.secondary_failed:${a.targetKind}:${a.targetId}`, "backup.secondary_failed", "warning", `Fallo de la copia en el destino secundario: ${a.targetKind} ${a.targetId}`, a.targetKind === "tenant" || a.targetKind === "files" ? a.targetId : null, {
          error: a.error ? a.error.slice(0, 200) : null,
        });
      }
    }
  }

  // Medición del Resource Manager: si ninguna empresa en servicio registra consumo en muchas horas, el recolector o su
  // base de datos están caídos (sin esta alerta, el consumo dejaría de verse sin que nadie lo supiera)
  if (d.usage) {
    const live = tenants.filter((t) => t.status === "active" || t.status === "trial" || t.status === "grace").map((t) => t.id);
    if (live.length) {
      const ages = (await collectorStatus(d.usage, live, now)).map((x) => x.ageHours);
      const known = ages.filter((x): x is number => x !== null);
      const freshest = known.length ? Math.min(...known) : null;
      const limit = d.ermStaleHours ?? 12;
      if (freshest === null || freshest > limit) {
        await raise("erm.collector_stale", "erm.collector_stale", freshest === null || freshest > 2 * limit ? "critical" : "warning", "El Resource Manager no registra consumo de ninguna empresa", null, {
          tenants: live.length,
          freshestAgeHours: freshest,
        });
      }
    }
  }

  if (d.failedProvisioning) {
    for (const id of await d.failedProvisioning()) {
      await raise(`provisioning.failed:${id}`, "provisioning.failed", "warning", `Alta fallida: ${id}`, id);
    }
  }

  // Lo que ya no se observa se cierra solo
  let resolved = 0;
  for (const prefix of ["tenant.", "backup.", "quota.", "entitlement.", "provisioning.", "erm.", "academy."]) {
    resolved += await d.incidents.autoResolve(active, prefix);
  }
  // Ritmo de fallos (rate.*: correo, Stripe, pedidos…): se abren al repetirse; sin repeticiones en 24 h, se cierran
  resolved += await d.incidents.autoResolveQuiet("rate.", 24 * 3_600_000, now);
  return { raised, resolved, active: Array.from(active) };
}
