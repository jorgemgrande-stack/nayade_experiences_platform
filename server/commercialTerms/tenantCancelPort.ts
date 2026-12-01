/**
 * Baja de la suscripción por la propia empresa cuando su contrato es PERSONALIZADO y se cobra en Stripe Billing de Big
 * Elephant (caso de referencia: Quantum Soulrise). Une `SubscriptionSelfService` (autoservicio del panel) con
 * `NegotiatedBillingService.setCancel` (la lógica de negocio que ya usan los operadores):
 *
 *  - Todo se resuelve desde el TENANT de la sesión → su empresa → SUS suscripciones → su fila de cobro. Nunca desde un
 *    identificador del navegador: otra empresa, otro contrato u otra suscripción no existen para esta llamada.
 *  - Solo cuenta el cobro enlazado y vivo (`LINKED_STATES`). Dos cobros enlazados a la misma empresa son ambiguos: se rechaza
 *    (conflicto) en lugar de elegir uno.
 *  - La orden queda registrada en la fila (`cancelRequestedAt`): la sincronización de condiciones (`billing.ts`) y la
 *    conciliación la respetan (no deshacen el fin ni lo dan por «solo en Stripe») y, al terminar Stripe, la contratación
 *    termina con solo lectura (`READ_ONLY_DAYS`, igual que cualquier fin) en vez de quedar con licencias que nadie cobra.
 */
import type { CrmStore } from "../crm/store";
import type { NegotiatedCancelPort } from "../stripe/subscriptionSelfService";
import type { SubscriptionStore } from "../subscriptions/store";
import { LINKED_STATES, type TermsBillingStore } from "./billingStore";
import { NegotiatedBillingError, type NegotiatedBillingService } from "./stripeBilling";
import { cancellationReview } from "./cancellationPolicy";


export interface NegotiatedCancelPortDeps {
  crmStore: Pick<CrmStore, "list">;
  subscriptions: Pick<SubscriptionStore, "list">;
  billing: Pick<TermsBillingStore, "bySubscription">;
  /** Contratos del CRM de la empresa: sus campos estructurados deciden si la baja automática se puede VERIFICAR (cancellationPolicy.ts). */
  contracts: { list(entity: "contracts", f: { companyId: number }): Promise<Array<{ status: string; tenantId: string | null; endDate: number | null; noticeDays: number | null; autoRenew: boolean; minimumTerm?: "none" | "until_date" | null; minimumTermUntil?: number | null }>> };
  now: () => number;
  /** Interruptor del cobro de condiciones personalizadas (deshacer una baja vuelve a cobrar: lo exige). */
  billingEnabled: () => boolean;
  negotiated: Pick<NegotiatedBillingService, "setCancel">;
}

export function negotiatedCancelPort(d: NegotiatedCancelPortDeps): NegotiatedCancelPort {
  return {
    lookup: async (tenantId) => {
      const companies = (await d.crmStore.list("companies", { tenantId }, { limit: 2 })).filter((c) => c.tenantId === tenantId);
      if (companies.length !== 1) return null;
      const company = companies[0];
      const linked = [];
      for (const s of (await d.subscriptions.list({ companyId: company.id })).filter((x) => x.companyId === company.id && (x.tenantId === tenantId || x.tenantId === null))) {
        const row = await d.billing.bySubscription(s.id);
        if (row && row.stripeSubscriptionId && LINKED_STATES.includes(row.status)) linked.push({ s, row });
      }
      if (linked.length === 0) return null;
      if (linked.length > 1) throw new NegotiatedBillingError("conflict", "Hay más de una suscripción cobrada con condiciones personalizadas: lo revisa nuestro equipo");
      const { s, row } = linked[0];
      return {
        subscriptionId: s.id,
        companyId: company.id,
        billingEnabled: d.billingEnabled(),
        billingStatus: row.status,
        cancelAt: row.cancelAt,
        periodEnd: row.currentPeriodEnd,
        cancelRequestedAt: row.cancelRequestedAt ?? null,
        internalEnding: s.status === "canceled" || s.cancelAt !== null,
        review: cancellationReview(await d.contracts.list("contracts", { companyId: company.id }), tenantId, { now: d.now(), periodEnd: row.currentPeriodEnd }),
      };
    },
    // La orden se da sobre la suscripción que `lookup` resolvió en esta misma petición; `setCancel` vuelve a comprobar el enlace
    setCancel: async (subscriptionId, cancel, actor) => void (await d.negotiated.setCancel(subscriptionId, cancel, actor)),
  };
}
