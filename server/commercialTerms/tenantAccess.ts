/**
 * Estado de la empresa en el registro cuando termina (o vuelve) un contrato personalizado cobrado en Stripe.
 *
 * Hasta ahora SOLO los pedidos movían el estado de la empresa (`orchestrator/tenantStatus.ts`): un contrato negociado no tiene pedido,
 * así que al terminar la empresa seguía `active` y su web pública, formularios y tienda seguían abiertos (hallazgo del 30/11/2026).
 *
 * Regla (la misma que el cobro ordinario): suscripción FINALIZADA → `suspended` (lifecycle.ts: sin web pública, sin escrituras de
 * negocio, panel en consulta; el middleware de empresa lo aplica en el servidor y muestra la página neutra de servicio no
 * disponible). No se borra nada: dominio, contenido y datos se conservan. Un cobro nuevo verificado de la misma empresa la devuelve
 * a `active` (reactivación; `suspended → active` es una transición permitida). Nunca se tocan estados que decide un operador
 * (provisioning, archived, deleting, deleted) y un fallo aquí nunca deshace el cobro ni el fin: lo repara la conciliación.
 */
import type { TenantStatus } from "../_core/tenantRegistry/contract";
import type { Actor } from "../_core/tenantRegistry/service";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";

export interface NegotiatedTenantAccess {
  ended(tenantId: string, reason: string): Promise<void>;
  reopened(tenantId: string, reason: string): Promise<void>;
}

export function negotiatedTenantAccess(d: {
  getTenant(tenantId: string): Promise<{ id: string; status: TenantStatus } | null>;
  setStatus(tenantId: string, to: TenantStatus, actor: Actor, opts: { reason?: string }): Promise<unknown>;
}): NegotiatedTenantAccess {
  const actor: Actor = { type: "system", id: "negotiated-billing" };
  const move = async (tenantId: string, from: TenantStatus[], to: TenantStatus, reason: string) => {
    try {
      const t = await d.getTenant(tenantId);
      if (!t || !from.includes(t.status)) return;
      await d.setStatus(tenantId, to, actor, { reason });
      opsLog("info", "CommercialTerms", "tenant_status_synced", { tenantId, from: t.status, to, reason });
    } catch (e) {
      opsLog("error", "CommercialTerms", "tenant_status_sync_failed", { tenantId, to, error: e instanceof Error ? e.name : "error" });
      recordFailure("orders.tenant_sync_failed");
    }
  };
  return {
    ended: (tenantId, reason) => move(tenantId, ["trial", "active", "grace"], "suspended", reason),
    reopened: (tenantId, reason) => move(tenantId, ["suspended"], "active", reason),
  };
}
