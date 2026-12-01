/**
 * Activación de un contrato: crea el tenant (aprovisionamiento) y arranca su suscripción.
 * Los cobros siguen desactivados mientras no haya proveedor de pagos configurado.
 */
import type { Actor } from "../_core/tenantRegistry/service";
import type { ProvisioningService } from "../_core/provisioning/service";
import type { SubscriptionService } from "../_core/billing/service";
import { opsLog } from "../_core/ops/log";
import type { AttachCustomerTenant, StripeStore } from "../stripe/store";
import type { ContractActivationPort } from "./service";

export function slugifyTenantId(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const id = /^[a-z]/.test(base) ? base : `t-${base}`;
  return id.length >= 3 ? id.replace(/-+$/, "") : `${id}-co`;
}

/** Completa el tenant del Customer (si lo hay y está vacío) y deja constancia; nunca lanza. */
export async function attachCustomerTenant(store: Pick<StripeStore, "attachCustomerTenant"> | undefined, companyId: number, tenantId: string): Promise<AttachCustomerTenant | "skipped" | "failed"> {
  if (!store) return "skipped";
  try {
    const r = await store.attachCustomerTenant(companyId, tenantId, Date.now());
    if (r === "attached") opsLog("info", "Stripe", "customer_tenant_attached", { companyId, tenantId });
    else if (r === "taken" || r === "other_tenant") opsLog("warn", "Stripe", "customer_tenant_not_attached", { companyId, tenantId, reason: r });
    return r;
  } catch (e) {
    opsLog("warn", "Stripe", "customer_tenant_attach_failed", { companyId, tenantId, error: e instanceof Error ? e.message : String(e) });
    return "failed";
  }
}

export function createContractActivation(deps: {
  provisioning: ProvisioningService;
  billing?: SubscriptionService;
  platformDomain: string;
  actor: Actor;
  /** Plantilla de sitio por defecto. */
  templateId?: string;
  /**
   * Bienvenida de la empresa (alta asistida) con el enlace para definir la contraseña del administrador.
   * Solo cuando el alta acaba de crear al administrador (hay token). Un fallo del aviso nunca rompe el alta.
   */
  notifyWelcome?: (to: string, info: { tenantId: string; companyName: string; domain: string | null; inviteToken: string }) => Promise<void>;
  /**
   * Customer de Stripe de la empresa (decisión 01/12, P1 bis): si ya existe sin `tenant_id` (p. ej. creado por un
   * servicio externo o un cargo), se completa con el tenant recién activado; nunca se cambia uno ya anotado ni se toma
   * el de otro Customer. Se resuelve al activar (el almacén puede montarse después de este puerto). Un fallo aquí no
   * rompe el alta.
   */
  stripeCustomers?: () => Pick<StripeStore, "attachCustomerTenant"> | undefined;
}): ContractActivationPort {
  return {
    async activate({ contract, company, contact }) {
      if (!contact?.email) throw new Error("El contrato necesita un contacto con correo para crear al administrador");
      const tenantId = company.tenantId ?? slugifyTenantId(company.name);
      const r = await deps.provisioning.run(
        {
          tenantId,
          displayName: company.name,
          adminEmail: contact.email,
          adminName: contact.name,
          platformDomain: deps.platformDomain,
          modules: contract.modules,
          templateId: deps.templateId,
        },
        deps.actor,
      );
      if (r.status !== "completed") {
        throw new Error(`El alta no se completó (${r.failedStep ?? "pendiente"}): ${r.error ?? "reintentar"}`);
      }
      await attachCustomerTenant(deps.stripeCustomers?.(), company.id, tenantId);
      if (deps.notifyWelcome && r.adminInviteToken)
        await deps.notifyWelcome(contact.email, { tenantId, companyName: company.name, domain: r.domain ?? `${tenantId}.${deps.platformDomain}`, inviteToken: r.adminInviteToken }).catch(() => undefined);
      if (deps.billing && contract.planId) {
        try {
          await deps.billing.startTrial({ tenantId, planId: contract.planId, modules: contract.modules });
        } catch (e) {
          // Ya tenía suscripción (reactivación): no es un error del alta
          if (!(e instanceof Error) || !/ya tiene una suscripción/i.test(e.message)) throw e;
        }
      }
      return { tenantId };
    },
  };
}
