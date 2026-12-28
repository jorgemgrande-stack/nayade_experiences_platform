/**
 * Barrido de recuperación de pagos, por empresa: retoma los avisos vencidos, ejecuta los efectos pendientes y retira el
 * contenido antiguo. Lo coordina el programador de tareas (una réplica por empresa). Nunca llama a Redsys ni cobra.
 */
import { scheduleTenantInterval } from "../_core/tenantRegistry/scheduler";
import { defaultDb, errorText, isMissingTable, newClaimToken, paymentRecoveryConfigured, paymentRecoveryEnabled, requireRecoveryTables, LEASE_MS, type DbProvider } from "./common";
import { notificationStore } from "./notificationStore";
import { processNotification, type PaymentProcessor } from "./inbox";
import { runDueEffects, type EffectHandler } from "./effects";
import { alertEffect } from "./ledger";

export const PAYMENT_RECOVERY_JOB = "payment-recovery";
export const SWEEP_INTERVAL_MS = 2 * 60_000;
/** Avisos y efectos por empresa y pasada: se procesan de uno en uno, así que ocupan como mucho una conexión a la vez. */
export const SWEEP_BATCH = 10;

/** Aquí registra cada efecto quien lo implementa; sin manejadores no se consulta el libro. */
export const effectHandlers: Record<string, EffectHandler> = {};

export interface SweepDeps {
  processor: PaymentProcessor;
  db?: DbProvider;
  now?: () => number;
  batch?: number;
  leaseMs?: number;
  signal?: AbortSignal;
}

export interface SweepSummary {
  skipped?: "apagado" | "sin_tablas";
  notices: Record<"done" | "review" | "retry" | "failed" | "lost", number>;
  purged: number;
}

export async function runRecoverySweep(d: SweepDeps): Promise<SweepSummary> {
  const summary: SweepSummary = { notices: { done: 0, review: 0, retry: 0, failed: 0, lost: 0 }, purged: 0 };
  if (!paymentRecoveryEnabled()) return { ...summary, skipped: "apagado" };
  const db = d.db ?? defaultDb;
  const now = d.now ?? Date.now;
  const leaseMs = d.leaseMs ?? LEASE_MS;
  const store = notificationStore(db);
  try {
    await requireRecoveryTables(db);
    // Antes que los avisos: un aviso reintentado encuentra ya hecho lo que sus efectos pendientes puedan completar
    await import("./handlers");
    await runDueEffects({ handlers: effectHandlers, db, now, limit: d.batch ?? SWEEP_BATCH, leaseMs, onPersistentFailure: alertEffect });
    for (const id of await store.dueIds(now(), d.batch ?? SWEEP_BATCH)) {
      if (d.signal?.aborted) return summary;
      const token = newClaimToken();
      if (!(await store.claim(id, token, now(), leaseMs))) continue;
      summary.notices[await processNotification(id, token, d.processor, { store, db, now, leaseMs }, { retry: true })]++;
    }
    summary.purged = await store.purgePayloads(now());
  } catch (e) {
    if (isMissingTable(e)) return { ...summary, skipped: "sin_tablas" };
    throw e;
  }
  return summary;
}

export function startPaymentRecoveryJob(): void {
  // Sin ninguna empresa encendida no se registra ni el temporizador
  if (!paymentRecoveryConfigured()) return;
  console.log("[Jobs] Iniciando payment_recovery_job (cada 2 min)");
  scheduleTenantInterval(PAYMENT_RECOVERY_JOB, SWEEP_INTERVAL_MS, 60_000, async ({ signal }) => {
    if (!paymentRecoveryEnabled()) return;
    const routes = await import("../redsysRoutes");
    try {
      const r = await runRecoverySweep({ processor: { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending, applyRestaurant: routes.applyRestaurantResult }, signal });
      const n = r.notices;
      if (n.done + n.review + n.retry + n.failed > 0) console.log(`[PaymentRecovery] avisos: ${n.done} completados, ${n.review} a revisar, ${n.retry} reintentados, ${n.failed} agotados`);
    } catch (e) {
      console.error("[PaymentRecovery] Error en el barrido:", errorText(e));
      throw e;
    }
  });
}
