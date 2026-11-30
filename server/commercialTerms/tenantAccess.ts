/**
 * Estado de la empresa en el registro cuando termina (o vuelve) un contrato personalizado cobrado en Stripe.
 *
 * Hasta ahora SOLO los pedidos movían el estado de la empresa (`orchestrator/tenantStatus.ts`): un contrato negociado no tiene pedido,
 * así que al terminar la empresa seguía `active` y su web pública, formularios y tienda seguían abiertos (hallazgo del 30/11/2026).
 *
 * Alcance (decisión de Dirección 30/11/2026, aislado del resto):
 *  - SOLO actúa si `enabled(tenantId)` (baja automática encendida Y la empresa en el piloto, que falla cerrado). Con todo apagado o
 *    fuera del piloto no hay ninguna transición: comportamiento previo intacto.
 *  - ORIGEN persistido: la suspensión que hace este flujo guarda como motivo del registro `${NEGOTIATED_END_ORIGIN}` (Tenant.statusReason).
 *    Solo ESE origen se reactiva con un cobro nuevo verificado; una suspensión administrativa (otro motivo u operador) nunca se
 *    reactiva ni se altera aquí. Solo se suspende desde trial/active/grace (nunca estados de operador ni una suspensión ya existente).
 *  - Solo SUSPENDE si NINGÚN otro servicio vigente de la empresa lo mantiene (otro cobro negociado vivo, que comprueba quien llama, o un
 *    pedido estándar vigente, `keepsService`: lo que ya contempla `desiredTenantStatus`). Pasar de un negociado a una estándar no suspende.
 *  - Concurrencia: ambas transiciones usan la versión del registro leída (`expectedVersion`, bloqueo optimista del registro). Si entre la
 *    lectura y la escritura un operador cambió el estado (suspensión administrativa, archivado…), NO se pisa: se descarta sin error.
 *  - Idempotente: repetir `ended` (conciliación) no cambia nada si la empresa ya está suspendida; un fallo nunca deshace el cobro ni el fin.
 *
 * Suspendida = lifecycle.ts `suspended` (sin web pública, sin escrituras de negocio, panel en consulta): el middleware de empresa lo aplica
 * en servidor y muestra la página neutra de servicio no disponible. No se borra nada.
 */
import type { TenantStatus } from "../_core/tenantRegistry/contract";
import type { Actor } from "../_core/tenantRegistry/service";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";

/** Motivo (Tenant.statusReason) de una suspensión por el FIN COMERCIAL de un contrato negociado. */
export const NEGOTIATED_END_ORIGIN = "commercial:negotiated_end";

export interface NegotiatedTenantAccess {
  /** `changed`: la suspendió ahora; `already`: ya estaba suspendida por este origen; `skipped`: no actúa (fuera de alcance, estado ajeno, fallo). */
  ended(tenantId: string): Promise<"changed" | "already" | "skipped">;
  /** `changed`: la reactivó (solo el origen propio); `skipped`: no actúa. */
  reopened(tenantId: string): Promise<"changed" | "skipped">;
}

export function negotiatedTenantAccess(d: {
  getTenant(tenantId: string): Promise<{ id: string; status: TenantStatus; statusReason?: string | null; registryVersion?: number } | null>;
  setStatus(tenantId: string, to: TenantStatus, actor: Actor, opts: { reason?: string; expectedVersion?: number }): Promise<unknown>;
  /** ¿Mantiene el servicio algún pedido estándar vigente de la empresa (active/grace según `desiredTenantStatus`)? */
  keepsService?(tenantId: string): Promise<boolean>;
  /** Alcance autorizado: baja automática encendida y empresa en el piloto. */
  enabled(tenantId: string): Promise<boolean>;
}): NegotiatedTenantAccess {
  const actor: Actor = { type: "system", id: "negotiated-billing" };
  const guarded = async <T>(tenantId: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      if (!(await d.enabled(tenantId))) return fallback;
      return await fn();
    } catch (e) {
      // Cambio concurrente del registro (versión distinta): se respeta lo que hizo la otra parte; nada que reintentar aquí
      if ((e as { code?: string } | null)?.code === "stale_version") {
        opsLog("warn", "CommercialTerms", "tenant_status_concurrent_change", { tenantId });
        return fallback;
      }
      opsLog("error", "CommercialTerms", "tenant_status_sync_failed", { tenantId, error: e instanceof Error ? e.name : "error" });
      recordFailure("orders.tenant_sync_failed");
      return fallback;
    }
  };
  return {
    ended: (tenantId) =>
      guarded<"changed" | "already" | "skipped">(tenantId, "skipped", async () => {
        const t = await d.getTenant(tenantId);
        if (!t) return "skipped";
        if (t.status === "suspended") return t.statusReason === NEGOTIATED_END_ORIGIN ? "already" : "skipped";
        if (!(["trial", "active", "grace"] as TenantStatus[]).includes(t.status)) return "skipped";
        // Otro servicio vigente (p. ej. una suscripción estándar tras pasar de negociado a estándar) mantiene la empresa: no se suspende
        if (d.keepsService && (await d.keepsService(tenantId))) return "skipped";
        await d.setStatus(tenantId, "suspended", actor, { reason: NEGOTIATED_END_ORIGIN, ...(t.registryVersion !== undefined ? { expectedVersion: t.registryVersion } : {}) });
        opsLog("info", "CommercialTerms", "tenant_status_synced", { tenantId, from: t.status, to: "suspended", reason: NEGOTIATED_END_ORIGIN });
        return "changed";
      }),
    reopened: (tenantId) =>
      guarded<"changed" | "skipped">(tenantId, "skipped", async () => {
        const t = await d.getTenant(tenantId);
        // Solo el origen propio: una suspensión administrativa u otra nunca se reactiva por un cobro
        if (!t || t.status !== "suspended" || t.statusReason !== NEGOTIATED_END_ORIGIN) return "skipped";
        await d.setStatus(tenantId, "active", actor, { reason: "commercial:payment_active", ...(t.registryVersion !== undefined ? { expectedVersion: t.registryVersion } : {}) });
        opsLog("info", "CommercialTerms", "tenant_status_synced", { tenantId, from: "suspended", to: "active", reason: "commercial:payment_active" });
        return "changed";
      }),
  };
}
