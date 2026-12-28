/**
 * Pasarela mínima de Stripe Connect para los cobros por empresa. Interfaz inyectable (el doble de pruebas la cumple) y
 * una implementación real con el SDK. Importe, moneda y cuenta los fija SIEMPRE el servidor, nunca el navegador.
 * Los errores no incluyen claves ni datos del cliente.
 */
import Stripe from "stripe";
import type { StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";

export class ConnectGatewayError extends Error {
  constructor(message: string, readonly code: string = "stripe_error") {
    super(message);
    this.name = "ConnectGatewayError";
  }
}

export interface CheckoutParams {
  accountId: string;
  /** Idempotencia: un mismo intento no crea dos sesiones. */
  idempotencyKey: string;
  amountCents: number;
  currency: string;
  description: string;
  /** Idioma de la página de pago de Stripe (aportaciones voluntarias); sin valor, el que elija Stripe. */
  locale?: "de" | "es";
  customerEmail?: string | null;
  successUrl: string;
  cancelUrl: string;
  /** Caducidad de la sesión (segundos desde 1970; Stripe admite de 30 min a 24 h). Sin valor, la de Stripe (24 h). */
  expiresAtSeconds?: number;
  /** Metadatos NUESTROS (empresa y presupuesto); el webhook los contrasta con la base de la empresa. */
  metadata: Record<string, string>;
  /** Aportación mensual: la sesión se abre en modo suscripción con un precio recurrente mensual (los metadatos viajan también a la suscripción). */
  recurring?: { interval: "month" };
}

export interface SubscriptionCancelResult {
  status: string;
  cancelAtPeriodEnd: boolean;
  /** Fin del periodo ya pagado (milisegundos desde 1970), si Stripe lo informa. */
  currentPeriodEnd: number | null;
}

export interface ConnectGateway {
  /** Crea la cuenta conectada de la empresa (idempotente por clave). */
  createAccount(p: { tenantId: string; email?: string | null; country: string; idempotencyKey: string }): Promise<{ accountId: string }>;
  /** Enlace de alta/continuación (Account Link): en esa URL la empresa autoriza la conexión en Stripe. */
  createAccountLink(p: { accountId: string; returnUrl: string; refreshUrl: string }): Promise<{ url: string; expiresAt: number }>;
  retrieveAccount(accountId: string): Promise<StripeAccountFacts>;
  /** OAuth (modo Real): cambia el código de autorización de un solo uso por la cuenta que la empresa ha autorizado. */
  exchangeOAuthCode(code: string): Promise<{ accountId: string; livemode: boolean }>;
  createCheckoutSession(p: CheckoutParams): Promise<{ id: string; url: string }>;
  /**
   * Cierra una sesión de pago abierta para que nadie pueda pagarla (un presupuesto no puede tener dos sesiones abiertas:
   * dos pagos con tarjeta serían dos cargos). «expired» = la cerró esta llamada; «closed» = ya estaba cerrada o caducada;
   * «completed» = YA se pagó (o se está pagando): no se puede cerrar y quien llama no debe abrir otra.
   */
  expireCheckoutSession(p: { accountId: string; sessionId: string }): Promise<"expired" | "closed" | "completed">;
  /** Cancela una suscripción de la cuenta conectada: al final del periodo pagado (`atPeriodEnd`) o ya. */
  cancelSubscription(p: { accountId: string; subscriptionId: string; atPeriodEnd: boolean; idempotencyKey: string }): Promise<SubscriptionCancelResult>;
}

export function factsFromStripeAccount(a: Pick<Stripe.Account, "charges_enabled" | "payouts_enabled" | "details_submitted" | "requirements">): StripeAccountFacts {
  const r = a.requirements;
  return {
    chargesEnabled: !!a.charges_enabled,
    payoutsEnabled: !!a.payouts_enabled,
    detailsSubmitted: !!a.details_submitted,
    requirementsDue: Array.from(new Set([...(r?.currently_due ?? []), ...(r?.past_due ?? [])])),
    disabledReason: r?.disabled_reason ?? null,
  };
}

function wrap(e: unknown): never {
  if (e instanceof ConnectGatewayError) throw e;
  const x = e as { code?: unknown; type?: unknown };
  // Un rechazo de permisos sin código es una cuenta a la que la plataforma ya no accede
  const code = typeof x?.code === "string" ? x.code : x?.type === "StripePermissionError" ? "account_invalid" : "stripe_error";
  throw new ConnectGatewayError("Stripe rechazó la operación", code);
}

export function stripeConnectGateway(config: ConnectConfig, sdkOptions: Partial<Stripe.StripeConfig> = {}): ConnectGateway {
  const stripe = new Stripe(config.apiKey, { maxNetworkRetries: 2, timeout: 20_000, ...sdkOptions });
  return {
    async createAccount(p) {
      try {
        // Accounts v2 (Stripe rechaza `POST /v1/accounts` en integraciones Connect nuevas). Equivale a los antiguos
        // `controller`: panel completo (dashboard: full), la empresa paga las comisiones (fees_collector: stripe) y Stripe
        // responde de las pérdidas y recoge sus datos (losses_collector: stripe → requirements_collector: stripe).
        // Cobro directo: solo configuración de comercio con tarjetas; no hay transferencias de la plataforma.
        const a = await stripe.v2.core.accounts.create(
          {
            contact_email: p.email ?? undefined,
            identity: { country: p.country.toLowerCase() },
            dashboard: "full",
            defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
            configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
            metadata: { tenant_id: p.tenantId },
          },
          { idempotencyKey: p.idempotencyKey },
        );
        return { accountId: a.id };
      } catch (e) {
        return wrap(e);
      }
    },
    async createAccountLink(p) {
      try {
        const l = await stripe.v2.core.accountLinks.create({
          account: p.accountId,
          use_case: { type: "account_onboarding", account_onboarding: { return_url: p.returnUrl, refresh_url: p.refreshUrl } },
        });
        return { url: l.url, expiresAt: new Date(l.expires_at).getTime() };
      } catch (e) {
        return wrap(e);
      }
    },
    async retrieveAccount(accountId) {
      try {
        return factsFromStripeAccount(await stripe.accounts.retrieve(accountId));
      } catch (e) {
        return wrap(e);
      }
    },
    async exchangeOAuthCode(code) {
      try {
        const t = await stripe.oauth.token({ grant_type: "authorization_code", code });
        if (!t.stripe_user_id) throw new ConnectGatewayError("Stripe no devolvió la cuenta autorizada", "no_account");
        return { accountId: t.stripe_user_id, livemode: !!t.livemode };
      } catch (e) {
        return wrap(e);
      }
    },
    async createCheckoutSession(p) {
      try {
        const s = await stripe.checkout.sessions.create(
          {
            ...(p.recurring
              ? {
                  mode: "subscription" as const,
                  line_items: [{ quantity: 1, price_data: { currency: p.currency, unit_amount: p.amountCents, recurring: { interval: p.recurring.interval }, product_data: { name: p.description.slice(0, 250) } } }],
                  subscription_data: { metadata: p.metadata },
                }
              : {
                  mode: "payment" as const,
                  line_items: [{ quantity: 1, price_data: { currency: p.currency, unit_amount: p.amountCents, product_data: { name: p.description.slice(0, 250) } } }],
                  payment_intent_data: { metadata: p.metadata },
                }),
            customer_email: p.customerEmail || undefined,
            ...(p.locale ? { locale: p.locale } : {}),
            success_url: p.successUrl,
            cancel_url: p.cancelUrl,
            client_reference_id: p.metadata.quote_id ?? p.metadata.merchant_order,
            ...(p.expiresAtSeconds ? { expires_at: p.expiresAtSeconds } : {}),
            metadata: p.metadata,
          },
          { stripeAccount: p.accountId, idempotencyKey: p.idempotencyKey },
        );
        if (!s.url) throw new ConnectGatewayError("Stripe no devolvió la dirección de pago", "no_url");
        return { id: s.id, url: s.url };
      } catch (e) {
        return wrap(e);
      }
    },
    async expireCheckoutSession(p) {
      try {
        await stripe.checkout.sessions.expire(p.sessionId, {}, { stripeAccount: p.accountId });
        return "expired";
      } catch (e) {
        // Stripe solo cierra sesiones «open»: se consulta el estado real para distinguir «ya pagada» de «ya cerrada»
        try {
          const s = await stripe.checkout.sessions.retrieve(p.sessionId, {}, { stripeAccount: p.accountId });
          if (s.status === "complete") return "completed";
          if (s.status === "expired") return "closed";
        } catch {
          /* sin lectura: se trata como error de la pasarela */
        }
        return wrap(e);
      }
    },
    async cancelSubscription(p) {
      try {
        const opts = { stripeAccount: p.accountId, idempotencyKey: p.idempotencyKey };
        // Lectura laxa: la forma exacta del periodo depende de la versión de la API de Stripe
        const s: any = p.atPeriodEnd
          ? await stripe.subscriptions.update(p.subscriptionId, { cancel_at_period_end: true }, opts)
          : await stripe.subscriptions.cancel(p.subscriptionId, {}, { stripeAccount: p.accountId, idempotencyKey: p.idempotencyKey });
        const end = s.current_period_end ?? s.items?.data?.[0]?.current_period_end ?? null;
        return { status: String(s.status), cancelAtPeriodEnd: !!s.cancel_at_period_end, currentPeriodEnd: typeof end === "number" ? end * 1000 : null };
      } catch (e) {
        return wrap(e);
      }
    },
  };
}

/** Verifica la firma sobre los bytes originales (función oficial del SDK, tolerancia de 300 s). */
export function verifyConnectEvent(config: Pick<ConnectConfig, "webhookSecret">, rawBody: Buffer, signature: string): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret, 300);
}
