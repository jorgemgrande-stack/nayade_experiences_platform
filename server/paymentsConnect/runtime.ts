/**
 * Ensamblado de los cobros por empresa con las piezas reales (almacén MySQL de la empresa en curso, pasarela Stripe
 * Connect y presupuestos del CRM). Aquí no hay reglas: están en service.ts.
 */
import { withTenantDb } from "../_core/dbRegistry";
import { warmIntegrationCreds } from "../_core/credentials/runtime";
import { warmTenantIdentity } from "../_core/tenantIdentity";
import { warmConfigCache } from "../config";
import { warmEmailVocabulary } from "../emailVocabulary";
import type { TenantRegistryReader } from "../_core/tenantRegistry/store";
import { accessPolicy } from "../_core/tenantRegistry/lifecycle";
import { connectConfigState, connectLiveConfigState, type ConnectConfig } from "./config";
import { stripeConnectGateway, type ConnectGateway } from "./gateway";
import { realQuotePort } from "./quotePort";
import { realShopPort } from "./shopPort";
import { realContributionPort } from "./contributionPort";
import { realContributionSubscriptionPort } from "./contributionSubscriptionPort";
import { createConnectWebhookRouter } from "./webhookRoute";
import { mysqlPaymentStore } from "./store";
import { httpAccountIndexClient, type AccountIndexReader } from "./accountIndex";
import type { PaymentsDeps } from "./service";

/** Solo para pruebas: sustituye la pasarela real de Stripe (nunca se llama a Stripe desde las pruebas). */
let gatewayFactory: (config: ConnectConfig) => ConnectGateway = stripeConnectGateway;
export function setConnectGatewayFactoryForTests(f: ((config: ConnectConfig) => ConnectGateway) | null): void {
  gatewayFactory = f ?? stripeConnectGateway;
}

export function realPaymentsDeps(tenantId: string, config: ConnectConfig): PaymentsDeps {
  // La reserva global de la cuenta la hace el plano de control (el Core lee el registro con un usuario de solo lectura)
  const index = httpAccountIndexClient({ url: process.env.PAYMENT_ACCOUNT_CLAIM_URL || undefined, secret: process.env.SUPPORT_JWT_SECRET });
  return { store: mysqlPaymentStore(), gateway: gatewayFactory(config), config, quotes: realQuotePort(), shop: realShopPort(), contributions: realContributionPort(), contributionSubscriptions: realContributionSubscriptionPort(), index, tenantId };
}

/** Webhook central de cuentas conectadas: empresa servible según el registro, ejecución en su contexto y con sus ajustes. */
export function createRealConnectWebhookRouter(reader: Pick<TenantRegistryReader, "getTenant">, index: AccountIndexReader) {
  return createConnectWebhookRouter({
    configs: () => [connectConfigState().config, connectLiveConfigState().config].filter((c): c is ConnectConfig => !!c),
    tenantOfAccount: (accountId) => index.tenantOf(accountId),
    tenantAllowed: async (id) => {
      const t = await reader.getTenant(id);
      if (!t) return false;
      const p = accessPolicy(t.status);
      // Se necesita poder escribir (aplicar un pago): una empresa suspendida o en solo lectura no recibe efectos
      return !!(p.publicWeb || p.admin) && t.status !== "deleted" && t.status !== "deleting";
    },
    runInTenant: (id, fn) =>
      withTenantDb(id, async () => {
        await Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity(), warmEmailVocabulary()]);
        return fn();
      }),
    paymentsFor: realPaymentsDeps,
  });
}
